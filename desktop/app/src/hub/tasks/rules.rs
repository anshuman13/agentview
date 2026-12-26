// Tasks page rules: days, groups, where a task came from, checklists and dates in text; `tests.rs` runs their
// `shared/fixtures` lists.
use std::sync::LazyLock;

use hubstore::sync::{AUTO_DONE, KEEP_OPEN};
use regex::Regex;

use crate::time::{at_clock, at_hour, day_start, local};

pub const UPCOMING_DAYS: i64 = 7;
const DAY_MS: i64 = 86_400_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaskDay {
    NoDate,
    Overdue,
    Today,
    Later,
    Day(i64),
}

pub fn task_day(at: Option<i64>, now: i64) -> TaskDay {
    let Some(at) = at else {
        return TaskDay::NoDate;
    };
    if at < day_start(now) {
        TaskDay::Overdue
    } else if at < at_hour(now, 1, 0) {
        TaskDay::Today
    } else if at >= at_hour(now, UPCOMING_DAYS + 1, 0) {
        TaskDay::Later
    } else {
        TaskDay::Day(day_start(at))
    }
}

pub struct DayRow {
    pub key: String,
    pub at: Option<i64>,
    pub status: Option<String>,
    pub rank: Option<f64>,
}

#[derive(Debug, PartialEq)]
pub struct BoardColumn {
    pub day: i64,
    pub tasks: Vec<String>,
    pub meetings: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub struct WeekBoard {
    pub columns: Vec<BoardColumn>,
    pub later: usize,
    pub nodate: usize,
}

fn by_rank(a: &&DayRow, b: &&DayRow) -> std::cmp::Ordering {
    let rank = |r: &DayRow| r.rank.unwrap_or(1e15);
    rank(a)
        .total_cmp(&rank(b))
        .then(a.at.unwrap_or(0).cmp(&b.at.unwrap_or(0)))
}

pub fn week_board(tasks: &[DayRow], meetings: &[DayRow], now: i64) -> WeekBoard {
    let days: Vec<i64> = (0..7).map(|i| at_hour(now, i, 0)).collect();
    let mut late: Vec<&DayRow> = Vec::new();
    let mut due: Vec<Vec<&DayRow>> = days.iter().map(|_| Vec::new()).collect();
    let (mut later, mut nodate) = (0, 0);
    for t in tasks {
        if t.status.as_deref().unwrap_or("open") != "open" {
            continue;
        }
        match task_day(t.at, now) {
            TaskDay::Overdue => late.push(t),
            TaskDay::Later => later += 1,
            TaskDay::NoDate => nodate += 1,
            TaskDay::Today => due[0].push(t),
            TaskDay::Day(d) => {
                if let Some(i) = days.iter().position(|x| *x == d) {
                    due[i].push(t);
                }
            }
        }
    }
    let mut met: Vec<Vec<&DayRow>> = days.iter().map(|_| Vec::new()).collect();
    for m in meetings {
        if let Some(at) = m.at.filter(|a| *a >= days[0])
            && let Some(i) = days.iter().position(|d| *d == day_start(at))
        {
            met[i].push(m);
        }
    }
    late.sort_by(by_rank);
    let columns = days
        .iter()
        .enumerate()
        .map(|(i, &day)| {
            due[i].sort_by(by_rank);
            met[i].sort_by_key(|m| m.at.unwrap_or(0));
            let head = if i == 0 { late.as_slice() } else { &[] };
            BoardColumn {
                day,
                tasks: head.iter().chain(&due[i]).map(|t| t.key.clone()).collect(),
                meetings: met[i].iter().map(|m| m.key.clone()).collect(),
            }
        })
        .collect();
    WeekBoard { columns, later, nodate }
}

// The strip over the list: tasks and meetings per day for the next 7 days, overdue left out.
pub fn week_strip(tasks: &[DayRow], meetings: &[DayRow], now: i64) -> Vec<(i64, usize, usize)> {
    let open: Vec<DayRow> = tasks
        .iter()
        .filter(|t| task_day(t.at, now) != TaskDay::Overdue)
        .map(|t| DayRow {
            key: t.key.clone(),
            at: t.at,
            status: t.status.clone(),
            rank: t.rank,
        })
        .collect();
    week_board(&open, meetings, now)
        .columns
        .into_iter()
        .map(|c| (c.day, c.tasks.len(), c.meetings.len()))
        .collect()
}

// Which list group a task sits in, as the phone groups it; this list groups through `groups::groups`.
#[cfg(test)]
pub fn task_group(status: &str, at: Option<i64>, group_name: Option<&str>, end_of_today: i64) -> Option<String> {
    match status {
        "done" => return Some("Done".into()),
        "open" => {}
        _ => return None,
    }
    if let Some(at) = at {
        return Some(if at < end_of_today { "Today" } else { "Later" }.into());
    }
    Some(
        group_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("No date")
            .into(),
    )
}

#[cfg(test)]
fn group_rank(name: &str) -> u8 {
    match name {
        "Today" => 0,
        "Direct messages" => 2,
        "Mail" => 3,
        "Later" => 4,
        "No date" => 5,
        "Done" => 6,
        _ => 1,
    }
}

// The order of the phone's groups.
#[cfg(test)]
pub fn group_order(names: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in names {
        if !out.contains(n) {
            out.push(n.clone());
        }
    }
    out.sort_by(|a, b| group_rank(a).cmp(&group_rank(b)).then_with(|| a.cmp(b)));
    out
}

// Where a task came from: its meeting's title, or "Slack · <person>".
// `said` is the task's title: a person it names stands there only.
pub fn task_origin(
    meeting: Option<&str>,
    source: &str,
    people: &str,
    said: &str,
    title: impl Fn(&str) -> Option<String>,
) -> String {
    if let Some(t) = meeting.and_then(title).map(|t| t.trim().to_string())
        && !t.is_empty()
    {
        return t;
    }
    let person = if source == "slack" {
        people.split(" · ").next().unwrap_or("").trim()
    } else {
        ""
    };
    let first = person.split(' ').next().unwrap_or("");
    let word = |c: char| c.is_alphanumeric() || matches!(c, '\'' | '-');
    if person.is_empty() {
        String::new()
    } else if said.split(|c| !word(c)).any(|w| w == first) {
        "Slack".into()
    } else {
        format!("Slack · {person}")
    }
}

// `shared/build/autoDone.ts`: "Closed by Mordin · <reason>" for a task the done check closed. The link stays in its note.
pub fn closed_line(tags: &str, notes: &str) -> Option<String> {
    if !tags.split(' ').any(|t| t == AUTO_DONE) {
        return None;
    }
    let line = notes
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix("Closed by the done check: "));
    let line = line.unwrap_or("").trim();
    let reason = match line.rsplit_once(' ').unwrap_or(("", line)) {
        (before, last) if last.starts_with("https://") || last.starts_with("http://") => before.trim(),
        _ => line,
    };
    Some(if reason.is_empty() {
        "Closed by Mordin".into()
    } else {
        format!("Closed by Mordin · {reason}")
    })
}

const MAYBE: &str = "maybe-done";
const MAYBE_LINE: &str = "Maybe done: ";

// `shared/build/autoDone.ts`: why a task may be done already, without its link. None when nothing says so.
pub fn maybe_done(tags: &str, notes: &str) -> Option<String> {
    if !tags.split(' ').any(|t| t == MAYBE) {
        return None;
    }
    let line = notes.lines().rev().find_map(|l| l.strip_prefix(MAYBE_LINE));
    let line = line.unwrap_or("").trim();
    Some(match line.rsplit_once(' ').unwrap_or(("", line)) {
        (before, last) if last.starts_with("https://") || last.starts_with("http://") => before.trim().into(),
        _ => line.into(),
    })
}

// The tags and note of such a task once you say it is not done. The done check then leaves it alone.
pub fn not_done(tags: &str, notes: &str) -> (String, String) {
    let mut list: Vec<&str> = tags
        .split(' ')
        .filter(|t| !t.is_empty() && *t != MAYBE && *t != KEEP_OPEN)
        .collect();
    list.push(KEEP_OPEN);
    let left: Vec<&str> = notes.lines().filter(|l| !l.starts_with(MAYBE_LINE)).collect();
    (list.join(" "), left.join("\n").trim().to_owned())
}

static CHECK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*[-*] \[([ xX])\](.*)$").unwrap());

pub struct Check {
    pub done: bool,
    pub label: String,
}

pub fn check_items(text: &str) -> Vec<Check> {
    CHECK
        .captures_iter(text)
        .map(|c| Check {
            done: c[1].eq_ignore_ascii_case("x"),
            label: c[2].trim().to_string(),
        })
        .collect()
}

fn is_check(line: &str) -> bool {
    CHECK.is_match(line)
}

pub fn toggle_check(text: &str, n: usize) -> String {
    let mut i = 0;
    let lines: Vec<String> = text
        .split('\n')
        .map(|l| {
            if !is_check(l) {
                return l.to_string();
            }
            i += 1;
            if i - 1 != n {
                return l.to_string();
            }
            let open = l.find('[').unwrap_or(0);
            let done = l[open + 1..].starts_with(['x', 'X']);
            format!("{}[{}]{}", &l[..open], if done { ' ' } else { 'x' }, &l[open + 3..])
        })
        .collect();
    lines.join("\n")
}

pub fn add_check(text: &str, label: &str) -> String {
    let line = label.trim();
    if line.is_empty() {
        return text.to_string();
    }
    let mut lines: Vec<String> = text.split('\n').map(str::to_string).collect();
    match lines.iter().rposition(|l| is_check(l)) {
        Some(last) => {
            lines.insert(last + 1, format!("- [ ] {line}"));
            lines.join("\n")
        }
        None => {
            let gap = if !text.is_empty() && !text.ends_with('\n') {
                "\n"
            } else {
                ""
            };
            format!("{text}{gap}- [ ] {line}")
        }
    }
}

pub fn late_days(at: i64, now: i64) -> i64 {
    ((day_start(now) - day_start(at)) as f64 / DAY_MS as f64).round() as i64
}

// 09:00 the next day; a work task skips the weekend.
pub fn next_nine(now: i64, profile: &str) -> i64 {
    let skip = if profile == "work" {
        [0, 0, 0, 0, 0, 2, 1][local(now).weekday().to_sunday_zero_offset() as usize]
    } else {
        0
    };
    at_hour(now, 1 + skip, 9)
}

pub fn snooze_later_at(at: Option<i64>, now: i64, profile: &str) -> i64 {
    next_nine(at.unwrap_or(0).max(now), profile)
}

// The same time of day on `day`, 09:00 for a task without a date; None when it is on that day already.
pub fn move_to(at: Option<i64>, day: i64) -> Option<i64> {
    let Some(at) = at else {
        return Some(at_hour(day, 0, 9));
    };
    (day_start(at) != day).then(|| at_clock(day, at))
}

// The rows' order after `moving` is dropped at `index`, a place among the rows as they show now.
pub fn drop_order(keys: &[String], moving: &str, index: usize) -> Vec<String> {
    let before = keys.iter().take(index).filter(|k| *k != moving);
    let after = keys.iter().skip(index).filter(|k| *k != moving);
    let moved = moving.to_string();
    before.chain([&moved]).chain(after).cloned().collect()
}
