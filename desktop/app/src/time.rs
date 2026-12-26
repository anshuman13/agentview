// Local time in the Mac's time zone, and the one way the app writes it: 24 hours, the day before the month, and the year
// only when it is not this one.
use std::time::{SystemTime, UNIX_EPOCH};

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, Zoned};
use serde_json::Value;

use crate::format::capital;

pub const MORNING: i8 = 9;
pub const EVENING: i8 = 19;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn local(ms: i64) -> Zoned {
    Timestamp::from_millisecond(ms)
        .unwrap_or(Timestamp::UNIX_EPOCH)
        .to_zoned(TimeZone::system())
}

// A due time at 09:00 is a day without a time. One that somebody typed is saved a second later, so that both can be
// told apart.
pub const TYPED: i64 = 1000;

// The seconds of a time, which a move to another day keeps.
fn seconds(t: i64) -> i64 {
    t.rem_euclid(60_000)
}

fn ms(z: &Zoned) -> i64 {
    z.timestamp().as_millisecond()
}

// `hour` o'clock `days` after the day of `ms`.
pub fn at_hour(ms_at: i64, days: i64, hour: i8) -> i64 {
    let date = local(ms_at).date();
    let day = date.checked_add(jiff::Span::new().days(days)).unwrap_or(date);
    day.at(hour, 0, 0, 0)
        .to_zoned(TimeZone::system())
        .map_or(ms_at, |z| ms(&z))
}

pub fn day_start(t: i64) -> i64 {
    at_hour(t, 0, 0)
}

pub fn day_end(t: i64) -> i64 {
    at_hour(t, 1, 0)
}

pub fn hour_minute(t: i64) -> (i8, i8) {
    let z = local(t);
    (z.hour(), z.minute())
}

// The same clock time as `from` (or now) on the day of `now`, never before now.
pub fn today_at(from: Option<i64>, now: i64) -> i64 {
    let (h, m) = hour_minute(from.unwrap_or(now));
    let t = at_hour(now, 0, 0) + (i64::from(h) * 60 + i64::from(m)) * 60_000 + from.map_or(0, seconds);
    t.max(now)
}

// The clock time of `from` on the day of `day`.
pub fn at_clock(day: i64, from: i64) -> i64 {
    let (h, m) = hour_minute(from);
    let at = local(day).date().at(h, m, 0, 0).to_zoned(TimeZone::system());
    at.map_or(day, |z| ms(&z) + seconds(from))
}

pub fn clock(t: i64) -> String {
    local(t).strftime("%H:%M").to_string()
}

// "8:30" or "08:30" as "08:30"; anything else is not a time.
pub fn clock_text(t: &str) -> Option<String> {
    let (h, m) = t.trim().split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60 && t.trim().len() <= 5).then(|| format!("{h:02}:{m:02}"))
}

fn written(d: Date, form: &str, now: i64) -> String {
    let year = if d.year() == local(now).year() { "" } else { " %Y" };
    d.strftime(&format!("{form}{year}")).to_string()
}

// "22 Dec", or "22 Dec 2025".
pub fn day(t: i64, now: i64) -> String {
    written(local(t).date(), "%-d %b", now)
}

// "Today", "Yesterday", "Tuesday 22 December" or "22 December 2025", as `dayName` on the phone.
pub fn whole_day(t: i64, now: i64) -> String {
    let (d, today) = (local(t).date(), local(now).date());
    if d == today {
        return "Today".into();
    }
    if today.yesterday().is_ok_and(|y| y == d) {
        return "Yesterday".into();
    }
    let form = if d.year() == today.year() {
        "%A %-d %B"
    } else {
        "%-d %B %Y"
    };
    d.strftime(form).to_string()
}

// "December", or "December 2025".
pub fn month(t: i64, now: i64) -> String {
    written(local(t).date(), "%B", now)
}

// "Tue 22 Dec".
pub fn week_day(t: i64, now: i64) -> String {
    written(local(t).date(), "%a %-d %b", now)
}

// "21:09" today, else "22 Dec 21:09".
pub fn stamp(t: i64, now: i64) -> String {
    if day_start(t) == day_start(now) {
        return clock(t);
    }
    format!("{} {}", day(t, now), clock(t))
}

// `day` of a YYYY-MM-DD day, and the text itself when it is none.
pub fn day_text(text: &str, now: i64) -> String {
    let date = text.parse::<Date>();
    date.map_or_else(|_| text.to_owned(), |d| written(d, "%-d %b", now))
}

// A local date and time without a zone ("2026-12-03T08:30:00") or an instant with one.
pub fn parse(s: &str) -> Option<i64> {
    if let Ok(t) = s.parse::<Timestamp>() {
        return Some(t.as_millisecond());
    }
    let dt: DateTime = s.parse().ok()?;
    dt.to_zoned(TimeZone::system()).ok().map(|z| ms(&z))
}

// A row's time field: a number, or a date string as web's `atTime` reads it.
pub fn at_time(v: Option<&Value>) -> Option<i64> {
    match v? {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) if !s.is_empty() => s.parse::<f64>().ok().map(|f| f as i64).or_else(|| parse(s)),
        _ => None,
    }
}

// Web's `when`: "this morning", "11:00", "tomorrow 09:30", "Fri 14:00" or "3 Dec".
pub fn when(at: i64, now: i64) -> String {
    let d = local(at);
    let days = (day_start(at) - day_start(now) + 43_200_000).div_euclid(86_400_000);
    let part = match (d.hour(), d.minute()) {
        (MORNING, 0) => Some("morning"),
        (EVENING, 0) => Some("evening"),
        _ => None,
    };
    let time = part.map_or_else(|| clock(at), str::to_string);
    match days {
        0 => part.map_or(time, |p| format!("this {p}")),
        1 => format!("tomorrow {time}"),
        -1 => format!("yesterday {time}"),
        2..=6 => format!("{} {time}", d.strftime("%a")),
        _ => day(at, now),
    }
}

// Web's `meetingWhen`: the clock with the day ("Tomorrow 09:30", "Fri 14:00", "3 Dec 10:00"), capitalised.
pub fn meeting_when(at: i64, now: i64) -> String {
    let d = local(at);
    let days = (day_start(at) - day_start(now) + 43_200_000).div_euclid(86_400_000);
    let time = clock(at);
    let s = match days {
        0 => time,
        1 => format!("tomorrow {time}"),
        -1 => format!("yesterday {time}"),
        2..=6 => format!("{} {time}", d.strftime("%a")),
        _ => format!("{} {time}", day(at, now)),
    };
    capital(&s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_year_shows_only_when_it_is_another() {
        let t = |s: &str| parse(s).unwrap();
        let now = t("2026-12-22T12:00:00");
        assert_eq!(stamp(t("2026-12-22T21:09:00"), now), "21:09");
        assert_eq!(stamp(t("2026-12-21T09:05:00"), now), "21 Dec 09:05");
        assert_eq!(stamp(t("2025-12-22T21:09:00"), now), "22 Dec 2025 21:09");
        assert_eq!(week_day(t("2026-12-22T00:00:00"), now), "Tue 22 Dec");
        assert_eq!(when(t("2027-01-31T10:00:00"), now), "31 Jan 2027");
        assert_eq!(day_text("2027-01-31", now), "31 Jan 2027");
        assert_eq!(day_text("2026-01-05", now), "5 Jan");
        assert_eq!(day_text("next week", now), "next week");
    }
}
