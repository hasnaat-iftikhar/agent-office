//! Asks Claude Code which sessions exist. Hooks miss crashes and sessions older than the widget.

use crate::place::locate;
use crate::server::now;
use crate::signal::{text, Roster, RosterEntry, Signal};
use serde_json::Value;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

const CALM: Duration = Duration::from_secs(10);
/// While someone waits, so a raised hand goes down soon after the user answers.
const ALERT: Duration = Duration::from_secs(2);

fn command(program: &PathBuf) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.stdin(Stdio::null()).stderr(Stdio::null());
    command
}

/// Apps opened from the Dock or Start menu do not get the terminal's PATH, so look in the usual places too.
fn find_claude() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    let mut folders: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    if let Some(home) =
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
    {
        folders.push(home.join(".local/bin"));
        folders.push(home.join("AppData/Roaming/npm"));
    }
    folders.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    if let Some(found) = folders
        .iter()
        .flat_map(|f| names.iter().map(move |n| f.join(n)))
        .find(|p| p.is_file())
    {
        return Some(found);
    }
    if cfg!(windows) {
        return None;
    }
    let shell = PathBuf::from(std::env::var_os("SHELL")?);
    let output = command(&shell)
        .args(["-lc", "command -v claude"])
        .output()
        .ok()?;
    let path = PathBuf::from(
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .last()?
            .trim(),
    );
    path.is_file().then_some(path)
}

fn entry(value: &Value) -> Option<RosterEntry> {
    Some(RosterEntry {
        session_id: text(value, "sessionId")?,
        place: locate(&text(value, "cwd")?),
        started_at: value.get("startedAt")?.as_u64()?,
        name: text(value, "name"),
        status: text(value, "status"),
        waiting_for: text(value, "waitingFor"),
    })
}

pub fn start(alert: Arc<AtomicBool>, signals: Sender<Signal>) {
    thread::spawn(move || {
        let mut claude = None;
        loop {
            claude = claude.or_else(find_claude);
            let list = claude.as_ref().and_then(|program| {
                let output = command(program)
                    .args(["agents", "--json"])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())?;
                serde_json::from_slice::<Vec<Value>>(&output.stdout).ok()
            });
            if let Some(list) = list {
                let sessions: Vec<RosterEntry> = list.iter().filter_map(entry).collect();
                let waiting = sessions
                    .iter()
                    .any(|s| s.status.as_deref() == Some("waiting"));
                alert.store(waiting, Ordering::Relaxed);
                if signals
                    .send(Signal::Roster(Roster {
                        at: now(),
                        sessions,
                    }))
                    .is_err()
                {
                    return;
                }
            }
            let mut slept = Duration::ZERO;
            while slept < CALM && !(alert.load(Ordering::Relaxed) && slept >= ALERT) {
                thread::sleep(Duration::from_millis(250));
                slept += Duration::from_millis(250);
            }
        }
    });
}
