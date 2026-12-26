// The tasks that kept sliding from day to day and wait for your answer: which they are, what Tasks and Home ask about
// them, and what each answer does. The phone has the same in OldTasks.kt; both run `shared/fixtures/old-tasks.json`.
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::actions::{Deed, Shift, reschedule};
use super::moves::{date, first_due, moved_words};
use crate::format::{capital, count_word};
use crate::hub::rows::{deleted, key, slid};
use crate::hub::undo::Change;
use crate::time::{at_clock, at_time, day_start, local};

// With more than this many there is one line in place of a question.
const MANY: usize = 10;
const NO_YEAR: i64 = 300 * 24 * 3_600_000;
pub const TITLE: &str = "Waiting for your answer";
pub const THROUGH: &str = "Go through them";

// It waits for your answer.
pub fn waits(r: &Row) -> bool {
    !deleted(r) && text(r, "status") == "suggested" && slid(r)
}

// The first day it was due.
pub fn since(r: &Row) -> i64 {
    first_due(r)
        .or_else(|| at_time(r.get("rolled_from")))
        .or_else(|| at_time(r.get("at")))
        .unwrap_or(0)
}

// The day its date is read on: within a year of it the date needs no year.
pub fn read_on(at: i64, now: i64) -> i64 {
    if now - at < NO_YEAR { at } else { now }
}

// Those that wait, the oldest first.
pub fn waiting<'a>(items: impl IntoIterator<Item = &'a Row>) -> Vec<Row> {
    let mut out: Vec<Row> = items.into_iter().filter(|r| waits(r)).cloned().collect();
    out.sort_by_cached_key(|r| (since(r), key(r)));
    out
}

// What Tasks and Home ask: about the oldest one, or one line for more than ten.
#[derive(Debug, Clone)]
pub enum Asks {
    One(Box<Row>),
    Many { n: usize, oldest: i64 },
}

pub fn asks<'a>(items: impl IntoIterator<Item = &'a Row>) -> Option<Asks> {
    let all = waiting(items);
    let first = all.first()?;
    Some(if all.len() > MANY {
        Asks::Many {
            n: all.len(),
            oldest: since(first),
        }
    } else {
        Asks::One(Box::new(first.clone()))
    })
}

pub fn question(r: &Row, now: i64) -> String {
    format!(
        "It was first due on {} and moved three times. Do you still want to do it?",
        date(since(r), read_on(since(r), now))
    )
}

pub fn many_words(n: usize, oldest: i64, now: i64) -> (String, String) {
    (
        format!("{n} tasks were due while you were away"),
        format!("The oldest is from {}", date(oldest, read_on(oldest, now))),
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Drop,
    Today,
    Another(Shift),
}

// The days of Another day.
pub const DAYS: [(&str, Shift); 3] = [
    ("Tomorrow", Shift::Tomorrow),
    ("Next week", Shift::NextWeek),
    ("In a month", Shift::Month),
];

impl Answer {
    // "tomorrow", "next week" or "13 February".
    fn day(shift: Shift, now: i64) -> String {
        if shift == Shift::NextWeek {
            return "next week".into();
        }
        moved_words(shift.at(now), now).replacen("Moved to ", "", 1)
    }

    pub fn said(self, n: usize, now: i64) -> String {
        let day = |shift| Self::day(shift, now);
        match (self, n) {
            (Self::Drop, 1) => "Dropped".into(),
            (Self::Today, 1) => "It is on today’s list".into(),
            (Self::Another(shift), 1) => format!("Moved to {}", day(shift)),
            (Self::Drop, _) => format!("{n} tasks dropped"),
            (Self::Today, _) => format!("{n} tasks moved to today"),
            (Self::Another(shift), _) => format!("{n} tasks moved to {}", day(shift)),
        }
    }

    // What the page says once nothing waits any more.
    pub fn over(self, n: usize, now: i64) -> String {
        let (who, is, has, them) = if n == 1 {
            ("The task".to_owned(), "is", "has", "it")
        } else {
            (format!("The {n} tasks"), "are", "have", "them")
        };
        match self {
            Self::Drop => format!("{ALL_ANSWERED} {who} {is} dropped, and you find {them} under Finished."),
            Self::Today => format!("{ALL_ANSWERED} {who} {is} on today’s list."),
            Self::Another(shift) => format!("{ALL_ANSWERED} {who} {has} moved to {}.", Self::day(shift, now)),
        }
    }

    // One change for each task. Every answer but Drop clears the earlier moves, so it is a normal task again. A dropped
    // one keeps them, which is how Finished knows it.
    pub fn deed(self, rows: &[Row], now: i64) -> Deed {
        let today = |r: &Row| at_time(r.get("at")).map_or(day_start(now), |at| at_clock(day_start(now), at));
        let each = |patch: &dyn Fn(&Row) -> Value| rows.iter().map(|r| Change::new("items", r, patch(r))).collect();
        Deed {
            said: self.said(rows.len(), now),
            changes: match self {
                Self::Drop => each(&|_| json!({ "status": "dismissed" })),
                Self::Today => {
                    each(&|r| json!({ "status": "open", "at": today(r), "rolls": null, "rolled_from": null }))
                }
                Self::Another(shift) => reschedule(rows, shift.at(now), now).changes,
            },
        }
    }
}

pub const ALL_ANSWERED: &str = "Every old task has an answer.";

// Do today asks once more above ten.
pub fn asks_again(answer: Answer, n: usize) -> bool {
    answer == Answer::Today && n > MANY
}

// `today` is how many tasks today has already.
pub fn again_words(today: usize) -> String {
    let has = match today {
        0 => return "You can also tick only the ones that matter.".into(),
        1 => "one task".into(),
        n => format!("{} tasks", count_word(n)),
    };
    format!("You have {has} today already. You can also tick only the ones that matter.")
}

// One task is named, as its card may be gone or show the next one.
pub fn failed_words(titles: &[String]) -> String {
    let (tasks, them) = match titles {
        [one] => (one.clone(), "it"),
        _ => (format!("{} tasks", capital(&count_word(titles.len()))), "them"),
    };
    format!("{tasks} could not be saved, because this Mac could not write {them} down.")
}

// The start of the month a time is in.
pub fn month_start(at: i64) -> i64 {
    let days = i64::from(local(at).day()) - 1;
    crate::time::at_hour(at, -days, 0)
}
