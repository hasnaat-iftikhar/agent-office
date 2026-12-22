//! Receives Claude Code hooks. Always answers first and works later, because Claude Code waits for the answer.

use crate::place::{locate, Place};
use crate::signal::{text, Hook, Meta, Signal};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Sender};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tiny_http::{Header, Method, Request, Response, Server};

pub const PORT: u16 = 47831;
const LARGEST_BODY: u64 = 32 * 1024 * 1024;

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|t| t.as_millis() as u64)
        .unwrap_or(0)
}

fn header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    let found: Option<&Header> = request.headers().iter().find(|h| h.field.equiv(name));
    found.map(|h| h.value.as_str())
}

/// Browsers send Origin on cross-site posts, and a rebound DNS name shows up in Host.
fn refusal(request: &Request, token: &str) -> Option<u16> {
    let local = [format!("127.0.0.1:{PORT}"), format!("localhost:{PORT}")];
    if request.url() != "/hook" {
        Some(404)
    } else if *request.method() != Method::Post {
        Some(405)
    } else if header(request, "Origin").is_some()
        || !header(request, "Host").is_some_and(|h| local.iter().any(|l| l == h))
    {
        Some(403)
    } else if header(request, "Authorization") != Some(format!("Bearer {token}").as_str()) {
        Some(401)
    } else {
        None
    }
}

pub fn start(token: String, signals: Sender<Signal>) -> Result<(), String> {
    let server = Server::http(("127.0.0.1", PORT)).map_err(|error| error.to_string())?;
    let (bodies, inbox) = channel::<(u64, Vec<u8>)>();
    thread::spawn(move || {
        for mut request in server.incoming_requests() {
            if let Some(status) = refusal(&request, &token) {
                let _ = request.respond(Response::empty(status));
                continue;
            }
            let mut body = Vec::new();
            let _ = request
                .as_reader()
                .take(LARGEST_BODY)
                .read_to_end(&mut body);
            let _ = request.respond(Response::empty(200));
            let _ = bodies.send((now(), body));
        }
    });
    thread::spawn(move || {
        let mut places: HashMap<String, Place> = HashMap::new();
        let mut agents: HashSet<String> = HashSet::new();
        for (at, body) in inbox {
            let Ok(payload) = serde_json::from_slice::<Value>(&body) else {
                continue;
            };
            let Some(session_id) = text(&payload, "session_id") else {
                continue;
            };
            // The folder can change during a session. Its office must not.
            let place = places
                .entry(session_id.clone())
                .or_insert_with(|| locate(&text(&payload, "cwd").unwrap_or_default()))
                .clone();
            let Some(hook) = Hook::from_payload(&payload, at, place) else {
                continue;
            };
            if hook.event == "SessionEnd" {
                places.remove(&session_id);
            }
            let new_agent = hook.agent_id.clone().filter(|id| agents.insert(id.clone()));
            let _ = signals.send(Signal::Hook(Box::new(hook)));
            if let (Some(agent_id), Some(transcript)) =
                (new_agent, text(&payload, "transcript_path"))
            {
                read_meta(session_id, agent_id, transcript, signals.clone());
            }
        }
    });
    Ok(())
}

/// The meta file appears a few milliseconds after the agent starts.
fn read_meta(session_id: String, agent_id: String, transcript: String, signals: Sender<Signal>) {
    if !agent_id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return;
    }
    let file = PathBuf::from(transcript.trim_end_matches(".jsonl"))
        .join("subagents")
        .join(format!("agent-{agent_id}.meta.json"));
    thread::spawn(move || {
        for _ in 0..100 {
            let meta = std::fs::read(&file)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
            if let Some(meta) = meta {
                if let Some(tool_use_id) = text(&meta, "toolUseId") {
                    let description = text(&meta, "description");
                    let _ = signals.send(Signal::Meta(Meta {
                        at: now(),
                        session_id,
                        agent_id,
                        tool_use_id,
                        description,
                    }));
                }
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
    });
}
