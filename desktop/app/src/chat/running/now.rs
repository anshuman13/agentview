// The last line of a chat that works: what it does now and for how long, or the command it waits for. The phone's `Now.kt` runs the same cases
// (`shared/fixtures/now-line.json`).
use std::collections::HashSet;

use serde_json::Value;

use super::rules::{command, time};
use crate::chat::head;
use crate::chat::transcript::rows::{LOOK_TOOL, OPEN_TOOL, PLAN_TOOL, hidden_tool, plain_tool, step_label};
use crate::protocol::{ChatEvent, SessionInfo};

const STATUS: &str = "__set_status";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Now {
    pub text: String,
    // Empty when the server does not say when the turn began.
    pub time: String,
}

pub fn now_line(session: &SessionInfo, events: &[ChatEvent], now: i64) -> Option<Now> {
    if session.running != Some(true) {
        return command(session).map(|(text, at)| Now {
            text,
            time: time(now - at),
        });
    }
    let turn = head::turn(session);
    let (text, since) = if session.stopping == Some(true) {
        ("Stopping".to_owned(), turn)
    } else if session.compacting == Some(true) {
        ("Compacting the conversation".to_owned(), turn)
    } else {
        turn.and_then(|from| doing(events, from, session.cwd.as_deref().unwrap_or_default()))
            .map_or(("Working".to_owned(), turn), |(text, at)| (text, Some(at)))
    };
    Some(Now {
        text,
        time: since.map(|at| time(now - at)).unwrap_or_default(),
    })
}

// The agent's own status in this turn, else its newest step without a result.
fn doing(events: &[ChatEvent], from: i64, cwd: &str) -> Option<(String, i64)> {
    let mut ended = HashSet::new();
    let mut step = None;
    for e in events.iter().rev() {
        match e {
            ChatEvent::ToolResult { tool_use_id, .. } => {
                ended.insert(tool_use_id.as_str());
            }
            ChatEvent::ToolUse {
                id,
                name,
                input,
                doing,
                at,
                parent: None,
                ..
            } if *at >= from => {
                if name.ends_with(STATUS) {
                    let text = input.get("text").and_then(Value::as_str).unwrap_or_default().trim();
                    let text = text.strip_suffix('.').unwrap_or(text);
                    if !text.is_empty() {
                        return Some((text.to_owned(), *at));
                    }
                } else if step.is_none() && !hidden_tool(name) && !ended.contains(id.as_str()) {
                    step = Some((step_now(name, input, doing.as_deref(), cwd), *at));
                }
            }
            _ => {}
        }
    }
    step
}

// A step as it happens: "Editing src/a.ts".
pub fn step_now(name: &str, input: &Value, doing: Option<&str>, cwd: &str) -> String {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or_default();
    let object = || step_label(name, input, "", cwd).1;
    match name {
        "Read" => format!("Reading {}", object()),
        "Edit" | "MultiEdit" | "NotebookEdit" => format!("Editing {}", object()),
        "Write" => format!("Writing {}", object()),
        "Bash" if s("description").is_empty() => as_it_happens(&object()),
        "Bash" => object(),
        "Grep" => format!("Searching for \"{}\"", s("pattern")),
        "Glob" | "LS" => "Listing files".into(),
        "WebFetch" => format!("Fetching {}", object()),
        "WebSearch" => format!("Searching the web for {}", object()),
        "Agent" | "Task" if s("description").is_empty() => "Starting an agent".into(),
        "Agent" | "Task" => object(),
        "SendMessage" => "Messaging an agent".into(),
        "Skill" => format!("Loading {}", object()),
        "AskUserQuestion" => "Asking you a question".into(),
        PLAN_TOOL => "Proposing a plan".into(),
        OPEN_TOOL => format!("Opening {}", s("path")),
        LOOK_TOOL => "Looking at the open page".into(),
        _ => doing.map_or_else(
            || format!("Using {}", plain_tool(name.strip_prefix("mcp__").unwrap_or(name))),
            str::to_owned,
        ),
    }
}

// "Ran the tests" while it runs.
fn as_it_happens(done: &str) -> String {
    let (verb, rest) = done.split_once(' ').unwrap_or((done, ""));
    let verb = match verb {
        "Called" => "Calling",
        "Checked" => "Checking",
        "Committed" => "Committing",
        "Copied" => "Copying",
        "Deleted" => "Deleting",
        "Fetched" => "Fetching",
        "Installed" => "Installing",
        "Listed" => "Listing",
        "Looked" => "Looking",
        "Made" => "Making",
        "Managed" => "Managing",
        "Moved" => "Moving",
        "Pulled" => "Pulling",
        "Pushed" => "Pushing",
        "Ran" => "Running",
        "Read" => "Reading",
        "Rebased" => "Rebasing",
        "Searched" => "Searching",
        "Staged" => "Staging",
        "Stashed" => "Stashing",
        "Switched" => "Switching",
        verb => verb,
    };
    format!("{verb} {rest}").trim_end().to_owned()
}
