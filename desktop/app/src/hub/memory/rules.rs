// The Memory page's own rules: how many memories new chats get, what a memory saved from your words can take back, and
// what a chat learned in its newest turn.
use hubstore::sync::{Row, num, text};
use serde_json::json;

use crate::hub::rows::{deleted, live};
use crate::hub::undo::Change;
use crate::hub::wiki::claims::{DAY, chat_of, link, state};
use crate::hub::wiki::rules::{page_of, sources_of};

// `PREFERENCE_CHARS` in shared/workspace/preferences.ts.
const PREFERENCE_CHARS: usize = 6000;
// How long a memory saved from your words shows Undo: kept longer it counts as approved.
const UNDO_FOR: i64 = 14 * DAY;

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

pub fn can_undo(f: &Row, now: i64) -> bool {
    is_said(f) && matches!(state(f), None | Some("live")) && now - num(f, "at") < UNDO_FOR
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
