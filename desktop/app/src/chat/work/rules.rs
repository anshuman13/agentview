// All work of a chat: its order, its search and its times. The phone's `WorkGroup.kt` runs the same cases
// (`shared/fixtures/all-work.json`).
use std::cmp::Reverse;

use serde_json::{Value, json};

use crate::chat::running::rules::{sessions, time};
use crate::protocol::{ChatEvent, WorkRow, WorkState};
use crate::store::Chats;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Group {
    Needs,
    Working,
    Failed,
    Done,
}

pub fn group(r: &WorkRow) -> Group {
    match r.state {
        WorkState::Needs => Group::Needs,
        WorkState::Running => Group::Working,
        WorkState::Failed => Group::Failed,
        WorkState::Stopped | WorkState::Done => Group::Done,
    }
}

pub fn live(r: &WorkRow) -> bool {
    group(r) <= Group::Working
}

// What still goes on stands in the order it started, the rest newest first.
pub fn picked<'a>(rows: &'a [WorkRow], query: &str, failed: bool) -> Vec<&'a WorkRow> {
    let words = query.trim().to_lowercase();
    let fits = |r: &&WorkRow| {
        (!failed || r.state == WorkState::Failed) && (words.is_empty() || r.title.to_lowercase().contains(&words))
    };
    let mut out: Vec<&WorkRow> = rows.iter().filter(fits).collect();
    out.sort_by_key(|r| {
        let newest = Reverse(r.ended_at.unwrap_or(r.started_at));
        if live(r) {
            (group(r), r.started_at, Reverse(0))
        } else {
            (group(r), 0, newest)
        }
    });
    out
}

// "2m" while it runs, then with the seconds: "1m 29s".
pub fn row_time(r: &WorkRow, now: i64) -> String {
    if live(r) {
        return time(now - r.started_at);
    }
    let Some(end) = r.ended_at else { return String::new() };
    let ms = end - r.started_at;
    let s = (ms.max(0) + 500) / 1000;
    match s % 60 {
        rest if rest > 0 && (60..3600).contains(&s) => format!("{}m {rest}s", s / 60),
        _ => time(ms),
    }
}

// Over what is on a row's page.
pub fn row_says(r: &WorkRow, now: i64) -> String {
    let (word, link) = match r.state {
        WorkState::Needs => return "Needs you".to_owned(),
        WorkState::Running => ("Working", "for"),
        WorkState::Failed => ("Failed", "after"),
        WorkState::Stopped => ("Stopped", "after"),
        WorkState::Done => ("Done", "in"),
    };
    match row_time(r, now) {
        time if time.is_empty() => word.to_owned(),
        time => format!("{word} {link} {time}"),
    }
}

// The most pieces that are named. One more than these is named too.
const NAMED: usize = 5;

// What Stop all asks, with the pieces that would stop.
pub fn stop_text(titles: &[&str]) -> String {
    let mut names: Vec<String> = titles.iter().map(|t| (*t).to_owned()).collect();
    if names.len() > NAMED + 1 {
        let more = names.split_off(NAMED).len();
        names.push(format!("{more} more"));
    }
    let last = names.pop().unwrap_or_default();
    format!("{} and {last} stop. What is done so far stays.", names.join(", "))
}

// What the rows depend on: they are read again when a piece begins, ends or asks.
pub fn key(chats: &Chats) -> Value {
    let mine = sessions(chats);
    let mut steps = 0;
    let mut agents = Vec::new();
    for e in &chats.events {
        match e {
            ChatEvent::ToolUse { name, parent: None, .. } if name == "Bash" => steps += 1,
            ChatEvent::ToolResult { parent: None, .. } => steps += 1,
            ChatEvent::Agent(a) => agents.push(&a.status),
            _ => {}
        }
    }
    let shells = chats.session.rest.get("shells").and_then(Value::as_array);
    let shells = shells.into_iter().flatten();
    let children = chats.live.iter().filter(|c| {
        let side = c.rest.get("sideOf").and_then(Value::as_str);
        side.or(c.spawned_by.as_deref()).is_some_and(|s| mine.contains(&s))
    });
    let run = |c: &crate::protocol::LiveChat| c.rest.get("run").and_then(|r| r.get("state")).cloned();
    json!([
        chats.session.session_id,
        chats.session.running,
        steps,
        agents,
        shells
            .map(|s| json!([s["toolUseId"], s["endedAt"]]))
            .collect::<Vec<_>>(),
        children
            .map(|c| json!([c.id, c.title, c.running, c.pending, c.failed, run(c)]))
            .collect::<Vec<_>>(),
    ])
}
