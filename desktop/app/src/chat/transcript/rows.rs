mod command;
mod markers;

use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::ops::Range;

use super::answered::{answers_of, denied_words};
use super::fold::{Fold, folded};
use super::undone::last_review;
use crate::protocol::ChatEvent;
pub use markers::said;

// How a row reads: a tool step sits on the turn's timeline, a fold stands for a run of them, the turn's last text is the
// reply and its other text notes, which read the same. The rest stand alone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Kind {
    #[default]
    Plain,
    Step,
    Fold,
    Note,
    Reply,
    // A file the chat opened, which stays as a card to open it again.
    File,
    // A proposed plan, which stays as a line to open it again.
    Plan,
    // A step you denied.
    Denied,
    // Your answers to its questions.
    Answers,
}

pub const PLAN_TOOL: &str = "ExitPlanMode";
pub const OPEN_TOOL: &str = "mcp__agentview__open_file";
pub const LOOK_TOOL: &str = "mcp__agentview__look_at_page";

// The line of a look at the open page, by what came back: "Looked at" and the page's name.
pub fn looked_at(result: Option<&str>) -> (String, String) {
    let Some(said) = result else {
        return ("Looking at".into(), "the open page".into());
    };
    let name = said.lines().next().and_then(|l| l.strip_prefix("Looked at "));
    match name {
        Some(name) => ("Looked at".into(), name.to_owned()),
        None => ("Did not see".into(), "the open page".into()),
    }
}

// One transcript row: the event it shows, the tool result joined to a tool call, and a version that changes when
// the row must be measured again. `first` and `last` mark the ends of a run of timeline rows, where the rail stops.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub key: String,
    pub event: usize,
    pub result: Option<usize>,
    pub ver: u64,
    pub kind: Kind,
    pub first: bool,
    pub last: bool,
    // A prompt still on its way.
    pub sending: bool,
    // The last reply, whose time and Copy always show.
    pub newest: bool,
    // The line of a `Kind::Fold`.
    pub fold: Option<Box<Fold>>,
}

impl Kind {
    pub fn timeline(self) -> bool {
        self == Kind::Step
    }
}

impl Row {
    // The reply in this row is longer now.
    pub fn grew(&mut self, event: &ChatEvent) {
        if let ChatEvent::Assistant { text, streaming, .. } = event {
            self.ver = text_ver(text, *streaming) | ((self.kind as u64) << 60);
        }
    }

    // Whether both draw alike, as long as their events are the same.
    pub fn reads_as(&self, other: &Row) -> bool {
        let looks = |r: &Row| (r.ver, r.result.is_some(), r.first, r.last, r.newest);
        looks(self) == looks(other)
    }
}

fn text_ver(text: &str, streaming: bool) -> u64 {
    ((text.len() as u64) << 1) | u64::from(streaming)
}

// Tools whose steps never get a row, as on the phone (`isNoise`).
pub fn hidden_tool(name: &str) -> bool {
    name == "ToolSearch" || name == "TodoWrite" || name.ends_with("__set_status")
}

// Each event that shows as a row: subagent events, tool results, thinking, status lines and agent progress stay out (a
// result joins its call's row).
pub fn every(events: &[ChatEvent]) -> Vec<Row> {
    let mut results = HashMap::new();
    for (i, e) in events.iter().enumerate() {
        if let ChatEvent::ToolResult { tool_use_id, .. } = e {
            results.insert(tool_use_id.as_str(), i);
        }
    }
    let last = last_review(events).and_then(ChatEvent::id);
    let mut out: Vec<Row> = Vec::new();
    for (i, e) in events.iter().enumerate() {
        let (ver, result, kind) = match e {
            ChatEvent::Assistant { parent: Some(_), .. }
            | ChatEvent::ToolUse { parent: Some(_), .. }
            | ChatEvent::ToolResult { .. }
            | ChatEvent::Status { .. }
            | ChatEvent::Agent(_)
            | ChatEvent::Thinking { .. }
            | ChatEvent::Other => continue,
            // It waits above the box until the agent reads it.
            ChatEvent::User { queued: true, .. } => continue,
            ChatEvent::Result {
                is_error: false,
                stopped: false,
                ..
            } => continue,
            ChatEvent::ToolUse { name, .. } if hidden_tool(name) => continue,
            ChatEvent::Assistant { text, streaming, .. } => {
                if !streaming && said(text).trim().is_empty() {
                    continue;
                }
                (text_ver(text, *streaming), None, Kind::Reply)
            }
            ChatEvent::ToolUse { id, name, .. } => {
                let result = results.get(id.as_str()).copied();
                let error = result.is_some_and(|r| matches!(events[r], ChatEvent::ToolResult { is_error: true, .. }));
                (
                    u64::from(result.is_some()) | (u64::from(error) << 1),
                    result,
                    if name == OPEN_TOOL && !error {
                        Kind::File
                    } else if name == PLAN_TOOL {
                        Kind::Plan
                    } else if denied_words(e, result.map(|r| &events[r]), "").is_some() {
                        Kind::Denied
                    } else if !answers_of(e, result.map(|r| &events[r])).is_empty() {
                        Kind::Answers
                    } else {
                        Kind::Step
                    },
                )
            }
            ChatEvent::User {
                sending, already_read, ..
            } => (u64::from(*already_read) | ((*sending as u64) << 1), None, Kind::Plain),
            ChatEvent::Blocked { allowed, .. } => (u64::from(*allowed), None, Kind::Plain),
            // Each Keep or Undo decides a hunk or file and changes the card's height, and so does the line under it.
            ChatEvent::Review {
                id,
                files,
                result,
                undone_at,
                back,
                ..
            } => {
                let decided = files
                    .iter()
                    .map(|f| f.hunks.iter().filter(|h| h.state.is_some()).count() + usize::from(f.state.is_some()))
                    .sum::<usize>();
                let mut h = DefaultHasher::new();
                (decided, result.is_some(), undone_at, back, last == Some(id.as_str())).hash(&mut h);
                (h.finish(), None, Kind::Plain)
            }
            _ => (0, None, Kind::Plain),
        };
        let Some(key) = e.id() else { continue };
        out.push(Row {
            key: key.to_owned(),
            event: i,
            result,
            ver,
            kind,
            first: false,
            last: false,
            sending: e.sending(),
            newest: false,
            fold: None,
        });
    }
    out
}

// The rows for the held events, with the steps folded. `live` says the last turn still runs, so its text is all notes;
// `open` holds the keys of the open folds.
pub fn rows(events: &[ChatEvent], live: bool, open: &HashSet<String>) -> Vec<Row> {
    let mut out = folded(every(events), events, live, open);
    let on: Vec<bool> = out.iter().map(|r| r.kind.timeline()).collect();
    for (i, r) in out.iter_mut().enumerate() {
        if on[i] {
            r.first = i == 0 || !on[i - 1];
            r.last = !on.get(i + 1).copied().unwrap_or(false);
        }
        r.ver |= (r.kind as u64) << 60;
    }
    if let Some(r) = out.iter_mut().rfind(|r| r.kind == Kind::Reply) {
        r.newest = true;
    }
    out
}

// The list splices, applied in order, that turn `old` rows into `new`; None when the lists share no row and the list
// starts over. Rows that stay keep their place on screen.
pub fn plan(old: &[Row], new: &[Row]) -> Option<Vec<(Range<usize>, usize)>> {
    let at: HashMap<&str, usize> = new.iter().enumerate().map(|(i, r)| (r.key.as_str(), i)).collect();
    let mut kept: Vec<(usize, usize)> = Vec::new();
    for (i, r) in old.iter().enumerate() {
        if let Some(&j) = at.get(r.key.as_str())
            && kept.last().is_none_or(|k| j > k.1)
        {
            kept.push((i, j));
        }
    }
    if kept.is_empty() {
        return None;
    }
    let mut ops = Vec::new();
    // The first rows of both lists not gone through yet.
    let (mut from, mut to) = (0, 0);
    for (i, j) in kept.into_iter().chain([(old.len(), new.len())]) {
        if i > from || j > to {
            ops.push((to..to + (i - from), j - to));
        }
        if i < old.len() && old[i].ver != new[j].ver {
            ops.push((j..j + 1, 1));
        }
        (from, to) = (i + 1, j + 1);
    }
    Some(ops)
}

// What a connector's step did, in the server's words (`shared/chat/toolWords.ts`): "Read" and "your calendar". An older
// server sends only the tool's name, which then reads without its underscores.
fn connector(rest: &str, summary: &str) -> (String, String) {
    match summary.split_once(' ') {
        Some((verb, object)) if !summary.starts_with("mcp__") => (verb.to_owned(), object.to_owned()),
        _ => ("Used".into(), plain_tool(rest)),
    }
}

// "get issue in linear" of `linear__get_issue`.
pub fn plain_tool(rest: &str) -> String {
    let words = |s: &str| s.split('_').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    match rest.split_once("__") {
        Some((server, tool)) => format!("{} in {}", words(tool), words(server)),
        None => words(rest),
    }
}

// A path inside a chat's worktree, from the worktree's top: `.tries/<name>` beside the repo, or one of Paseo's.
fn in_worktree(p: &str) -> Option<&str> {
    let (rest, levels) = match p.split_once("/.tries/") {
        Some((_, r)) => (r, 1),
        None => (p.split_once("/.paseo/worktrees/")?.1, 2),
    };
    rest.splitn(levels + 1, '/').nth(levels).filter(|r| !r.is_empty())
}

// A tool step's muted tool name and the text after it.
pub fn step_label(name: &str, input: &serde_json::Value, summary: &str, cwd: &str) -> (String, String) {
    let s = |k: &str| input.get(k).and_then(|v| v.as_str()).unwrap_or_default();
    let rel = |p: &str| {
        let base = cwd.trim_end_matches('/');
        match p.strip_prefix(base).and_then(|r| r.strip_prefix('/')) {
            Some(r) if !base.is_empty() && !r.is_empty() => r.to_owned(),
            _ => in_worktree(p).unwrap_or(p).to_owned(),
        }
    };
    if let Some(rest) = name.strip_prefix("mcp__") {
        if name == OPEN_TOOL && !s("path").is_empty() {
            return ("Opened".into(), rel(s("path")));
        }
        return connector(rest, summary);
    }
    let object = match name {
        "Bash" => match s("description") {
            "" => command::command_label(s("command")),
            d => d.to_owned(),
        },
        "Read" | "Edit" | "MultiEdit" | "Write" => rel(s("file_path")),
        "NotebookEdit" => rel(s("notebook_path")),
        "Grep" => match s("path") {
            "" => format!("\"{}\" in the project", s("pattern")),
            p => format!("\"{}\" in {}", s("pattern"), rel(p)),
        },
        "Glob" => s("pattern").to_owned(),
        "WebFetch" => s("url")
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_end_matches('/')
            .to_owned(),
        "WebSearch" => format!("\"{}\"", s("query")),
        "Agent" | "Task" => s("description").to_owned(),
        "SendMessage" => match s("summary") {
            "" => s("to").to_owned(),
            x => x.to_owned(),
        },
        "TodoWrite" => "the to-do list".into(),
        "Skill" => format!("the {} skill", s("skill")),
        "ToolSearch" => format!("tools for \"{}\"", s("query")),
        _ => summary.to_owned(),
    };
    if name.contains('_') {
        return ("Used".into(), plain_tool(name));
    }
    (name.to_owned(), object)
}

// What you wrote when you denied a step.
pub fn reason(text: &str) -> Option<&str> {
    let said = text.trim().strip_prefix("The user declined this and wrote:")?.trim();
    (!said.is_empty()).then_some(said)
}

// The line of a proposed plan, in the phone's words (`planStep`).
#[derive(Debug)]
pub struct PlanStep<'a> {
    pub verb: &'static str,
    pub object: String,
    // Once it is answered.
    pub note: Option<&'static str>,
    pub reason: Option<&'a str>,
}

// `result` says whether it was refused, and with what text.
pub fn plan_step<'a>(plan: &str, result: Option<(bool, &'a str)>) -> PlanStep<'a> {
    let title = plan
        .lines()
        .map(|l| {
            l.trim_start()
                .trim_start_matches('#')
                .replace("**", "")
                .trim()
                .to_owned()
        })
        .find(|l| !l.is_empty());
    let (verb, object) = match title {
        Some(title) => ("Proposed plan", format!("\u{201c}{title}\u{201d}")),
        None => ("Proposed", "a plan".into()),
    };
    PlanStep {
        verb,
        object,
        note: result.map(|(refused, _)| if refused { "Not approved" } else { "Approved" }),
        reason: result.filter(|r| r.0).and_then(|r| reason(r.1)),
    }
}

// "1 line", "12 lines" for a tool result's text; empty when it has none.
pub fn line_count(text: &str) -> String {
    let t = text.trim_end();
    match t.lines().count() {
        0 => String::new(),
        1 => "1 line".into(),
        n => format!("{n} lines"),
    }
}
