// Row helpers every hub page uses: keys, shown titles, and which rows count as live.
use std::collections::HashSet;

use hubstore::sync::{AUTO_DONE, Row, WAS_UNASSIGNED, num, parse_times, text, wrote};

use crate::held::ELSEWHERE;
use crate::time::{at_time, stamp};

pub fn key(r: &Row) -> String {
    format!("{}:{}", text(r, "profile"), text(r, "id"))
}

pub fn shown_title(r: &Row) -> String {
    let title = text(r, "title").trim();
    if !title.is_empty() {
        return title.to_string();
    }
    text(r, "text")
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string()
}

pub fn meeting_title(m: &Row) -> String {
    Some(text(m, "title").trim())
        .filter(|t| !t.is_empty())
        .unwrap_or("Untitled")
        .to_string()
}

// The title of the meeting with this key.
pub fn title_of(meetings: &[Row], key: &str) -> Option<String> {
    let (profile, id) = key.split_once(':')?;
    let m = meetings
        .iter()
        .find(|m| text(m, "id") == id && text(m, "profile") == profile && !deleted(m))?;
    Some(meeting_title(m))
}

pub fn deleted(r: &Row) -> bool {
    num(r, "deleted") != 0
}

pub fn live(rows: &[Row]) -> impl Iterator<Item = &Row> {
    rows.iter()
        .filter(|r| !deleted(r) && matches!(r.get("state").and_then(|v| v.as_str()), None | Some("live")))
}

pub fn is_block(id: &str) -> bool {
    id.starts_with("block:")
}

// The person a task from Slack or mail is about.
pub fn person(r: &Row) -> &str {
    text(r, "people").split(" · ").next().unwrap_or_default().trim()
}

// The same by the first name, when Slack gives the whole one.
pub fn who(r: &Row) -> &str {
    let name = person(r);
    if text(r, "source") == "slack" {
        name.split(' ').next().unwrap_or(name)
    } else {
        name
    }
}

// A person asked for it in Slack or mail.
pub fn asked(r: &Row) -> bool {
    matches!(text(r, "source"), "slack" | "gmail" | "mail")
        && !text(r, "id").starts_with("said:")
        && !person(r).is_empty()
}

// Where and when the text in a field was written: "On the phone, 09:38".
pub fn written(r: &Row, field: &str, now: i64) -> String {
    let (app, at) = wrote(r, field);
    let place = match app.as_deref() {
        Some("phone") => "On the phone",
        Some("mac") => "On a Mac",
        Some("chat") => "In a chat",
        _ => ELSEWHERE,
    };
    if at == 0 {
        return place.into();
    }
    format!("{place}, {}", stamp(at, now))
}

pub fn status_time(r: &Row) -> i64 {
    parse_times(r.get("field_times"))
        .get("status")
        .copied()
        .unwrap_or_else(|| num(r, "updated_at"))
}

fn has_tag(r: &Row, tag: &str) -> bool {
    text(r, "tags").split(' ').any(|t| t == tag)
}

// After this many moves the hub leaves a task alone (`shared/tasks/rules.ts`).
const STALE_ROLLS: i64 = 3;

pub fn slid(r: &Row) -> bool {
    num(r, "rolls") >= STALE_ROLLS
}

// Done, an ask Mordin closed before it was confirmed, or one you dropped after it kept sliding. A meeting's task nobody
// took is not.
pub fn finished(r: &Row) -> bool {
    match text(r, "status") {
        "done" => true,
        "dismissed" => slid(r) || (has_tag(r, AUTO_DONE) && !has_tag(r, WAS_UNASSIGNED)),
        _ => false,
    }
}

fn words(t: &str) -> HashSet<String> {
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

// One event on both calendars, or a copy with another id and a reworded title. The phone has the same in SameEvent.kt.
pub fn same_event(a: &Row, b: &Row) -> bool {
    if text(a, "id") == text(b, "id") {
        return true;
    }
    let s = at_time(a.get("starts_at"));
    if s.is_none() || s != at_time(b.get("starts_at")) || at_time(a.get("ends_at")) != at_time(b.get("ends_at")) {
        return false;
    }
    let (x, y) = (words(text(a, "title")), words(text(b, "title")));
    let shared = x.intersection(&y).count();
    shared > 0 && shared as f64 >= 0.6 * x.len().min(y.len()) as f64
}

#[cfg(test)]
mod tests {
    use hubstore::sync::{PulledChange, merge_incoming};
    use serde_json::{Value, json};

    use super::*;

    #[test]
    fn a_text_says_where_and_when_it_was_written() {
        let all: Value = serde_json::from_str(include_str!("../../../../shared/fixtures/two-texts.json")).unwrap();
        let time = |v: &Value| crate::time::parse(v.as_str().unwrap()).unwrap();
        let from = &all["from"];
        for c in from["cases"].as_array().unwrap() {
            let at = time(&c["at"]);
            let mut times = json!({ "text": at });
            if let Some(app) = c["app"].as_str() {
                times[format!("text@{app}")] = json!(if c["old"] == true { at - 1 } else { at });
            }
            // As it comes from the hub, over an older text of this Mac.
            let change = |text: &str, times: Value| {
                PulledChange::parse(&json!({
                    "table": "items", "id": "a", "profile": "work", "version": 1, "updated_at": at,
                    "fields": { "text": text }, "field_times": times,
                }))
                .unwrap()
            };
            let mine = merge_incoming(None, &change("mine", json!({ "text": 5, "text@chat": 5 })));
            let row = merge_incoming(Some(&mine), &change("theirs", times));
            assert_eq!(written(&row, "text", time(&from["now"])), c["mac"], "{}", c["name"]);
        }
    }
}
