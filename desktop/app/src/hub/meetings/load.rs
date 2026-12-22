// Where the meeting time of the last weeks went: the rules of the Load mode.
use std::collections::{HashMap, HashSet};

use hubstore::sync::{Row, num, text};

use super::rules::{DAY, display_name, ends, people_of, series_title, starts};
use crate::hub::rows::{key, live, meeting_title};
use crate::hub::time::{at_hour, hour_minute, local};

const HOUR: i64 = 3_600_000;
// A longer meeting counts as this much.
const MAX_MS: i64 = 8 * HOUR;
const WEEKS: i64 = 4;
const PEOPLE: usize = 5;
const SERIES: usize = 8;

pub fn hours_text(h: f64) -> String {
    format!("{h:.1} h")
}

pub fn monday(now: i64, weeks_back: i64) -> i64 {
    let day = i64::from(local(now).weekday().to_monday_zero_offset());
    at_hour(now, -day - 7 * weeks_back, 0)
}

// The start and end of a meeting that took time: begun by now, and not an all-day event.
fn held(m: &Row, now: i64) -> Option<(i64, i64)> {
    let (s, e) = (starts(m)?, ends(m)?);
    let all_day = hour_minute(s) == (0, 0) && hour_minute(e) == (0, 0);
    (e > s && s <= now && !all_day).then_some((s, e))
}

fn spent(s: i64, e: i64, now: i64) -> i64 {
    (e.min(now) - s).clamp(0, MAX_MS)
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct LoadWeek {
    pub start: i64,
    pub hours: f64,
    pub recorded: usize,
    pub unrecorded: usize,
}

pub struct SeriesTime {
    pub latest: Row,
    pub minutes: i64,
    // Against the weeks before; None when there was nothing then.
    pub change: Option<i64>,
    pub done: usize,
    pub total: usize,
    pub oldest_open: Option<i64>,
}

pub struct Load {
    pub weeks: Vec<LoadWeek>,
    pub people: Vec<(String, f64)>,
    pub series: Vec<SeriesTime>,
}

pub fn load(meetings: &[Row], items: &[Row], now: i64) -> Load {
    let (weeks, people) = weeks(meetings, now, WEEKS);
    Load {
        weeks,
        people,
        series: series_time(meetings, items, now),
    }
}

// The hours of each week, oldest first, and the people most of them were with.
fn weeks(meetings: &[Row], now: i64, n: i64) -> (Vec<LoadWeek>, Vec<(String, f64)>) {
    let mut out: Vec<LoadWeek> = (0..n)
        .rev()
        .map(|back| LoadWeek {
            start: monday(now, back),
            ..Default::default()
        })
        .collect();
    let mut with: HashMap<String, f64> = HashMap::new();
    for m in live(meetings) {
        let Some((s, e)) = held(m, now) else { continue };
        let Some(week) = out.iter_mut().rev().find(|w| w.start <= s) else {
            continue;
        };
        let hours = spent(s, e, now) as f64 / HOUR as f64;
        week.hours += hours;
        if num(m, "recorded_ms") > 0 {
            week.recorded += 1;
        } else {
            week.unrecorded += 1;
        }
        let names: HashSet<String> = people_of(m).iter().map(|p| display_name(p)).collect();
        for name in names {
            *with.entry(name).or_default() += hours;
        }
    }
    let mut people: Vec<(String, f64)> = with.into_iter().collect();
    people.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    people.truncate(PEOPLE);
    (out, people)
}

// The series that took the most time in the last weeks, with how their actions went over twice that time.
fn series_time(meetings: &[Row], items: &[Row], now: i64) -> Vec<SeriesTime> {
    let mut actions: HashMap<String, Vec<&Row>> = HashMap::new();
    for r in items {
        if num(r, "deleted") == 0 && !text(r, "meeting_id").is_empty() && matches!(text(r, "status"), "open" | "done") {
            let k = format!("{}:{}", text(r, "profile"), text(r, "meeting_id"));
            actions.entry(k).or_default().push(r);
        }
    }
    struct Sum {
        row: SeriesTime,
        now: i64,
        before: i64,
        count: usize,
    }
    let span = WEEKS * 7 * DAY;
    let mut sums: HashMap<String, Sum> = HashMap::new();
    for m in live(meetings) {
        let Some((s, e)) = held(m, now).filter(|(s, _)| *s >= now - 2 * span) else {
            continue;
        };
        let title = series_title(text(m, "title"));
        if title.is_empty() {
            continue;
        }
        let sum = sums
            .entry(format!("{}:{title}", text(m, "profile")))
            .or_insert_with(|| Sum {
                row: SeriesTime {
                    latest: m.clone(),
                    minutes: 0,
                    change: None,
                    done: 0,
                    total: 0,
                    oldest_open: None,
                },
                now: 0,
                before: 0,
                count: 0,
            });
        sum.count += 1;
        for a in actions.get(&key(m)).into_iter().flatten() {
            sum.row.total += 1;
            if text(a, "status") == "done" {
                sum.row.done += 1;
            } else {
                let at = num(a, "updated_at");
                sum.row.oldest_open = Some(sum.row.oldest_open.map_or(at, |o| o.min(at)));
            }
        }
        if starts(&sum.row.latest).unwrap_or(0) < s {
            sum.row.latest = m.clone();
        }
        let ms = spent(s, e, now);
        if s >= now - span {
            sum.now += ms;
        } else {
            sum.before += ms;
        }
    }
    let minutes = |ms: i64| (ms as f64 / 60_000.0).round() as i64;
    let mut out: Vec<Sum> = sums.into_values().filter(|s| s.now > 0 && s.count > 1).collect();
    out.sort_by_key(|s| (std::cmp::Reverse(s.now), meeting_title(&s.row.latest)));
    out.truncate(SERIES);
    out.into_iter()
        .map(|s| SeriesTime {
            minutes: minutes(s.now),
            change: (s.before > 0).then(|| minutes(s.now - s.before)),
            ..s.row
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::hub::time::parse;
    use crate::hub::undo::obj;

    fn meeting(id: &str, start: &str, hours: f64, more: Value) -> Row {
        let at = parse(start).unwrap();
        let mut row = obj(json!({
            "id": id, "profile": "work", "deleted": 0, "title": id, "people": "Ann, Bo",
            "starts_at": at, "ends_at": at + (hours * HOUR as f64) as i64,
        }));
        row.extend(obj(more));
        row
    }

    #[test]
    fn hours_are_summed_by_local_week() {
        let now = parse("2026-10-29T12:00").unwrap();
        let all = [
            meeting("sun", "2026-10-25T10:00", 1., json!({ "recorded_ms": 60000 })),
            meeting(
                "mon",
                "2026-10-26T00:30",
                2.,
                json!({ "people": "ann@example.com, Bo" }),
            ),
            meeting("long", "2026-10-27T09:00", 12., json!({})),
            meeting("next", "2026-10-30T09:00", 1., json!({})),
            meeting("gone", "2026-10-28T09:00", 1., json!({ "deleted": 1 })),
            meeting("open", "2026-10-28T09:00", 1., json!({ "ends_at": null })),
            meeting("old", "2026-09-20T09:00", 1., json!({})),
            meeting("all-day", "2026-10-27T00:00", 24., json!({})),
            meeting("now", "2026-10-29T11:30", 2., json!({ "people": "Cy" })),
        ];
        let got = load(&all, &[], now);
        let days: Vec<i8> = got.weeks.iter().map(|w| local(w.start).day()).collect();
        assert_eq!(days, [5, 12, 19, 26]);
        let hours: Vec<f64> = got.weeks.iter().map(|w| w.hours).collect();
        assert_eq!(hours, [0., 0., 1., 10.5]);
        assert_eq!((got.weeks[2].recorded, got.weeks[3].unrecorded), (1, 3));
        assert_eq!(got.people[0], ("Ann".to_string(), 11.));
    }

    #[test]
    fn a_series_is_set_against_the_weeks_before() {
        let now = parse("2026-10-29T12:00").unwrap();
        let all = [
            meeting("a", "2026-10-28T09:00", 1., json!({ "title": "Sync #3" })),
            meeting("b", "2026-10-21T09:00", 1., json!({ "title": "Sync #2" })),
            meeting("c", "2026-09-16T09:00", 0.5, json!({ "title": "Sync #1" })),
            meeting("once", "2026-10-28T11:00", 1., json!({ "title": "Offsite" })),
        ];
        let item = |status: &str, at: i64| {
            obj(json!({ "profile": "work", "meeting_id": "a", "status": status, "deleted": 0, "updated_at": at }))
        };
        let got = load(
            &all,
            &[item("done", 1), item("open", 7), item("open", 5), item("suggested", 2)],
            now,
        )
        .series;
        assert_eq!(got.len(), 1);
        let s = &got[0];
        assert_eq!((text(&s.latest, "id"), s.minutes, s.change), ("a", 120, Some(90)));
        assert_eq!((s.done, s.total, s.oldest_open), (1, 3, Some(5)));
    }
}
