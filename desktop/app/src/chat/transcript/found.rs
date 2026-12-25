// A chat opened from a search shows the line that was found: older messages load until it is there, it comes into view and
// stands out for a moment.
use std::ops::Range;
use std::time::Duration;

use gpui_kit::{App, Context, Task};

use super::place::row_of;
use crate::chat::Transcript;
use crate::chat::transcript::rows::said;
use crate::protocol::ChatEvent;
use crate::sidebar::{marks, words};
use crate::store::Sought;

const STANDS_OUT: Duration = Duration::from_secs(3);

// The row with the line, for as long as it stands out.
pub struct Lit {
    key: String,
    // None while the bar of Find stands at it.
    _ends: Option<Task<()>>,
}

// The ids, oldest first, of the prompts and top-level replies that hold every word of the query, ignoring case.
pub fn find_in_chat(events: &[ChatEvent], query: &str) -> Vec<String> {
    if query.trim().chars().count() < 2 {
        return Vec::new();
    }
    let query = query.to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    events
        .iter()
        .filter_map(|e| {
            let (id, text) = match e {
                ChatEvent::User {
                    id,
                    text,
                    queued: false,
                    ..
                } => (id, text.to_lowercase()),
                ChatEvent::Assistant {
                    id, text, parent: None, ..
                } => (id, said(text).to_lowercase()),
                _ => return None,
            };
            words.iter().all(|w| text.contains(w)).then(|| id.clone())
        })
        .collect()
}

// The index in `hits` of the one nearest `at`, the earliest on a tie, and the last one without a time.
fn nearest_in_time(events: &[ChatEvent], hits: &[String], at: Option<i64>) -> usize {
    let last = hits.len().saturating_sub(1);
    let Some(at) = at else { return last };
    let time = |id: &String| events.iter().find(|e| e.id() == Some(id)).map(ChatEvent::at);
    let known = hits
        .iter()
        .enumerate()
        .filter_map(|(i, id)| Some((i, time(id).filter(|t| *t != 0)?)));
    known.min_by_key(|(_, t)| (t - at).abs()).map_or(last, |(i, _)| i)
}

// The last message of the turn that holds `at`.
fn turn_end(events: &[ChatEvent], at: i64) -> Option<String> {
    let mut turns: Vec<(i64, &String)> = Vec::new();
    for e in events {
        match e {
            ChatEvent::User { id, at, .. } => turns.push((*at, id)),
            ChatEvent::Assistant { id, parent: None, .. } => {
                if let Some(turn) = turns.last_mut() {
                    turn.1 = id;
                }
            }
            _ => {}
        }
    }
    let held = turns.iter().rfind(|(from, _)| *from <= at).or(turns.first());
    held.map(|(_, id)| (*id).clone())
}

// The message a search found: the nearest in time with every word, else where the turn of that time ends.
pub fn found_message(events: &[ChatEvent], query: &str, at: Option<i64>) -> Option<String> {
    let mut hits = find_in_chat(events, query);
    if hits.is_empty() {
        return turn_end(events, at?);
    }
    let ix = nearest_in_time(events, &hits, at);
    Some(hits.swap_remove(ix))
}

// The line of `text` with the first word of the search, in bytes and without the space around it.
pub fn found_line(text: &str, query: &str) -> Option<Range<usize>> {
    let hit = marks(text, words(query).get(..1)?).into_iter().next()?;
    let start = text[..hit.start].rfind('\n').map_or(0, |i| i + 1);
    let end = text[hit.end..].find('\n').map_or(text.len(), |i| hit.end + i);
    let line = &text[start..end];
    let from = start + line.len() - line.trim_start().len();
    Some(from..from + line.trim().len())
}

// The first word of the search in `text`.
pub fn found_word(text: &str, query: &str) -> Option<Range<usize>> {
    marks(text, words(query).get(..1)?).into_iter().next()
}

impl Transcript {
    pub(in crate::chat) fn load_older(&self, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| {
            // At its end the list would drop the pages again.
            s.chats.at_latest = false;
            s.load_earlier(cx);
        });
    }

    // Opens the closed fold a message is in.
    pub(in crate::chat) fn unfold(&mut self, id: &str, cx: &mut Context<Self>) {
        let holds = |r: &&crate::chat::Row| {
            r.fold
                .as_ref()
                .is_some_and(|f| !f.open && f.hidden.iter().any(|h| h == id))
        };
        if let Some(key) = self.rows.iter().find(holds).map(|r| r.key.clone()) {
            self.toggle_fold(&key, cx);
        }
    }

    // Takes up what a search asked for, once its chat is on screen.
    pub(crate) fn find_line(&mut self, cx: &mut Context<Self>) {
        if let Some(sought) = self.store.update(cx, |s, _| s.sought.take()) {
            self.seek = None;
            self.lit = None;
            self.sought = Some(sought);
        }
        let Some(sought) = &self.sought else { return };
        let store = self.store.read(cx);
        let chats = &store.chats;
        if chats.session.session_id.as_deref() != Some(sought.session.as_str()) {
            self.sought = None;
            let why = "The found line is from before a /clear in this chat. Open the chat on the phone to read it.";
            self.store.update(cx, |s, cx| s.say_failed(why, cx));
            return;
        }
        let first = chats.events.first().map(ChatEvent::at);
        let older = match sought.at {
            Some(at) => first.is_none_or(|first| first > at),
            None => find_in_chat(&chats.events, &sought.query).is_empty(),
        };
        if older && chats.earlier > 0 && store.unpaged().is_none() {
            if !store.paging {
                self.load_older(cx);
            }
            return;
        }
        let found = found_message(&chats.events, &sought.query, sought.at);
        if let (Some(id), Some(sought)) = (found, self.sought.take()) {
            self.show_line(&id, sought.query, cx);
        }
    }

    fn show_line(&mut self, id: &str, query: String, cx: &mut Context<Self>) {
        self.unfold(id, cx);
        let Some(ix) = row_of(&self.rows, id) else { return };
        self.resized = true;
        self.scroller.update(cx, |s, cx| s.scroll_to_item(ix, cx));
        let key = self.rows[ix].key.clone();
        self.light(ix, Some((query, found_line)), cx);
        let ends = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(STANDS_OUT).await;
            let _ = this.update(cx, |t, cx| {
                t.unlight(cx);
            });
        });
        self.lit = Some(Lit { key, _ends: Some(ends) });
    }

    // Marks the word at a hit of Find until the next one.
    pub(in crate::chat) fn light_word(&mut self, ix: usize, query: String, cx: &mut Context<Self>) {
        let key = self.rows[ix].key.clone();
        self.light(ix, Some((query, found_word)), cx);
        self.lit = Some(Lit { key, _ends: None });
    }

    pub(in crate::chat) fn unlight(&mut self, cx: &mut Context<Self>) {
        let row = self
            .lit
            .take()
            .and_then(|l| self.rows.iter().position(|r| r.key == l.key));
        if let Some(ix) = row {
            self.light(ix, None, cx);
        }
    }

    fn light(&mut self, ix: usize, query: Option<Mark>, cx: &mut Context<Self>) {
        if let Some(view) = self.row_view(ix, cx) {
            view.update(cx, |r, cx| r.light(query, cx));
        }
    }

    pub fn lit_state(&self, cx: &App) -> Option<String> {
        let row = self.views.get(&self.lit.as_ref()?.key)?;
        row.view.read(cx).lit_line(cx)
    }
}

// The words of a search, and what of a text they mark.
pub type Mark = (String, fn(&str, &str) -> Option<Range<usize>>);

// What a found line in a prompt draws once: it asks the list around it to show it.
pub type Reveal = std::rc::Rc<std::cell::Cell<bool>>;

pub fn sought(session: &str, query: &str, at: &str) -> Sought {
    Sought {
        session: session.to_owned(),
        query: query.to_owned(),
        at: crate::time::parse(at),
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use serde_json::Value;

    use super::*;

    fn cases(name: &str) -> Value {
        let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn events(case: &Value) -> Vec<ChatEvent> {
        serde_json::from_value(case["events"].clone()).unwrap()
    }

    #[test]
    fn finds_as_the_shared_fixture_says() {
        let cases = cases("chat-find");
        for c in cases.as_array().unwrap().iter().filter(|c| c["at"].is_null()) {
            let got = find_in_chat(&events(c), c["query"].as_str().unwrap());
            assert_eq!(serde_json::json!(got), c["expected"], "{}", c["name"]);
        }
        assert!(find_in_chat(&events(&cases[0]), " d ").is_empty());
    }

    #[test]
    fn finds_the_message_as_the_phone_does() {
        for c in cases("chat-find").as_array().unwrap() {
            let query = c["query"].as_str().unwrap();
            let want = c["expected"].as_array().unwrap().last().and_then(Value::as_str);
            let got = found_message(&events(c), query, c["at"].as_i64());
            assert_eq!(got.as_deref(), want, "{}", c["name"]);
        }
        for c in cases("find-start").as_array().unwrap() {
            let hits: Vec<String> = serde_json::from_value(c["hits"].clone()).unwrap();
            let got = nearest_in_time(&events(c), &hits, c["at"].as_i64());
            assert_eq!(got as u64, c["expected"].as_u64().unwrap(), "{}", c["name"]);
        }
    }

    #[test]
    fn the_found_line_has_the_first_word() {
        for c in cases("found-line")["line"].as_array().unwrap() {
            let text = c["text"].as_str().unwrap();
            let got = found_line(text, c["query"].as_str().unwrap()).map(|r| &text[r]);
            assert_eq!(got, c["expected"].as_str(), "{}", c["name"]);
        }
    }
}
