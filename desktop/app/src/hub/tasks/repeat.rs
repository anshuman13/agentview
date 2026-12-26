// Repeating tasks: the "Repeats: every monday 09:00" line at the top of a task's notes, read from typed text, made from
// a due time, and turned into the next copy when the task is done.
use std::sync::LazyLock;

use hubstore::sync::{Row, num, text};
use jiff::civil::Date;
use jiff::{ToSpan, Zoned};
use regex::{Captures, Regex};

use super::when::{WEEKDAYS, hour_of, ms, on};
use crate::format::capital;
use crate::time::{at_time, local};

static RULE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\bevery\s+(day|weekday|week|month\s+on\s+the\s+([0-9]{1,2})(?:st|nd|rd|th)?|(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?)\b(?:\s+(?:at\s+)?([0-9]{1,2})(?:[:.]([0-9]{2}))?\s?(am|pm)?\b)?",
    )
    .unwrap()
});

#[derive(Clone, Copy)]
enum On {
    Day,
    Weekday,
    // Sunday is 0.
    Week(usize),
    Month(i8),
}

struct Rule {
    on: On,
    time: (i8, i8),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cadence {
    Never,
    Daily,
    Weekdays,
    Weekly,
    Monthly,
    Custom,
}

// How a task can repeat from its menu.
pub const REPEATS: [Cadence; 4] = [Cadence::Daily, Cadence::Weekdays, Cadence::Weekly, Cadence::Monthly];

fn ordinal(n: i8) -> String {
    let end = match (n % 100, n % 10) {
        (11..=13, _) => "th",
        (_, 1) => "st",
        (_, 2) => "nd",
        (_, 3) => "rd",
        _ => "th",
    };
    format!("{n}{end}")
}

fn dow(d: Date) -> usize {
    d.weekday().to_sunday_zero_offset() as usize
}

impl Rule {
    fn line(&self) -> String {
        let on = match self.on {
            On::Day => "day".to_string(),
            On::Weekday => "weekday".into(),
            On::Week(d) => WEEKDAYS[d].into(),
            On::Month(d) => format!("month on the {}", ordinal(d)),
        };
        format!("Repeats: every {on} {:02}:{:02}", self.time.0, self.time.1)
    }

    fn next_after(&self, after: &Zoned) -> Option<i64> {
        let start = after.date();
        (0..400i64)
            .filter_map(|k| match self.on {
                // A month without that day has it on its last one.
                On::Month(day) => {
                    let month = start.first_of_month().checked_add(k.months()).ok()?;
                    month.with().day(day.min(month.days_in_month())).build().ok()
                }
                on => {
                    let d = start.checked_add(k.days()).ok()?;
                    let hit = match on {
                        On::Weekday => (1..=5).contains(&dow(d)),
                        On::Week(w) => dow(d) == w,
                        _ => true,
                    };
                    hit.then_some(d)
                }
            })
            .filter_map(|d| on(after, d, self.time))
            .find(|t| *t > ms(after))
    }
}

fn read(m: &Captures, now: &Zoned) -> Option<Rule> {
    let time = match m.get(4) {
        Some(h) => hour_of(h.as_str(), m.get(5).map(|x| x.as_str()), m.get(6).map(|x| x.as_str()))?,
        None => (9, 0),
    };
    let on = match m[1].to_lowercase().as_str() {
        "day" => On::Day,
        "weekday" => On::Weekday,
        // The weekday the time comes on next.
        "week" => {
            let next = Rule { on: On::Day, time }.next_after(now)?;
            let next = jiff::Timestamp::from_millisecond(next).ok()?;
            On::Week(dow(next.to_zoned(now.time_zone().clone()).date()))
        }
        _ => match (m.get(2), m.get(3)) {
            (Some(d), _) => On::Month(d.as_str().parse().ok().filter(|d| (1..=31).contains(d))?),
            (_, Some(w)) => {
                let w = w.as_str()[..3].to_lowercase();
                On::Week(WEEKDAYS.iter().position(|n| n.starts_with(&w))?)
            }
            _ => return None,
        },
    };
    Some(Rule { on, time })
}

pub struct Repeat {
    pub title: String,
    // What was typed for the rule.
    pub words: String,
    pub rule: String,
    pub at: i64,
}

// "Standup every weekday 9:30" as a title, its rule line and the first time.
pub fn parse_repeat(typed: &str, now: &Zoned) -> Option<Repeat> {
    let m = RULE.captures(typed)?;
    let rule = read(&m, now)?;
    let all = m.get(0)?;
    let rest = [&typed[..all.start()], &typed[all.end()..]].join(" ");
    let title = rest.split_whitespace().collect::<Vec<_>>().join(" ");
    let at = rule.next_after(now)?;
    (!title.is_empty()).then(|| Repeat {
        title,
        words: all.as_str().to_string(),
        rule: rule.line(),
        at,
    })
}

pub fn is_repeat(notes: &str) -> bool {
    notes.trim_start().starts_with("Repeats:")
}

// "every Monday 09:00", for a rule line.
pub fn rule_words(rule: &str) -> String {
    let words = rule.trim_start_matches("Repeats:").split_whitespace();
    let words = words.map(|w| {
        if WEEKDAYS.contains(&w) {
            capital(w)
        } else {
            w.to_owned()
        }
    });
    words.collect::<Vec<_>>().join(" ")
}

// "Every Wednesday", for the rule at the top of the notes.
pub fn repeat_words(notes: &str) -> String {
    static EVERY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bevery\s+(\w+)").unwrap());
    let line = notes.trim_start().lines().next().unwrap_or_default();
    let Some(word) = EVERY.captures(line).map(|c| c[1].to_lowercase()) else {
        return "Repeats".into();
    };
    let day = WEEKDAYS.contains(&word.as_str());
    format!("Every {}", if day { capital(&word) } else { word })
}

fn rule_of(notes: &str, now: &Zoned) -> Option<Rule> {
    if !is_repeat(notes) {
        return None;
    }
    read(&RULE.captures(notes.trim_start().lines().next()?)?, now)
}

// The notes with `rule` as their first line in place of the one there, or without one.
pub fn with_rule(notes: &str, rule: Option<&str>) -> String {
    let rest = if is_repeat(notes) {
        notes.trim_start().split_once('\n').map_or("", |x| x.1)
    } else {
        notes
    };
    match rule {
        Some(rule) if rest.is_empty() => rule.to_string(),
        Some(rule) => format!("{rule}\n{rest}"),
        None => rest.to_string(),
    }
}

// The rule line that repeats at the due time, or at 09:00 from today without one.
pub fn cadence_line(c: Cadence, at: Option<&Zoned>, now: &Zoned) -> Option<String> {
    let d = at.unwrap_or(now);
    let on = match c {
        Cadence::Daily => On::Day,
        Cadence::Weekdays => On::Weekday,
        Cadence::Weekly => On::Week(dow(d.date())),
        Cadence::Monthly => On::Month(d.day()),
        Cadence::Never | Cadence::Custom => return None,
    };
    let time = at.map_or((9, 0), |a| (a.hour(), a.minute()));
    Some(Rule { on, time }.line())
}

// The same rule in words, without its time: "Every Wednesday", "Every month on the 13th".
pub fn cadence_words(c: Cadence, at: Option<&Zoned>, now: &Zoned) -> String {
    let d = at.unwrap_or(now);
    match c {
        Cadence::Daily => "Every day".into(),
        Cadence::Weekdays => "Every weekday".into(),
        Cadence::Weekly => format!("Every {}", d.strftime("%A")),
        Cadence::Monthly => format!("Every month on the {}", ordinal(d.day())),
        Cadence::Never | Cadence::Custom => String::new(),
    }
}

pub fn cadence_of(notes: &str, at: Option<&Zoned>, now: &Zoned) -> Cadence {
    if !is_repeat(notes) {
        return Cadence::Never;
    }
    let Some(rule) = rule_of(notes, at.unwrap_or(now)) else {
        return Cadence::Custom;
    };
    let due = at.map(Zoned::date);
    match rule.on {
        On::Day => Cadence::Daily,
        On::Weekday => Cadence::Weekdays,
        On::Week(w) if due.is_none_or(|d| dow(d) == w) => Cadence::Weekly,
        // A rule on the 31st is monthly on the last day of a shorter month too.
        On::Month(day) if due.is_none_or(|d| d.day() == day || (d.day() == d.days_in_month() && day > d.day())) => {
            Cadence::Monthly
        }
        _ => Cadence::Custom,
    }
}

// The notes for a task that moves to another due time, when its rule moves with it.
pub fn move_rule(notes: &str, from: Option<&Zoned>, to: &Zoned) -> Option<String> {
    let line = cadence_line(cadence_of(notes, from, to), Some(to), to)?;
    Some(with_rule(notes, Some(&line))).filter(|n| n != notes)
}

// The rule's first time after both the due time and now.
pub fn skip_target(row: &Row, now: i64) -> Option<i64> {
    let from = at_time(row.get("at")).unwrap_or(now).max(now);
    rule_of(text(row, "text"), &local(now))?.next_after(&local(from))
}

// When the next copy of a done task is due; None for a task that does not repeat or has that copy already.
pub fn next_repeat(row: &Row, now: i64, rows: &[Row]) -> Option<i64> {
    let at = skip_target(row, now)?;
    let same = |k| rows_eq(row, k);
    let there = rows.iter().any(|x| {
        same(x) && text(x, "id") != text(row, "id") && num(x, "deleted") == 0 && at_time(x.get("at")) == Some(at)
    });
    (!there).then_some(at)
}

fn rows_eq(a: &Row, b: &Row) -> bool {
    text(b, "status") == "open" && ["profile", "title", "text"].iter().all(|k| text(a, k) == text(b, k))
}
