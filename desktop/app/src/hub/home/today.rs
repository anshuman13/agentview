// What Home shows now, from the hub rows: what stands under Next, web's `split` and `useSplit` cut down to Today, the
// tasks no time is left for, and the morning briefs not opened yet.
use std::collections::{HashMap, HashSet};

use hubstore::sync::{Row, num, text};

use super::rules::{
    LiveItem, LiveMeeting, PlainRow, TodayEntry, has_time, live_morning, next_up, parse_morning_rows, today_rows,
};
use crate::hub::plan::{PlanTask, Span, at_risk, plan_today, timed, work_gaps};
use crate::hub::rows::{deleted, is_block, key, live, same_event, shown_title};
use crate::time::{MORNING, at_hour, at_time, day_end, day_start, hour_minute};

const ALL_DAY: i64 = 20 * 3_600_000;
// When a task that has only a day is due, for the time left.
const DAY_DONE: i8 = 17;

pub struct Today {
    // The keys of what stands under Next, which `entries` leaves out.
    pub next_meeting: Option<String>,
    pub next_task: Option<String>,
    pub entries: Vec<TodayEntry>,
    pub tasks: HashMap<String, Row>,
    pub meetings: HashMap<String, Row>,
    // Open tasks due today or without a date, by due time.
    pub todo: Vec<Row>,
    pub meetings_today: Vec<Row>,
    // The tasks still to come today that the free working time before them cannot hold.
    pub risk: HashSet<String>,
    pub briefs: Vec<Row>,
    pub headline: String,
}

// A meeting's start and end; one without an end ends as it starts.
pub fn span_of(m: &Row) -> Span {
    let starts = at_time(m.get("starts_at")).unwrap_or(0);
    (starts, at_time(m.get("ends_at")).unwrap_or(starts))
}

pub fn all_day((starts, ends): Span) -> bool {
    ends - starts >= ALL_DAY
}

// A task's due time. One at 00:00 has only its day, which the rules shared with the phone know as 09:00.
pub fn due_of(r: &Row) -> Option<i64> {
    let at = at_time(r.get("at"))?;
    Some(if hour_minute(at) == (0, 0) {
        at_hour(at, 0, MORNING)
    } else {
        at
    })
}

pub fn today(items: &[Row], meetings: &[Row], briefs: &[Row], seen: &[String], now: i64) -> Today {
    let (start, end) = (day_start(now), day_end(now));
    let mut open: Vec<(&Row, Option<i64>)> = Vec::new();
    for r in items.iter().filter(|r| !deleted(r)) {
        if text(r, "status") == "open" && text(r, "source") != "calendar" {
            open.push((r, at_time(r.get("at"))));
        }
    }
    open.sort_by_key(|(r, at)| (at.unwrap_or(0), num(r, "updated_at")));
    let overdue: Vec<Row> = open
        .iter()
        .filter(|(_, at)| at.is_some_and(|t| t < start))
        .map(|(r, _)| (*r).clone())
        .collect();
    let todo: Vec<Row> = open
        .iter()
        .filter(|(r, at)| match at {
            Some(t) => *t >= start && *t < end,
            None => text(r, "group_name").trim().is_empty(),
        })
        .map(|(r, _)| (*r).clone())
        .collect();
    let timed_ahead = |r: &&Row| due_of(r).is_some_and(|t| t >= now && has_time(Some(t)));
    let next_task = todo.iter().filter(timed_ahead).min_by_key(|r| due_of(r)).map(key);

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
    let starts = |m: &Row| span_of(m).0;
    let mut ahead: Vec<&Row> = unique
        .iter()
        .copied()
        .filter(|m| {
            let span = span_of(m);
            span.0 < end && span.1.max(span.0) > now && !all_day(span)
        })
        .collect();
    ahead.sort_by_key(|m| starts(m));
    let spans: Vec<Span> = ahead.iter().map(|m| span_of(m)).collect();
    let next = next_up(&spans, now).map(|i| ahead[i]);
    let mut meetings_today: Vec<Row> = unique
        .iter()
        .filter(|m| starts(m) >= start && starts(m) < end)
        .map(|m| (*m).clone())
        .collect();
    meetings_today.sort_by_key(starts);
    let mut shown = meetings_today.clone();
    if let Some(n) = next.filter(|n| !meetings_today.iter().any(|m| key(m) == key(n))) {
        shown.insert(0, n.clone());
    }

    let all_live: Vec<&Row> = live(meetings).collect();
    let busy: Vec<Span> = all_live
        .iter()
        .filter_map(|m| timed(at_time(m.get("starts_at")), at_time(m.get("ends_at"))))
        .collect();
    let blocked: HashSet<String> = all_live
        .iter()
        .filter(|m| is_block(text(m, "id")) && at_time(m.get("ends_at")).is_some_and(|e| e > now))
        .filter(|m| timed(at_time(m.get("starts_at")), at_time(m.get("ends_at"))).is_some())
        .map(|m| key(m))
        .collect();
    let titles: Vec<(String, String, i64)> = open
        .iter()
        .filter_map(|(r, at)| {
            let block = format!("{}:block:{}", text(r, "profile"), text(r, "id"));
            at.filter(|_| !blocked.contains(&block)).map(|d| {
                (
                    key(r),
                    shown_title(r),
                    if has_time(due_of(r)) {
                        d
                    } else {
                        at_hour(d, 0, DAY_DONE)
                    },
                )
            })
        })
        .collect();
    let dated: Vec<(usize, &str, i64)> = titles.iter().enumerate().map(|(i, t)| (i, t.1.as_str(), t.2)).collect();
    // After working hours nothing fits any more, which says nothing about a task.
    let risk = if work_gaps(&[], now).is_empty() {
        HashSet::new()
    } else {
        let short = at_risk(&dated, &busy, now).into_iter().map(|(i, _)| &titles[i]);
        short.filter(|t| t.2 > now).map(|t| t.0.clone()).collect()
    };

    let morning: Vec<Row> = live(briefs)
        .filter(|b| text(b, "kind") == "morning" && at_time(b.get("from_at")) == Some(start))
        .cloned()
        .collect();
    let unread: Vec<Row> = morning.into_iter().filter(|b| !seen.contains(&key(b))).collect();
    let headline = unread
        .first()
        .map_or_else(String::new, |b| brief_now(b, items, meetings, now).0);

    let plain = |r: &Row| PlainRow {
        key: key(r),
        at: due_of(r),
        ends_at: None,
        status: Some(text(r, "status").to_string()),
    };
    let next_meeting = next.map(key);
    let entries = today_rows(
        &overdue.iter().map(plain).collect::<Vec<_>>(),
        &shown
            .iter()
            .map(|m| PlainRow {
                key: key(m),
                at: at_time(m.get("starts_at")),
                ends_at: at_time(m.get("ends_at")),
                status: None,
            })
            .collect::<Vec<_>>(),
        &todo.iter().map(plain).collect::<Vec<_>>(),
        (next_meeting.as_deref(), next_task.as_deref()),
        now,
        !unread.is_empty(),
    );
    Today {
        next_meeting,
        next_task,
        entries,
        tasks: overdue.iter().chain(&todo).map(|r| (key(r), r.clone())).collect(),
        meetings: shown.iter().map(|m| (key(m), m.clone())).collect(),
        todo,
        meetings_today,
        risk,
        briefs: unread,
        headline,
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
