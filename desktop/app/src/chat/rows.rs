use std::collections::HashMap;
use std::ops::Range;

use crate::protocol::ChatEvent;

// How a row reads: a tool step or Claude's text between steps sits on the turn's timeline, the turn's last text is
// the reply, the rest stand alone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Kind {
    #[default]
    Plain,
    Step,
    Note,
    Reply,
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
    // A prompt still on its way. These come last, and events may come in before them.
    pub sending: bool,
}

impl Kind {
    pub fn timeline(self) -> bool {
        matches!(self, Kind::Step | Kind::Note)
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
        (self.ver, self.result.is_some(), self.first, self.last)
            == (other.ver, other.result.is_some(), other.first, other.last)
    }
}

fn text_ver(text: &str, streaming: bool) -> u64 {
    ((text.len() as u64) << 1) | u64::from(streaming)
}

// Tools the web leaves off the timeline.
fn hidden_tool(name: &str) -> bool {
    name.ends_with("__set_status")
}

// The rows for the held events: subagent events, tool results, thinking, status lines and agent progress stay out (a result
// joins its call's row). `live` says the last turn still runs, so its text is all notes.
pub fn rows(events: &[ChatEvent], live: bool) -> Vec<Row> {
    let mut results = HashMap::new();
    for (i, e) in events.iter().enumerate() {
        if let ChatEvent::ToolResult { tool_use_id, .. } = e {
            results.insert(tool_use_id.as_str(), i);
        }
    }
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
            ChatEvent::Result { is_error: false, .. } => continue,
            ChatEvent::ToolUse { name, .. } if hidden_tool(name) => continue,
            ChatEvent::Assistant { text, streaming, .. } => {
                if text.trim().is_empty() && !streaming {
                    continue;
                }
                (text_ver(text, *streaming), None, Kind::Reply)
            }
            ChatEvent::ToolUse { id, .. } => {
                let result = results.get(id.as_str()).copied();
                let error = result.is_some_and(|r| matches!(events[r], ChatEvent::ToolResult { is_error: true, .. }));
                (
                    u64::from(result.is_some()) | (u64::from(error) << 1),
                    result,
                    Kind::Step,
                )
            }
            ChatEvent::User { queued, sending, .. } => {
                (u64::from(*queued) | ((*sending as u64) << 1), None, Kind::Plain)
            }
            ChatEvent::Blocked { allowed, .. } => (u64::from(*allowed), None, Kind::Plain),
            // Each Keep or Undo decides a hunk or file and changes the card's height.
            ChatEvent::Review { files, result, .. } => {
                let decided = files
                    .iter()
                    .map(|f| f.hunks.iter().filter(|h| h.state.is_some()).count() + usize::from(f.state.is_some()))
                    .sum::<usize>();
                (((decided as u64) << 1) | u64::from(result.is_some()), None, Kind::Plain)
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
        });
    }
    // Text with a step after it in its turn, or anywhere in a running last turn, is a note.
    let mut step_after = live;
    for r in out.iter_mut().rev() {
        match (r.kind, &events[r.event]) {
            (_, e @ ChatEvent::User { .. }) if !e.sending() => step_after = false,
            (Kind::Step, _) => step_after = true,
            (Kind::Reply, _) if step_after => r.kind = Kind::Note,
            _ => {}
        }
    }
    let on: Vec<bool> = out.iter().map(|r| r.kind.timeline()).collect();
    for (i, r) in out.iter_mut().enumerate() {
        if on[i] {
            r.first = i == 0 || !on[i - 1];
            r.last = !on.get(i + 1).copied().unwrap_or(false);
        }
        r.ver |= (r.kind as u64) << 60;
    }
    out
}

// The list splices, applied in order, that turn `old` rows into `new`; None when the lists share no run of rows
// and the list starts over.
pub fn plan(old: &[Row], new: &[Row]) -> Option<Vec<(Range<usize>, usize)>> {
    let (first_old, first_new) = (old.first()?, new.first()?);
    let (a, b) = match old.iter().position(|r| r.key == first_new.key) {
        Some(a) => (a, 0),
        None => (0, new.iter().position(|r| r.key == first_old.key)?),
    };
    let settled = old.iter().rposition(|r| !r.sending).map_or(0, |i| i + 1);
    let overlap = settled.saturating_sub(a).min(new.len() - b);
    if (0..overlap).any(|i| old[a + i].key != new[b + i].key) {
        return None;
    }
    let mut ops = Vec::new();
    if a > 0 {
        ops.push((0..a, 0));
    }
    if b > 0 {
        ops.push((0..0, b));
    }
    for i in 0..overlap {
        if old[a + i].ver != new[b + i].ver {
            ops.push((b + i..b + i + 1, 1));
        }
    }
    let (held, kept) = (b + old.len() - a, b + overlap);
    if held > kept {
        ops.push((kept..held, 0));
    }
    if new.len() > kept {
        ops.push((kept..kept, new.len() - kept));
    }
    Some(ops)
}

// A tool step's muted tool name and the text after it, as web's `stepText` and `stepLabel` word them.
pub fn step_label(name: &str, input: &serde_json::Value, summary: &str, cwd: &str) -> (String, String) {
    let s = |k: &str| input.get(k).and_then(|v| v.as_str()).unwrap_or_default();
    let rel = |p: &str| {
        let base = cwd.trim_end_matches('/');
        match p.strip_prefix(base).and_then(|r| r.strip_prefix('/')) {
            Some(r) if !base.is_empty() && !r.is_empty() => r.to_owned(),
            _ => p.to_owned(),
        }
    };
    if let Some(rest) = name.strip_prefix("mcp__") {
        let tool = rest.split_once("__").map_or(rest, |(_, t)| t);
        return (tool.to_owned(), summary.to_owned());
    }
    let object = match name {
        "Bash" => match s("description") {
            "" => s("command").lines().next().unwrap_or_default().to_owned(),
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
    (name.to_owned(), object)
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
