//! Cuts a hook payload down to what the office draws. Prompts, commands and tool output stop here.

use crate::place::Place;
use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Signal {
    Hook(Box<Hook>),
    Meta(Meta),
    Roster(Roster),
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hook {
    pub at: u64,
    pub event: String,
    pub session_id: String,
    pub place: Place,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_use_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spawn: Option<Spawn>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spawned_agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notification: Option<String>,
    /// Path of the file a finished Read, Write or Edit touched.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// A file name or a call's short description, from a starting tool call.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<Message>,
    /// The whole to-do list, from a finished TodoWrite.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub todos: Option<Vec<Todo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<Plan>,
    /// One change to the task list, from a finished TaskCreate or TaskUpdate.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task: Option<TaskChange>,
    /// First line of what a subagent reported back.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Message {
    pub to: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Todo {
    pub text: String,
    pub status: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct TaskChange {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}

/// The Claude desktop app keeps its to-do list in a tool of its own. `items` replaces the list, the rest moves it along.
#[derive(Clone, Debug, Serialize)]
pub struct Plan {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<Todo>>,
    pub advance: bool,
    /// Counted from 1.
    pub done: Vec<u64>,
    /// Counted from 1.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start: Option<u64>,
}

const PLAN_TOOL: &str = "mcp__ccd_turn__update_plan";

fn plan(input: &Value) -> Plan {
    Plan {
        items: todos(input, "items"),
        advance: input.get("advance").and_then(Value::as_bool) == Some(true),
        done: input
            .get("done")
            .and_then(Value::as_array)
            .map(|places| places.iter().filter_map(Value::as_u64).collect())
            .unwrap_or_default(),
        start: input.get("start").and_then(Value::as_u64),
    }
}

fn todos(input: &Value, key: &str) -> Option<Vec<Todo>> {
    let items = input.get(key)?.as_array()?;
    Some(
        items
            .iter()
            .filter_map(|item| {
                Some(Todo {
                    text: first_line(&text(item, "content")?)?,
                    status: text(item, "status")?,
                })
            })
            .collect(),
    )
}

fn task_change(tool: &str, input: &Value, response: Option<&Value>) -> Option<TaskChange> {
    let id = match tool {
        "TaskCreate" => text(response?.get("task")?, "id")?,
        "TaskUpdate" => text(input, "taskId")?,
        _ => return None,
    };
    Some(TaskChange {
        id,
        text: text(input, "subject").and_then(|words| first_line(&words)),
        status: text(input, "status"),
    })
}

#[derive(Clone, Debug, Serialize)]
pub struct Spawn {
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub agent_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// The name other agents can send messages to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub at: u64,
    pub session_id: String,
    pub agent_id: String,
    pub tool_use_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Roster {
    pub at: u64,
    pub sessions: Vec<RosterEntry>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RosterEntry {
    pub session_id: String,
    pub place: Place,
    pub started_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub waiting_for: Option<String>,
}

/// Enough for a speech bubble and no more.
fn first_line(words: &str) -> Option<String> {
    let line = words.lines().map(str::trim).find(|line| !line.is_empty())?;
    let plain: Vec<String> = line
        .trim_start_matches(['#', '-', '*', ' '])
        .split_whitespace()
        .map(plain_word)
        .collect();
    Some(plain.join(" ").chars().take(80).collect())
}

/// Drops markdown marks, and all but the last part of a full path.
fn plain_word(word: &str) -> String {
    let word = word.replace(['`', '*'], "");
    let start = word.find(|c: char| !matches!(c, '(' | '[' | '"' | '\'')).unwrap_or(0);
    let (open, rest) = word.split_at(start);
    let full = rest.starts_with(['/', '~']) || rest.get(1..3) == Some(":\\");
    let name = rest.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next();
    match name.filter(|name| full && !name.is_empty()) {
        Some(name) => format!("{open}{name}"),
        None => word,
    }
}

pub fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key)?.as_str().map(str::to_owned)
}

/// Keep in step with `HookName` in src/core/signals.ts.
pub const EVENTS: [&str; 13] = [
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PermissionRequest",
    "PermissionDenied",
    "Notification",
    "Interrupt",
    "SubagentStart",
    "SubagentStop",
    "Stop",
    "StopFailure",
    "SessionEnd",
];

impl Hook {
    pub fn from_payload(payload: &Value, at: u64, place: Place) -> Option<Hook> {
        let event =
            text(payload, "hook_event_name").filter(|name| EVENTS.contains(&name.as_str()))?;
        let tool = text(payload, "tool_name");
        let starts_agent = tool.as_deref() == Some("Agent");
        let spawn = payload
            .get("tool_input")
            .filter(|_| starts_agent && event == "PreToolUse")
            .map(|input| Spawn {
                agent_type: text(input, "subagent_type"),
                description: text(input, "description"),
                name: text(input, "name"),
            });
        let input = payload.get("tool_input");
        let file = input
            .filter(|_| event == "PostToolUse")
            .filter(|_| matches!(tool.as_deref(), Some("Read" | "Write" | "Edit")))
            .and_then(|input| text(input, "file_path"));
        let target = input.filter(|_| event == "PreToolUse").and_then(|input| {
            match text(input, "file_path") {
                Some(path) => path.rsplit(['/', '\\']).next().and_then(first_line),
                None => text(input, "description").and_then(|words| first_line(&words)),
            }
        });
        let message = input
            .filter(|_| event == "PreToolUse" && tool.as_deref() == Some("SendMessage"))
            .and_then(|input| {
                Some(Message {
                    to: text(input, "to")?,
                    summary: text(input, "summary")
                        .or_else(|| text(input, "message"))
                        .and_then(|words| first_line(&words)),
                })
            });
        let done = input.filter(|_| event == "PostToolUse");
        let list = done
            .filter(|_| tool.as_deref() == Some("TodoWrite"))
            .and_then(|input| todos(input, "todos"));
        let plan = done
            .filter(|_| tool.as_deref() == Some(PLAN_TOOL))
            .map(plan);
        let task = done.and_then(|input| {
            task_change(tool.as_deref()?, input, payload.get("tool_response"))
        });
        let result = text(payload, "last_assistant_message")
            .filter(|_| event == "SubagentStop")
            .and_then(|words| first_line(&words));
        Some(Hook {
            at,
            session_id: text(payload, "session_id")?,
            place,
            title: text(payload, "session_title"),
            agent_id: text(payload, "agent_id"),
            agent_type: text(payload, "agent_type"),
            tool_use_id: text(payload, "tool_use_id"),
            spawn,
            spawned_agent_id: payload
                .get("tool_response")
                .filter(|_| starts_agent)
                .and_then(|r| text(r, "agentId")),
            notification: text(payload, "notification_type"),
            file,
            target,
            message,
            todos: list,
            plan,
            task,
            result,
            tool,
            event,
        })
    }
}
