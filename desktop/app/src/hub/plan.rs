// Day planning over free time, ported from `shared/tasks/plan.ts`: estimates from "~30m" in titles, free gaps
// between meetings in working hours, the Plan your day proposal and the at-risk check.
use std::sync::LazyLock;

use regex::Regex;

use super::time::{at_hour, day_end};

pub type Span = (i64, i64);

static EST_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)~\s*(?:(\d+)\s*h(?:\s*(\d+)\s*m?)?|(\d+)\s*m(?:ins?)?)\b").unwrap());
const MIN_GAP: i64 = 15 * 60_000;
const SLOT: i64 = 5 * 60_000;
const DEFAULT_MIN: i64 = 30;
const START_HOUR: i8 = 8;
const END_HOUR: i8 = 17;

pub fn estimate_min(title: &str) -> Option<i64> {
    let m = EST_RE.captures(title)?;
    let n = |i: usize| m.get(i).and_then(|x| x.as_str().parse::<i64>().ok());
    let total = match n(3) {
        Some(v) => v,
        None => n(1)? * 60 + n(2).unwrap_or(0),
    };
    (total > 0).then_some(total)
}

pub fn task_min(title: &str) -> i64 {
    estimate_min(title).unwrap_or(DEFAULT_MIN)
}

pub fn minutes_text(n: i64) -> String {
    if n >= 60 {
        let rest = if n % 60 > 0 {
            format!("{:02}", n % 60)
        } else {
            String::new()
        };
        format!("{}h{rest}", n / 60)
    } else {
        format!("{n}m")
    }
}

const fn to_slot(t: i64) -> i64 {
    (t + SLOT - 1).div_euclid(SLOT) * SLOT
}

fn free_gaps(busy: &[Span], from: i64, to: i64) -> Vec<Span> {
    let mut sorted = busy.to_vec();
    sorted.sort_by_key(|s| s.0);
    let mut out = Vec::new();
    let mut at = from;
    for (a, b) in sorted {
        if b <= at {
            continue;
        }
        if a > at {
            out.push((at, a.min(to)));
        }
        at = at.max(b);
        if at >= to {
            break;
        }
    }
    if at < to {
        out.push((at, to));
    }
    out.retain(|(a, b)| b - a >= MIN_GAP);
    out
}

pub fn work_gaps(busy: &[Span], now: i64) -> Vec<Span> {
    free_gaps(busy, now.max(at_hour(now, 0, START_HOUR)), at_hour(now, 0, END_HOUR))
}

// Meetings with a start and end and shorter than 20 hours (all-day events are not busy time).
pub fn timed(starts: Option<i64>, ends: Option<i64>) -> Option<Span> {
    let (a, b) = (starts?, ends?);
    (b > a && b - a < 20 * 3_600_000).then_some((a, b))
}

pub struct PlanTask<'a, T> {
    pub task: T,
    pub title: &'a str,
    pub due: Option<i64>,
    pub timed: bool,
}

pub fn pack_day<'a, T: Clone>(tasks: &[&PlanTask<'a, T>], gaps: &[Span]) -> Vec<(T, Span)> {
    let mut free = gaps.to_vec();
    let mut order: Vec<(usize, &&PlanTask<T>)> = tasks.iter().enumerate().collect();
    order.sort_by_key(|(i, t)| (t.due.unwrap_or(i64::MAX), *i));
    let mut out = Vec::new();
    for (_, t) in order {
        let len = task_min(t.title) * 60_000;
        for g in &mut free {
            let start = to_slot(g.0);
            if start + len > g.1 {
                continue;
            }
            out.push((t.task.clone(), (start, start + len)));
            g.0 = start + len;
            break;
        }
    }
    out
}

// Slots for today's estimated tasks without a set time, around meetings and the tasks that have one.
pub fn plan_today<T: Clone>(tasks: &[PlanTask<T>], busy: &[Span], now: i64) -> Vec<(T, Span)> {
    let set = |t: &PlanTask<T>| t.timed && t.due.is_some();
    let mut all = busy.to_vec();
    all.extend(
        tasks
            .iter()
            .filter(|t| set(t))
            .filter_map(|t| t.due.map(|d| (d, d + task_min(t.title) * 60_000))),
    );
    let left: Vec<&PlanTask<T>> = tasks
        .iter()
        .filter(|t| !set(t) && estimate_min(t.title).is_some())
        .collect();
    pack_day(&left, &work_gaps(&all, now))
}

// Dated tasks this week that the free working time before each one's due time cannot cover, with the minutes short.
pub fn at_risk<T: Clone>(tasks: &[(T, &str, i64)], busy: &[Span], now: i64) -> Vec<(T, i64)> {
    let weekday = i64::from(super::time::local(now).weekday().to_sunday_zero_offset());
    let days = 5 - weekday;
    if weekday == 0 || days < 0 {
        return Vec::new();
    }
    let gaps: Vec<Span> = (0..=days)
        .flat_map(|i| work_gaps(busy, now.max(at_hour(now, i, 0))))
        .collect();
    let free_by = |t: i64| {
        let ms: i64 = gaps.iter().map(|&(a, b)| (b.min(t) - a).max(0)).sum();
        (ms as f64 / 60_000.0).round() as i64
    };
    let close = at_hour(now, 0, END_HOUR);
    let limit = day_end(at_hour(now, days, 0));
    let mut due: Vec<(&(T, &str, i64), i64)> = tasks
        .iter()
        .filter(|t| t.2 < limit)
        .map(|t| (t, if t.2 < now { close.max(now) } else { t.2 }))
        .collect();
    due.sort_by_key(|d| d.1);
    let mut need = 0;
    let mut out = Vec::new();
    for ((task, title, _), by) in due {
        need += task_min(title);
        let short = need - free_by(by);
        if short > 0 {
            out.push((task.clone(), short));
        }
    }
    out
}
