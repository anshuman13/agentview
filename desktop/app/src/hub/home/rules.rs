// Home's Today list rules and the morning brief's; `tests.rs` runs their `shared/fixtures` lists.
use serde::{Deserialize, Serialize};

use crate::format::plural;
use crate::hub::plan::minutes_text;
use crate::time::{MORNING, day_start, hour_minute};

pub struct PlainRow {
    pub key: String,
    pub at: Option<i64>,
    pub ends_at: Option<i64>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum TodayEntry {
    Late { key: String },
    Meeting { key: String },
    Task { key: String },
    Fold { keys: Vec<String> },
    Brief,
    More { count: usize },
    Undated { count: usize },
}

pub const TODAY_SHOWN: usize = 7;
pub const OVERDUE_FOLD: usize = 3;

// A task's time is set unless it sits on the default 09:00 slot.
pub fn has_time(at: Option<i64>) -> bool {
    at.is_some_and(|t| hour_minute(t) != (MORNING, 0))
}

fn open(r: &PlainRow) -> bool {
    r.status.as_deref().unwrap_or("open") == "open"
}

// `pick` is the (meeting, task) shown as up next elsewhere and left out here.
pub fn today_rows(
    overdue: &[PlainRow],
    meetings: &[PlainRow],
    tasks: &[PlainRow],
    pick: (Option<&str>, Option<&str>),
    now: i64,
    brief: bool,
) -> Vec<TodayEntry> {
    let late: Vec<&PlainRow> = overdue.iter().filter(|r| open(r)).collect();
    let mut rows = Vec::new();
    if brief {
        rows.push(TodayEntry::Brief);
    }
    if late.len() >= OVERDUE_FOLD {
        rows.push(TodayEntry::Fold {
            keys: late.iter().map(|r| r.key.clone()).collect(),
        });
    } else {
        rows.extend(late.iter().map(|r| TodayEntry::Late { key: r.key.clone() }));
    }
    let not_pick = |t: &&PlainRow| Some(t.key.as_str()) != pick.1;
    let mut rest: Vec<(i64, TodayEntry)> = meetings
        .iter()
        .filter(|m| m.at.is_some() && Some(m.key.as_str()) != pick.0 && m.ends_at.or(m.at).unwrap_or(0) > now)
        .map(|m| (m.at.unwrap_or(0), TodayEntry::Meeting { key: m.key.clone() }))
        .chain(
            tasks
                .iter()
                .filter(|t| open(t) && has_time(t.at))
                .filter(not_pick)
                .map(|t| (t.at.unwrap_or(0), TodayEntry::Task { key: t.key.clone() })),
        )
        .collect();
    rest.sort_by_key(|r| r.0);
    rows.extend(rest.into_iter().map(|r| r.1));
    rows.extend(
        tasks
            .iter()
            .filter(|t| open(t) && t.at.is_some() && !has_time(t.at))
            .filter(not_pick)
            .map(|t| TodayEntry::Task { key: t.key.clone() }),
    );
    let total = rows.len();
    let mut out: Vec<TodayEntry> = rows.into_iter().take(TODAY_SHOWN).collect();
    if total > TODAY_SHOWN {
        out.push(TodayEntry::More {
            count: total - TODAY_SHOWN,
        });
    }
    let undated = tasks.iter().filter(|t| open(t) && t.at.is_none()).count();
    if undated > 0 {
        out.push(TodayEntry::Undated { count: undated });
    }
    out
}

// A meeting this close to its start is the one to be in.
pub const SOON: i64 = 10 * 60_000;

// The meeting for Next among those ahead or live, as (start, end) by start: the latest that runs or is about to, else
// the first to come. So a long one does not hide the Join of the next.
pub fn next_up(spans: &[(i64, i64)], now: i64) -> Option<usize> {
    let here = spans.iter().take_while(|s| s.0 <= now + SOON).map(|s| s.0).max();
    here.map_or_else(
        || (!spans.is_empty()).then_some(0),
        |start| spans.iter().position(|s| s.0 == start),
    )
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
