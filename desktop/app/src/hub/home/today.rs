// What Home shows now, from the hub rows: web's `split` and `useSplit` cut down to Today, the at-risk notes, and the
// morning briefs not opened yet.
use std::collections::{HashMap, HashSet};

use hubstore::sync::{Row, num, parse_times, text};

use super::rules::{
    LiveItem, LiveMeeting, PlainRow, TodayEntry, done_count, has_time, live_morning, parse_morning_rows, today_rows,
};
use crate::hub::plan::{PlanTask, Span, at_risk, minutes_text, plan_today, timed};
use crate::hub::time::{at_time, day_end, day_start, when};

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

fn deleted(r: &Row) -> bool {
    num(r, "deleted") != 0
}

fn live(rows: &[Row]) -> impl Iterator<Item = &Row> {
    rows.iter()
        .filter(|r| !deleted(r) && matches!(r.get("state").and_then(|v| v.as_str()), None | Some("live")))
}

fn is_block(id: &str) -> bool {
    id.starts_with("block:")
}

fn status_time(r: &Row) -> i64 {
    parse_times(r.get("field_times"))
        .get("status")
        .copied()
        .unwrap_or_else(|| num(r, "updated_at"))
}

fn words(t: &str) -> HashSet<String> {
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

// `shared/tasks/sameEvent.ts`: one event on both calendars, or a copy with another id and a reworded title.
fn same_event(a: &Row, b: &Row) -> bool {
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

pub struct Today {
    pub entries: Vec<TodayEntry>,
    pub tasks: HashMap<String, Row>,
    pub meetings: HashMap<String, Row>,
    // Open tasks due today or without a date, by due time.
    pub todo: Vec<Row>,
    pub meetings_today: Vec<Row>,
    pub risk: HashMap<String, String>,
    pub done_text: Option<String>,
    pub briefs: Vec<Row>,
    pub headline: String,
}

impl Today {
    pub fn empty(&self) -> bool {
        !self
            .entries
            .iter()
            .any(|e| !matches!(e, TodayEntry::More { .. } | TodayEntry::Undated { .. }))
    }
}

pub fn today(items: &[Row], meetings: &[Row], briefs: &[Row], seen: &[String], now: i64) -> Today {
    let (start, end) = (day_start(now), day_end(now));
    let mut open: Vec<(&Row, Option<i64>)> = Vec::new();
    let mut done = 0;
    for r in items.iter().filter(|r| !deleted(r)) {
        match text(r, "status") {
            "open" if text(r, "source") != "calendar" => open.push((r, at_time(r.get("at")))),
            "done" => done += usize::from(status_time(r) >= start),
            _ => {}
        }
    }
    open.sort_by_key(|(r, at)| (at.unwrap_or(0), num(r, "updated_at")));
    let overdue: Vec<Row> = open
        .iter()
        .filter(|(_, at)| at.is_some_and(|t| t < start))
        .map(|(r, _)| (*r).clone())
        .collect();
    let todo: Vec<Row> = open
        .iter()
        .filter(|(r, at)| match at {
            Some(t) => *t >= start && *t < end,
            None => text(r, "group_name").trim().is_empty(),
        })
        .map(|(r, _)| (*r).clone())
        .collect();
    let dated_open = overdue.len() + todo.iter().filter(|r| at_time(r.get("at")).is_some()).count();
    let done_text = done_count(done, dated_open);

    let mut unique: Vec<&Row> = Vec::new();
    for m in live(meetings).filter(|m| at_time(m.get("starts_at")).is_some() && !is_block(text(m, "id"))) {
        if !unique.iter().any(|k| same_event(k, m)) {
            unique.push(m);
        }
    }
    let starts = |m: &Row| at_time(m.get("starts_at")).unwrap_or(0);
    let ends = |m: &Row| at_time(m.get("ends_at")).unwrap_or_else(|| starts(m));
    let mut ahead: Vec<&Row> = unique.iter().copied().filter(|m| ends(m) > now).collect();
    ahead.sort_by_key(|m| starts(m));
    let next = ahead.iter().find(|m| starts(m) < end).copied();
    let mut meetings_today: Vec<Row> = unique
        .iter()
        .filter(|m| starts(m) >= start && starts(m) < end)
        .map(|m| (*m).clone())
        .collect();
    meetings_today.sort_by_key(starts);
    let mut shown = meetings_today.clone();
    if let Some(n) = next.filter(|n| !meetings_today.iter().any(|m| key(m) == key(n))) {
        shown.insert(0, n.clone());
    }

    let all_live: Vec<&Row> = live(meetings).collect();
    let busy: Vec<Span> = all_live
        .iter()
        .filter_map(|m| timed(at_time(m.get("starts_at")), at_time(m.get("ends_at"))))
        .collect();
    let blocked: HashSet<String> = all_live
        .iter()
        .filter(|m| is_block(text(m, "id")) && at_time(m.get("ends_at")).is_some_and(|e| e > now))
        .filter(|m| timed(at_time(m.get("starts_at")), at_time(m.get("ends_at"))).is_some())
        .map(|m| key(m))
        .collect();
    let titles: Vec<(String, String, i64)> = open
        .iter()
        .filter_map(|(r, at)| {
            let block = format!("{}:block:{}", text(r, "profile"), text(r, "id"));
            at.filter(|_| !blocked.contains(&block))
                .map(|d| (key(r), shown_title(r), d))
        })
        .collect();
    let dated: Vec<(usize, &str, i64)> = titles.iter().enumerate().map(|(i, t)| (i, t.1.as_str(), t.2)).collect();
    let risk = at_risk(&dated, &busy, now)
        .into_iter()
        .map(|(i, short)| {
            let (k, _, due) = &titles[i];
            (
                k.clone(),
                format!("At risk · due {} · {} short", when(*due, now), minutes_text(short)),
            )
        })
        .collect();

    let morning: Vec<Row> = live(briefs)
        .filter(|b| text(b, "kind") == "morning" && at_time(b.get("from_at")) == Some(start))
        .cloned()
        .collect();
    let unread: Vec<Row> = morning.into_iter().filter(|b| !seen.contains(&key(b))).collect();
    let headline = unread
        .first()
        .map_or_else(String::new, |b| brief_now(b, items, meetings, now).0);

    let plain = |r: &Row| PlainRow {
        key: key(r),
        at: at_time(r.get("at")),
        ends_at: None,
        status: Some(text(r, "status").to_string()),
    };
    let entries = today_rows(
        &overdue.iter().map(plain).collect::<Vec<_>>(),
        &shown
            .iter()
            .map(|m| PlainRow {
                key: key(m),
                at: at_time(m.get("starts_at")),
                ends_at: at_time(m.get("ends_at")),
                status: None,
            })
            .collect::<Vec<_>>(),
        &todo.iter().map(plain).collect::<Vec<_>>(),
        (None, None),
        now,
        !unread.is_empty(),
    );
    Today {
        entries,
        tasks: overdue.iter().chain(&todo).map(|r| (key(r), r.clone())).collect(),
        meetings: shown.iter().map(|m| (key(m), m.clone())).collect(),
        todo,
        meetings_today,
        risk,
        done_text,
        briefs: unread,
        headline,
    }
}

// One brief as it stands now: its headline and rows, over the rows of its profile.
pub fn brief_now(b: &Row, items: &[Row], meetings: &[Row], now: i64) -> (String, Vec<super::rules::MorningRow>) {
    let profile = text(b, "profile");
    let items: Vec<LiveItem> = items
        .iter()
        .filter(|i| text(i, "profile") == profile)
        .map(|i| LiveItem {
            id: text(i, "id"),
            status: text(i, "status"),
            deleted: deleted(i),
        })
        .collect();
    let meetings: Vec<LiveMeeting> = meetings
        .iter()
        .filter(|m| text(m, "profile") == profile)
        .map(|m| LiveMeeting {
            id: text(m, "id"),
            starts_at: at_time(m.get("starts_at")),
            ends_at: at_time(m.get("ends_at")),
            deleted: deleted(m),
        })
        .collect();
    live_morning(&parse_morning_rows(text(b, "rows")), &items, &meetings, now)
}

// Plan your day: slots for today's estimated tasks, as (task key, span) by start time.
pub fn propose(meetings_today: &[Row], todo: &[Row], now: i64) -> Vec<(String, Span)> {
    let titles: Vec<String> = todo.iter().map(shown_title).collect();
    let tasks: Vec<PlanTask<String>> = todo
        .iter()
        .zip(&titles)
        .map(|(r, title)| {
            let due = at_time(r.get("at"));
            PlanTask {
                task: key(r),
                title,
                due,
                timed: has_time(due),
            }
        })
        .collect();
    let busy: Vec<Span> = meetings_today
        .iter()
        .filter_map(|m| timed(at_time(m.get("starts_at")), at_time(m.get("ends_at"))))
        .collect();
    let mut plan = plan_today(&tasks, &busy, now);
    plan.sort_by_key(|p| p.1.0);
    plan
}
