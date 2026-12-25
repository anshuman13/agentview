// Row helpers every hub page uses: keys, shown titles, and which rows count as live.
use std::collections::HashSet;

use hubstore::sync::{AUTO_DONE, Row, WAS_UNASSIGNED, num, parse_times, text};

use crate::time::at_time;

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

pub fn status_time(r: &Row) -> i64 {
    parse_times(r.get("field_times"))
        .get("status")
        .copied()
        .unwrap_or_else(|| num(r, "updated_at"))
}

fn has_tag(r: &Row, tag: &str) -> bool {
    text(r, "tags").split(' ').any(|t| t == tag)
}

// Done, or an ask Mordin closed before it was confirmed. A meeting's task nobody took is not.
pub fn finished(r: &Row) -> bool {
    match text(r, "status") {
        "done" => true,
        "dismissed" => has_tag(r, AUTO_DONE) && !has_tag(r, WAS_UNASSIGNED),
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

// `shared/tasks/sameEvent.ts`: one event on both calendars, or a copy with another id and a reworded title.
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
