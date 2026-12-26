// The morning brief's rules, and which times are only a day; `tests.rs` runs their `shared/fixtures` lists.
use serde::{Deserialize, Serialize};

use crate::format::plural;
use crate::hub::plan::minutes_text;
use crate::time::{MORNING, day_start, hour_minute};

// A task's time is set unless it sits on the default 09:00 slot.
pub fn has_time(at: Option<i64>) -> bool {
    at.is_some_and(|t| hour_minute(t) != (MORNING, 0))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MorningRow {
    pub section: String,
    pub title: String,
    pub meta: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meeting: Option<String>,
}

const MORNING_LABELS: [(&str, &str); 10] = [
    ("note", "Note"),
    ("meetings", "Meetings"),
    ("plan", "Time"),
    ("tasks", "Tasks"),
    ("waiting", "Waiting"),
    ("asks", "Slack asks"),
    ("said", "You said"),
    ("left", "From last workday"),
    ("closed", "Closed by Mordin"),
    ("maybe", "Maybe done"),
];
// Sections listed one task per row, so each opens its task; `morning_lines` leaves them out.
pub const TASK_SECTIONS: [&str; 2] = ["closed", "maybe"];

pub fn label(section: &str) -> &'static str {
    MORNING_LABELS.iter().find(|l| l.0 == section).map_or("", |l| l.1)
}

fn one(r: &MorningRow) -> String {
    if r.meta.is_empty() {
        r.title.clone()
    } else {
        format!("{} ({})", r.title, r.meta)
    }
}

pub fn task_rows<'a>(rows: &'a [MorningRow], section: &str) -> Vec<&'a MorningRow> {
    rows.iter()
        .filter(|r| r.section == section && r.item.as_deref().is_some_and(|i| !i.is_empty()))
        .collect()
}

// One "Topic: status" line per section: plan and note list every row, others the first and how many more.
pub fn morning_lines(rows: &[MorningRow]) -> Vec<(&'static str, String)> {
    MORNING_LABELS
        .iter()
        .filter(|(s, _)| !TASK_SECTIONS.contains(s))
        .filter_map(|&(section, label)| {
            let of: Vec<&MorningRow> = rows.iter().filter(|r| r.section == section).collect();
            let first = of.first()?;
            let text = if section == "plan" || section == "note" {
                of.iter().map(|r| one(r)).collect::<Vec<_>>().join(", ")
            } else if of.len() > 1 {
                format!("{} and {} more", one(first), of.len() - 1)
            } else {
                one(first)
            };
            Some((label, text))
        })
        .collect()
}

pub fn parse_morning_rows(json: &str) -> Vec<MorningRow> {
    let Ok(serde_json::Value::Array(list)) = serde_json::from_str(if json.is_empty() { "[]" } else { json }) else {
        return Vec::new();
    };
    let text = |v: Option<&serde_json::Value>| match v {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Null) | None => String::new(),
        Some(v) => v.to_string(),
    };
    list.iter()
        .filter_map(|r| {
            let title = r.get("title")?.as_str()?.to_string();
            let id = |k: &str| Some(text(r.get(k))).filter(|s| !s.is_empty());
            Some(MorningRow {
                section: text(r.get("section")),
                title,
                meta: text(r.get("meta")),
                item: id("item"),
                meeting: id("meeting"),
            })
        })
        .collect()
}

pub struct LiveItem<'a> {
    pub id: &'a str,
    pub status: &'a str,
    pub deleted: bool,
}

pub struct LiveMeeting<'a> {
    pub id: &'a str,
    pub starts_at: Option<i64>,
    pub ends_at: Option<i64>,
    pub deleted: bool,
}

const MIN_FREE: i64 = 15;

// "08:00-09:30" in minutes of the day.
fn minutes_span(text: &str) -> Option<(i64, i64)> {
    let at = |t: &str| {
        let (h, m) = t.split_once(':')?;
        Some(h.parse::<i64>().ok()? * 60 + m.parse::<i64>().ok()?)
    };
    let (a, b) = text.split_once('-')?;
    Some((at(a)?, at(b)?))
}

// The free time that is left at `minute` of the brief's day, None once it is over. A row without hours stays as it is.
fn free_left(r: &MorningRow, minute: i64) -> Option<MorningRow> {
    let Some(spans) = r.meta.split(", ").map(minutes_span).collect::<Option<Vec<_>>>() else {
        return Some(r.clone());
    };
    let left: Vec<(i64, i64)> = spans
        .into_iter()
        .map(|(a, b)| (a.max(minute), b))
        .filter(|(a, b)| b - a >= MIN_FREE)
        .collect();
    let clock = |m: i64| format!("{:02}:{:02}", m / 60, m % 60);
    let hours: Vec<String> = left
        .iter()
        .map(|(a, b)| format!("{}-{}", clock(*a), clock(*b)))
        .collect();
    (!left.is_empty()).then(|| MorningRow {
        title: format!("Free {}", minutes_text(left.iter().map(|(a, b)| b - a).sum())),
        meta: hours.join(", "),
        ..r.clone()
    })
}

// The minute of the brief's day it is now: all of it has passed on a later day.
fn minute_of(day: i64, now: i64) -> i64 {
    if day_start(now) > day_start(day) {
        return 24 * 60;
    }
    let (h, m) = hour_minute(now);
    i64::from(h) * 60 + i64::from(m)
}

// The brief of `day` as it stands now: ended meetings, free hours that passed and done, dismissed or deleted tasks drop
// out, and the headline counts what is left. Closed by Mordin lists done tasks on purpose, so it stays.
pub fn live_morning(
    rows: &[MorningRow],
    items: &[LiveItem],
    meetings: &[LiveMeeting],
    day: i64,
    now: i64,
) -> (String, Vec<MorningRow>) {
    let gone = |r: &MorningRow| {
        if let (true, Some(id)) = (r.section == "meetings", r.meeting.as_deref()) {
            return meetings
                .iter()
                .find(|m| m.id == id)
                .is_some_and(|m| m.deleted || m.ends_at.or(m.starts_at).is_some_and(|t| t <= now));
        }
        match r.item.as_deref() {
            Some(id) if r.section != "closed" => items
                .iter()
                .find(|i| i.id == id)
                .is_some_and(|i| i.deleted || i.status == "done" || i.status == "dismissed"),
            _ => false,
        }
    };
    let minute = minute_of(day, now);
    let left: Vec<MorningRow> = rows
        .iter()
        .filter(|r| !gone(r))
        .filter_map(|r| match r.section.as_str() {
            "plan" => free_left(r, minute),
            _ => Some(r.clone()),
        })
        .collect();
    let count = |s: &str| left.iter().filter(|r| r.section == s).count();
    let parts: Vec<String> = [(count("meetings"), "meeting", "left"), (count("tasks"), "task", "open")]
        .into_iter()
        .filter(|p| p.0 > 0)
        .map(|(n, w, end)| format!("{} {end}", plural(n, w)))
        .collect();
    let headline = if parts.is_empty() {
        "all clear".to_string()
    } else {
        parts.join(", ")
    };
    (format!("Now: {headline}"), left)
}
