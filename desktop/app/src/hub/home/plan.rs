// The rules of Plan your day: which task of today gets which time between the meetings, what is asked about and what is
// too long. The phone has the same in PlanDay.kt; both run `shared/fixtures/plan-day.json`.
use crate::format::plural;
use crate::hub::tasks::pages::day_name;
use crate::time::{MORNING, at_hour, clock, day_end, day_start, hour_minute, local};

pub type Span = (i64, i64);

pub const MINUTE: i64 = 60_000;
const MIN_GAP: i64 = 15 * MINUTE;
const SLOT: i64 = 5 * MINUTE;
// What a set time takes when nobody said how long.
pub const DEFAULT_MIN: i64 = 30;
pub const HOUR_MIN: i64 = 60;
const START_HOUR: i8 = 8;
const END_HOUR: i8 = 17;
// How many days ahead a long task looks for room.
const LOOK_AHEAD: i64 = 14;
pub const ASKED: [i64; 4] = [15, 30, 60, 120];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum On {
    Today,
    Tomorrow,
}

// A task to plan: the time it has on that day already, and its length in minutes.
#[derive(Debug, Clone)]
pub struct Job {
    pub key: String,
    pub at: Option<i64>,
    pub min: Option<i64>,
}

// What was said on the page: who is not for this day, and which long ones get an hour.
#[derive(Debug, Default, Clone)]
pub struct Said {
    pub out: Vec<String>,
    pub hours: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Slot {
    pub key: String,
    pub at: i64,
    pub min: Option<i64>,
}

#[derive(Debug, Default)]
pub struct Plan {
    pub slots: Vec<Slot>,
    // The task whose length is asked for.
    pub asks: Option<String>,
    // Those that find no room, with their length.
    pub long: Vec<(String, i64)>,
    // The longest time left, in minutes.
    pub free: i64,
    // Why nothing fits at all.
    pub full: Option<String>,
}

fn free_gaps(busy: &[Span], (from, to): Span) -> Vec<Span> {
    let mut sorted = busy.to_vec();
    sorted.sort_by_key(|s| s.0);
    let mut out = Vec::new();
    let mut at = from;
    for (a, b) in sorted {
        // A typed 09:00 is saved a second later.
        let b = b - b.rem_euclid(MINUTE);
        if b <= at {
            continue;
        }
        if a > at {
            out.push((at, a.min(to)));
        }
        at = at.max(b);
        if at >= to {
            break;
        }
    }
    if at < to {
        out.push((at, to));
    }
    out.retain(|(a, b)| b - a >= MIN_GAP);
    out
}

fn working(day: i64) -> Span {
    (at_hour(day, 0, START_HOUR), at_hour(day, 0, END_HOUR))
}

// Where a task starts in a gap. One at 09:00 sharp would only have its day.
fn start_of(gap: Span) -> i64 {
    let at = (gap.0 + SLOT - 1).div_euclid(SLOT) * SLOT;
    if hour_minute(at) == (MORNING, 0) { at + SLOT } else { at }
}

// The start in the first gap that is long enough, which is shorter afterwards.
fn take(gaps: &mut [Span], min: i64) -> Option<i64> {
    let gap = gaps.iter_mut().find(|g| start_of(**g) + min * MINUTE <= g.1)?;
    let at = start_of(*gap);
    gap.0 = at + min * MINUTE;
    Some(at)
}

// The tasks in their order around `busy`. Who is taken out moves nobody else, but the time goes to one that was too long.
pub fn plan(jobs: &[Job], said: &Said, busy: &[Span], day: i64, now: i64) -> Plan {
    let window = (now.max(working(day).0), working(day).1);
    let out = |j: &Job| said.out.contains(&j.key);
    let length = |j: &Job| {
        if said.hours.contains(&j.key) {
            Some(HOUR_MIN)
        } else {
            j.min
        }
    };
    let set = |j: &&Job| {
        j.at.is_some_and(|at| at + length(j).unwrap_or(DEFAULT_MIN) * MINUTE > now)
    };
    let (fixed, open): (Vec<&Job>, Vec<&Job>) = jobs.iter().partition(set);
    let mut slots: Vec<Slot> = fixed
        .into_iter()
        .filter(|j| !out(j))
        .filter_map(|j| Some(slot(j, j.at?, length(j))))
        .collect();
    let gaps = |slots: &[Slot]| {
        let ours = slots
            .iter()
            .map(|s| (s.at, s.at + s.min.unwrap_or(DEFAULT_MIN) * MINUTE));
        free_gaps(&busy.iter().copied().chain(ours).collect::<Vec<_>>(), window)
    };
    let mut free = gaps(&slots);
    let left = open.iter().any(|j| !out(j));
    if free.is_empty() && slots.is_empty() && left {
        let over = window.1 - window.0 < MIN_GAP;
        let full = Some(full_words(over, day, now));
        return Plan {
            full,
            ..Plan::default()
        };
    }
    // Those that get an hour come after the others.
    let (hours, whole): (Vec<&Job>, Vec<&Job>) = open.iter().partition(|j| said.hours.contains(&j.key));
    let mut later = Vec::new();
    for j in whole.into_iter().filter(|j| j.min.is_some()) {
        match take(&mut free, j.min.unwrap_or_default()) {
            Some(at) if !out(j) => slots.push(slot(j, at, j.min)),
            Some(_) => {}
            None => later.push(j),
        }
    }
    let mut free = gaps(&slots);
    let mut long = Vec::new();
    for j in later.into_iter().chain(hours).filter(|j| !out(j)) {
        match length(j).and_then(|min| take(&mut free, min)) {
            Some(at) => slots.push(slot(j, at, length(j))),
            None => long.extend(j.min.map(|min| (j.key.clone(), min))),
        }
    }
    slots.sort_by_key(|s| s.at);
    let longest = gaps(&slots).into_iter().map(|g| (g.1 - start_of(g)) / MINUTE).max();
    Plan {
        asks: open
            .iter()
            .find(|j| !out(j) && length(j).is_none())
            .map(|j| j.key.clone()),
        long,
        free: longest.unwrap_or(0),
        slots,
        full: None,
    }
}

fn slot(j: &Job, at: i64, min: Option<i64>) -> Slot {
    let key = j.key.clone();
    Slot { key, at, min }
}

// The first day after `day` with room for it: when it starts and the free time it is in.
pub fn fits(min: i64, work: bool, day: i64, busy: impl Fn(i64) -> Vec<Span>) -> Option<(i64, Span)> {
    let days = (1..=LOOK_AHEAD).map(|n| at_hour(day, n, START_HOUR));
    let days = days.filter(|d| !work || local(*d).weekday().to_monday_zero_offset() < 5);
    days.into_iter().find_map(|d| {
        let gaps = free_gaps(&busy(d), working(d));
        let gap = gaps.into_iter().find(|g| start_of(*g) + min * MINUTE <= g.1)?;
        Some((start_of(gap), gap))
    })
}

// "1 hour 30 min".
pub fn short_length(min: i64) -> String {
    let hours = (min >= HOUR_MIN).then(|| plural(usize::try_from(min / HOUR_MIN).unwrap_or(0), "hour"));
    let rest = (min % HOUR_MIN > 0 || min == 0).then(|| format!("{} min", min % HOUR_MIN));
    hours.into_iter().chain(rest).collect::<Vec<_>>().join(" ")
}

fn full_words(over: bool, day: i64, now: i64) -> String {
    let ends = clock(working(day).1);
    if over {
        format!("The working day ends at {ends}, so nothing fits today any more.")
    } else if day >= day_end(now) {
        format!("Your meetings fill tomorrow until {ends}. Nothing fits between them.")
    } else {
        format!("Your meetings fill the day until {ends}. Nothing fits between them.")
    }
}

pub fn long_row(min: i64, free: i64) -> String {
    let takes = short_length(min);
    if free == 0 {
        return format!("Takes {takes}, and no time is free");
    }
    format!("Takes {takes}, and the longest free time is {}", short_length(free))
}

fn day_name_of(day: i64, now: i64) -> String {
    let name = day_name(day, now);
    if name == "Tomorrow" { name.to_lowercase() } else { name }
}

// Where there is room for a long one, and the button that moves it there.
pub fn fit_words(at: i64, gap: Span, now: i64) -> (String, String) {
    let name = day_name_of(at, now);
    let free = format!("{name} {} to {}", clock(gap.0), clock(gap.1));
    (free, format!("Move it to {name}"))
}

impl On {
    pub fn day(self, now: i64) -> i64 {
        match self {
            Self::Today => day_start(now),
            Self::Tomorrow => day_end(now),
        }
    }

    pub fn word(self) -> &'static str {
        match self {
            Self::Today => "today",
            Self::Tomorrow => "tomorrow",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Self::Today => "Plan your day",
            Self::Tomorrow => "Plan tomorrow",
        }
    }

    pub fn intro(self) -> &'static str {
        match self {
            Self::Today => "Mekk put your tasks between today’s meetings. Take out what is not for today.",
            Self::Tomorrow => "Mekk put your tasks between tomorrow’s meetings.",
        }
    }

    pub fn long_words(self, min: i64, free: i64) -> String {
        let (takes, day) = (short_length(min), self.word());
        if free == 0 {
            return format!("It takes {takes}, and no time is free {day}.");
        }
        let free = short_length(free);
        format!("It takes {takes}, and the longest free time {day} is {free}.")
    }

    // The button that saves: `gone` are those that are not for today, which it names when nothing else is left.
    pub fn put(self, n: usize, gone: usize) -> String {
        if n == 0 && gone > 0 {
            return Self::Tomorrow.put(gone, 0);
        }
        let n = plural(n, "task");
        match self {
            Self::Today => format!("Put {n} in my day"),
            Self::Tomorrow => format!("Put {n} in tomorrow"),
        }
    }

    // What was saved: `moved` are those that are not for today.
    pub fn done(self, n: usize, moved: usize) -> String {
        let (tasks, is) = (plural(n, "task"), if n == 1 { "is" } else { "are" });
        if self == Self::Tomorrow {
            return format!("{tasks} {is} in tomorrow");
        }
        if n == 0 {
            return Self::Tomorrow.done(moved, 0);
        }
        let have = if n == 1 { "has" } else { "have" };
        let rest = match moved {
            0 => String::new(),
            1 => ", and 1 is for tomorrow".into(),
            n => format!(", and {n} are for tomorrow"),
        };
        format!("{tasks} {have} a time now{rest}")
    }
}

pub fn not_saved(names: &[String]) -> String {
    match names {
        [one] => format!("{one} could not be saved."),
        _ => format!("{} tasks could not be saved.", names.len()),
    }
}

// All of today without a task. `meetings` are by start.
pub fn no_tasks(meetings: &[i64], now: i64) -> String {
    let today: Vec<i64> = meetings
        .iter()
        .copied()
        .filter(|t| *t >= day_start(now) && *t < day_end(now))
        .collect();
    let which = if today.first().is_some_and(|t| *t <= now) {
        "next"
    } else {
        "first"
    };
    today.iter().find(|t| **t > now).map_or_else(
        || "No tasks for today.".into(),
        |t| format!("No tasks for today. The {which} meeting is at {}.", clock(*t)),
    )
}
