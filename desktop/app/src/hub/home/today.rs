// What Home shows of today, from the hub rows: the tasks and meetings of the day and the morning briefs.
use std::collections::{HashMap, HashSet};

use hubstore::sync::{Row, num, text};

use super::day::{Day, day};
use super::rules::{LiveItem, LiveMeeting, has_time, live_morning, parse_morning_rows};
use crate::hub::plan::{PlanTask, Span, plan_today, timed};
use crate::hub::rows::{deleted, is_block, key, live, same_event, shown_title};
use crate::time::{MORNING, at_hour, at_time, day_end, day_start, hour_minute};

const ALL_DAY: i64 = 20 * 3_600_000;

pub struct Today {
    pub day: Day,
    pub tasks: HashMap<String, Row>,
    // Every meeting once, by start, without focus blocks and those that last all day.
    pub all: Vec<Row>,
    // Open tasks due today or without a date, by due time.
    pub todo: Vec<Row>,
    pub briefs: Vec<Row>,
}

impl Today {
    pub fn meeting(&self, k: &str) -> Option<&Row> {
        self.all.iter().find(|m| key(m) == k)
    }
}

// A meeting's start and end; one without an end ends as it starts.
pub fn span_of(m: &Row) -> Span {
    let starts = at_time(m.get("starts_at")).unwrap_or(0);
    (starts, at_time(m.get("ends_at")).unwrap_or(starts))
}

// A task at 00:00 has only its day, which the rules shared with the phone know as 09:00.
pub fn due_at(at: i64) -> i64 {
    if hour_minute(at) == (0, 0) {
        at_hour(at, 0, MORNING)
    } else {
        at
    }
}

pub fn due_of(r: &Row) -> Option<i64> {
    at_time(r.get("at")).map(due_at)
}

// One event on both calendars shows once.
fn once(meetings: &[Row]) -> Vec<Row> {
    let mut unique: Vec<&Row> = Vec::new();
    let mut ids: HashSet<&str> = HashSet::new();
    // A copy has the times of its event. Home draws this on every frame, so each row is only compared with those.
    let mut by_time: HashMap<(i64, Option<i64>), Vec<&Row>> = HashMap::new();
    for m in live(meetings).filter(|m| !is_block(text(m, "id"))) {
        let Some(starts) = at_time(m.get("starts_at")) else {
            continue;
        };
        let beside = by_time.entry((starts, at_time(m.get("ends_at")))).or_default();
        if !ids.contains(text(m, "id")) && !beside.iter().any(|k| same_event(k, m)) {
            ids.insert(text(m, "id"));
            beside.push(m);
            unique.push(m);
        }
    }
    unique.sort_by_key(|m| span_of(m).0);
    unique.into_iter().cloned().collect()
}

pub fn today(items: &[Row], meetings: &[Row], briefs: &[Row], now: i64) -> Today {
    let (start, end) = (day_start(now), day_end(now));
    let mut open: Vec<&Row> = items
        .iter()
        .filter(|r| !deleted(r) && text(r, "status") == "open" && text(r, "source") != "calendar")
        .collect();
    open.sort_by_key(|r| (at_time(r.get("at")).unwrap_or(0), num(r, "updated_at")));
    let due = open.iter().filter_map(|r| Some((*r, due_of(r).filter(|t| *t < end)?)));
    let due: Vec<(&Row, i64)> = due.collect();
    let todo = open.iter().filter(|r| match at_time(r.get("at")) {
        Some(t) => t >= start && t < end,
        None => text(r, "group_name").trim().is_empty(),
    });
    let all: Vec<Row> = once(meetings)
        .into_iter()
        .filter(|m| {
            let (a, b) = span_of(m);
            b - a < ALL_DAY
        })
        .collect();
    let spans = all.iter().map(|m| {
        let (a, b) = span_of(m);
        (key(m), a, b)
    });
    Today {
        day: day(due.iter().map(|(r, at)| (key(r), *at)).collect(), spans.collect(), now),
        tasks: due.iter().map(|(r, _)| (key(r), (*r).clone())).collect(),
        todo: todo.map(|r| (*r).clone()).collect(),
        briefs: live(briefs)
            .filter(|b| text(b, "kind") == "morning" && at_time(b.get("from_at")) == Some(start))
            .cloned()
            .collect(),
        all,
    }
}

// One brief as it stands now: its headline and rows, over the rows of its profile.
pub fn brief_now(b: &Row, items: &[Row], meetings: &[Row], now: i64) -> (String, Vec<super::rules::MorningRow>) {
    let profile = text(b, "profile");
    let items: Vec<LiveItem> = items
        .iter()
        .filter(|i| text(i, "profile") == profile)
        .map(|i| LiveItem {
            id: text(i, "id"),
            status: text(i, "status"),
            deleted: deleted(i),
        })
        .collect();
    let meetings: Vec<LiveMeeting> = meetings
        .iter()
        .filter(|m| text(m, "profile") == profile)
        .map(|m| LiveMeeting {
            id: text(m, "id"),
            starts_at: at_time(m.get("starts_at")),
            ends_at: at_time(m.get("ends_at")),
            deleted: deleted(m),
        })
        .collect();
    let day = at_time(b.get("from_at")).unwrap_or(now);
    live_morning(&parse_morning_rows(text(b, "rows")), &items, &meetings, day, now)
}

// Plan your day: slots for today's estimated tasks, as (task key, span) by start time.
pub fn propose(meetings_today: &[Row], todo: &[Row], now: i64) -> Vec<(String, Span)> {
    let titles: Vec<String> = todo.iter().map(shown_title).collect();
    let tasks: Vec<PlanTask<String>> = todo
        .iter()
        .zip(&titles)
        .map(|(r, title)| {
            let due = due_of(r);
            PlanTask {
                task: key(r),
                title,
                due,
                timed: has_time(due),
            }
        })
        .collect();
    let busy: Vec<Span> = meetings_today
        .iter()
        .filter_map(|m| timed(at_time(m.get("starts_at")), at_time(m.get("ends_at"))))
        .collect();
    let mut plan = plan_today(&tasks, &busy, now);
    plan.sort_by_key(|p| p.1.0);
    plan
}
