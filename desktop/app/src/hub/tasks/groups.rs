// The Tasks list from the hub rows: web's `split` (open, review, notes, done today) and `dayGroups` (Today, one group
// per thread source, later days, Later, No date).
use std::collections::HashMap;

use hubstore::sync::{Row, num, text};

use super::rules::{TaskDay, group_order, task_day};
use crate::hub::rows::{deleted, status_time};
use crate::hub::time::{at_hour, at_time, day_start, hour_minute, local};

pub struct Split {
    pub overdue: Vec<Row>,
    pub today: Vec<Row>,
    pub later: Vec<Row>,
    pub review: Vec<Row>,
    pub done_today: Vec<Row>,
}

fn has_tag(r: &Row, tag: &str) -> bool {
    text(r, "tags").split(' ').any(|t| t == tag)
}

pub fn split<'a>(items: impl IntoIterator<Item = &'a Row>, now: i64) -> Split {
    let today = day_start(now);
    let mut open: Vec<Row> = Vec::new();
    let mut review: Vec<Row> = Vec::new();
    let mut done: Vec<Row> = Vec::new();
    for r in items.into_iter().filter(|r| !deleted(r)) {
        match text(r, "status") {
            "open" if text(r, "source") != "calendar" => open.push(r.clone()),
            "suggested" => review.push(r.clone()),
            "done" => done.push(r.clone()),
            "dismissed" if has_tag(r, hubstore::sync::AUTO_DONE) && !has_tag(r, hubstore::sync::WAS_UNASSIGNED) => {
                done.push(r.clone());
            }
            _ => {}
        }
    }
    done.retain(|r| status_time(r) >= today);
    let at = |r: &Row| at_time(r.get("at"));
    open.sort_by_key(|r| (at(r).unwrap_or(0), num(r, "updated_at")));
    review.sort_by_key(|r| std::cmp::Reverse(status_time(r)));
    done.sort_by_key(|r| std::cmp::Reverse(status_time(r)));
    Split {
        overdue: open
            .iter()
            .filter(|r| at(r).is_some_and(|t| t < today))
            .cloned()
            .collect(),
        today: open
            .iter()
            .filter(|r| at(r).is_none_or(|t| t >= today && t <= now))
            .cloned()
            .collect(),
        later: open.iter().filter(|r| at(r).unwrap_or(0) > now).cloned().collect(),
        review,
        done_today: done,
    }
}

pub struct Day {
    pub key: String,
    pub label: String,
    pub day: Option<i64>,
    pub rows: Vec<Row>,
}

pub fn day_label(at: i64, now: i64) -> String {
    if day_start(at) == at_hour(now, 1, 0) {
        return "Tomorrow".into();
    }
    local(at).strftime("%a %-d %b").to_string()
}

fn rank(r: &Row) -> f64 {
    r.get("rank").and_then(serde_json::Value::as_f64).unwrap_or(1e15)
}

fn ranked(rows: &mut [Row]) {
    rows.sort_by(|a, b| {
        rank(a).total_cmp(&rank(b)).then(
            at_time(a.get("at"))
                .unwrap_or(0)
                .cmp(&at_time(b.get("at")).unwrap_or(0)),
        )
    });
}

fn part_of(r: &Row) -> u8 {
    match at_time(r.get("at")).map(|t| hour_minute(t).0) {
        None => 0,
        Some(h) if h < 12 => 1,
        Some(h) if h < 17 => 2,
        Some(_) => 3,
    }
}

pub fn day_groups(s: &Split, now: i64) -> Vec<Day> {
    let mut days = vec![Day {
        key: "today".into(),
        label: "Today".into(),
        day: Some(day_start(now)),
        rows: Vec::new(),
    }];
    let mut nodate = Day {
        key: "nodate".into(),
        label: "No date".into(),
        day: None,
        rows: Vec::new(),
    };
    let mut sources: HashMap<String, Vec<Row>> = HashMap::new();
    for r in s.today.iter().chain(&s.later) {
        let at = at_time(r.get("at"));
        let g = task_day(at, now);
        let source = text(r, "group_name").trim();
        if g == TaskDay::NoDate {
            if source.is_empty() {
                nodate.rows.push(r.clone());
            } else {
                sources.entry(source.to_string()).or_default().push(r.clone());
            }
            continue;
        }
        let (key, label, day) = match g {
            TaskDay::Today | TaskDay::Overdue => ("today".to_string(), String::new(), None),
            TaskDay::Later => ("later".into(), "Later".into(), None),
            TaskDay::Day(d) => (d.to_string(), day_label(d, now), Some(d)),
            TaskDay::NoDate => unreachable!(),
        };
        match days.iter_mut().find(|d| d.key == key) {
            Some(d) => d.rows.push(r.clone()),
            None => days.push(Day {
                key,
                label,
                day,
                rows: vec![r.clone()],
            }),
        }
    }
    days.sort_by_key(|d| d.day.unwrap_or(i64::MAX));
    for d in &mut days {
        ranked(&mut d.rows);
        if d.day.is_some() {
            d.rows.sort_by_key(part_of);
        }
    }
    ranked(&mut nodate.rows);
    let names: Vec<String> = sources.keys().cloned().collect();
    let by_source: Vec<Day> = group_order(&names)
        .into_iter()
        .map(|name| {
            let mut rows = sources.remove(&name).unwrap_or_default();
            rows.sort_by_key(|r| std::cmp::Reverse(status_time(r)));
            Day {
                key: format!("src:{name}"),
                label: name,
                day: None,
                rows,
            }
        })
        .collect();
    days.splice(1..1, by_source);
    days.push(nodate);
    days
}
