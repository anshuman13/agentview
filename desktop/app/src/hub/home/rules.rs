// The rules of the morning brief, and which times are only a day. The phone has the same in BriefRules.kt; both run
// `shared/fixtures/morning-brief.json`.
use serde::Deserialize;

use crate::format::plural;
use crate::time::{MORNING, TYPED, at_hour, clock, day_end, day_start, hour_minute};

const DAY: i64 = 24 * 3_600_000;
const NIGHT_FROM: i8 = 17;
const NIGHT_TO: i8 = 8;
pub const CHATS: &str = "chats";

// A task's time is set unless it sits on the default 09:00 slot.
pub fn has_time(at: Option<i64>) -> bool {
    at.is_some_and(|t| hour_minute(t) != (MORNING, 0) || t.rem_euclid(60_000) == TYPED)
}

// One thing of the brief, as the hub keeps it in the row's `rows`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Line {
    // The key of its card, or `chats`.
    pub key: String,
    // Its place over work and personal.
    #[serde(default)]
    pub n: usize,
    pub title: String,
    #[serde(default)]
    pub why: String,
    // The free time a task fits in.
    #[serde(default)]
    pub slot: Option<(i64, i64)>,
    // The live chats that waited.
    #[serde(default)]
    pub chats: Vec<String>,
}

// The lines of the day's rows in their order, each once. Those of an older hub have no key and are left out.
pub fn lines<'a>(rows: impl IntoIterator<Item = &'a str>) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    for json in rows {
        let list: Vec<serde_json::Value> = serde_json::from_str(json).unwrap_or_default();
        for line in list.into_iter().filter_map(|v| serde_json::from_value::<Line>(v).ok()) {
            if !out.iter().any(|l| l.key == line.key) {
                out.push(line);
            }
        }
    }
    out.sort_by_key(|l| l.n);
    out
}

// What still waits: `open` knows the cards, `chats` are the chats that wait, by id and title.
pub fn left(lines: &[Line], open: impl Fn(&str) -> bool, chats: &[(String, String)]) -> Vec<Line> {
    let still = |l: &Line| {
        if l.key != CHATS {
            return open(&l.key).then(|| l.clone());
        }
        let waits = l.chats.iter().filter_map(|id| chats.iter().find(|c| c.0 == *id));
        let waits: Vec<&(String, String)> = waits.collect();
        if waits.len() == l.chats.len() || waits.is_empty() {
            return (!waits.is_empty()).then(|| l.clone());
        }
        let titles: Vec<&str> = waits.iter().map(|c| c.1.as_str()).collect();
        let (title, who) = match titles[..] {
            [one] => (format!("{one} waits for you"), "It".to_owned()),
            _ => (format!("{} chats wait for you", count(titles.len())), names(&titles)),
        };
        Some(Line {
            title,
            why: format!("{who} can't go on without you."),
            chats: waits.iter().map(|c| c.0.clone()).collect(),
            ..l.clone()
        })
    };
    lines.iter().filter_map(still).collect()
}

fn count(n: usize) -> String {
    const WORDS: [&str; 9] = ["Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
    n.checked_sub(2)
        .and_then(|i| WORDS.get(i))
        .map_or_else(|| n.to_string(), |w| (*w).to_owned())
}

fn names(list: &[&str]) -> String {
    match list {
        [] => String::new(),
        [one] => (*one).to_owned(),
        [first @ .., last] if first.len() < 3 => format!("{} and {last}", first.join(", ")),
        _ => format!("{} and others", list[..2].join(", ")),
    }
}

// The head and the line of the card of several chats. `at` is when each stopped.
pub fn together(titles: &[&str], question: bool, at: &[i64], now: i64) -> (String, String) {
    let night = at_hour(now, -1, NIGHT_FROM)..=at_hour(now, 0, NIGHT_TO);
    let line = match (question, at.iter().all(|t| night.contains(t))) {
        (true, true) => "They stopped at a question last night.",
        (true, false) => "They stopped at a question.",
        _ => "They can't go on without you.",
    };
    (format!("{} need you", names(titles)), line.to_owned())
}

// What a quiet brief says. `meetings` are by start.
pub fn nothing_waits<T: std::fmt::Display>(meetings: impl IntoIterator<Item = (T, i64)>, now: i64) -> String {
    let quiet = "Nothing waits for you.";
    let mut which = "first";
    for (title, starts) in meetings {
        if starts >= day_end(now) {
            break;
        }
        if starts > now {
            return format!("{quiet} The {which} meeting is {title} at {}.", clock(starts));
        }
        if starts >= day_start(now) {
            which = "next";
        }
    }
    quiet.to_owned()
}

// How old a calendar is that could not be read.
pub fn last_read(profile: &str, at: i64, now: i64) -> String {
    // A day of 23 or 25 hours still counts as one.
    let days = (day_start(now) - day_start(at) + DAY / 2) / DAY;
    let when = match days {
        ..=0 => format!("at {}", clock(at)),
        1 => format!("yesterday at {}", clock(at)),
        _ => format!("{} ago", plural(usize::try_from(days).unwrap_or(0), "day")),
    };
    format!("Your {profile} calendar was last read {when}.")
}
