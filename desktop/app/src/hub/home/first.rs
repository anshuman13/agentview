// What stands first on Home, until when it can be put off, and the words of an ask. The phone has the same in
// HomeFirst.kt; both run `shared/fixtures/home-first.json`.
use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;

use crate::format::capital;
use crate::time::at_hour;

const MIN: i64 = 60_000;
// A meeting that starts within this time comes first.
const SOON: i64 = 30 * MIN;
// How long after its start one you have not joined keeps its place.
const LATE_JOIN: i64 = 10 * MIN;
pub const OFFLINE: &str = "offline";
pub const FULL: &str = "full";

// The order of what waits.
#[allow(
    dead_code,
    reason = "the shared cases have a finished meeting and a task that may be done too"
)]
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
    Setup,
}

#[derive(Debug, Clone)]
pub struct Need {
    pub key: String,
    pub kind: Kind,
    pub at: i64,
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
        a.kind
            .cmp(&b.kind)
            .then(b.at.cmp(&a.at))
            .then_with(|| a.key.cmp(&b.key))
    });
    let mut out: Vec<String> = meetings.iter().filter(soon).map(|m| m.key.clone()).collect();
    out.extend(w.full.then(|| FULL.into()));
    out.extend(w.connections.iter().filter(|k| here(k)).cloned());
    out.extend(needs.into_iter().map(|n| n.key.clone()));
    out.extend(meetings.iter().filter(on).map(|m| m.key.clone()));
    out
}

const NOON: i8 = 13;
const EVENING: i8 = 18;
const MORNING: i8 = 8;

// The choices of Later. A part of today that is less than an hour away is left out.
pub fn later(now: i64) -> Vec<(&'static str, i64)> {
    let hour = now + 60 * MIN;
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

fn sentence(text: &str) -> String {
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
