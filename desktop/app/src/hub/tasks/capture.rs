// What a new task's line says: its title, due time, #tags, estimate and repeat.
use std::sync::LazyLock;

use jiff::Zoned;
use regex::Regex;

use super::repeat::parse_repeat;
use super::when::{parse_when, strip_when};
use crate::hub::plan::with_estimate;

static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|\s)#([\p{L}\d_-]+)").unwrap());

#[derive(Debug, Default, PartialEq)]
pub struct Capture {
    pub title: String,
    pub at: Option<i64>,
    pub tags: Vec<String>,
    // The "Repeats: ..." line for the notes.
    pub repeat: Option<String>,
}

pub fn parse_capture(typed: &str, now: &Zoned) -> Capture {
    let tags = TAG.captures_iter(typed).map(|m| m[1].to_lowercase()).collect();
    let plain = TAG.replace_all(typed, "");
    let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    let (title, at, repeat) = match parse_repeat(&plain, now) {
        Some(r) => (r.title, Some(r.at), Some(r.rule)),
        None => {
            let when = parse_when(&plain, now);
            let title = strip_when(&plain, when.as_ref());
            (
                if title.is_empty() { plain } else { title },
                when.and_then(|w| w.at),
                None,
            )
        }
    };
    let title = if title.is_empty() { typed.trim() } else { &title };
    Capture {
        title: with_estimate(title),
        at,
        tags,
        repeat,
    }
}
