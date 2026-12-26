// The rows of today on Home and on All of today, from the synced tasks and meetings. The phone has the same in
// HomeDay.kt; both run `shared/fixtures/home-day.json`.
use super::rules::has_time;
use crate::time::{at_hour, day_end, day_start};

const SHOWN: usize = 3;
// Late tasks leave room for the day itself.
const LATE_FIRST: usize = 2;
// How many tasks without a time All of today has before the line to the rest.
pub const ANY_FIRST: usize = 4;
const NOON: i8 = 12;

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub key: String,
    pub at: i64,
    pub meeting: bool,
    // A meeting that has ended.
    pub over: bool,
}

#[derive(Debug, Default)]
pub struct Day {
    pub late: Vec<Entry>,
    pub before: Vec<Entry>,
    pub after: Vec<Entry>,
    // Due today at no time.
    pub any: Vec<Entry>,
}

// `tasks` are the open ones with when they are due, `meetings` have a start and an end.
pub fn day(tasks: Vec<(String, i64)>, meetings: Vec<(String, i64, i64)>, now: i64) -> Day {
    let (start, end, noon) = (day_start(now), day_end(now), at_hour(now, 0, NOON));
    let tasks = tasks.into_iter().map(|(key, at)| Entry {
        key,
        at,
        meeting: false,
        over: false,
    });
    let meetings = meetings
        .into_iter()
        .filter(|m| m.1 >= start)
        .map(|(key, at, ends)| Entry {
            key,
            at,
            meeting: true,
            over: ends <= now,
        });
    let mut all: Vec<Entry> = tasks.chain(meetings).filter(|e| e.at < end).collect();
    // A meeting before the task at the same time.
    all.sort_by_key(|e| (e.at, !e.meeting));
    let mut out = Day::default();
    for e in all {
        let part = if e.at < start {
            &mut out.late
        } else if !e.meeting && !has_time(Some(e.at)) {
            &mut out.any
        } else if e.at < noon {
            &mut out.before
        } else {
            &mut out.after
        };
        part.push(e);
    }
    out
}

impl Day {
    // What Home has room for. `first` is the key of what stands above it.
    pub fn rows(&self, first: Option<&str>) -> Vec<&Entry> {
        let ahead = |e: &&Entry| !e.over && Some(e.key.as_str()) != first;
        let timed: Vec<&Entry> = self.before.iter().chain(&self.after).filter(ahead).collect();
        let late = self.late.len();
        let room = SHOWN - late.min(LATE_FIRST);
        let timed = &timed[..timed.len().min(room)];
        let late = late.min(SHOWN - timed.len());
        let any = SHOWN - timed.len() - late;
        let parts = self.late.iter().take(late).chain(timed.iter().copied());
        parts.chain(self.any.iter().take(any)).collect()
    }

    // The line under those All of today shows: "14 more without a time".
    pub fn untimed(&self) -> Option<String> {
        let more = self.any.len().saturating_sub(ANY_FIRST);
        (more > 0).then(|| format!("{more} more without a time"))
    }

    pub fn is_empty(&self) -> bool {
        self.late.is_empty() && self.before.is_empty() && self.after.is_empty() && self.any.is_empty()
    }
}

// "2 days", for a task that was due before today.
pub fn late_for(at: i64, now: i64) -> String {
    // A day of 23 or 25 hours still counts as one.
    let days = (day_start(now) - day_start(at) + 12 * 3_600_000) / (24 * 3_600_000);
    crate::format::plural(usize::try_from(days).unwrap_or(0), "day")
}
