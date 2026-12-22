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
}

#[derive(Clone, Debug, Serialize)]
pub struct Spawn {
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub agent_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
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
            });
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
            tool,
            event,
        })
    }
}
