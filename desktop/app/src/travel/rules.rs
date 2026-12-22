// Ports of `shared/finance/travel.ts` the page uses (states, sorting, totals, the itinerary, the Ask prompt), and
// the page's labels. Cleaning, parsing and merging trips stay on the server.
use jiff::civil::Date;

use super::data::{CheckItem, PlanItem, Receipt, Trip};
use crate::finance::rules::add_days;
use crate::hub::wiki::index::plural;

const WORK_WORDS: [&str; 10] = [
    "conference",
    "meeting",
    "offsite",
    "workshop",
    "training",
    "summit",
    "talk",
    "keynote",
    "customer",
    "client",
];

pub fn format_amount(n: f64) -> String {
    let s = format!("{n:.2}");
    s.strip_suffix(".00").map_or(s.clone(), str::to_string)
}

fn round2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

// Sums per currency, largest first; a receipt without an amount is left out.
pub fn totals(receipts: &[Receipt]) -> Vec<(String, f64)> {
    let mut by: Vec<(String, f64)> = Vec::new();
    for r in receipts {
        let Some(a) = r.amount else { continue };
        let cur = if r.currency.is_empty() { "?" } else { &r.currency };
        match by.iter_mut().find(|(c, _)| c == cur) {
            Some((_, sum)) => *sum += a,
            None => by.push((cur.to_string(), a)),
        }
    }
    let mut out: Vec<_> = by.into_iter().map(|(c, s)| (c, round2(s))).collect();
    out.sort_by(|a, b| b.1.total_cmp(&a.1));
    out
}

pub fn totals_text(receipts: &[Receipt]) -> String {
    totals(receipts)
        .iter()
        .map(|(c, s)| format!("{} {c}", format_amount(*s)))
        .collect::<Vec<_>>()
        .join(" + ")
}

fn end_of<'a>(from: &'a str, to: &'a str) -> &'a str {
    if to.is_empty() { from } else { to }
}

// "", "now", "upcoming" or "past".
pub fn trip_state(from: &str, to: &str, today: &str) -> &'static str {
    if from.is_empty() {
        ""
    } else if from <= today && today <= end_of(from, to) {
        "now"
    } else if from > today {
        "upcoming"
    } else {
        "past"
    }
}

fn day_number(d: &str) -> i64 {
    let (Ok(d), Ok(epoch)) = (d.parse::<Date>(), "1970-01-01".parse::<Date>()) else {
        return 0;
    };
    i64::from((d - epoch).get_days())
}

pub fn trip_state_text(from: &str, to: &str, today: &str) -> String {
    match trip_state(from, to, today) {
        "now" => "Now".into(),
        "past" => "Past".into(),
        "upcoming" => {
            let n = day_number(from) - day_number(today);
            if n == 1 {
                "In 1 day".into()
            } else {
                format!("In {n} days")
            }
        }
        _ => String::new(),
    }
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TripFacts {
    pub state: &'static str,
    pub state_text: String,
    pub totals: String,
    pub receipts: usize,
}

pub fn trip_facts(from: &str, to: &str, receipts: &[Receipt], today: &str) -> TripFacts {
    TripFacts {
        state: trip_state(from, to, today),
        state_text: trip_state_text(from, to, today),
        totals: totals_text(receipts),
        receipts: receipts.len(),
    }
}

// Now, then upcoming by start, past with the latest end first, undated last.
pub fn sort_trips(trips: &[Trip], today: &str) -> Vec<Trip> {
    let rank = |t: &Trip| {
        ["now", "upcoming", "past", ""]
            .iter()
            .position(|s| *s == trip_state(&t.from, &t.to, today))
            .unwrap_or(3)
    };
    let mut out = trips.to_vec();
    out.sort_by(|a, b| {
        rank(a).cmp(&rank(b)).then_with(|| match rank(a) {
            2 => end_of(&b.from, &b.to).cmp(end_of(&a.from, &a.to)),
            3 => std::cmp::Ordering::Equal,
            _ => a.from.cmp(&b.from),
        })
    });
    out
}

// Trips not yet over, and the past ones.
pub fn split_trips(trips: &[Trip], today: &str) -> (Vec<Trip>, Vec<Trip>) {
    sort_trips(trips, today)
        .into_iter()
        .partition(|t| trip_state(&t.from, &t.to, today) != "past")
}

// The trip under way, else the next upcoming one; undated and past trips never open on their own.
pub fn next_trip(trips: &[Trip], today: &str) -> Option<Trip> {
    split_trips(trips, today)
        .0
        .into_iter()
        .find(|t| !trip_state(&t.from, &t.to, today).is_empty())
}

fn by_time(plan: &[PlanItem]) -> Vec<PlanItem> {
    let mut out = plan.to_vec();
    out.sort_by(|a, b| a.day.cmp(&b.day).then_with(|| a.start.cmp(&b.start)));
    out
}

pub fn group_plan(plan: &[PlanItem]) -> Vec<(String, Vec<PlanItem>)> {
    let mut days: Vec<(String, Vec<PlanItem>)> = Vec::new();
    for item in by_time(plan) {
        match days.last_mut() {
            Some((day, items)) if *day == item.day => items.push(item),
            _ => days.push((item.day.clone(), vec![item])),
        }
    }
    days
}

// The first timed item not over at `now` ("YYYY-MM-DD HH:MM"); an end before the start ends the next day.
pub fn next_item(plan: &[PlanItem], now: &str) -> Option<PlanItem> {
    by_time(plan).into_iter().find(|i| {
        if i.start.is_empty() {
            return false;
        }
        let day = if !i.end.is_empty() && i.end < i.start {
            add_days(&i.day, 1)
        } else {
            i.day.clone()
        };
        format!("{day} {}", if i.end.is_empty() { &i.start } else { &i.end }).as_str() > now
    })
}

type Days = Vec<(String, Vec<PlanItem>)>;

// The days of a trip under way at `now` ("YYYY-MM-DD HH:MM"): from today on, and the ones that are over. A day before
// today with an item that still runs, such as a night train, is not over.
pub fn days_ahead(plan: &[PlanItem], now: &str) -> (Days, Days) {
    let today = now.split(' ').next().unwrap_or(now);
    let running = next_item(plan, now).map(|i| i.day).filter(|d| d.as_str() < today);
    let from = running.as_deref().unwrap_or(today);
    group_plan(plan).into_iter().partition(|(day, _)| day.as_str() >= from)
}

// "4 of 9 done".
pub fn checklist_text(list: &[CheckItem]) -> String {
    if list.is_empty() {
        return String::new();
    }
    let done = list.iter().filter(|x| x.done).count();
    format!("{done} of {} done", list.len())
}

pub fn trip_kind(trip: &Trip) -> &'static str {
    let events = trip.plan.iter().filter(|i| i.kind == "event").map(|i| i.title.as_str());
    let work = std::iter::once(trip.name.as_str()).chain(events).any(|t| {
        t.to_lowercase()
            .split(|c: char| !c.is_alphabetic())
            .any(|w| WORK_WORDS.contains(&w))
    });
    if work { "work" } else { "leisure" }
}

fn trip_range(t: &Trip) -> String {
    if t.from.is_empty() {
        "no dates".into()
    } else if t.to.is_empty() || t.to == t.from {
        t.from.clone()
    } else {
        format!("{} to {}", t.from, t.to)
    }
}

fn joined(parts: &[&str], sep: &str) -> String {
    parts
        .iter()
        .filter(|p| !p.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join(sep)
}

pub fn trip_text(trip: &Trip, receipts: &[Receipt]) -> String {
    let mut lines = vec![format!("Trip {}: {}, {}", trip.id, trip.name, trip_range(trip))];
    if !trip.plan.is_empty() {
        lines.push("Itinerary:".into());
        for (day, items) in group_plan(&trip.plan) {
            lines.push(day);
            for i in items {
                let time = match (i.start.is_empty(), i.end.is_empty()) {
                    (true, _) => String::new(),
                    (false, true) => format!("{} ", i.start),
                    (false, false) => format!("{}-{} ", i.start, i.end),
                };
                let what = joined(&[&i.title, &i.place, &i.reference], " · ");
                lines.push(format!("- {time}{}: {what} [{}]", i.kind, i.id));
            }
        }
    }
    if !trip.checklist.is_empty() {
        lines.push("Checklist:".into());
        for c in &trip.checklist {
            lines.push(format!("- [{}] {} [{}]", if c.done { "x" } else { " " }, c.text, c.id));
        }
    }
    if !receipts.is_empty() {
        let mut sorted = receipts.to_vec();
        let key = |r: &Receipt| {
            if r.date.is_empty() {
                "9".to_string()
            } else {
                r.date.clone()
            }
        };
        sorted.sort_by_key(key);
        let t = totals_text(receipts);
        lines.push(format!("Receipts ({}):", if t.is_empty() { "no amounts" } else { &t }));
        for r in sorted {
            let date = if r.date.is_empty() { "no date" } else { &r.date };
            let who = if r.merchant.is_empty() { &r.name } else { &r.merchant };
            let amount = r
                .amount
                .map_or("no amount".into(), |a| format!("{} {}", format_amount(a), r.currency));
            lines.push(format!("- {date} {who} {amount}"));
        }
    }
    if !trip.notes.is_empty() {
        lines.push("Notes:".into());
        lines.push(trip.notes.clone());
    }
    lines.join("\n")
}

pub fn trip_ask(trip: &Trip, receipts: &[Receipt], home: &str) -> String {
    let home = if home.is_empty() {
        "My start address is unknown: ask me for it and save it with mcp__agentview__travel (action home).".into()
    } else {
        format!("Home: {home}")
    };
    [
        "Give me a short, practical brief for this trip. Check with your calendar, files and web tools rather than guess, and keep it tight.".to_string(),
        "1. Getting there: for each outbound flight or train, when to leave home to reach the airport or station, with public transport and taxi options, travel times and buffer for check-in and security; then from the arrival airport or station to the hotel; then the trip back home.".into(),
        "2. Readiness: for work events and talks, ask whether the deck or material is ready and offer to find it in my files, Drive or the calendar event and help finish it. Check-in reminders, passport and boarding passes, a hotel booked for every night, gaps in the plan.".into(),
        "3. A short packing and weather note for the destination and dates.".into(),
        "4. A checklist of open items at the end.".into(),
        "When I tell you something worth keeping (a time to leave, a booking code, a taxi booked, the deck is done), note it on the trip at once with mcp__agentview__travel, and add or tick checklist items as things get done. The trip page shows them.".into(),
        "Offer to set a wake-up or leave-home alarm on my phone with mcp__agentview__phone_alarm.".into(),
        format!("This looks like a {} trip.", trip_kind(trip)),
        home,
        String::new(),
        trip_text(trip, receipts),
    ]
    .join("\n")
}

pub fn scan_text(added: u64, updated: u64) -> String {
    let count = |n: u64| plural(n as usize, "trip");
    match (added, updated) {
        (0, 0) => "No new trips in the calendar".into(),
        (a, 0) => format!("Added {}", count(a)),
        (0, u) => format!("Updated {}", count(u)),
        (a, u) => format!("Added {}, updated {}", count(a), count(u)),
    }
}

// "24 Nov", or "Tue 24 Nov" with the weekday.
fn short_day(d: &str, weekday: bool) -> String {
    d.parse::<Date>().map_or(d.to_string(), |d| {
        d.strftime(if weekday { "%a %-d %b" } else { "%-d %b" }).to_string()
    })
}

pub fn trip_dates(t: &Trip) -> String {
    if t.from.is_empty() {
        String::new()
    } else if t.to.is_empty() || t.to == t.from {
        short_day(&t.from, false)
    } else {
        format!("{} to {}", short_day(&t.from, false), short_day(&t.to, false))
    }
}

pub fn day_label(day: &str, today: &str) -> String {
    format!("{}{}", short_day(day, true), if day == today { " · Today" } else { "" })
}

pub fn trip_meta(t: &Trip, f: &TripFacts) -> String {
    let count = if f.totals.is_empty() && f.receipts > 0 {
        plural(f.receipts, "receipt")
    } else {
        f.totals.clone()
    };
    joined(&[&trip_dates(t), &count], " · ")
}

pub fn receipt_meta(r: &Receipt) -> String {
    let date = if r.date.is_empty() {
        String::new()
    } else {
        short_day(&r.date, false)
    };
    joined(&[&date, &r.category], " · ")
}

pub fn receipt_amount(r: &Receipt) -> String {
    match (r.read.as_str(), r.amount) {
        ("pending", _) => "Reading…".into(),
        (_, Some(a)) => format!("{} {}", format_amount(a), r.currency),
        ("failed", None) => "Could not read".into(),
        _ => "No amount".into(),
    }
}

// What Save sends for one field of the trip form: an untouched field keeps what the trip has now, and None means that
// both changed since the form was filled from `base`.
pub fn merged(base: &str, typed: &str, now: &str) -> Option<String> {
    if typed == base {
        Some(now.to_string())
    } else {
        (now == base || now == typed).then(|| typed.to_string())
    }
}

// The trip, its receipts and their total, for Copy summary.
pub fn summary(trip: &Trip, receipts: &[Receipt]) -> String {
    let mut sorted = receipts.to_vec();
    sorted.sort_by(|a, b| b.added_at.total_cmp(&a.added_at));
    let t = totals_text(receipts);
    std::iter::once(format!("{} ({})", trip.name, trip_dates(trip)))
        .chain(sorted.iter().map(|r| {
            format!(
                "- {} {}",
                joined(&[&receipt_meta(r), &receipt_amount(r)], " · "),
                r.merchant
            )
            .trim()
            .to_string()
        }))
        .chain(std::iter::once(format!(
            "Total: {}",
            if t.is_empty() { "none" } else { &t }
        )))
        .collect::<Vec<_>>()
        .join("\n")
}
