// The Jobs page's rules, some as in `shared/tasks/jobRuns.ts`: schedules and their words, the
// order of the jobs, a job's runs and tasks, its state, failed jobs and usage-limit holds.
use hubstore::sync::{Row, num, parse_times, text};
use serde_json::{Map, Value, json};

use crate::hub::now_ms;
use crate::hub::rows::deleted;
use crate::hub::time::{clock, day_start, local, meeting_when, week_day};

const UNTITLED: &str = "Untitled job";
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
    if n.is_empty() { UNTITLED.into() } else { n.to_string() }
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
                    format!("Once, {day} {t}")
                }
                _ => cron_words(raw).unwrap_or_else(|| raw.to_string()),
            }
        }
        "hourly" => "Every hour".into(),
        "daily" => format!("Every day {}", p.time),
        "weekdays" => format!("Weekdays {}", p.time),
        _ => {
            let i = DAYS.iter().position(|d| *d == p.day).unwrap_or(1);
            format!("{} {}", DAY_NAMES[i], p.time)
        }
    }
}

// The weekday field of a cron line: "Every day", "Weekdays", "Mondays" or "Mon, Wed".
fn cron_days(field: &str) -> Option<String> {
    Some(match field {
        "*" => "Every day".into(),
        "1-5" => "Weekdays".into(),
        "0,6" | "6,0" | "6,7" => "Weekends".into(),
        _ => {
            let days: Vec<usize> = field
                .split(',')
                .map(|d| d.parse::<usize>().ok().filter(|d| *d <= 7).map(|d| d % 7))
                .collect::<Option<_>>()?;
            match days.as_slice() {
                [day] => DAY_NAMES[*day].into(),
                days => days.iter().map(|d| &DAY_NAMES[*d][..3]).collect::<Vec<_>>().join(", "),
            }
        }
    })
}

// The common cron lines in words: "Every 30 min, 08-17 on weekdays", "Fridays 09:00". None for any other line, which
// then shows as it is, since words that are almost right would mislead.
pub fn cron_words(line: &str) -> Option<String> {
    if !valid_schedule(line) {
        return None;
    }
    let fields: Vec<&str> = line.split_whitespace().collect();
    let [minute, hour, date, month, weekday] = fields.as_slice() else {
        return None;
    };
    if *month != "*" {
        return None;
    }
    let days = cron_days(weekday)?;
    // A step that does not divide the hour or the day leaves a shorter gap at its end.
    let step = |field: &str, whole: u32| -> Option<u32> {
        let n: u32 = field.strip_prefix("*/")?.parse().ok()?;
        (n > 1 && n < whole && whole.is_multiple_of(n)).then_some(n)
    };
    let every = match (*minute, *hour) {
        ("0", h) if step(h, 24).is_some() => step(h, 24).map(|n| format!("Every {n} hours")),
        ("0", h) if h == "*" || h.contains('-') => Some("Every hour".to_string()),
        ("*", _) => Some("Every minute".to_string()),
        (m, _) => step(m, 60).map(|n| format!("Every {n} min")),
    };
    if let Some(every) = every {
        if *date != "*" {
            return None;
        }
        let hours = match hour.split_once('-') {
            Some((from, to)) => format!(", {:02}-{:02}", from.parse::<u32>().ok()?, to.parse::<u32>().ok()?),
            None if *hour == "*" || every.ends_with("hours") => String::new(),
            None => return None,
        };
        let days = match days.as_str() {
            "Every day" => String::new(),
            "Weekdays" | "Weekends" => format!(" on {}", days.to_lowercase()),
            _ => format!(" on {days}"),
        };
        return Some(format!("{every}{hours}{days}"));
    }
    let minute: u32 = minute.parse().ok()?;
    let times: Vec<String> = hour
        .split(',')
        .map(|h| h.parse::<u32>().ok().map(|h| format!("{h:02}:{minute:02}")))
        .collect::<Option<_>>()?;
    let times = times.join(", ");
    match (*date, *weekday) {
        ("*", _) => Some(format!("{days} {times}")),
        (date, "*") => {
            let date: u32 = date.parse().ok()?;
            Some(format!("Day {date} of every month {times}"))
        }
        _ => None,
    }
}

fn day_word(t: i64, now: i64) -> String {
    let days = (day_start(t) - day_start(now) + 43_200_000).div_euclid(86_400_000);
    match days {
        0 => "today".to_string(),
        1 => "tomorrow".to_string(),
        _ => week_day(t, now),
    }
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

fn without_marks(line: &str) -> String {
    let l = line.trim().trim_start_matches(['#', '*', '-', '>', ' ']);
    l.replace("**", "").replace('`', "").trim().to_string()
}

// The first line of what a run wrote, without its Markdown marks.
fn first_line(r: &Row) -> Option<String> {
    text(r, "output").lines().map(without_marks).find(|l| !l.is_empty())
}

// An opened run: its title in full, and what it wrote after that line.
pub fn run_opened(r: &Row) -> (String, String) {
    let title = run_title(r);
    let Some(first) = first_line(r) else {
        return (title, String::new());
    };
    let bare = first.trim_end_matches(['.', '!']).eq_ignore_ascii_case(&title);
    let mut lines = text(r, "output").lines();
    lines.find(|l| !without_marks(l).is_empty());
    let rest = lines.collect::<Vec<_>>().join("\n");
    let rest = rest.trim_matches('\n').trim_end().to_string();
    (if bare { title } else { first }, rest)
}

// What a run came to.
pub fn run_title(r: &Row) -> String {
    let status = text(r, "status");
    if status == "running" {
        return "Running".into();
    }
    match first_line(r) {
        Some(l) if status == "ok" && l.to_uppercase().starts_with("NOTHING NEW") => "Nothing new".into(),
        Some(l) => l,
        None if status == "ok" => "Done, without a reply".into(),
        None => "Stopped without a reason".into(),
    }
}

// When a run started and how long it took.
pub fn run_meta(r: &Row, now: i64) -> String {
    let (start, end) = (num(r, "started_at"), num(r, "finished_at"));
    let secs = if start != 0 && end != 0 {
        ((end - start) as f64 / 1000.0).round().max(1.0) as i64
    } else {
        0
    };
    let at = meeting_when(start, now);
    match secs {
        0 => at,
        s if s < 60 => format!("{at} · {s} s"),
        s => format!("{at} · {} min {} s", s / 60, s % 60),
    }
}

pub fn run_cost(r: &Row) -> Option<String> {
    r.get("cost").and_then(Value::as_f64).filter(|c| *c != 0.0).map(money)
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

fn has_prompt(j: &Row) -> bool {
    !text(j, "prompt").trim().is_empty()
}

// The hub skips a routine without a prompt, so it is never queued.
pub fn queued(j: &Row, runs: &[Row], now: i64) -> bool {
    has_prompt(j)
        && opt(j, "next_run_at").is_some_and(|n| n <= now)
        && !runs_of(runs, j).iter().any(|r| text(r, "status") == "running")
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

// Whether a run is on its way and the hub will write about it soon: queued without a usage limit in between, or running.
pub fn on_its_way(j: &Row, runs: &[Row], now: i64, paused: &[Value]) -> bool {
    job_state(j, runs, now, paused).is_some_and(|b| match b.status {
        "running" => true,
        "waiting" => held_until(j, paused, now).is_none(),
        _ => false,
    })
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
        patch.insert("name".into(), json!(if n.is_empty() { UNTITLED } else { n }));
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
    held_until(j, paused, now).map(|h| format!("usage limit until {}", clock(h)))
}

// One state in the order running, queued, failed, off.
pub fn job_state(j: &Row, runs: &[Row], now: i64, paused: &[Value]) -> Option<Badge> {
    let latest = runs_of(runs, j).first().map(|r| text(r, "status"));
    let badge = |status, reason: Option<String>| Some(Badge { status, reason });
    if latest == Some("running") {
        badge("running", None)
    } else if queued(j, runs, now) {
        badge(
            "waiting",
            Some(held_text(j, paused, now).unwrap_or_else(|| "queued".into())),
        )
    } else if latest == Some("error") {
        badge("failed", None)
    } else if num(j, "enabled") == 0 {
        badge("skipped", Some("Off".into()))
    } else {
        None
    }
}

// The last run of a job that is on, when it failed and no new one is asked for.
pub fn failed_run<'a>(j: &Row, runs: &'a [Row], now: i64) -> Option<&'a Row> {
    let last = *runs_of(runs, j).first()?;
    (num(j, "enabled") != 0 && text(last, "status") == "error" && !queued(j, runs, now)).then_some(last)
}

// Where a job stands in the list: failed first, then by the next run, then what is off.
pub fn job_place(j: &Row, runs: &[Row], now: i64) -> (u8, i64, String) {
    let part = if num(j, "enabled") == 0 {
        2
    } else {
        u8::from(failed_run(j, runs, now).is_none())
    };
    let next = opt(j, "next_run_at").filter(|n| *n != 0).unwrap_or(i64::MAX);
    (part, next, job_name(j).to_lowercase())
}

// "next tomorrow", with the clock where the schedule does not say it, or that it runs or waits now, or never will.
pub fn next_text(j: &Row, runs: &[Row], now: i64, paused: &[Value]) -> Option<String> {
    match job_state(j, runs, now, paused) {
        Some(b) if b.status == "running" => return Some("running now".into()),
        Some(b) if b.status == "waiting" => return b.reason,
        _ => {}
    }
    if num(j, "enabled") == 0 {
        return None;
    }
    if !has_prompt(j) {
        return Some("No prompt, does not run".into());
    }
    let schedule = describe(j.get("schedule").and_then(Value::as_str));
    let next = opt(j, "next_run_at").filter(|n| *n != 0)?;
    if schedule.starts_with("Once") {
        return None;
    }
    let (day, at) = (day_word(next, now), clock(next));
    Some(if schedule.contains(&at) {
        format!("next {day}")
    } else {
        format!("next {day} {at}")
    })
}

// A job's muted line: why its last run failed, else its schedule and next run.
pub fn row_line(j: &Row, runs: &[Row], now: i64, paused: &[Value]) -> String {
    if let Some(run) = failed_run(j, runs, now) {
        return run_title(run);
    }
    let schedule = describe(j.get("schedule").and_then(Value::as_str));
    [Some(schedule), next_text(j, runs, now, paused)]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ")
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

// Whether an edit gives a new job something of its own, so it is worth keeping. An emptied name or a blank prompt does not.
pub fn is_change(new: &Row, patch: &Row) -> bool {
    patch.iter().any(|(k, v)| match (k.as_str(), v.as_str()) {
        ("name", Some(UNTITLED)) => false,
        ("prompt", Some(p)) => !p.trim().is_empty(),
        _ => new.get(k) != Some(v),
    })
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
