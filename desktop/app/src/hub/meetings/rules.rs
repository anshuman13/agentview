// The Meetings page's rules over hub rows: state, days and folds, series, people, action counts, filters,
// search ranking and open questions.
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use hubstore::sync::{Row, num, text};
use regex::Regex;
use serde_json::Value;

use crate::hub::rows::{key, live, same_event};
use crate::hub::time::{at_time, clock, day_end, day_start, local};

pub const DAY: i64 = 86_400_000;

pub fn starts(m: &Row) -> Option<i64> {
    at_time(m.get("starts_at"))
}

pub fn ends(m: &Row) -> Option<i64> {
    at_time(m.get("ends_at"))
}

fn json_list(s: &str) -> Vec<Value> {
    match serde_json::from_str::<Value>(s) {
        Ok(Value::Array(a)) => a,
        _ => Vec::new(),
    }
}

pub fn list_of(s: &str) -> Vec<String> {
    json_list(s)
        .into_iter()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect()
}

pub fn others_of(m: &Row) -> Vec<(String, String)> {
    json_list(text(m, "others"))
        .iter()
        .filter_map(|o| Some((o["who"].as_str()?.to_string(), o["what"].as_str()?.to_string())))
        .collect()
}

pub fn links_of(m: &Row) -> Vec<(String, String)> {
    json_list(text(m, "links"))
        .iter()
        .filter_map(|l| {
            let url = l["url"].as_str()?;
            (url.starts_with("http://") || url.starts_with("https://"))
                .then(|| Some((l["title"].as_str()?.to_string(), url.to_string())))?
        })
        .collect()
}

pub fn people_of(m: &Row) -> Vec<String> {
    let s = text(m, "people");
    let raw = if s.starts_with('[') {
        list_of(s)
    } else {
        s.split(',').map(str::to_string).collect()
    };
    let mut out: Vec<String> = Vec::new();
    for p in raw.iter().map(|p| p.trim()).filter(|p| !p.is_empty()) {
        if !out.iter().any(|q| q == p) {
            out.push(p.to_string());
        }
    }
    out
}

fn name_words(s: &str) -> Vec<String> {
    let t = s.trim();
    match t.find('@') {
        Some(i) => t[..i]
            .split(['.', '_', '+', '-'])
            .flat_map(str::split_whitespace)
            .map(str::to_string)
            .collect(),
        None => t.split_whitespace().map(str::to_string).collect(),
    }
}

pub fn display_name(s: &str) -> String {
    if !s.contains('@') {
        return s.trim().to_string();
    }
    let out: Vec<String> = name_words(s)
        .iter()
        .map(|w| {
            let mut c = w.chars();
            c.next().map_or_else(String::new, |f| {
                f.to_uppercase().chain(c.flat_map(char::to_lowercase)).collect()
            })
        })
        .collect();
    if out.is_empty() {
        s.trim().to_string()
    } else {
        out.join(" ")
    }
}

pub fn same_name(a: &str, b: &str) -> bool {
    name_words(a).join(" ").to_lowercase() == name_words(b).join(" ").to_lowercase()
}

pub fn first_name(name: &str) -> String {
    name.split_whitespace().next().unwrap_or(name).to_string()
}

const MAX_PEOPLE: usize = 8;

pub fn name_of(meetings: &[Row], person: &str) -> String {
    if !person.contains('@') {
        return person.trim().to_string();
    }
    live(meetings)
        .flat_map(people_of)
        .find(|p| !p.contains('@') && same_name(p, person))
        .unwrap_or_else(|| display_name(person))
}

fn newest_first(rows: &mut [Row]) {
    rows.sort_by_key(|m| std::cmp::Reverse(starts(m).unwrap_or(0)));
}

pub fn meetings_of(meetings: &[Row], person: &str) -> Vec<Row> {
    let mut out: Vec<Row> = live(meetings)
        .filter(|m| people_of(m).iter().any(|p| same_name(p, person)))
        .cloned()
        .collect();
    newest_first(&mut out);
    out
}

pub fn commitments_of(meetings: &[Row], person: &str) -> Vec<(Row, String)> {
    meetings_of(meetings, person)
        .into_iter()
        .flat_map(|m| {
            others_of(&m)
                .into_iter()
                .filter(|(who, _)| same_name(who, person))
                .map(|(_, what)| (m.clone(), what))
                .collect::<Vec<_>>()
        })
        .collect()
}

pub struct Decision {
    pub meeting: Row,
    pub text: String,
    pub at: i64,
}

pub fn decision_log(meetings: &[Row]) -> Vec<Decision> {
    let mut out: Vec<Decision> = live(meetings)
        .flat_map(|m| {
            let at = starts(m).unwrap_or_else(|| num(m, "updated_at"));
            list_of(text(m, "decisions"))
                .into_iter()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .map(move |t| Decision {
                    meeting: m.clone(),
                    text: t,
                    at,
                })
        })
        .collect();
    out.sort_by_key(|d| std::cmp::Reverse(d.at));
    out
}

pub fn decisions_with(log: Vec<Decision>, person: &str) -> Vec<Decision> {
    if person.is_empty() {
        return log;
    }
    log.into_iter()
        .filter(|d| people_of(&d.meeting).iter().any(|p| same_name(p, person)))
        .collect()
}

pub fn actions_of(items: &[Row], m: &Row) -> Vec<Row> {
    items
        .iter()
        .filter(|r| {
            num(r, "deleted") == 0 && text(r, "meeting_id") == text(m, "id") && text(r, "profile") == text(m, "profile")
        })
        .cloned()
        .collect()
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ActionCount {
    pub total: usize,
    pub done: usize,
    pub review: usize,
    pub unassigned: usize,
    pub dismissed: usize,
}

pub fn action_counts(items: &[Row]) -> HashMap<String, ActionCount> {
    let mut out: HashMap<String, ActionCount> = HashMap::new();
    for r in items {
        let mid = text(r, "meeting_id");
        if num(r, "deleted") != 0 || mid.is_empty() {
            continue;
        }
        let c = out.entry(format!("{}:{mid}", text(r, "profile"))).or_default();
        let status = text(r, "status");
        if !text(r, "assignee").is_empty() && matches!(status, "open" | "done") {
            continue;
        }
        match status {
            "open" => c.total += 1,
            "done" => {
                c.total += 1;
                c.done += 1;
            }
            "suggested" => c.review += 1,
            "unassigned" => c.unassigned += 1,
            "dismissed" => c.dismissed += 1,
            _ => {}
        }
    }
    out
}

pub fn action_count(items: &[Row], m: &Row) -> ActionCount {
    action_counts(items).get(&key(m)).copied().unwrap_or_default()
}

pub fn pins_of(actions: &[Row]) -> Vec<Row> {
    let mut out: Vec<Row> = actions
        .iter()
        .filter(|r| text(r, "status") == "note")
        .cloned()
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(num(r, "updated_at")));
    out
}

pub fn my_actions(all: &[Row]) -> Vec<Row> {
    let order = |r: &Row| match text(r, "status") {
        "open" => 0,
        "done" => 1,
        _ => 2,
    };
    let mut out: Vec<Row> = all
        .iter()
        .filter(|r| matches!(text(r, "status"), "open" | "done"))
        .cloned()
        .collect();
    out.sort_by_key(|r| (order(r), num(r, "updated_at")));
    out
}

pub struct Prior {
    pub meeting: Row,
    pub decisions: Vec<String>,
    pub open: Vec<Row>,
}

// The last two earlier meetings in the same profile that share the title or an attendee (meetings of up to 8 people
// only), newest first, with their decisions and open actions.
pub fn prior_with(meeting: &Row, meetings: &[Row], items: &[Row]) -> Vec<Prior> {
    let people = people_of(meeting);
    let title = text(meeting, "title").trim().to_lowercase();
    let Some(start) = starts(meeting) else {
        return Vec::new();
    };
    let mut found: Vec<Row> = live(meetings)
        .filter(|m| {
            starts(m).is_some_and(|s| s < start)
                && text(m, "profile") == text(meeting, "profile")
                && text(m, "id") != text(meeting, "id")
                && ((!title.is_empty() && text(m, "title").trim().to_lowercase() == title) || {
                    let theirs = people_of(m);
                    theirs.len() <= MAX_PEOPLE && theirs.iter().any(|p| people.iter().any(|q| same_name(p, q)))
                })
        })
        .cloned()
        .collect();
    newest_first(&mut found);
    found
        .into_iter()
        .take(2)
        .map(|m| Prior {
            decisions: list_of(text(&m, "decisions")),
            open: actions_of(items, &m)
                .into_iter()
                .filter(|r| text(r, "status") == "open")
                .collect(),
            meeting: m,
        })
        .collect()
}

static SERIES_NOISE: LazyLock<Regex> = LazyLock::new(|| {
    let month = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?";
    Regex::new(&format!(
        r"\([^)]*\d[^)]*\)|\d{{4}}-\d{{2}}-\d{{2}}|\b{month}\s*\d{{1,2}}\b|\b\d{{1,2}}\s*{month}|#\s*\d+|\b\d+\b"
    ))
    .unwrap()
});

pub fn series_title(t: &str) -> String {
    let lower = t.to_lowercase();
    let cut = SERIES_NOISE.replace_all(&lower, " ");
    cut.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(super) fn shares_guests(people: &[String], other: &[String]) -> bool {
    if people.is_empty() || other.is_empty() {
        return people.len() == other.len();
    }
    people.iter().filter(|p| other.iter().any(|q| same_name(p, q))).count() * 2 >= people.len().min(other.len())
}

// Earlier meetings of the same recurring series: equal title once dates and numbers are stripped, and at least half
// of the smaller guest list in common. Newest first.
pub fn series_of(meetings: &[Row], m: &Row) -> Vec<Row> {
    let title = series_title(text(m, "title"));
    let people = people_of(m);
    let Some(start) = starts(m).filter(|_| !title.is_empty()) else {
        return Vec::new();
    };
    let mut out: Vec<Row> = live(meetings)
        .filter(|x| {
            text(x, "profile") == text(m, "profile")
                && text(x, "id") != text(m, "id")
                && starts(x).is_some_and(|s| s < start)
                && series_title(text(x, "title")) == title
                && shares_guests(&people, &people_of(x))
        })
        .cloned()
        .collect();
    newest_first(&mut out);
    out
}

// The keys of every live meeting that belongs to a series.
pub fn in_series(meetings: &[Row]) -> HashSet<String> {
    let mut buckets: HashMap<(String, String), Vec<&Row>> = HashMap::new();
    for m in live(meetings) {
        let title = series_title(text(m, "title"));
        if title.is_empty() || starts(m).is_none() {
            continue;
        }
        buckets
            .entry((text(m, "profile").to_string(), title))
            .or_default()
            .push(m);
    }
    let mut out = HashSet::new();
    for group in buckets.values().filter(|g| g.len() > 1) {
        let guests: Vec<Vec<String>> = group.iter().map(|m| people_of(m)).collect();
        for (i, m) in group.iter().enumerate() {
            if (0..group.len()).any(|j| j != i && shares_guests(&guests[i], &guests[j])) {
                out.insert(key(m));
            }
        }
    }
    out
}

fn series_members(meetings: &[Row], profile: &str, title: &str, keep: impl Fn(i64) -> bool) -> Vec<Row> {
    let inside = in_series(meetings);
    live(meetings)
        .filter(|m| {
            text(m, "profile") == profile
                && inside.contains(&key(m))
                && starts(m).is_some_and(&keep)
                && series_title(text(m, "title")) == title
        })
        .cloned()
        .collect()
}

// The meetings of one series page, started by now, newest first.
pub fn series_meetings(meetings: &[Row], profile: &str, title: &str, now: i64) -> Vec<Row> {
    let mut out = series_members(meetings, profile, title, |s| s <= now);
    newest_first(&mut out);
    out
}

pub fn next_in_series(meetings: &[Row], profile: &str, title: &str, now: i64) -> Option<Row> {
    series_members(meetings, profile, title, |s| s > now)
        .into_iter()
        .min_by_key(|m| starts(m).unwrap_or(0))
}

const CADENCES: [(i64, i64, &str); 4] = [
    (0, 2, "Daily"),
    (5, 9, "Weekly"),
    (12, 16, "Every 2 weeks"),
    (26, 35, "Monthly"),
];

pub fn cadence_of(members: &[Row]) -> Option<&'static str> {
    let mut times: Vec<i64> = members.iter().filter_map(starts).collect();
    times.sort_unstable();
    let mut gaps: Vec<f64> = times.windows(2).map(|w| (w[1] - w[0]) as f64 / DAY as f64).collect();
    if gaps.is_empty() {
        return None;
    }
    gaps.sort_by(f64::total_cmp);
    let mid = gaps.len() / 2;
    let days = if gaps.len() % 2 == 1 {
        gaps[mid]
    } else {
        f64::midpoint(gaps[mid - 1], gaps[mid])
    }
    .round() as i64;
    CADENCES
        .iter()
        .find(|(lo, hi, _)| days >= *lo && days <= *hi)
        .map(|c| c.2)
}

pub fn series_people(members: &[Row]) -> Vec<String> {
    let mut all: Vec<String> = Vec::new();
    for p in members.iter().flat_map(people_of) {
        if !all.iter().any(|q| same_name(&p, q)) {
            all.push(p);
        }
    }
    all
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Upcoming,
    Live,
    Waiting,
    Done,
    Missing,
    Manual,
}

impl State {
    pub fn name(self) -> &'static str {
        match self {
            State::Upcoming => "upcoming",
            State::Live => "live",
            State::Waiting => "waiting",
            State::Done => "done",
            State::Missing => "missing",
            State::Manual => "manual",
        }
    }
}

pub fn is_solo(m: &Row) -> bool {
    text(m, "id").starts_with("cal:") && text(m, "people") == "[]"
}

const CALL_HOSTS: [&str; 5] = [
    "meet.google.com",
    "zoom.us",
    "teams.microsoft.com",
    "teams.live.com",
    "whereby.com",
];

fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or("", |p| p.1);
    let auth = rest.split(['/', '?', '#']).next().unwrap_or("");
    let auth = auth.rsplit('@').next().unwrap_or(auth);
    auth.split(':').next().unwrap_or(auth)
}

pub fn is_event(m: &Row) -> bool {
    is_solo(m)
        && !links_of(m).iter().any(|(_, url)| {
            let h = host(url).to_lowercase();
            CALL_HOSTS.iter().any(|c| h == *c || h.ends_with(&format!(".{c}")))
        })
}

pub fn meeting_state(m: &Row, now: i64) -> State {
    if !text(m, "id").starts_with("cal:") {
        return State::Manual;
    }
    if starts(m).is_some_and(|s| s > now) {
        return State::Upcoming;
    }
    if ends(m).or_else(|| starts(m)).unwrap_or(0) > now {
        return State::Live;
    }
    if is_solo(m) {
        return State::Manual;
    }
    match text(m, "transcript") {
        "missing" => State::Missing,
        "done" => State::Done,
        "" if !text(m, "summary").is_empty() => State::Done,
        _ => State::Waiting,
    }
}

pub fn meeting_empty(state: State, summary: bool) -> (&'static str, &'static str) {
    match (summary, state) {
        (true, State::Missing) => ("No summary", "There is no transcript to write it from"),
        (true, _) => ("No summary yet", "Written from the transcript after the meeting"),
        (false, State::Missing) => ("No transcript", "Add actions yourself"),
        (false, State::Done) => ("Nothing for you", "The transcript gave you no actions"),
        (false, _) => (
            "No actions yet",
            "Your actions from the transcript land here and in Today",
        ),
    }
}

pub fn is_live_now(m: &Row, now: i64) -> bool {
    starts(m).is_some_and(|s| s <= now && ends(m).unwrap_or(s) > now)
}

pub fn day_label(t: i64) -> String {
    local(t).strftime("%a %-d %b").to_string()
}

pub fn meeting_meta(m: &Row, now: i64, no_day: bool) -> String {
    let Some(s) = starts(m) else {
        return String::new();
    };
    let other_day = s >= day_end(now) || s < day_start(now);
    let day = if !no_day && other_day {
        format!("{}, ", day_label(s))
    } else {
        String::new()
    };
    let end = ends(m).map_or_else(String::new, |e| format!(" - {}", clock(e)));
    format!("{day}{}{end}", clock(s))
}

pub fn has_recording(m: &Row) -> bool {
    num(m, "recorded_ms") != 0 || !text(m, "summary").trim().is_empty()
}

#[derive(Debug, Clone, Copy, Default)]
pub struct FoldFacts {
    pub series: bool,
    pub notes: bool,
    pub recorded: bool,
    pub actions: bool,
    pub live: bool,
}

impl FoldFacts {
    fn routine(self) -> bool {
        self.series && !self.notes && !self.recorded && !self.actions && !self.live
    }
}

pub fn fold_facts(m: &Row, counts: &HashMap<String, ActionCount>, series: &HashSet<String>, now: i64) -> FoldFacts {
    let k = key(m);
    let c = counts.get(&k).copied().unwrap_or_default();
    FoldFacts {
        series: series.contains(&k),
        notes: !text(m, "notes").trim().is_empty(),
        recorded: has_recording(m),
        actions: c.total + c.review + c.unassigned > 0,
        live: is_live_now(m, now),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Entry<M> {
    One(M),
    Fold(Vec<M>),
}

// Two or more routine meetings fold into one row where the first sat.
pub fn fold_meetings<M: Clone>(rows: &[M], facts: impl Fn(&M) -> FoldFacts) -> Vec<Entry<M>> {
    let routine: Vec<bool> = rows.iter().map(|m| facts(m).routine()).collect();
    if routine.iter().filter(|r| **r).count() < 2 {
        return rows.iter().cloned().map(Entry::One).collect();
    }
    let folded: Vec<M> = rows
        .iter()
        .zip(&routine)
        .filter(|(_, r)| **r)
        .map(|(m, _)| m.clone())
        .collect();
    let first = routine.iter().position(|r| *r).unwrap_or(0);
    let mut out = Vec::new();
    for (i, m) in rows.iter().enumerate() {
        if i == first {
            out.push(Entry::Fold(folded.clone()));
        } else if !routine[i] {
            out.push(Entry::One(m.clone()));
        }
    }
    out
}

pub struct Days {
    pub today: Vec<Row>,
    pub week: Vec<Row>,
    pub earlier: Vec<Row>,
}

pub fn meeting_days(meetings: &[Row], now: i64) -> Days {
    let today = day_start(now);
    let tomorrow = day_end(now);
    let end = today + 8 * DAY;
    let mut dated: Vec<Row> = live(meetings).filter(|m| starts(m).is_some()).cloned().collect();
    dated.sort_by_key(|m| starts(m).unwrap_or(0));
    let mut unique: Vec<Row> = Vec::new();
    for m in dated {
        if !unique.iter().any(|k| same_event(k, &m)) {
            unique.push(m);
        }
    }
    let s = |m: &Row| starts(m).unwrap_or(0);
    let before = |m: &Row| s(m) < today && ends(m).unwrap_or(s(m)) <= now;
    let mut earlier: Vec<Row> = unique.iter().filter(|m| before(m)).cloned().collect();
    earlier.sort_by_key(|m| (std::cmp::Reverse(day_start(s(m))), s(m)));
    Days {
        today: unique
            .iter()
            .filter(|m| !before(m) && s(m) < tomorrow)
            .cloned()
            .collect(),
        week: unique
            .iter()
            .filter(|m| s(m) >= tomorrow && s(m) < end)
            .cloned()
            .collect(),
        earlier,
    }
}

pub fn fold_by_day(rows: &[Row], facts: impl Fn(&Row) -> FoldFacts) -> Vec<Entry<Row>> {
    let mut days: Vec<Vec<Row>> = Vec::new();
    for m in rows {
        let d = day_start(starts(m).unwrap_or(0));
        match days.last_mut() {
            Some(last) if day_start(starts(&last[0]).unwrap_or(0)) == d => last.push(m.clone()),
            _ => days.push(vec![m.clone()]),
        }
    }
    days.iter().flat_map(|d| fold_meetings(d, &facts)).collect()
}

pub fn fold_label(n: usize) -> String {
    format!("{n} routine meetings")
}

// Past meetings by day, newest day first and in time order within a day, for search results.
pub fn group_meetings(meetings: &[Row], now: i64) -> Vec<(String, Vec<Row>)> {
    let mut past: Vec<Row> = live(meetings)
        .filter(|m| starts(m).is_some_and(|s| s <= now))
        .cloned()
        .collect();
    past.sort_by_key(|m| {
        let s = starts(m).unwrap_or(0);
        (std::cmp::Reverse(day_start(s)), s)
    });
    let today = day_start(now);
    let mut groups: Vec<(String, Vec<Row>)> = Vec::new();
    for m in past {
        let s = starts(&m).unwrap_or(0);
        let label = if day_start(s) == today {
            "Today".to_string()
        } else {
            day_label(s)
        };
        match groups.last_mut() {
            Some(g) if g.0 == label => g.1.push(m),
            _ => groups.push((label, vec![m])),
        }
    }
    groups
}

fn span(ms: i64) -> String {
    let min = (ms + 59_999) / 60_000;
    if min < 60 {
        return format!("{min} min");
    }
    match min % 60 {
        0 => format!("{}h", min / 60),
        r => format!("{}h {r}m", min / 60),
    }
}

pub fn countdown(m: &Row, now: i64) -> Option<String> {
    let s = starts(m)?;
    if s > now {
        return Some(if s - now < 60_000 {
            "Starts now".into()
        } else {
            format!("Starts in {}", span(s - now))
        });
    }
    let e = ends(m).filter(|e| *e > now)?;
    Some(format!("Ends in {}", span(e - now)))
}

pub const MEETING_CHIPS: [&str; 4] = ["Mine", "With actions", "Not recorded", "Series"];

pub fn filter_meetings(meetings: &[Row], items: &[Row], chips: &[&str], now: i64) -> Vec<Row> {
    if chips.is_empty() {
        return meetings.to_vec();
    }
    let series = chips.contains(&"Series").then(|| in_series(meetings));
    let counts = action_counts(items);
    meetings
        .iter()
        .filter(|m| {
            if chips.contains(&"Mine") && num(m, "organizer_me") != 1 {
                return false;
            }
            if chips.contains(&"With actions") {
                let c = counts.get(&key(m)).copied().unwrap_or_default();
                if !(c.total > c.done || c.review > 0) {
                    return false;
                }
            }
            if chips.contains(&"Not recorded") && meeting_state(m, now) != State::Missing {
                return false;
            }
            series.as_ref().is_none_or(|s| s.contains(&key(m)))
        })
        .cloned()
        .collect()
}

pub fn attends(m: &Row, people: &[String]) -> bool {
    let p = text(m, "people").to_lowercase();
    people.iter().all(|x| p.contains(&x.to_lowercase()))
}

// Every word somewhere, then all words in the title, some, none; today by start,
// upcoming soonest first, past newest first, undated last.
pub fn rank_meetings<'a>(rows: &'a [Row], words: &[String], people: &[String], now: i64) -> Vec<&'a Row> {
    let ws: Vec<String> = words
        .iter()
        .map(|w| w.to_lowercase())
        .filter(|w| !w.is_empty())
        .collect();
    let ps: Vec<String> = people
        .iter()
        .map(|w| w.to_lowercase())
        .filter(|w| !w.is_empty())
        .collect();
    if ws.is_empty() && ps.is_empty() {
        return Vec::new();
    }
    let (start, end) = (day_start(now), day_end(now));
    let mut scored: Vec<(&Row, u8, u8, i64)> = Vec::new();
    for row in rows {
        if !attends(row, &ps) {
            continue;
        }
        let hay = ["title", "people", "notes", "summary", "decisions"]
            .iter()
            .map(|f| text(row, f).to_lowercase())
            .collect::<Vec<_>>()
            .join(" ");
        if !ws.iter().all(|w| hay.contains(w)) {
            continue;
        }
        let title = text(row, "title").to_lowercase();
        let in_title = ws.iter().filter(|w| title.contains(*w)).count();
        let tier = if in_title == ws.len() {
            0
        } else if in_title > 0 {
            1
        } else {
            2
        };
        let at = starts(row);
        let when = match at {
            None => 3,
            Some(a) if a < start => 2,
            Some(a) if a < end => 0,
            Some(_) => 1,
        };
        scored.push((row, tier, when, at.unwrap_or(0)));
    }
    scored.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then(a.2.cmp(&b.2))
            .then(if a.2 == 2 { b.3.cmp(&a.3) } else { a.3.cmp(&b.3) })
    });
    scored.into_iter().map(|s| s.0).collect()
}

// The ranked meetings, then those that only have the words in their transcript, in `heard` by meeting key.
pub fn search_meetings(
    rows: &[Row],
    words: &[String],
    people: &[String],
    heard: &HashMap<String, String>,
    now: i64,
) -> Vec<Row> {
    let found = rank_meetings(rows, words, people, now);
    let keys: HashSet<String> = found.iter().map(|m| key(m)).collect();
    let only_said = rows
        .iter()
        .filter(|m| heard.contains_key(&key(m)) && !keys.contains(&key(m)) && attends(m, people));
    found.into_iter().chain(only_said).cloned().collect()
}

pub struct Question {
    pub text: String,
    pub meeting: Row,
    pub at: i64,
}

pub fn question_key(q: &Question) -> String {
    format!("{}:{}", text(&q.meeting, "profile"), q.text.to_lowercase())
}

static BULLET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([-*\x{2022}]|\d+[.)])\s+").unwrap());
static LEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([-*\x{2022}]|\d+[.)]|#+)\s+").unwrap());
static URL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\S+://\S+").unwrap());
static HEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(open )?questions:?$").unwrap());

// JS `split(/(?<=[.!?])\s+(?=[A-Z])/)`.
fn sentences(s: &str) -> Vec<String> {
    let chars: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_whitespace() && i > 0 && matches!(chars[i - 1], '.' | '!' | '?') {
            let mut j = i;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if j < chars.len() && chars[j].is_ascii_uppercase() {
                out.push(std::mem::take(&mut cur));
                i = j;
                continue;
            }
        }
        cur.push(chars[i]);
        i += 1;
    }
    out.push(cur);
    out
}

// Unanswered questions from summaries and notes: sentences ending in "?" and bullets under a "Questions" heading.
// Identical text keeps the newest meeting.
pub fn open_questions(meetings: &[Row], now: i64) -> Vec<Question> {
    let mut found: HashMap<String, Question> = HashMap::new();
    for meeting in live(meetings) {
        let at = starts(meeting).unwrap_or_else(|| num(meeting, "updated_at"));
        if at > now {
            continue;
        }
        for field in ["summary", "notes"] {
            let mut under = false;
            for raw in text(meeting, field).split('\n') {
                let line = raw.trim();
                if line.is_empty() {
                    continue;
                }
                let bullet = BULLET.is_match(line);
                let plain = LEAD.replace(line, "").replace('*', "");
                let plain = URL.replace_all(&plain, "").trim().to_string();
                if !bullet {
                    under = HEAD.is_match(&plain);
                }
                let texts = if under && bullet {
                    vec![plain]
                } else {
                    sentences(&plain).into_iter().filter(|x| x.ends_with('?')).collect()
                };
                for t in texts.iter().map(|x| x.trim()).filter(|x| x.chars().count() > 1) {
                    let q = Question {
                        text: t.to_string(),
                        meeting: meeting.clone(),
                        at,
                    };
                    let k = question_key(&q);
                    if found.get(&k).is_none_or(|old| old.at < at) {
                        found.insert(k, q);
                    }
                }
            }
        }
    }
    let mut list: Vec<Question> = found.into_values().collect();
    list.sort_by_key(|q| std::cmp::Reverse(q.at));
    list
}

pub fn page_meta(m: &Row, event: bool) -> String {
    let n = people_of(m).len();
    let time = starts(m).map_or_else(String::new, |s| {
        let end = ends(m).map_or_else(String::new, |e| format!("-{}", clock(e)));
        format!("{} {}{end}", day_label(s), clock(s))
    });
    if event {
        return time;
    }
    let rec = num(m, "recorded_ms");
    [
        time,
        text(m, "room").to_string(),
        match n {
            0 => String::new(),
            1 => "1 person".into(),
            n => format!("{n} people"),
        },
        if rec > 0 {
            format!("Recorded {} min", (rec as f64 / 60_000.0).round() as i64)
        } else {
            String::new()
        },
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(" · ")
}
