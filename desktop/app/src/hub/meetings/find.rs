// The rules of All meetings, Decisions and the page of a series: what was held, one filter, the months and what a search
// found. Checked by shared/fixtures/meeting-find.json, which the phone's MeetingFind.kt runs too.
use std::cmp::Reverse;
use std::collections::HashMap;

use hubstore::sync::{Row, text};
use jiff::civil::Date;

use super::rules::{
    ActionCount, DAY, State, action_counts, attends, cadence_of, display_name, ends, first_name, is_event, list_of,
    meeting_state, others_of, people_of, plain_lines, sentences, series_people, starts,
};
use crate::format::capital;
use crate::hub::heard::Spot;
use crate::hub::rows::{key, live, meeting_title, same_event};
use crate::hub::tasks::parts::task_title;
use crate::time::{at_hour, clock, day_end, day_start, local};

// How many months show before the fold.
pub const MONTHS: usize = 2;
// The lines of the Decisions page.
const LATEST: usize = 5;
// How long and how many meetings without a summary stand among them.
const WAIT_DAYS: i64 = 3;
const WAITING: usize = 2;
// What a series page has of what is still to do and of what was decided.
pub const SERIES_ROWS: usize = 3;
// More people than this are counted.
const NAMES: usize = 4;

// The one choice of the filter.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum Show {
    #[default]
    All,
    Approve,
    NoSummary,
    Month,
    Year,
    // The first and the last day, as local midnights.
    Dates(i64, i64),
}

fn months_between(a: Date, b: Date) -> i32 {
    (i32::from(a.year()) * 12 + i32::from(a.month()) - i32::from(b.year()) * 12 - i32::from(b.month())).abs()
}

// A day written with `form`, and its year when it is a year or more away, so that no two months look alike.
fn dated(at: i64, now: i64, form: &str) -> String {
    let day = local(at).date();
    let year = if months_between(day, local(now).date()) >= 12 {
        " %Y"
    } else {
        ""
    };
    day.strftime(&format!("{form}{year}")).to_string()
}

// "January", or "January 2025".
pub fn month_name(at: i64, now: i64) -> String {
    dated(at, now, "%B")
}

// "13 Jan".
pub fn short_day(at: i64, now: i64) -> String {
    dated(at, now, "%-d %b")
}

// "13 January".
pub fn long_day(at: i64, now: i64) -> String {
    dated(at, now, "%-d %B")
}

fn dates_name(from: i64, to: i64, now: i64) -> String {
    let (a, b) = (local(from).date(), local(to).date());
    if a == b {
        long_day(from, now)
    } else if a.first_of_month() == b.first_of_month() {
        format!("{} to {}", a.day(), long_day(to, now))
    } else {
        format!("{} to {}", long_day(from, now), long_day(to, now))
    }
}

impl Show {
    // What the filter's button says.
    pub fn label(self, now: i64) -> String {
        match self {
            Self::All => "All".into(),
            Self::Approve => "Tasks to approve".into(),
            Self::NoSummary => "Without a summary".into(),
            Self::Month => "This month".into(),
            Self::Year => "This year".into(),
            Self::Dates(from, to) => dates_name(from, to, now),
        }
    }

    // The times it keeps, the end not included.
    pub fn span(self, now: i64) -> Option<(i64, i64)> {
        let today = local(now).date();
        let start = |back: i16| at_hour(now, -i64::from(back) + 1, 0);
        match self {
            Self::All | Self::Approve | Self::NoSummary => None,
            Self::Month => {
                let from = start(i16::from(today.day()));
                Some((from, at_hour(from, i64::from(today.days_in_month()), 0)))
            }
            Self::Year => {
                let from = start(today.day_of_year());
                Some((from, at_hour(from, i64::from(today.days_in_year()), 0)))
            }
            Self::Dates(from, to) => Some((day_start(from), day_end(to))),
        }
    }

    // What the page says when it has no meeting for these words, or for the filter alone.
    pub fn nothing(self, words: &[String], now: i64) -> String {
        let label = self.label(now);
        if words.is_empty() {
            return match self {
                Self::All => "No meetings yet".into(),
                Self::Approve => "No meeting has tasks to approve.".into(),
                Self::NoSummary => "Every meeting has a summary.".into(),
                Self::Month | Self::Year => format!("No meetings {}.", label.to_lowercase()),
                Self::Dates(from, to) if from == to => format!("No meetings on {label}."),
                Self::Dates(..) => format!("No meetings from {label}."),
            };
        }
        let what = if words.len() == 1 { "this word" } else { "these words" };
        let of = match self {
            Self::All => String::new(),
            Self::Approve => " with tasks to approve".into(),
            Self::NoSummary => " without a summary".into(),
            Self::Month | Self::Year => format!(" of {}", label.to_lowercase()),
            Self::Dates(..) => format!(" of {label}"),
        };
        format!("No meeting{of} has {what}.")
    }

    fn keeps(self, m: &Row, counts: &HashMap<String, ActionCount>, now: i64) -> bool {
        match self {
            Self::Approve => counts.get(&key(m)).is_some_and(|c| c.review + c.unassigned > 0),
            Self::NoSummary => ended(m, now) && no_summary(m),
            _ => self.span(now).is_none_or(|(from, to)| {
                let at = starts(m).unwrap_or(0);
                (from..to).contains(&at)
            }),
        }
    }
}

fn no_summary(m: &Row) -> bool {
    text(m, "summary").trim().is_empty()
}

fn ended(m: &Row, now: i64) -> bool {
    ends(m).or_else(|| starts(m)).is_some_and(|end| end <= now)
}

// A day in the calendar without people or a call, or time kept free, is a meeting only once something came out of it.
fn is_meeting(m: &Row) -> bool {
    let empty = |f: &str| text(m, f).trim().is_empty();
    let made = !empty("summary") || !empty("notes") || !list_of(text(m, "decisions")).is_empty();
    made || !(is_event(m) || text(m, "id").starts_with("block:"))
}

// Each event once. Of two copies the one with a summary stays, then the one of work.
fn once(mut rows: Vec<&Row>) -> Vec<Row> {
    rows.sort_by_key(|m| (Reverse(starts(m)), no_summary(m), text(m, "profile") != "work"));
    let mut out: Vec<Row> = Vec::new();
    let mut ids = std::collections::HashSet::new();
    for m in rows {
        let at = starts(m);
        let mut beside = out.iter().rev().take_while(|k| starts(k) == at);
        if ids.insert(text(m, "id")) && !beside.any(|k| same_event(k, m)) {
            out.push(m.clone());
        }
    }
    out
}

// The meetings that have begun, newest first.
pub fn held(meetings: &[Row], now: i64) -> Vec<Row> {
    let begun = |m: &&Row| starts(m).is_some_and(|s| s <= now) && is_meeting(m);
    once(live(meetings).filter(begun).collect())
}

// The ones still to come, the nearest first.
fn coming(meetings: &[Row], now: i64) -> Vec<Row> {
    let ahead = |m: &&Row| starts(m).is_some_and(|s| s > now) && is_meeting(m);
    let mut out = once(live(meetings).filter(ahead).collect());
    out.reverse();
    out
}

pub fn keep(rows: Vec<Row>, items: &[Row], show: Show, now: i64) -> Vec<Row> {
    let counts = action_counts(items);
    rows.into_iter().filter(|m| show.keeps(m, &counts, now)).collect()
}

pub struct Month<T> {
    pub label: String,
    pub rows: Vec<T>,
}

// Rows with the newest first, by the month they are of.
pub fn months<T>(rows: impl IntoIterator<Item = T>, at: impl Fn(&T) -> i64, now: i64) -> Vec<Month<T>> {
    let mut out: Vec<Month<T>> = Vec::new();
    for r in rows {
        let label = month_name(at(&r), now);
        match out.last_mut() {
            Some(m) if m.label == label => m.rows.push(r),
            _ => out.push(Month { label, rows: vec![r] }),
        }
    }
    out
}

// The line that opens one more month: "November and before", or the month alone when it is the last.
pub fn fold_label<T>(months: &[Month<T>], open: usize) -> Option<String> {
    let next = months.get(open)?;
    Some(if open + 1 == months.len() {
        next.label.clone()
    } else {
        format!("{} and before", next.label)
    })
}

// Why a meeting was found.
#[derive(Debug, Clone, PartialEq)]
pub enum Why {
    Said(Spot),
    Name,
    With(String),
    Text(String),
}

impl Why {
    pub fn line(&self) -> String {
        match self {
            Self::Said(s) if s.who.is_empty() => s.sentence.clone(),
            Self::Said(s) => format!("{}: {}", first_name(&s.who), s.sentence),
            Self::Name => "In the name".into(),
            Self::With(who) => format!("With {who}"),
            Self::Text(t) => t.clone(),
        }
    }
}

pub struct Hit {
    pub meeting: Row,
    pub why: Why,
}

fn has_all(t: &str, words: &[String]) -> bool {
    let low = t.to_lowercase();
    words.iter().all(|w| low.contains(w.as_str()))
}

fn why(m: &Row, words: &[String], people: &[String]) -> Why {
    let names: Vec<String> = people_of(m).iter().map(|p| display_name(p)).collect();
    if words.is_empty() {
        let who = names
            .into_iter()
            .find(|n| people.iter().any(|p| n.to_lowercase().contains(p)));
        return who.map_or(Why::Name, Why::With);
    }
    if has_all(&meeting_title(m), words) {
        return Why::Name;
    }
    if let Some(who) = names.into_iter().find(|n| has_all(n, words)) {
        return Why::With(who);
    }
    let mut lines = list_of(text(m, "decisions"));
    for field in ["summary", "notes"] {
        lines.extend(plain_lines(text(m, field)).iter().flat_map(|l| sentences(l)));
    }
    let hits = |l: &String| {
        let low = l.to_lowercase();
        words.iter().filter(|w| low.contains(w.as_str())).count()
    };
    // The first of those with the most words.
    let best = lines.into_iter().rev().max_by_key(hits).filter(|l| hits(l) > 0);
    best.map_or(Why::Name, |l| Why::Text(l.trim().to_string()))
}

// The meetings with every word in what is written about them or in what was said, `heard` by meeting key: those held with
// the newest first, then those to come.
pub fn find(
    meetings: &[Row],
    items: &[Row],
    show: Show,
    (words, people): (&[String], &[String]),
    heard: &HashMap<String, Spot>,
    now: i64,
) -> Vec<Hit> {
    let mut rows = held(meetings, now);
    rows.extend(coming(meetings, now));
    let written = |m: &Row| {
        let names: Vec<String> = people_of(m).iter().map(|p| display_name(p)).collect();
        let fields = ["title", "notes", "summary", "decisions"].map(|f| text(m, f));
        has_all(&format!("{} {}", fields.join(" "), names.join(" ")), words)
    };
    keep(rows, items, show, now)
        .into_iter()
        .filter(|m| attends(m, people))
        .filter_map(|m| {
            let why = match heard.get(&key(&m)) {
                Some(spot) if !words.is_empty() => Why::Said(spot.clone()),
                _ if written(&m) => why(&m, words, people),
                _ => return None,
            };
            Some(Hit { meeting: m, why })
        })
        .collect()
}

// A line of the Decisions page.
#[derive(Debug, Clone, PartialEq)]
pub enum Latest {
    // The meeting's first decision.
    Decided(Row),
    // Its summary is still to come, or could not be made.
    Waiting(Row),
    Missing(Row),
}

// The newest meetings that decided something, and in their place those of the last days without a summary.
pub fn latest(held: &[Row], now: i64) -> Vec<Latest> {
    let mut waiting = 0;
    held.iter()
        .filter_map(|m| {
            if list_of(text(m, "decisions")).iter().any(|d| !d.trim().is_empty()) {
                return Some(Latest::Decided(m.clone()));
            }
            let recent = ended(m, now) && ends(m).or_else(|| starts(m)) > Some(now - WAIT_DAYS * DAY);
            if !recent || !no_summary(m) || waiting == WAITING {
                return None;
            }
            let line = match meeting_state(m, now) {
                State::Waiting => Latest::Waiting(m.clone()),
                State::Missing => Latest::Missing(m.clone()),
                _ => return None,
            };
            waiting += 1;
            Some(line)
        })
        .take(LATEST)
        .collect()
}

// "Ada, Alan and Grace".
pub fn names_line(people: &[String]) -> String {
    let mut names: Vec<String> = people.iter().map(|p| first_name(&display_name(p))).collect();
    if names.len() > NAMES {
        let more = names.len() - (NAMES - 1);
        names.truncate(NAMES - 1);
        names.push(format!("{more} more"));
    }
    match names.split_last() {
        None => String::new(),
        Some((last, [])) => last.clone(),
        Some((last, rest)) => format!("{} and {last}", rest.join(", ")),
    }
}

// "Every Wednesday at 10:30, with Ada, Alan and Grace". The day, the time and the people are of the meeting that comes
// next, or else of the newest.
pub fn rhythm(members: &[Row], next: Option<&Row>) -> String {
    let Some((of, at)) = next.or(members.first()).and_then(|m| Some((m, starts(m)?))) else {
        return String::new();
    };
    let day = local(at).strftime("%A").to_string();
    let often = match cadence_of(members) {
        Some("Daily") => "Every day".to_string(),
        Some("Weekly") => format!("Every {day}"),
        Some("Every 2 weeks") => format!("Every other {day}"),
        Some("Monthly") => "Every month".to_string(),
        _ => String::new(),
    };
    let often = (!often.is_empty()).then(|| format!("{often} at {}", clock(at)));
    let people = names_line(&series_people(std::slice::from_ref(of)));
    let with = (!people.is_empty()).then(|| format!("with {people}"));
    capital(&often.into_iter().chain(with).collect::<Vec<_>>().join(", "))
}

pub struct Todo {
    pub text: String,
    pub who: String,
    // The meeting it comes from, and the task when it is one of mine.
    pub meeting: Row,
    pub task: Option<Row>,
}

// What a series still has to do: my open tasks with the newest first, then what others took on in its latest meeting.
pub fn todos(members: &[Row], items: &[Row]) -> Vec<Todo> {
    let mine = members.iter().flat_map(|m| {
        let of = |r: &&Row| {
            text(r, "meeting_id") == text(m, "id")
                && text(r, "profile") == text(m, "profile")
                && text(r, "status") == "open"
        };
        live(items).filter(of).map(|r| {
            let who = text(r, "assignee").trim();
            Todo {
                text: task_title(r),
                who: if who.is_empty() {
                    "You".into()
                } else {
                    first_name(&display_name(who))
                },
                meeting: m.clone(),
                task: Some(r.clone()),
            }
        })
    });
    let theirs = members.first().into_iter().flat_map(|m| {
        others_of(m).into_iter().map(|(who, what)| Todo {
            text: what,
            who: first_name(&display_name(&who)),
            meeting: m.clone(),
            task: None,
        })
    });
    mine.chain(theirs).take(SERIES_ROWS).collect()
}

// What one meeting of a series was about.
pub fn about(m: &Row) -> String {
    let said = plain_lines(text(m, "summary")).into_iter().next();
    let first = said.and_then(|l| sentences(&l).into_iter().next());
    let line = first.or_else(|| list_of(text(m, "decisions")).into_iter().find(|d| !d.trim().is_empty()));
    let line = line.unwrap_or_else(|| meeting_title(m));
    line.trim().trim_end_matches('.').to_string()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::hub::meetings::decisions::groups;
    use crate::hub::meetings::rules::{next_in_series, series_meetings};
    use crate::hub::tasks::search::parse_query;
    use crate::time::parse;

    fn at(v: &Value) -> i64 {
        parse(v.as_str().unwrap()).unwrap()
    }

    fn list(v: &Value) -> impl Iterator<Item = &Value> {
        v.as_array().unwrap().iter()
    }

    fn rows(v: &Value) -> Vec<Row> {
        list(v).map(|r| r.as_object().unwrap().clone()).collect()
    }

    fn show(v: &Value) -> Show {
        match v.as_str() {
            Some("all") => Show::All,
            Some("approve") => Show::Approve,
            Some("nosummary") => Show::NoSummary,
            Some("month") => Show::Month,
            Some("year") => Show::Year,
            _ => {
                let day = |v: &Value| parse(&format!("{}T00:00:00", v.as_str().unwrap())).unwrap();
                Show::Dates(day(&v[0]), day(&v[1]))
            }
        }
    }

    #[test]
    fn meetings_are_found_as_on_the_phone() {
        let f: Value = serde_json::from_str(include_str!("../../../../../shared/fixtures/meeting-find.json")).unwrap();
        let (all, items, now) = (rows(&f["meetings"]), rows(&f["items"]), at(&f["now"]));
        let id = |m: &Row| text(m, "id").to_string();
        for c in list(&f["months"]) {
            let kept = keep(held(&all, now), &items, show(&c["show"]), now);
            let months = months(kept, |m| starts(m).unwrap(), now);
            let open = c["open"].as_u64().unwrap() as usize;
            let out: Vec<Value> = months
                .iter()
                .take(open)
                .map(|m| json!([m.label, m.rows.iter().map(id).collect::<Vec<_>>()]))
                .collect();
            assert_eq!(json!(out), c["out"], "{}", c["name"]);
            assert_eq!(json!(fold_label(&months, open)), c["fold"], "{}", c["name"]);
        }
        for c in list(&f["finds"]) {
            let q = parse_query(c["query"].as_str().unwrap());
            let heard = c["heard"].as_object().unwrap().iter();
            let heard = heard.map(|(k, v)| (k.clone(), Spot::read(v).unwrap())).collect();
            let got = find(&all, &items, show(&c["show"]), (&q.words, &q.people), &heard, now);
            let got: Vec<Value> = got.iter().map(|h| json!([id(&h.meeting), h.why.line()])).collect();
            assert_eq!(json!(got), c["out"], "{}", c["name"]);
        }
        for c in list(&f["labels"]) {
            let s = show(&c["show"]);
            let word = ["a".to_string()];
            let words = ["a".to_string(), "b".to_string()];
            let got = json!({
                "show": c["show"], "label": s.label(now), "word": s.nothing(&word, now), "words": s.nothing(&words, now),
                "none": s.nothing(&[], now),
            });
            assert_eq!(&got, c);
        }
        for c in list(&f["days"]) {
            let t = at(&c["at"]);
            assert_eq!(
                json!([short_day(t, now), long_day(t, now)]),
                json!([c["short"], c["long"]])
            );
        }
        for c in list(&f["latest"]) {
            let mut all = all.clone();
            for m in all.iter_mut().filter(|m| m["id"] == c["waits"]) {
                m.extend(["transcript", "summary", "decisions"].map(|k| (k.to_string(), json!(""))));
            }
            let now = at(&c["now"]);
            let got = latest(&held(&all, now), now);
            let got = got.iter().map(|l| match l {
                Latest::Decided(m) => json!(["decided", id(m)]),
                Latest::Waiting(m) => json!(["waiting", id(m)]),
                Latest::Missing(m) => json!(["missing", id(m)]),
            });
            assert_eq!(json!(got.collect::<Vec<_>>()), c["out"], "{}", c["name"]);
        }
        let log = groups(&held(&all, now));
        let changed: Vec<Value> = log
            .iter()
            .flat_map(|g| {
                let newer = g.said.iter().filter_map(|s| Some((s, s.newer.as_ref()?)));
                newer.map(|(s, n)| {
                    let to = n.meeting.strip_prefix("work:");
                    json!([id(&g.meeting), s.text, to, n.text])
                })
            })
            .collect();
        assert_eq!(json!(changed), f["changed"]);
        let title = f["series"]["title"].as_str().unwrap();
        let members = series_meetings(&held(&all, now), "work", title, now);
        let next = next_in_series(&all, "work", title, now);
        assert_eq!(rhythm(&members, next.as_ref()), f["series"]["rhythm"]);
        let todo: Vec<Value> = todos(&members, &items).iter().map(|t| json!([t.text, t.who])).collect();
        assert_eq!(json!(todo), f["series"]["todos"]);
        let of: Vec<Value> = members.iter().map(|m| json!([id(m), about(m)])).collect();
        assert_eq!(json!(of), f["series"]["about"]);
        for c in list(&f["names"]) {
            let people: Vec<String> = list(&c["people"]).map(|p| p.as_str().unwrap().to_string()).collect();
            assert_eq!(names_line(&people), c["out"]);
        }
    }
}
