// Dates typed in a task's text ("friday 10", "in 3 days at 15:00", "end of week"), in the time zone of `now`. Spans are
// the bytes of the words read as the date.
use std::sync::LazyLock;

use jiff::civil::Date;
use jiff::{ToSpan, Zoned};
use regex::{Captures, Regex};

use crate::time::{MORNING, TYPED, day_start, hour_minute, local, when};

pub const WEEKDAYS: [&str; 7] = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
];
const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

type Span = (usize, usize);

#[derive(Debug, Default)]
pub struct When {
    // None for "today" without a time, which is no due time.
    pub at: Option<i64>,
    pub spans: Vec<Span>,
}

// A due time in words. A task due at 00:00 has only its day, so it shows no clock time.
pub fn due_when(at: i64, now: i64) -> String {
    if hour_minute(at) != (0, 0) {
        return when(at, now);
    }
    match (day_start(at) - day_start(now) + DAY / 2).div_euclid(DAY) {
        0 => "today".into(),
        1 => "tomorrow".into(),
        -1 => "yesterday".into(),
        2..=6 => local(at).strftime("%a").to_string(),
        _ => local(at).strftime("%-d %b").to_string(),
    }
}

fn re(s: &str) -> Regex {
    Regex::new(s).unwrap()
}

static DATE: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"(?i)\b(today|tomorrow|tmrw|next week|end of (?:the )?week|eow|(?:on )?next (?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?|(?:on )?(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?)\b",
    )
});
static PART: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)\b(?:this |in the )?(morning|noon|lunch|afternoon|evening|tonight)\b"));
static TIME: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)\b(?:at |kl\.? )?([0-9]{1,2})(?:[:.]([0-9]{2}))?\s?(am|pm)?\b"));
// What follows a number that is an amount and not a time.
static UNIT: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)^\s*(?:min|hour|hr|h\b|day|week|%)"));
static RELATIVE: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"(?i)\b(?:in\s+(an?|one|half an?|[0-9]+)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|weeks?)\b(?:\s+from now)?|(an?|one|[0-9]+)\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\s+(?:from now|later)\b)",
    )
});
static EXPLICIT: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)^(?:at|kl)"));
static PREFIX: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)^\s*(?:add a task to|add a task|remind me to|reminder to)\s+"));
static REMINDER: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)[\s,]*(?:and )?(?:set|add) a reminder\s*$"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| re(r"\s{2,}"));

// The hour and minute a match names; None when there is no such time.
pub fn hour_of(h: &str, m: Option<&str>, half: Option<&str>) -> Option<(i8, i8)> {
    let mut hour: i8 = h.parse().ok()?;
    let minute: i8 = m.map_or(Some(0), |m| m.parse().ok())?;
    match half.map(str::to_lowercase).as_deref() {
        Some("pm") if hour < 12 => hour += 12,
        Some("am") if hour == 12 => hour = 0,
        _ => {}
    }
    (hour <= 23 && minute <= 59).then_some((hour, minute))
}

pub fn ms(z: &Zoned) -> i64 {
    z.timestamp().as_millisecond()
}

pub fn on(now: &Zoned, date: Date, (h, m): (i8, i8)) -> Option<i64> {
    let z = date.at(h, m, 0, 0).to_zoned(now.time_zone().clone()).ok()?;
    Some(ms(&z))
}

// 09:00 as it was typed, and not as a day without a time.
fn typed(at: i64, hm: (i8, i8)) -> i64 {
    if hm == (MORNING, 0) { at + TYPED } else { at }
}

fn after(now: &Zoned, days: i64) -> Option<Date> {
    now.date().checked_add(days.days()).ok()
}

fn sunday_zero(now: &Zoned) -> i64 {
    i64::from(now.weekday().to_sunday_zero_offset())
}

fn round_up(t: i64) -> i64 {
    (t + MINUTE - 1).div_euclid(MINUTE) * MINUTE
}

fn span(m: &Captures, offset: usize) -> Span {
    let all = m.get(0).unwrap();
    (offset + all.start(), offset + all.end())
}

// The first time in `text`, past the numbers that are amounts ("90 min").
fn time_in(text: &str) -> Option<Captures<'_>> {
    let mut from = 0;
    while let Some(m) = TIME.captures_at(text, from) {
        let all = m.get(0).unwrap();
        // The space before a unit may be part of the match.
        if !UNIT.is_match(&text[all.end()..]) {
            return Some(m);
        }
        from = all.end();
    }
    None
}

fn explicit(m: &Captures) -> bool {
    m.get(2).is_some() || m.get(3).is_some() || EXPLICIT.is_match(&m[0])
}

fn clock_of(m: &Captures) -> Option<(i8, i8)> {
    hour_of(&m[1], m.get(2).map(|x| x.as_str()), m.get(3).map(|x| x.as_str()))
}

fn relative(text: &str, r: &Captures, now: &Zoned) -> Option<When> {
    let n = r.get(1).or(r.get(3))?.as_str().to_lowercase();
    let unit = r.get(2).or(r.get(4))?.as_str().to_lowercase();
    let (amount, halves) = match n.as_str() {
        "a" | "an" | "one" => (1, 2),
        half if half.starts_with("half") => (0, 1),
        n => {
            let n: i64 = n.parse().ok()?;
            (n, n.checked_mul(2)?)
        }
    };
    let mut spans = vec![span(r, 0)];
    let days = match unit.as_bytes()[0] {
        b'd' => Some(1),
        b'w' => Some(7),
        _ => None,
    };
    if let Some(days) = days.filter(|_| halves != 1) {
        let ahead = jiff::Span::new().try_days(amount.checked_mul(days)?).ok()?;
        let date = now.checked_add(ahead).ok()?;
        let end = r.get(0)?.end();
        let rest = &text[end..];
        if let Some(t) =
            time_in(rest).filter(|t| explicit(t) && rest[..t.get(0).map_or(0, |m| m.start())].trim().is_empty())
        {
            spans.push(span(&t, end));
            let clock = clock_of(&t)?;
            let at = on(now, date.date(), clock)?;
            return Some(When {
                at: Some(typed(at, clock)),
                spans,
            });
        }
        return Some(When {
            at: Some(round_up(ms(&date))),
            spans,
        });
    }
    let one = match unit.as_bytes()[0] {
        b'm' => MINUTE,
        b'h' => HOUR,
        b'd' => DAY,
        _ => 7 * DAY,
    };
    let at = ms(now).checked_add(halves.checked_mul(one / 2)?)?;
    // A time jiff cannot show is no date.
    let at = round_up(at);
    let z = jiff::Timestamp::from_millisecond(at)
        .ok()?
        .to_zoned(now.time_zone().clone());
    Some(When {
        at: Some(typed(at, (z.hour(), z.minute()))),
        spans,
    })
}

fn end_of_week(word: &str) -> bool {
    word == "eow" || word.starts_with("end of")
}

fn weekday(word: &str) -> i64 {
    WEEKDAYS.iter().position(|n| n.starts_with(word)).unwrap_or(0) as i64
}

fn days_of(word: &str, today: i64) -> i64 {
    let week_on = |d: i64| if d == 0 { 7 } else { d };
    let next_monday = week_on((8 - today) % 7);
    match word {
        "today" => 0,
        "tomorrow" | "tmrw" => 1,
        "next week" => next_monday,
        w if end_of_week(w) => {
            if today == 0 {
                -2
            } else {
                5 - today
            }
        }
        w => match w.strip_prefix("next ") {
            Some(day) => next_monday + (weekday(&day[..3]) + 6) % 7,
            None => week_on((weekday(&w[..3]) - today + 7) % 7),
        },
    }
}

fn day_time(text: &str, now: &Zoned) -> Option<When> {
    let day = DATE.captures(text);
    let part = PART.captures(text);
    let end = |m: &Option<Captures>| m.as_ref().map(|m| span(m, 0).1);
    // A bare number is a time only right behind the day or the part of the day.
    let anchor = end(&day).max(end(&part));
    let offset = anchor.unwrap_or(0);
    let time = time_in(&text[offset..]).filter(|t| {
        let before = &text[offset..offset + span(t, 0).0];
        explicit(t) || (anchor.is_some() && before.trim().is_empty())
    });
    if day.is_none() && part.is_none() && time.is_none() {
        return None;
    }
    let mut spans: Vec<Span> = [&day, &part].into_iter().flatten().map(|m| span(m, 0)).collect();
    let mut at = part.as_ref().map(|p| {
        let hour = match p[1].to_lowercase().as_str() {
            "morning" => 9,
            "noon" | "lunch" => 12,
            "afternoon" => 14,
            _ => 19,
        };
        (hour, 0)
    });
    if let Some(t) = &time {
        let (mut h, m) = clock_of(t)?;
        // "this evening at 8" is 20:00.
        if t.get(3).is_none() && at.is_some_and(|(part, _)| part >= 12) && h < 12 {
            h += 12;
        }
        at = Some((h, m));
        spans.push(span(t, offset));
    }
    spans.sort_unstable();
    let word = day.map(|d| {
        let w = d[1].to_lowercase();
        w.strip_prefix("on ").map_or(w.clone(), str::to_string)
    });
    let mut days = word.as_deref().map(|w| days_of(w, sunday_zero(now)));
    let passed = |days: i64, at| Some(on(now, after(now, days)?, at)? <= ms(now));
    if word.as_deref().is_some_and(end_of_week) {
        let at = *at.get_or_insert((17, 0));
        let d = days.unwrap_or(0);
        days = Some(if passed(d, at)? { d + 7 } else { d });
    }
    if at.is_none() && days == Some(0) {
        return Some(When { at: None, spans });
    }
    let hm = at.unwrap_or((MORNING, 0));
    let days = match days {
        Some(d) => d,
        None => i64::from(passed(0, hm)?),
    };
    let due = on(now, after(now, days)?, hm)?;
    Some(When {
        at: Some(at.map_or(due, |hm| typed(due, hm))),
        spans,
    })
}

pub fn parse_when(text: &str, now: &Zoned) -> Option<When> {
    match RELATIVE.captures(text) {
        Some(r) => relative(text, &r, now),
        None => day_time(text, now),
    }
}

// The text without the words read as the date, and without "remind me to" around it.
pub fn strip_when(text: &str, when: Option<&When>) -> String {
    let mut out = text.to_string();
    for (a, b) in when.into_iter().flat_map(|w| w.spans.iter().rev()) {
        out.replace_range(*a..*b, "");
    }
    let out = PREFIX.replace(&out, "");
    let out = REMINDER.replace(&out, "");
    SPACES.replace_all(&out, " ").trim().to_string()
}
