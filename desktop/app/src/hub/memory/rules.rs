// The Memory page's own rules: which memories new chats get, which ones an answer had, and what a chat learned in its
// newest turn. The phone has the same rules, and shared/fixtures checks both.
use std::collections::HashMap;

use hubstore::sync::{Row, num, parse_times, text};
use serde::Deserialize;
use serde_json::{Value, json};

use super::ask::on_day;

use crate::hub::rows::{deleted, key, live};
use crate::hub::undo::Change;
use crate::hub::wiki::claims::{chat_of, key_words, link, state};
use crate::hub::wiki::rules::{contest_of, page_of, sources_of};

// `PREFERENCE_CHARS` in shared/workspace/preferences.ts.
const PREFERENCE_CHARS: usize = 6000;

// The memories new chats of the profile get, pinned first and then newest, and how many do not fit.
pub fn given<'a>(facts: &'a [Row], profile: &str) -> (Vec<&'a Row>, usize) {
    let mut all: Vec<&Row> = live(facts)
        .filter(|f| {
            text(f, "profile") == profile
                && page_of(f).is_none()
                && link(f, "superseded_by").is_none()
                && link(f, "contested").is_none()
                && f.get("text").is_some_and(|t| t.is_string())
        })
        .collect();
    all.sort_by_key(|f| (num(f, "pinned") == 0, -num(f, "at")));
    let (n, mut chars) = (all.len(), 0);
    all.retain(|f| {
        let line = text(f, "text").split_whitespace().collect::<Vec<_>>().join(" ");
        // The server counts as JavaScript does.
        let length = "- ".len() + line.encode_utf16().count();
        let fits = chars + length <= PREFERENCE_CHARS;
        chars += if fits { length } else { 0 };
        fits
    });
    let left = n - all.len();
    (all, left)
}

pub fn is_said(f: &Row) -> bool {
    text(f, "id").starts_with("said:")
}

// Undo of a memory saved at once is a rejection, so the learner does not save it again.
pub fn undone(f: &Row, now: i64) -> Change {
    let patch = json!({ "state": "rejected", "decided_at": now, "reject_reason": "Undone" });
    Change::new("facts", f, patch)
}

pub fn chat_title(f: &Row) -> Option<String> {
    sources_of(f)
        .into_iter()
        .find(|s| s.kind == "chat" && !s.label.trim().is_empty())
        .map(|s| s.label)
}

// `ToldAt` in shared/protocol.ts: the memories a chat was told, and since when.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ToldAt {
    at: i64,
    ids: Vec<String>,
}

// The `told` of a session.
pub fn told_log(told: Option<&Value>) -> Vec<ToldAt> {
    told.and_then(|v| Vec::deserialize(v).ok()).unwrap_or_default()
}

// The ids of the memories a chat knew at `at`.
pub fn told_at(log: &[ToldAt], at: i64) -> Option<&[String]> {
    let told = log.iter().rev().find(|t| t.at <= at)?;
    Some(&told.ids)
}

// The memories the chat knew when it answered at `at`. No agent says which of them it used, so the ones that share words
// with what was `said`, your message and the answer, come first.
pub fn remembered<'a>(log: &[ToldAt], facts: &'a [Row], at: i64, said: &str) -> Vec<&'a Row> {
    let ids = told_at(log, at).unwrap_or_default().iter();
    let mut out: Vec<&Row> = ids
        .filter_map(|id| facts.iter().find(|f| text(f, "id") == id))
        .filter(|f| !deleted(f) && state(f) != Some("rejected"))
        .collect();
    let said = key_words(said);
    out.sort_by_cached_key(|f| {
        let shared = key_words(text(f, "text")).intersection(&said).count();
        (std::cmp::Reverse(shared), num(f, "pinned") == 0, -num(f, "at"))
    });
    out
}

// Which chats are told a memory.
pub fn told_to(f: &Row, facts: &[Row]) -> String {
    let side = text(f, "profile");
    if let Some(c) = contest_of(f) {
        let why = if c.note.is_empty() {
            String::new()
        } else {
            format!(": {}", c.note)
        };
        return format!("No new chat. It is contested by {}{why}", c.by);
    }
    if given(facts, side).0.iter().any(|g| key(g) == key(f)) {
        format!("Every new {side} chat")
    } else {
        "No new chat. There is only room for the pinned and newest ones.".into()
    }
}

pub fn retired_line(f: &Row, now: i64) -> String {
    match parse_times(f.get("field_times")).get("state") {
        Some(at) if *at > 0 => format!("Retired {}", on_day(*at, now)),
        _ => "Retired".into(),
    }
}

// The rows that say whether they are work or personal: those with the same words on the other side.
pub fn twins(rows: &[Row]) -> Vec<String> {
    let words = |f: &Row| text(f, "text").trim().to_lowercase();
    let mut sides: HashMap<String, Vec<&str>> = HashMap::new();
    for f in rows {
        sides.entry(words(f)).or_default().push(text(f, "profile"));
    }
    rows.iter()
        .filter(|f| sides[&words(f)].iter().any(|p| *p != text(f, "profile")))
        .map(key)
        .collect()
}

pub struct Learned {
    pub fact: Row,
    // It waits for your OK, else it is saved already.
    pub asks: bool,
}

impl Learned {
    pub fn head(&self) -> &'static str {
        if self.asks {
            "May every new chat remember this?"
        } else if link(&self.fact, "replaces").is_some() {
            "Remembered. It replaces an older one."
        } else {
            "Remembered."
        }
    }
}

// What the chat with this session id learned since `turn`, when your message that began its newest turn was sent:
// memories saved from your words, and those that wait for your OK. Nothing while a turn runs.
pub fn learned(facts: &[Row], chat: &str, turn: i64, running: bool) -> Vec<Learned> {
    if running || chat.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<Learned> = facts
        .iter()
        .filter(|f| {
            !deleted(f)
                && page_of(f).is_none()
                && link(f, "superseded_by").is_none()
                && num(f, "at") > turn
                && chat_of(f) == Some(chat)
        })
        .filter_map(|f| {
            let asks = match state(f) {
                Some("proposed") => true,
                None | Some("live") if is_said(f) => false,
                _ => return None,
            };
            Some(Learned { fact: f.clone(), asks })
        })
        .collect();
    out.sort_by_key(|l| num(&l.fact, "at"));
    out
}
