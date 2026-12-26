// The one question the Memory page has: a suggestion, two memories that disagree, or one that may be out of date with
// the reason to ask. The phone has the same rules in `MemoryAsk.kt`, and both are checked by
// shared/fixtures/memory-ask.json and memory-from.json.
use std::collections::HashSet;
use std::sync::LazyLock;

use hubstore::sync::{Row, num, parse_times, text};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::rules::{chat_title, is_said};
use crate::format::count_word;
use crate::hub::rows::{deleted, key, live};
use crate::hub::tasks::moves::date;
use crate::hub::tasks::pages::days_from;
use crate::hub::undo::Change;
use crate::hub::wiki::claims::{RETIRE_AFTER, USED_WITHIN, chat_of, key_words, link, past_age, state};
use crate::hub::wiki::rules::{
    approve_changes, current_claim, memory_claim, page_of, proposals, replaced_claim, sources_of,
};
use crate::time::{day_start, local};

// How much of the longer one's words two memories share before they can disagree.
const ALIKE: f64 = 0.75;

static NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d+(?:[.:]\d+)*").unwrap());
static NOT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(?:never|not|no|without|avoid|don['’]?t|doesn['’]?t)\b").unwrap());

// `Doubt` in shared/wiki/doubt.ts: what a chat found, when you answered, and the memories this one may stand beside.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Doubt {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub found: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settled: Option<i64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub beside: Vec<String>,
    // The words before you changed them, and when you did.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<Before>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Before {
    pub at: i64,
    pub text: String,
}

impl Doubt {
    pub fn of(f: &Row) -> Self {
        serde_json::from_str(text(f, "doubt")).unwrap_or_default()
    }

    fn text(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }

    // Answered now, so the reason to ask is gone.
    fn settle(&self, now: i64) -> Self {
        Self {
            settled: Some(now),
            beside: self.beside.clone(),
            before: self.before.clone(),
            ..Self::default()
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Ask {
    // Nothing was ever remembered.
    First,
    Nothing,
    Suggested { fact: Row, old: Option<Row> },
    // The newer one first.
    Disagree { new: Row, old: Row },
    Old { fact: Row, why: String },
}

impl Ask {
    // Which question it is, for what follows another one on the page.
    pub fn id(&self) -> String {
        match self {
            Self::First => "first".into(),
            Self::Nothing => "nothing".into(),
            Self::Suggested { fact, .. } => format!("suggested:{}", key(fact)),
            Self::Disagree { new, old } => format!("disagree:{}:{}", key(new), key(old)),
            Self::Old { fact, .. } => format!("old:{}", key(fact)),
        }
    }
}

// The memory with `first` as its key is asked about before the other suggestions.
pub fn ask(facts: &[Row], first: Option<&str>, now: i64) -> Ask {
    let ours = |f: &&Row| page_of(f).is_none();
    let waiting: Vec<&Row> = proposals(facts).into_iter().filter(ours).collect();
    let asked = waiting.iter().find(|f| Some(key(f).as_str()) == first);
    if let Some(f) = asked.or(waiting.first()) {
        return Ask::Suggested {
            fact: (*f).clone(),
            old: replaced_claim(f, facts).cloned(),
        };
    }
    let current = current_claim(facts);
    let told: Vec<&Row> = live(facts)
        .filter(ours)
        .filter(|f| current(f) && link(f, "contested").is_none())
        .collect();
    if let Some((new, old)) = clash(&told) {
        return Ask::Disagree {
            new: new.clone(),
            old: old.clone(),
        };
    }
    if let Some((f, why)) = out_of_date(facts, &told, now) {
        return Ask::Old { fact: f.clone(), why };
    }
    let any = facts
        .iter()
        .filter(ours)
        .any(|f| !deleted(f) && state(f) != Some("rejected"));
    if any { Ask::Nothing } else { Ask::First }
}

struct Said {
    words: HashSet<String>,
    numbers: HashSet<String>,
    not: bool,
}

impl Said {
    fn of(t: &str) -> Self {
        let mut words = key_words(&NOT.replace_all(t, " "));
        words.retain(|w| w.chars().any(char::is_alphabetic));
        Self {
            words,
            numbers: NUMBER.find_iter(t).map(|m| m.as_str().to_owned()).collect(),
            not: NOT.is_match(t),
        }
    }

    // About the same thing, with other numbers or with a "never" in one of them.
    fn disagrees(&self, other: &Self) -> bool {
        let (a, b) = (self.words.len(), other.words.len());
        let shared = self.words.intersection(&other.words).count();
        let alike = a >= 2 && b >= 2 && shared as f64 / a.max(b) as f64 >= ALIKE;
        let numbers = !self.numbers.is_empty() && !other.numbers.is_empty() && self.numbers != other.numbers;
        alike && (numbers || self.not != other.not)
    }
}

// The two that disagree, with the newest one first.
fn clash<'a>(told: &[&'a Row]) -> Option<(&'a Row, &'a Row)> {
    let mut all: Vec<(&Row, Said, Doubt)> = told
        .iter()
        .map(|f| (*f, Said::of(text(f, "text")), Doubt::of(f)))
        .collect();
    all.sort_by_key(|x| -num(x.0, "at"));
    all.iter().enumerate().find_map(|(i, (a, said, doubt))| {
        let other = all[i + 1..].iter().find(|(b, other, kept)| {
            let beside = |d: &Doubt, f: &Row| d.beside.iter().any(|id| id == text(f, "id"));
            text(a, "profile") == text(b, "profile") && !beside(doubt, b) && !beside(kept, a) && said.disagrees(other)
        })?;
        Some((*a, other.0))
    })
}

fn day_of(at: i64, now: i64) -> String {
    match days_from(at, now) {
        0 => "today".into(),
        1 => "yesterday".into(),
        2..=6 => local(at).strftime("%A").to_string(),
        _ => date(at, now),
    }
}

pub fn on_day(at: i64, now: i64) -> String {
    let day = day_of(at, now);
    if days_from(at, now) < 2 {
        day
    } else {
        format!("on {day}")
    }
}

// The memory that may not be true any more and why. You are asked about one a day at most, and not about one you
// answered in the last 90 days.
fn out_of_date<'a>(facts: &[Row], told: &[&'a Row], now: i64) -> Option<(&'a Row, String)> {
    let today = day_start(now);
    if facts
        .iter()
        .any(|f| page_of(f).is_none() && Doubt::of(f).settled.is_some_and(|at| at >= today))
    {
        return None;
    }
    let mut found: Vec<(i64, &Row, String)> = told
        .iter()
        .filter_map(|f| {
            let d = Doubt::of(f);
            Some((d.at?, *f, d.found.filter(|t| !t.is_empty())?))
        })
        .collect();
    found.sort_by_key(|x| x.0);
    if let Some((at, f, what)) = found.into_iter().next() {
        return Some((f, format!("A chat wrote {} that {what}.", on_day(at, now))));
    }
    // While no chat is told anything, that this one is not told says nothing.
    let lately = |f: &Row| num(f, "used_at") > 0 && now - num(f, "used_at") <= USED_WITHIN;
    let mut unused: Vec<&Row> = told
        .iter()
        .copied()
        .filter(|f| {
            past_age(f, now)
                && Doubt::of(f).settled.is_none_or(|at| now - at > RETIRE_AFTER)
                && told
                    .iter()
                    .any(|o| text(o, "profile") == text(f, "profile") && lately(o))
        })
        .collect();
    unused.sort_by_key(|f| num(f, "at"));
    let f = unused.first()?;
    let why = match num(f, "used_at") {
        0 => "New chats are not told this any more.".into(),
        at => format!("No chat was told this since {}.", date(at, now)),
    };
    Some((f, why))
}

// Where a memory came from: the line, and the sentence it was made of.
#[derive(Debug, PartialEq)]
pub struct From {
    pub head: String,
    pub words: Option<String>,
    // The session id of its chat.
    pub chat: Option<String>,
}

pub fn from(f: &Row, now: i64) -> From {
    if let Some(b) = Doubt::of(f).before {
        return From {
            head: format!("You changed it {}", on_day(b.at, now)),
            words: Some(format!("Before: {}", b.text)),
            chat: None,
        };
    }
    // Still true gives a memory a new date, so the day it was made is asked first.
    let times = parse_times(f.get("field_times"));
    let made = times.get("added_by").copied().filter(|t| *t > 0);
    let at = made.unwrap_or_else(|| num(f, "at"));
    let day = if at > 0 {
        format!(", {}", day_of(at, now))
    } else {
        String::new()
    };
    let why = Some(text(f, "why")).filter(|w| !w.is_empty()).map(str::to_owned);
    if let Some(chat) = chat_of(f) {
        let place = chat_title(f).unwrap_or_else(|| "a chat".into());
        let who = if is_own(f) {
            "You wrote in"
        } else {
            "Claude suggested this in"
        };
        return From {
            head: format!("{who} {place}{day}"),
            words: why,
            chat: Some(chat.to_owned()),
        };
    }
    let label = sources_of(f)
        .into_iter()
        .map(|s| s.label)
        .find(|l| !l.trim().is_empty());
    let yours = text(f, "added_by") == "you";
    From {
        head: format!("From {}{day}", label.unwrap_or_else(|| "Memory".into())),
        words: why.or_else(|| yours.then(|| "Written by you".into())),
        chat: None,
    }
}

// Whether the sentence it came from is yours.
fn is_own(f: &Row) -> bool {
    let sources: Value = serde_json::from_str(text(f, "sources")).unwrap_or_default();
    is_said(f) || sources[0]["own"] == true
}

// "Two more wait in Memory", for the chat that asks about one of them.
pub fn more_wait(n: usize) -> Option<String> {
    let waits = if n == 1 { "waits" } else { "wait" };
    (n > 0).then(|| format!("{} more {waits} in Memory", crate::format::capital(&count_word(n))))
}

pub fn still_true(f: &Row, now: i64) -> Change {
    let doubt = Doubt::of(f).settle(now).text();
    Change::new("facts", f, json!({ "at": now, "doubt": doubt }))
}

pub fn retired(f: &Row, now: i64) -> Change {
    let doubt = Doubt::of(f).settle(now).text();
    Change::new("facts", f, json!({ "state": "retired", "doubt": doubt }))
}

// It counts as new, so that the hub does not retire it again for its age.
pub fn restored(f: &Row, now: i64) -> Change {
    Change::new("facts", f, json!({ "state": null, "at": now }))
}

pub fn corrected(f: &Row, words: &str, now: i64) -> Change {
    let doubt = Doubt {
        before: Some(Before {
            at: now,
            text: text(f, "text").to_owned(),
        }),
        ..Doubt::of(f).settle(now)
    };
    let mut patch = json!({ "text": words, "at": now, "doubt": doubt.text() });
    // What was contested is the words before.
    if link(f, "contested").is_some() {
        patch["contested"] = Value::Null;
    }
    Change::new("facts", f, patch)
}

// A suggestion with the words you gave it.
pub fn approved(f: &Row, words: Option<&str>, facts: &[Row], now: i64) -> Vec<Change> {
    let mut out = approve_changes(f, &[], facts, now);
    if let Some(words) = words.filter(|w| *w != text(f, "text")) {
        out[0].patch.insert("text".into(), json!(words));
        out[0].undo.insert("text".into(), json!(text(f, "text")));
    }
    out
}

// One of the two that disagree stays, and it is pinned when the other one was.
pub fn keep_one(kept: &Row, other: &Row, now: i64) -> Vec<Change> {
    let mut out = vec![Change::new(
        "facts",
        other,
        json!({ "superseded_by": text(kept, "id") }),
    )];
    if num(other, "pinned") > 0 && num(kept, "pinned") == 0 {
        out.push(Change::new("facts", kept, json!({ "pinned": now })));
    }
    out
}

pub fn keep_both(new: &Row, old: &Row) -> Change {
    let mut doubt = Doubt::of(new);
    doubt.beside.push(text(old, "id").to_owned());
    Change::new("facts", new, json!({ "doubt": doubt.text() }))
}

// A memory you wrote, in place of `old`: none, the one it restates, or the two that disagreed.
pub fn written(id: String, words: &str, profile: &str, old: &[&Row], now: i64) -> Vec<Change> {
    let Some(fact) = memory_claim(id, words, profile, now) else {
        return Vec::new();
    };
    let mut patch = json!({});
    if let Some(first) = old.first() {
        patch["replaces"] = json!(text(first, "id"));
    }
    if old.iter().any(|f| num(f, "pinned") > 0) {
        patch["pinned"] = json!(now);
    }
    let gone = json!({ "superseded_by": text(&fact, "id") });
    let mut out: Vec<Change> = old.iter().map(|f| Change::new("facts", f, gone.clone())).collect();
    out.push(Change::added("facts", fact, patch));
    out
}
