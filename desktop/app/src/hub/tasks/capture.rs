// What a new task's line says: its title, due time, #tags, estimate and repeat, and how the app says it back. The phone
// has the same in NewTask.kt; both run `shared/fixtures/quick-add.json`.
use std::sync::LazyLock;

use jiff::Zoned;
use regex::Regex;

use super::moves::day_words;
use super::repeat::{parse_repeat, rule_words};
use super::when::{When, on, parse_when, strip_when};
use crate::format::capital;
use crate::hub::plan::{estimate_min, minutes_text, split_estimate, with_estimate};
use crate::time::MORNING;

static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|\s)#([\p{L}\d_-]+)").unwrap());

#[derive(Debug, Default, PartialEq)]
pub struct Capture {
    pub title: String,
    pub at: Option<i64>,
    pub tags: Vec<String>,
    // The "Repeats: ..." line for the notes.
    pub repeat: Option<String>,
    // The typed words that were read as the time.
    pub words: Option<String>,
}

// "tomorrow 10:00" or "every Monday 09:00", with `sep` before the time.
fn when_in(at: Option<i64>, repeat: Option<&str>, now: i64, sep: &str) -> Option<String> {
    let Some(rule) = repeat else {
        return at.map(|at| day_words(at, now, sep));
    };
    let words = rule_words(rule);
    Some(
        words
            .rsplit_once(' ')
            .map_or(words.clone(), |(on, time)| format!("{on}{sep}{time}")),
    )
}

impl Capture {
    // The day and time that were read, as the box shows them.
    pub fn when(&self, now: i64) -> String {
        let when = when_in(self.at, self.repeat.as_deref(), now, " ");
        when.map_or("No date".into(), |w| capital(&w))
    }

    // What else was read: the tags and the estimate.
    pub fn more(&self) -> Vec<String> {
        let tags = self.tags.iter().map(|t| format!("#{t}"));
        tags.chain(estimate_min(&self.title).map(minutes_text)).collect()
    }

    // All of it in one line, without what is not there.
    pub fn reads(&self, now: i64) -> Vec<String> {
        let when = self.at.map(|_| self.when(now));
        when.into_iter().chain(self.more()).collect()
    }

    // What the line after it says.
    pub fn added(&self, now: i64) -> String {
        let when = when_in(self.at, self.repeat.as_deref(), now, " ");
        when.map_or("Added without a date".into(), |w| format!("Added for {w}"))
    }

    // What Mordin says after it.
    pub fn listed(&self, now: i64) -> String {
        let when = when_in(self.at, self.repeat.as_deref(), now, " at ");
        let when = when.map_or("without a date".into(), |w| format!("for {w}"));
        format!(
            "\u{201c}{}\u{201d} is on your list {when}.",
            split_estimate(&self.title).0
        )
    }
}

fn typed_as(text: &str, when: &When) -> String {
    let words: Vec<&str> = when.spans.iter().map(|(a, b)| text[*a..*b].trim()).collect();
    words.join(" ")
}

// `off` holds the words that were read as a time and are none. They stay so while some of them are taken away.
pub fn parse_capture(typed: &str, off: Option<&str>, now: &Zoned) -> Capture {
    let tags = TAG.captures_iter(typed).map(|m| m[1].to_lowercase()).collect();
    let plain = TAG.replace_all(typed, "");
    let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    let meant = |words: &str| off.is_none_or(|off| !off.contains(words));
    let mut new = match parse_repeat(&plain, now).filter(|r| meant(&r.words)) {
        Some(r) => Capture {
            title: r.title,
            at: Some(r.at),
            repeat: Some(r.rule),
            words: Some(r.words),
            ..Capture::default()
        },
        None => {
            let when = parse_when(&plain, now).filter(|w| meant(&typed_as(&plain, w)));
            // Today without a time is only the day.
            let today = || on(now, now.date(), (MORNING, 0));
            Capture {
                title: strip_when(&plain, when.as_ref()),
                at: when.as_ref().and_then(|w| w.at.or_else(today)),
                words: when.as_ref().map(|w| typed_as(&plain, w)),
                ..Capture::default()
            }
        }
    };
    if new.title.is_empty() {
        new.title = if plain.is_empty() { typed.trim().into() } else { plain };
    }
    new.title = with_estimate(&new.title);
    new.tags = tags;
    new
}
