// What the line above the box says: the builds the open chat started and its side chats that ask. All else that runs is
// in All work. The phone runs the same cases (`build-rows.json`, `build-card.json`).
use serde::Deserialize;

use crate::chat::plain_name;
use crate::protocol::{ChatEvent, LiveChat, PendingRequest, SessionInfo, SpawnedBuild};
use crate::store::Chats;

const START_BUILD: &str = "mcp__agentview__start_build";

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shell {
    pub tool_use_id: String,
    #[serde(default)]
    pub label: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub command: Option<String>,
    // It runs until it is stopped, such as a dev server, so the chat does not wait for it.
    #[serde(default)]
    pub stays: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveAgent {
    pub id: String,
    pub description: String,
    pub group: Option<String>,
    pub started_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Build,
    Side,
}

impl Kind {
    fn noun(self) -> &'static str {
        match self {
            Self::Build => "build",
            Self::Side => "side chat",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Act {
    // A side chat's turn.
    StopTurn,
    // A build's run: what it does and the button's label.
    Run {
        run: String,
        op: &'static str,
        label: &'static str,
    },
    OpenSpec(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub kind: Kind,
    // Its session.
    pub id: String,
    // Its live chat.
    pub chat: Option<String>,
    pub title: String,
    // Its state.
    pub line: String,
    pub needs: bool,
    pub acts: Vec<Act>,
    pub ask: Option<PendingRequest>,
}

impl Item {
    // Whether a button was used: it comes back when the state changes.
    pub fn state(&self) -> String {
        format!("{}:{}:{:?}", self.id, self.needs, self.acts)
    }
}

// "12s", then whole minutes, so a command that runs for hours redraws once a minute.
pub fn time(ms: i64) -> String {
    let s = (ms.max(0) + 500) / 1000;
    match s {
        ..60 => format!("{s}s"),
        60..3600 => format!("{}m", s / 60),
        _ => format!("{}h {}m", s / 3600, (s % 3600) / 60),
    }
}

pub fn shell_label(s: &Shell) -> String {
    [Some(s.label.as_str()), s.command.as_deref()]
        .into_iter()
        .flatten()
        .find(|t| !t.is_empty())
        .unwrap_or("Shell command")
        .to_owned()
}

pub fn build_status(state: &str) -> &str {
    match state {
        "spec" => "Writing spec",
        "approval" => "Waiting for approval",
        "running" => "Running",
        "paused" => "Paused",
        "needs" => "Needs you",
        "done" => "Done",
        "stopped" => "Stopped",
        other => other,
    }
}

pub fn build_tasks(b: &SpawnedBuild) -> String {
    match b.state.as_str() {
        _ if b.total == 0 => String::new(),
        "done" | "stopped" => format!("{} of {} tasks", b.done, b.total),
        "running" | "needs" | "paused" => format!("Task {} of {}", (b.done + 1).min(b.total), b.total),
        _ => format!("{} tasks", b.total),
    }
}

// Why Build all waits, else the last round. While the spec waits or is written that is the agent's own summary, whose count can be old.
pub fn build_round(b: &SpawnedBuild) -> String {
    match b.state.as_str() {
        "approval" => b.waits.clone().unwrap_or_default(),
        "spec" => String::new(),
        _ => b.round.clone().unwrap_or_default(),
    }
}

pub fn build_needs(b: &SpawnedBuild) -> bool {
    b.state == "needs" || b.state == "approval"
}

// What a click on the build's button does, while its chat is open.
pub fn build_act(b: &SpawnedBuild) -> Option<Act> {
    let (op, label) = match b.state.as_str() {
        "approval" if b.waits.is_some() => return None,
        "approval" => ("resume", "Build all"),
        "paused" | "needs" => ("resume", "Resume"),
        "running" => ("pause", "Pause"),
        _ => return None,
    };
    b.chat_id.as_ref()?;
    let run = b.run_id.clone()?;
    Some(Act::Run { run, op, label })
}

fn joined(parts: &[&str]) -> String {
    let parts: Vec<&str> = parts.iter().copied().filter(|p| !p.is_empty()).collect();
    parts.join(" · ")
}

pub fn build_meta(b: &SpawnedBuild) -> String {
    joined(&[&build_tasks(b), &build_round(b)])
}

fn build_item(b: &SpawnedBuild, chats: &Chats) -> Item {
    let child = b
        .chat_id
        .as_ref()
        .and_then(|id| chats.live.iter().find(|c| c.id == *id));
    let ask = child.and_then(|c| c.request.clone());
    let needs = build_needs(b) || child.is_some_and(|c| c.pending > 0);
    let status = if needs && !build_needs(b) {
        "Needs you"
    } else {
        build_status(&b.state)
    };
    let run = b
        .run_id
        .as_ref()
        .and_then(|id| chats.builds.iter().find(|r| r.id == *id));
    let task = run.and_then(|r| r.task.as_deref()).map_or("", plain_name);
    let rest = if task.is_empty() || b.waits.is_some() {
        build_meta(b)
    } else {
        joined(&[&build_tasks(b), task])
    };
    // With an open question the answer lets the build go on.
    let act = build_act(b).filter(|_| ask.is_none());
    Item {
        kind: Kind::Build,
        id: b.session_id.clone(),
        chat: b.chat_id.clone(),
        title: if b.title.is_empty() {
            "Build".to_owned()
        } else {
            b.title.clone()
        },
        line: joined(&[status, &rest]),
        needs,
        acts: act.into_iter().chain(b.spec.clone().map(Act::OpenSpec)).collect(),
        ask,
    }
}

// A side chat that asks.
fn side_item(c: &LiveChat) -> Item {
    Item {
        kind: Kind::Side,
        id: c.session_id.clone().unwrap_or_else(|| c.id.clone()),
        chat: Some(c.id.clone()),
        title: if c.title.trim().is_empty() {
            "Side chat".to_owned()
        } else {
            c.title.clone()
        },
        line: "Needs you".to_owned(),
        needs: true,
        acts: if c.running { vec![Act::StopTurn] } else { Vec::new() },
        ask: c.request.clone(),
    }
}

fn read<T: serde::de::DeserializeOwned>(v: Option<&serde_json::Value>) -> Vec<T> {
    v.and_then(|v| Vec::<T>::deserialize(v).ok()).unwrap_or_default()
}

fn running_shells(session: &SessionInfo) -> Vec<Shell> {
    let mut shells: Vec<Shell> = read(session.rest.get("shells"));
    shells.retain(|s| s.ended_at.is_none());
    shells
}

// The newest command left running that the chat waits for: its name and start.
pub fn command(session: &SessionInfo) -> Option<(String, i64)> {
    let shells = running_shells(session);
    let newest = shells.iter().filter(|s| !s.stays).max_by_key(|s| s.started_at)?;
    Some((shell_label(newest), newest.started_at))
}

// The sessions a chat goes by: a /clear gives it a new one.
pub fn sessions(chats: &Chats) -> Vec<&str> {
    let live = chats.live.iter().find(|c| c.id == chats.session.id);
    [
        chats.session.session_id.as_deref(),
        live.and_then(|c| c.session_id.as_deref()),
        live.and_then(|c| c.first_session.as_deref()),
    ]
    .into_iter()
    .flatten()
    .collect()
}

pub fn agents(chats: &Chats) -> Vec<LiveAgent> {
    let live = chats.live.iter().find(|c| c.id == chats.session.id);
    read(live.and_then(|c| c.rest.get("agentList")))
}

// The builds that are open and the side chats that ask, what needs you first.
pub fn work(chats: &Chats, builds: &[SpawnedBuild]) -> Vec<Item> {
    let mine = sessions(chats);
    let open = builds.iter().filter(|b| b.state != "done" && b.state != "stopped");
    let sides = chats.live.iter().filter(|c| {
        let of = c.rest.get("sideOf").and_then(serde_json::Value::as_str);
        c.pending > 0 && c.id != chats.session.id && of.is_some_and(|s| mine.contains(&s))
    });
    let mut all: Vec<Item> = (open.map(|b| build_item(b, chats)))
        .chain(sides.map(side_item))
        .collect();
    all.sort_by_key(|i| !i.needs);
    all
}

// "2 builds, 1 side chat".
pub fn counts(work: &[Item]) -> String {
    [Kind::Build, Kind::Side]
        .into_iter()
        .filter_map(|k| match work.iter().filter(|i| i.kind == k).count() {
            0 => None,
            1 => Some(format!("1 {}", k.noun())),
            n => Some(format!("{n} {}s", k.noun())),
        })
        .collect::<Vec<_>>()
        .join(", ")
}

// What the list of builds depends on: it is read again when a build starts, moves on or closes.
pub fn builds_key(chats: &Chats) -> (String, usize, Vec<serde_json::Value>) {
    let mine = sessions(chats);
    let started = chats
        .events
        .iter()
        .filter(|e| matches!(e, ChatEvent::ToolUse { name, .. } if name == START_BUILD))
        .count();
    let moved = chats.live.iter().filter(|c| {
        let by = c.spawned_by.as_deref();
        by.is_some_and(|s| mine.contains(&s))
    });
    let part = |c: &LiveChat| {
        let run = c.rest.get("run");
        let of = |k: &str| run.and_then(|r| r.get(k)).cloned().unwrap_or_default();
        serde_json::json!([c.id, of("state"), of("progress"), of("needsYou"), of("round")])
    };
    (
        chats.session.session_id.clone().unwrap_or_default(),
        started,
        moved.map(part).collect(),
    )
}
