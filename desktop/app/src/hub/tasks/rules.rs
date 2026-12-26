// Tasks page rules: where a task came from, checklists and dates in text; `tests.rs` runs their
// `shared/fixtures` lists.
use std::sync::LazyLock;

use hubstore::sync::{AUTO_DONE, KEEP_OPEN};
use regex::Regex;

use crate::time::{at_clock, at_hour, day_start};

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
const CLOSED_LINE: &str = "Closed by the done check: ";

// Whether the hub's done check wrote the line, which has its own place on the page.
pub fn is_done_check(line: &str) -> bool {
    line.starts_with(MAYBE_LINE) || line.starts_with(CLOSED_LINE)
}

// What a task was closed on, or may be done on: the hub's words and a link to where they come from.
#[derive(Debug, PartialEq, Eq)]
pub struct Proof {
    pub reason: String,
    pub url: Option<String>,
}

fn proof(prefix: &str, notes: &str) -> Proof {
    let line = notes.lines().rev().find_map(|l| l.strip_prefix(prefix));
    let line = line.unwrap_or("").trim();
    match line.rsplit_once(' ').unwrap_or(("", line)) {
        (before, last) if is_link(last) => Proof {
            reason: before.trim().into(),
            url: Some(last.into()),
        },
        _ => Proof {
            reason: line.into(),
            url: None,
        },
    }
}

pub fn is_link(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

// `shared/build/autoDone.ts`: why Mordin closed a task. None when you did.
pub fn closed_on(tags: &str, notes: &str) -> Option<Proof> {
    let mordin = tags.split(' ').any(|t| t == AUTO_DONE);
    mordin.then(|| proof(CLOSED_LINE, notes))
}

// `shared/build/autoDone.ts`: why a task may be done already. None when nothing says so.
pub fn maybe_done(tags: &str, notes: &str) -> Option<Proof> {
    tags.split(' ').any(|t| t == MAYBE).then(|| proof(MAYBE_LINE, notes))
}

// Whether you opened it again after Mordin closed it. It leaves such a task alone.
pub fn kept_open(tags: &str) -> bool {
    tags.split(' ').any(|t| t == KEEP_OPEN)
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

// The same time of day on `day`, 09:00 for a task without a date; None when it is on that day already.
pub fn move_to(at: Option<i64>, day: i64) -> Option<i64> {
    let Some(at) = at else {
        return Some(at_hour(day, 0, 9));
    };
    (day_start(at) != day).then(|| at_clock(day, at))
}
