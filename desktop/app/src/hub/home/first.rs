// What stands first on Home, until when it can be put off, and the words of an ask. The phone has the same in
// HomeFirst.kt; both run `shared/fixtures/home-first.json`.
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use hubstore::sync::{Row, num, parse_times, text};
use regex::Regex;
use serde::Deserialize;

use crate::format::capital;
use crate::time::{at_hour, at_time, clock, day_start};

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const HALF_HOUR: i64 = 30 * MIN;
// A meeting that starts within this time comes first.
const SOON: i64 = 30 * MIN;
// How long after its start one you have not joined keeps its place.
const LATE_JOIN: i64 = 10 * MIN;
pub const OFFLINE: &str = "offline";
pub const FULL: &str = "full";

// The order of what waits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    Chat,
    // A meeting that is over, with what came out of it.
    After,
    // An ask with a reply that can be sent.
    Drafted,
    Ask,
    Confirm,
    Unsure,
    // The question about a task that kept sliding, or the line about many of them.
    Old,
    // A task of today, which only the brief makes a card.
    Due,
    Setup,
}

#[derive(Debug, Clone)]
pub struct Need {
    pub key: String,
    pub kind: Kind,
    pub at: i64,
    // When a person needs the answer.
    pub by: Option<i64>,
    // Its place in the brief of the morning, which goes before the kind.
    pub brief: Option<usize>,
    // The one it comes right after.
    pub follows: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Meet {
    pub key: String,
    pub starts: i64,
    pub ends: i64,
    pub link: bool,
    pub joined: bool,
}

#[derive(Default)]
pub struct Waiting {
    pub offline: bool,
    pub full: bool,
    // What needs a new sign-in or fails.
    pub connections: Vec<String>,
    pub meetings: Vec<Meet>,
    pub needs: Vec<Need>,
    // What was put off, and until when.
    pub away: HashMap<String, i64>,
}

// The keys of what needs you now, the first one on top. A meeting you joined comes last while it is on.
pub fn order(w: &Waiting, now: i64) -> Vec<String> {
    if w.offline {
        return vec![OFFLINE.into()];
    }
    let mut meetings: Vec<&Meet> = w.meetings.iter().collect();
    meetings.sort_by(|a, b| a.starts.cmp(&b.starts).then_with(|| a.key.cmp(&b.key)));
    let soon = |m: &&&Meet| {
        let left = m.starts - now;
        !m.joined && ((left > 0 && left <= SOON) || (m.link && m.ends > now && (-LATE_JOIN..=0).contains(&left)))
    };
    let on = |m: &&&Meet| m.joined && m.starts <= now + SOON && m.ends > now;
    let here = |key: &String| w.away.get(key).is_none_or(|until| *until <= now);
    let mut needs: Vec<&Need> = w.needs.iter().filter(|n| here(&n.key)).collect();
    needs.sort_by(|a, b| {
        a.brief
            .unwrap_or(usize::MAX)
            .cmp(&b.brief.unwrap_or(usize::MAX))
            .then(a.kind.cmp(&b.kind))
            .then(a.by.unwrap_or(i64::MAX).cmp(&b.by.unwrap_or(i64::MAX)))
            .then(b.at.cmp(&a.at))
            .then_with(|| a.key.cmp(&b.key))
    });
    let keys: HashSet<&str> = needs.iter().map(|n| n.key.as_str()).collect();
    let (after, own): (Vec<&Need>, Vec<&Need>) = needs
        .iter()
        .partition(|n| n.follows.as_deref().is_some_and(|k| keys.contains(k)));
    let mut out: Vec<String> = meetings.iter().filter(soon).map(|m| m.key.clone()).collect();
    out.extend(w.full.then(|| FULL.into()));
    out.extend(w.connections.iter().filter(|k| here(k)).cloned());
    for n in own {
        out.push(n.key.clone());
        let next = after.iter().filter(|a| a.follows.as_ref() == Some(&n.key));
        out.extend(next.map(|a| a.key.clone()));
    }
    out.extend(meetings.iter().filter(on).map(|m| m.key.clone()));
    out
}

const NOON: i8 = 13;
const EVENING: i8 = 18;
const MORNING: i8 = 8;

// When Mordin brings a thing up, kept as JSON in the item's `focus`: why it matters then, what the person asks and when
// they need the answer.
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub struct Focus {
    at: i64,
    pub why: Option<String>,
    pub ask: Option<String>,
    pub by: Option<i64>,
}

pub fn focus_of(r: &Row) -> Option<Focus> {
    serde_json::from_str(text(r, "focus")).ok()
}

// Until when a thing stays quiet, None once it is up. What Mordin did not judge within an hour comes up by itself, and
// what always shows is not held.
pub fn comes_up(made: i64, focus: Option<i64>, off: Option<i64>, always: bool, now: i64) -> Option<i64> {
    let held = if always { 0 } else { focus.unwrap_or(made + HOUR) };
    Some(held.max(off.unwrap_or(0))).filter(|t| *t > now)
}

// The tasks of a meeting always show.
pub fn row_comes_up(r: &Row, now: i64) -> Option<i64> {
    let always = !text(r, "meeting_id").is_empty();
    let off = at_time(r.get("snoozed_until"));
    comes_up(made_at(r), focus_of(r).map(|f| f.at), off, always, now)
}

pub fn made_at(r: &Row) -> i64 {
    let made = parse_times(r.get("field_times")).get("source").copied();
    made.unwrap_or_else(|| num(r, "updated_at"))
}

// "noon" or "14:30".
pub fn hour_word(at: i64) -> String {
    Some(clock(at))
        .filter(|c| c != "12:00")
        .unwrap_or_else(|| "noon".into())
}

// The choices of Later. When a person needs the answer by a time, only times before it.
pub fn later(now: i64, by: Option<i64>) -> Vec<(String, i64)> {
    let named = |(label, at): (&str, i64)| (label.to_owned(), at);
    let any = any_time(now).into_iter().map(named);
    let Some(by) = by.filter(|by| *by > now) else {
        return any.collect();
    };
    if day_start(by) != day_start(now) {
        return any.filter(|t| t.1 < by).collect();
    }
    let soon = [("In half an hour", now + HALF_HOUR), ("In an hour", now + HOUR)];
    let mut out: Vec<_> = soon.into_iter().map(named).filter(|t| t.1 < by).collect();
    let last = by - HALF_HOUR;
    if last > out.last().map_or(now, |t| t.1) {
        out.push((format!("Just before {}", hour_word(by)), last));
    }
    out
}

// A part of today that is less than an hour away is left out.
fn any_time(now: i64) -> Vec<(&'static str, i64)> {
    let hour = now + HOUR;
    let (noon, evening) = (at_hour(now, 0, NOON), at_hour(now, 0, EVENING));
    let part = if hour < noon {
        Some(("This afternoon", noon))
    } else {
        (hour < evening).then_some(("This evening", evening))
    };
    let mut out = vec![("In an hour", hour)];
    out.extend(part);
    out.push(("Tomorrow", at_hour(now, 1, MORNING)));
    out
}

const ENDS: [char; 4] = ['.', '?', '!', '…'];

pub fn sentence(text: &str) -> String {
    let text = text.trim();
    if text.ends_with(ENDS) {
        text.to_owned()
    } else {
        format!("{text}.")
    }
}

static REPLY_TO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?i:reply|respond|answer) to (.+)$").unwrap());
// More capitalised words are the rest of the name.
static ABOUT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?: \p{Lu}\S*?)*(, |: | about )(.+)$").unwrap());

// What an ask says: who asks, about what when its title has it, and the line under that. `who` is the first name,
// `people` everyone who waits.
pub fn asks(who: &str, people: &str, title: &str, text: &str) -> (String, String) {
    let (title, text) = (title.trim(), text.trim());
    let to = REPLY_TO
        .captures(title)
        .map_or("", |c| c.get(1).map_or("", |m| m.as_str()));
    let about = to.strip_prefix(who).and_then(|rest| ABOUT.captures(rest));
    let (head, said) = if !people.is_empty() && to.trim_end_matches('.') == people {
        (format!("{who} waits for a reply"), String::new())
    } else if let Some(c) = about {
        if &c[1] == " about " {
            (
                format!("{who} asks about {}", c[2].trim_end_matches(ENDS)),
                String::new(),
            )
        } else {
            (format!("{who} asks"), capital(&sentence(&c[2])))
        }
    } else {
        (format!("{who} asks"), sentence(title))
    };
    let line = if text.is_empty() || text == title {
        said
    } else {
        text.to_owned()
    };
    (head, line)
}
