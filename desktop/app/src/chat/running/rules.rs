// What runs in the open chat, from the live list, its loaded events and the builds it started. The phone's
// `RunningLogic.kt` runs the same cases (`shell-rows.json`, `build-rows.json`, `build-card.json`, `agent-rows.json`).
use serde::Deserialize;

use crate::chat::{head, later, plain_name};
use crate::protocol::{AgentEvent, ChatEvent, LiveChat, PendingRequest, SessionInfo, SpawnedBuild};
use crate::store::Chats;
use crate::time::now_ms;

const START_BUILD: &str = "mcp__agentview__start_build";
const OUTPUT_MAX: usize = 160;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shell {
    pub tool_use_id: String,
    #[serde(default)]
    pub label: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub command: Option<String>,
    pub output: Option<String>,
    #[serde(default)]
    pub failed: bool,
    #[serde(default)]
    pub stopped: bool,
    pub exit_code: Option<i64>,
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
    Agent,
    Build,
    Side,
    Command,
}

impl Kind {
    fn noun(self) -> &'static str {
        match self {
            Self::Agent => "agent",
            Self::Build => "build",
            Self::Side => "side chat",
            Self::Command => "command",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Act {
    // An agent or a command, by its tool call.
    StopTask,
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
    // The tool call of an agent or command, the session of a build or side chat.
    pub id: String,
    // The live chat of a build or side chat.
    pub chat: Option<String>,
    pub title: String,
    // Its latest step, state or output.
    pub line: String,
    pub started: Option<i64>,
    pub needs: bool,
    pub acts: Vec<Act>,
    // What a command ran and wrote.
    pub detail: Option<String>,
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

pub fn shell_detail(s: &Shell) -> String {
    let output = s.output.as_deref().filter(|o| !o.is_empty());
    let none = if s.ended_at.is_some() {
        "No output"
    } else {
        "No output yet"
    };
    let command = s.command.as_ref().filter(|c| !c.is_empty()).map(|c| format!("$ {c}"));
    let code = s.exit_code.filter(|_| s.failed);
    [
        command,
        Some(output.unwrap_or(none).to_owned()),
        code.map(|c| format!("[exited with code {c}]")),
        s.stopped.then(|| "[killed]".to_owned()),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join("\n")
}

// The newest line a command wrote.
fn last_output(s: &Shell) -> String {
    let line = s.output.as_deref().unwrap_or_default().lines().rev();
    line.map(str::trim)
        .find(|l| !l.is_empty())
        .map_or_else(|| "No output yet".to_owned(), |l| l.chars().take(OUTPUT_MAX).collect())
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

// The last round. While the spec waits or is written that is the agent's own summary, whose count can be old.
pub fn build_round(b: &SpawnedBuild) -> String {
    match b.state.as_str() {
        "approval" | "spec" => String::new(),
        _ => b.round.clone().unwrap_or_default(),
    }
}

pub fn build_needs(b: &SpawnedBuild) -> bool {
    b.state == "needs" || b.state == "approval"
}

// What a click on the build's button does, while its chat is open.
pub fn build_act(b: &SpawnedBuild) -> Option<Act> {
    let (op, label) = match b.state.as_str() {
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
    let rest = if task.is_empty() {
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
        started: None,
        needs,
        acts: act.into_iter().chain(b.spec.clone().map(Act::OpenSpec)).collect(),
        detail: None,
        ask,
    }
}

// A side chat that works or asks; None for one that is at rest.
fn side_item(c: &LiveChat) -> Option<Item> {
    let needs = c.pending > 0;
    (needs || c.running).then(|| Item {
        kind: Kind::Side,
        id: c.session_id.clone().unwrap_or_else(|| c.id.clone()),
        chat: Some(c.id.clone()),
        title: if c.title.trim().is_empty() {
            "Side chat".to_owned()
        } else {
            c.title.clone()
        },
        line: match (needs, c.later, c.stalled) {
            (true, ..) => "Needs you".to_owned(),
            (_, Some(at), _) => later::row(at, now_ms()),
            (.., true) => "No activity for 10 min".to_owned(),
            _ => "Working".to_owned(),
        },
        started: None,
        needs,
        acts: if c.running { vec![Act::StopTurn] } else { Vec::new() },
        detail: None,
        ask: c.request.clone(),
    })
}

// An agent's start and name. Its own event wins once loaded, but began no later than the live list says.
pub fn agent_names(own: Option<(i64, &str)>, live: (i64, &str)) -> (i64, String) {
    let (at, name) = own.map_or(live, |own| (own.0.min(live.0), own.1));
    let name = if name.is_empty() { "Sub-agent" } else { name };
    (at, name.to_owned())
}

fn agent_item(l: &LiveAgent, own: Option<&AgentEvent>, can_stop: bool) -> Item {
    let (started, title) = agent_names(
        own.map(|a| (a.started_at, a.description.as_str())),
        (l.started_at, &l.description),
    );
    Item {
        kind: Kind::Agent,
        id: l.id.clone(),
        chat: None,
        title,
        line: own
            .and_then(|a| a.progress.clone())
            .filter(|p| !p.is_empty())
            .unwrap_or_else(|| "Working".to_owned()),
        started: Some(started),
        needs: false,
        // An agent of a group stops with the group.
        acts: if can_stop && l.group.is_none() {
            vec![Act::StopTask]
        } else {
            Vec::new()
        },
        detail: None,
        ask: None,
    }
}

fn shell_item(s: &Shell, can_stop: bool) -> Item {
    Item {
        kind: Kind::Command,
        id: s.tool_use_id.clone(),
        chat: None,
        title: shell_label(s),
        line: last_output(s),
        started: Some(s.started_at),
        needs: false,
        acts: if can_stop { vec![Act::StopTask] } else { Vec::new() },
        detail: Some(shell_detail(s)),
        ask: None,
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
fn sessions(chats: &Chats) -> Vec<&str> {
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

// Everything that runs in the open chat, what needs you first.
pub fn work(chats: &Chats, builds: &[SpawnedBuild]) -> Vec<Item> {
    let session = &chats.session;
    let mine = sessions(chats);
    let can_stop = head::can(session, "stopTask");
    let own = |id: &str| {
        chats.events.iter().rev().find_map(|e| match e {
            ChatEvent::Agent(a) if a.tool_use_id == id => Some(a.as_ref()),
            _ => None,
        })
    };
    let agents = agents(chats);
    let agents = agents.iter().map(|l| agent_item(l, own(&l.id), can_stop));
    let open = builds.iter().filter(|b| b.state != "done" && b.state != "stopped");
    let sides = chats.live.iter().filter(|c| {
        let of = c.rest.get("sideOf").and_then(serde_json::Value::as_str);
        c.id != session.id && of.is_some_and(|s| mine.contains(&s))
    });
    let shells = running_shells(session);
    let mut all: Vec<Item> = agents
        .chain(open.map(|b| build_item(b, chats)))
        .chain(sides.filter_map(side_item))
        .chain(shells.iter().map(|s| shell_item(s, can_stop)))
        .collect();
    all.sort_by_key(|i| !i.needs);
    all
}

// "2 agents, 1 command".
pub fn counts(work: &[Item]) -> String {
    [Kind::Agent, Kind::Build, Kind::Side, Kind::Command]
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
