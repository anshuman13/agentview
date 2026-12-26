// Tasks page rules: where a task came from, checklists and dates in text; `tests.rs` runs their
// `shared/fixtures` lists.
use std::sync::LazyLock;

use hubstore::sync::KEEP_OPEN;
use regex::Regex;

use crate::time::{at_clock, at_hour, day_start, local};

const DAY_MS: i64 = 86_400_000;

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
