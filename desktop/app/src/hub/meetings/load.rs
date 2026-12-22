// Where the meeting time of the last weeks went, and what the running week brought: the rules of the Load and Week modes.
use std::collections::{HashMap, HashSet};

use hubstore::sync::{Row, num, parse_times, text};

use super::rules::{DAY, Decision, decision_log, display_name, ends, people_of, series_title, starts};
use crate::hub::rows::{key, live, meeting_title, status_time};
use crate::hub::time::{at_hour, at_time, hour_minute, local};
use crate::hub::wiki::rules::fact_time;

const HOUR: i64 = 3_600_000;
// A longer meeting counts as this much.
const MAX_MS: i64 = 8 * HOUR;
const WEEKS: i64 = 4;
const PEOPLE: usize = 5;
const SERIES: usize = 8;
const STUCK_ROLLS: i64 = 3;
const STUCK_DAYS: i64 = 30;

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

pub struct Week {
    pub start: i64,
    pub meetings: usize,
    pub hours: f64,
    pub decisions: Vec<Decision>,
    pub claims: Vec<Row>,
    pub done: Vec<Row>,
    // Open actions of this week's meetings.
    pub open: Vec<Row>,
    // Open tasks that were due this week and are past it or were moved.
    pub slipped: Vec<Row>,
    // Open tasks that were moved often or are old.
    pub stuck: Vec<Row>,
}

pub fn made_at(r: &Row) -> i64 {
    let times = parse_times(r.get("field_times"));
    let first = times.values().copied().filter(|t| *t > 0).min();
    first.map_or(num(r, "updated_at"), |t| t.min(num(r, "updated_at")))
}

// An open task of mine, not a calendar entry.
pub fn is_open(r: &Row) -> bool {
    num(r, "deleted") == 0 && text(r, "status") == "open" && text(r, "source") != "calendar"
}

// What happened since Monday.
pub fn week(meetings: &[Row], facts: &[Row], items: &[Row], now: i64) -> Week {
    let start = monday(now, 0);
    let end = monday(now, -1);
    let so_far = |t: i64| t >= start && t <= now;
    let held: HashSet<String> = live(meetings)
        .filter(|m| starts(m).is_some_and(so_far))
        .map(key)
        .collect();
    let mut claims: Vec<Row> = live(facts)
        .filter(|f| text(f, "superseded_by").is_empty() && so_far(fact_time(f)))
        .cloned()
        .collect();
    claims.sort_by_key(|f| std::cmp::Reverse(fact_time(f)));
    let mut done: Vec<Row> = items
        .iter()
        .filter(|r| num(r, "deleted") == 0 && text(r, "status") == "done" && so_far(status_time(r)))
        .cloned()
        .collect();
    done.sort_by_key(|r| std::cmp::Reverse(status_time(r)));
    let open: Vec<&Row> = items.iter().filter(|r| is_open(r)).collect();
    let has_slipped = |r: &Row| {
        let (at, from) = (at_time(r.get("at")), at_time(r.get("rolled_from")));
        from.or(at).is_some_and(|due| due >= start && due < end) && (from.is_some() || at.is_some_and(|a| a < now))
    };
    let is_stuck = |r: &Row| num(r, "rolls") >= STUCK_ROLLS || now - made_at(r) > STUCK_DAYS * DAY;
    let pick = |f: &dyn Fn(&Row) -> bool| -> Vec<Row> { open.iter().filter(|r| f(r)).map(|r| (*r).clone()).collect() };
    Week {
        start,
        meetings: held.len(),
        hours: weeks(meetings, now, 1).0[0].hours,
        decisions: decision_log(meetings).into_iter().filter(|d| so_far(d.at)).collect(),
        claims,
        done,
        open: pick(&|r| held.contains(&format!("{}:{}", text(r, "profile"), text(r, "meeting_id")))),
        slipped: pick(&has_slipped),
        stuck: pick(&|r| is_stuck(r) && !has_slipped(r)),
    }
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

    #[test]
    fn a_week_has_what_happened_since_monday() {
        let now = parse("2026-10-29T12:00").unwrap();
        let at = |s: &str| parse(s).unwrap();
        let all = [
            meeting("this", "2026-10-27T09:00", 1., json!({ "decisions": "[\"Ship it\"]" })),
            meeting("last", "2026-10-23T09:00", 1., json!({ "decisions": "[\"Old\"]" })),
        ];
        let fact = |id: &str, day: &str, by: Value| {
            obj(json!({ "id": id, "profile": "work", "deleted": 0, "at": at(day), "superseded_by": by }))
        };
        let facts = [
            fact("new", "2026-10-27T09:00", Value::Null),
            fact("replaced", "2026-10-27T09:00", json!("new")),
            fact("old", "2026-10-20T09:00", Value::Null),
        ];
        let item = |id: &str, more: Value| {
            let mut r = obj(
                json!({ "id": id, "profile": "work", "deleted": 0, "status": "open", "updated_at": at("2026-10-28T09:00") }),
            );
            r.extend(obj(more));
            r
        };
        let items = [
            item("done", json!({ "status": "done" })),
            item(
                "done-before",
                json!({ "status": "done", "updated_at": at("2026-10-23T09:00") }),
            ),
            item("action", json!({ "meeting_id": "this" })),
            item("late", json!({ "at": at("2026-10-27T10:00"), "rolls": 5 })),
            item(
                "moved",
                json!({ "at": at("2026-11-04T10:00"), "rolled_from": at("2026-10-26T10:00") }),
            ),
            item("ahead", json!({ "at": at("2026-10-30T10:00") })),
            item("rolled", json!({ "at": at("2026-11-04T10:00"), "rolls": 3 })),
            item(
                "aged",
                json!({ "field_times": json!({ "title": at("2026-09-01T10:00") }).to_string() }),
            ),
        ];
        let w = week(&all, &facts, &items, now);
        let ids = |rows: &[Row]| rows.iter().map(|r| text(r, "id").to_string()).collect::<Vec<_>>();
        assert_eq!((w.meetings, w.hours, w.decisions.len()), (1, 1., 1));
        assert_eq!(ids(&w.claims), ["new"]);
        assert_eq!(ids(&w.done), ["done"]);
        assert_eq!(ids(&w.open), ["action"]);
        assert_eq!(ids(&w.slipped), ["late", "moved"]);
        assert_eq!(ids(&w.stuck), ["rolled", "aged"]);
    }
}
