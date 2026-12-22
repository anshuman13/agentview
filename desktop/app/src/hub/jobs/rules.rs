// The Jobs page's rules, some as in `shared/tasks/jobRuns.ts`: schedules, a job's runs and tasks, its
// badge and note, failed jobs and usage-limit holds.
use hubstore::sync::{Row, num, parse_times, text};
use serde_json::{Map, Value, json};

use crate::hub::now_ms;
use crate::hub::rows::deleted;
use crate::hub::time::{clock, day_start, local, week_day};

pub const FAILED_JOB_MS: i64 = 24 * 3_600_000;
pub const DAYS: [&str; 7] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_NAMES: [&str; 7] = [
    "Sundays",
    "Mondays",
    "Tuesdays",
    "Wednesdays",
    "Thursdays",
    "Fridays",
    "Saturdays",
];
pub const KINDS: [(&str, &str); 5] = [
    ("hourly", "Every hour"),
    ("daily", "Every day"),
    ("weekdays", "Weekdays"),
    ("weekly", "Once a week"),
    ("custom", "Custom"),
];
const ACCOUNTS: [(&str, &str); 3] = [("main", "Account 1"), ("alt", "Account 2"), ("alt2", "Account 3")];

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct Schedule {
    pub kind: String,
    pub day: String,
    pub time: String,
}

fn opt(r: &Row, k: &str) -> Option<i64> {
    r.get(k).filter(|v| !v.is_null()).map(|_| num(r, k))
}

pub fn job_name(j: &Row) -> String {
    let n = text(j, "name").trim();
    if n.is_empty() {
        "Untitled job".into()
    } else {
        n.to_string()
    }
}

// The simple schedules get pickers; a one-off ("once YYYY-MM-DD HH:MM") or a cron line is Custom.
pub fn parse_schedule(s: Option<&str>) -> Schedule {
    let t = s.unwrap_or("").trim().to_lowercase();
    let mut parts = t.split(' ');
    let kind = parts.next().unwrap_or("");
    let rest: Vec<&str> = parts.collect();
    let simple = ["hourly", "daily", "weekdays", "weekly"].contains(&kind);
    let (mut day, mut time, mut ok) = (None, None, simple);
    for (i, p) in rest.iter().enumerate() {
        if i == 0 && day.is_none() && DAYS.contains(p) {
            day = Some(p.to_string());
        } else if time.is_none() && is_clock(p) && i + 1 == rest.len() {
            time = Some(format!("{p:0>5}"));
        } else {
            ok = false;
        }
    }
    let kind = if ok {
        kind.to_string()
    } else if t.is_empty() {
        "weekdays".into()
    } else {
        "custom".into()
    };
    let (day, time) = if ok { (day, time) } else { (None, None) };
    Schedule {
        kind,
        day: day.unwrap_or_else(|| "mon".into()),
        time: time.unwrap_or_else(|| "08:00".into()),
    }
}

fn is_clock(p: &str) -> bool {
    let Some((h, m)) = p.split_once(':') else { return false };
    (1..=2).contains(&h.len()) && m.len() == 2 && (h.to_string() + m).chars().all(|c| c.is_ascii_digit())
}

pub fn schedule_of(kind: &str, day: &str, time: &str) -> String {
    match kind {
        "hourly" => "hourly".into(),
        "weekly" => format!("weekly {day} {time}"),
        _ => format!("{kind} {time}"),
    }
}

// Custom starts as a one-off an hour from now.
pub fn custom_start(now: i64) -> String {
    format!("once {}", local(now + 3_600_000).strftime("%Y-%m-%d %H:%M"))
}

pub fn describe(s: Option<&str>) -> String {
    let p = parse_schedule(s);
    let raw = s.unwrap_or("").trim();
    match p.kind.as_str() {
        "custom" => {
            let once: Vec<&str> = raw.split_whitespace().collect();
            match once.as_slice() {
                [w, d, t] if w.eq_ignore_ascii_case("once") => {
                    let day = crate::hub::time::parse(&format!("{d}T00:00:00"))
                        .map_or(d.to_string(), |t| week_day(t, now_ms()));
                    format!("Once, {day} at {t}")
                }
                _ => format!("Cron {raw}"),
            }
        }
        "hourly" => "Every hour".into(),
        "daily" => format!("Every day at {}", p.time),
        "weekdays" => format!("Weekdays at {}", p.time),
        _ => {
            let i = DAYS.iter().position(|d| *d == p.day).unwrap_or(1);
            format!("{} at {}", DAY_NAMES[i], p.time)
        }
    }
}

// "today 08:00", "tomorrow 08:00", "yesterday 08:00" or "Fri 4 Dec 08:00".
pub fn at(t: i64, now: i64) -> String {
    let days = (day_start(t) - day_start(now) + 43_200_000).div_euclid(86_400_000);
    let day = match days {
        0 => "today".to_string(),
        1 => "tomorrow".to_string(),
        -1 => "yesterday".to_string(),
        _ => week_day(t, now),
    };
    format!("{day} {}", clock(t))
}

pub fn runs_of<'a>(runs: &'a [Row], j: &Row) -> Vec<&'a Row> {
    let mut out: Vec<&Row> = runs
        .iter()
        .filter(|r| !deleted(r) && text(r, "profile") == text(j, "profile") && text(r, "job_id") == text(j, "id"))
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(num(r, "started_at")));
    out
}

pub fn money(n: f64) -> String {
    if n > 0.0 && n < 0.005 {
        "<$0.01".into()
    } else if n < 10.0 {
        format!("${n:.2}")
    } else {
        format!("${}", n.round() as i64)
    }
}

// A run's second line: "Nothing new" for a quiet run that found nothing, then the duration and cost.
pub fn run_meta(r: &Row) -> String {
    let status = text(r, "status");
    if status == "running" {
        return "Running".into();
    }
    let (start, end) = (num(r, "started_at"), num(r, "finished_at"));
    let secs = if start != 0 && end != 0 {
        ((end - start) as f64 / 1000.0).round().max(1.0) as i64
    } else {
        0
    };
    let dur = match secs {
        0 => String::new(),
        s if s < 60 => format!("{s} s"),
        s => format!("{} min {} s", s / 60, s % 60),
    };
    let quiet = status == "ok" && text(r, "output").to_uppercase().starts_with("NOTHING NEW");
    let cost = r.get("cost").and_then(Value::as_f64).filter(|c| *c != 0.0).map(money);
    [quiet.then(|| "Nothing new".to_string()), Some(dur), cost]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" · ")
}

pub fn picked_account(j: &Row) -> Option<&str> {
    Some(text(j, "account")).filter(|a| ACCOUNTS.iter().any(|x| x.0 == *a))
}

pub fn account_label(a: &str) -> &'static str {
    ACCOUNTS.iter().find(|x| x.0 == a).map_or("", |x| x.1)
}

// The account a job runs on: the picked one, else the profile's (work on Account 2, personal on Account 1).
pub fn job_account(j: &Row) -> &'static str {
    picked_account(j).map_or_else(
        || if text(j, "profile") == "work" { "alt" } else { "main" },
        |a| ACCOUNTS.iter().find(|x| x.0 == a).map_or("main", |x| x.0),
    )
}

pub fn job_scan(j: &Row) -> String {
    match picked_account(j) {
        Some(a) => format!("jobs:{}:{a}", text(j, "profile")),
        None => format!("jobs:{}", text(j, "profile")),
    }
}

pub fn queued(j: &Row, runs: &[Row], now: i64) -> bool {
    opt(j, "next_run_at").is_some_and(|n| n <= now) && !runs_of(runs, j).iter().any(|r| text(r, "status") == "running")
}

pub fn failed_jobs<'a>(jobs: &'a [Row], runs: &'a [Row], now: i64) -> Vec<(&'a Row, &'a Row)> {
    jobs.iter()
        .filter_map(|job| {
            let run = *runs_of(runs, job).first()?;
            let failed = !deleted(job)
                && num(job, "enabled") != 0
                && text(run, "status") == "error"
                && opt(run, "finished_at").is_some_and(|f| now - f <= FAILED_JOB_MS)
                && !queued(job, runs, now);
            failed.then_some((job, run))
        })
        .collect()
}

pub fn held_until(j: &Row, paused: &[Value], now: i64) -> Option<i64> {
    let scan = job_scan(j);
    paused
        .iter()
        .filter(|p| p.get("scan").and_then(Value::as_str) == Some(scan.as_str()))
        .filter_map(|p| p.get("until").and_then(Value::as_i64))
        .find(|u| *u > now)
}

fn made_at(r: &Row) -> i64 {
    parse_times(r.get("field_times"))
        .get("source")
        .copied()
        .unwrap_or_else(|| num(r, "updated_at"))
}

// The tasks a job added: open first, newest first inside each.
pub fn tasks_of<'a>(items: &'a [Row], j: &Row) -> Vec<&'a Row> {
    let mut out: Vec<&Row> = items
        .iter()
        .filter(|i| {
            !deleted(i)
                && text(i, "profile") == text(j, "profile")
                && text(i, "source") == "job"
                && text(i, "people") == text(j, "name")
        })
        .collect();
    out.sort_by(|a, b| {
        (text(a, "status") == "done")
            .cmp(&(text(b, "status") == "done"))
            .then(made_at(b).cmp(&made_at(a)))
    });
    out
}

pub fn job_edits(j: &Row, name: &str, prompt: &str) -> Map<String, Value> {
    let mut patch = Map::new();
    if name != text(j, "name") {
        let n = name.trim();
        patch.insert("name".into(), json!(if n.is_empty() { "Untitled job" } else { n }));
    }
    if prompt != text(j, "prompt") {
        patch.insert("prompt".into(), json!(prompt));
    }
    patch
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct Badge {
    pub status: &'static str,
    pub reason: Option<String>,
}

fn held_text(j: &Row, paused: &[Value], now: i64) -> Option<String> {
    held_until(j, paused, now).map(|h| format!("Usage limit until {}", clock(h)))
}

// One badge in the order Running, Queued, Failed, Off.
pub fn job_state(j: &Row, runs: &[Row], now: i64, paused: &[Value]) -> Option<Badge> {
    let latest = runs_of(runs, j).first().map(|r| text(r, "status"));
    let badge = |status, reason: Option<String>| Some(Badge { status, reason });
    if latest == Some("running") {
        badge("running", None)
    } else if queued(j, runs, now) {
        badge(
            "waiting",
            Some(held_text(j, paused, now).unwrap_or_else(|| "Queued".into())),
        )
    } else if latest == Some("error") {
        badge("failed", None)
    } else if num(j, "enabled") == 0 {
        badge("skipped", Some("Off".into()))
    } else {
        None
    }
}

pub fn row_note(j: &Row, runs: &[Row], now: i64, paused: &[Value]) -> Option<String> {
    if queued(j, runs, now) {
        return held_text(j, paused, now);
    }
    let next = opt(j, "next_run_at").filter(|n| *n != 0)?;
    (num(j, "enabled") != 0).then(|| format!("Next {}", at(next, now)))
}

pub fn can_run_now(j: &Row, prompt: &str, runs: &[Row], now: i64) -> bool {
    !prompt.trim().is_empty()
        && runs_of(runs, j).first().map(|r| text(r, "status")) != Some("running")
        && !queued(j, runs, now)
}

pub fn new_job(id: String, profile: &str, now: i64) -> Row {
    json!({
        "id": id, "profile": profile, "version": 0, "updated_at": now, "deleted": 0, "dirty": 1,
        "field_times": "{}", "name": "New routine", "schedule": "weekdays 08:00", "prompt": "", "enabled": 1,
        "next_run_at": null, "tools": null, "repo": null, "quiet": null, "account": null, "provider": null,
    })
    .as_object()
    .cloned()
    .unwrap_or_default()
}

// One cron field (`*`, `a-b`, lists and `/step`) within its range, as `shared/tasks/schedule.ts` reads it.
fn cron_field(f: &str, min: u32, max: u32) -> bool {
    f.split(',').all(|part| {
        let (range, step) = match part.split_once('/') {
            Some((r, s)) => match s.parse::<u32>() {
                Ok(s) if s >= 1 => (r, true),
                _ => return false,
            },
            None => (part, false),
        };
        if range == "*" {
            return true;
        }
        let (lo, hi) = match range.split_once('-') {
            Some((a, b)) => (a.parse::<u32>().ok(), b.parse::<u32>().ok()),
            None => {
                let n = range.parse::<u32>().ok();
                (n, if step { Some(max) } else { n })
            }
        };
        matches!((lo, hi), (Some(lo), Some(hi)) if lo >= min && hi <= max && lo <= hi)
    })
}

// Whether the hub can run the schedule: the named ones, "once YYYY-MM-DD HH:MM" or a 5-field cron line.
pub fn valid_schedule(s: &str) -> bool {
    let s = s.trim().to_lowercase();
    let w: Vec<&str> = s.split_whitespace().collect();
    let time_ok = |t: &str| {
        t.split_once(':').is_some_and(|(h, m)| {
            h.len() <= 2
                && m.len() == 2
                && h.parse::<u32>().is_ok_and(|h| h < 24)
                && m.parse::<u32>().is_ok_and(|m| m < 60)
        })
    };
    match w.as_slice() {
        ["hourly"] => true,
        ["once", d, t] => d.len() == 10 && crate::hub::time::parse(&format!("{d}T00:00:00")).is_some() && time_ok(t),
        ["daily" | "weekdays", t] => time_ok(t),
        ["weekly", d, t] => DAYS.contains(d) && time_ok(t),
        [mi, h, dom, mon, dow] => {
            cron_field(mi, 0, 59)
                && cron_field(h, 0, 23)
                && cron_field(dom, 1, 31)
                && cron_field(mon, 1, 12)
                && cron_field(dow, 0, 7)
        }
        _ => false,
    }
}
