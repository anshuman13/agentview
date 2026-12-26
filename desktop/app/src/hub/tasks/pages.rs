// What each page of Tasks shows, from the synced tasks: its parts, how many rows each has, their order and what a row
// says. The phone has the same in TaskPages.kt; both run `shared/fixtures/tasks-page.json`.
use std::cmp::Ordering;
use std::collections::HashSet;
use std::sync::LazyLock;

use hubstore::sync::{AUTO_DONE, Row, parse_times, text};
use regex::Regex;

use super::moves::{date, first_due};
use super::old::{self, Asks, asks, waiting};
use super::repeat::{is_repeat, repeat_words};
use super::rules::{check_items, task_origin};
use super::search::search_tasks;
use crate::format::capital;
use crate::hub::home::{draft_of, due_at, has_time, late_for};
use crate::hub::rows::{asked, deleted, finished, key, shown_title, status_time, who};
use crate::hub::search::rules::is_task;
use crate::time::{at_hour, at_time, clock, day, day_end, day_start, local, month};

// How many of today the first page has, and how many come next.
const FIRST: usize = 5;
const NEXT: usize = 3;
// Late tasks leave room for the day itself.
const LATE_FIRST: usize = 2;
const WEEK: i64 = 7;
// How many tasks of a day the week shows before the line that opens the day.
pub const DAY_ROWS: usize = 5;
// How many of what comes later All tasks shows.
const LATER_ROWS: usize = 3;
// The tasks without a date: how many show at first, and with each press on Show more.
const UNDATED: usize = 5;
const MORE: usize = 20;
// How many of those that wait for your answer show at first.
const OLD_ROWS: usize = 8;

pub const NO_TASKS: &str = "No tasks yet. Write the first one, or let Mordin find them in your mail and meetings.";

// What All tasks shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Show {
    Open,
    People,
    Waiting,
    NoDate,
    Finished,
    Work,
    Personal,
}

impl Show {
    pub const ALL: [Self; 7] = [
        Self::Open,
        Self::People,
        Self::Waiting,
        Self::NoDate,
        Self::Finished,
        Self::Work,
        Self::Personal,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Open => "Open",
            Self::People => "From people",
            Self::Waiting => "Waiting on others",
            Self::NoDate => "No date",
            Self::Finished => "Finished",
            Self::Work => "Work",
            Self::Personal => "Personal",
        }
    }

    // The account of its tasks, None for both.
    pub fn profile(self) -> Option<&'static str> {
        match self {
            Self::Work => Some("work"),
            Self::Personal => Some("personal"),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum View {
    First,
    // All of today, which is a page of Home.
    Today,
    Week,
    // The start of a day.
    Day(i64),
    All(Show),
    ThisWeek,
    Later,
    // The tasks that wait for your answer, the oldest ones, or those of one month by its start.
    Old(Option<i64>),
}

// What the end of a part's rows says; a late task says how late it is in any of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    // The rows are of one day, so only a time.
    Time,
    // The day too.
    Day,
    Since,
    Asked,
    // Its line says who and since when.
    Waits,
    // The day it was first due.
    First,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lead {
    To(View),
    // The next rows of the same part.
    More,
}

pub struct Part {
    pub label: String,
    pub rows: Vec<Row>,
    pub end: End,
    // The day all rows are due on, for a day of the week.
    pub day: Option<i64>,
    pub leads: Option<(String, Lead)>,
}

#[derive(Default)]
pub struct Page {
    pub note: Option<&'static str>,
    pub parts: Vec<Part>,
    pub folds: Vec<(String, View)>,
    // What is asked about tasks that kept sliding.
    pub asks: Option<Asks>,
}

fn open(r: &Row) -> bool {
    !deleted(r) && text(r, "status") == "open" && text(r, "source") != "calendar"
}

fn due(r: &Row) -> Option<i64> {
    at_time(r.get("at")).map(due_at)
}

fn rank(r: &Row) -> f64 {
    r.get("rank").and_then(serde_json::Value::as_f64).unwrap_or(1e15)
}

// Tasks without a time: what people ask first, then as they were ranked, then the oldest edit.
pub fn untimed_order(a: &Row, b: &Row) -> Ordering {
    let edited = |r: &Row| hubstore::sync::num(r, "updated_at");
    (!asked(a))
        .cmp(&!asked(b))
        .then(rank(a).total_cmp(&rank(b)))
        .then(edited(a).cmp(&edited(b)))
        .then_with(|| key(a).cmp(&key(b)))
}

// The open tasks with a date: the late ones by when they were due, then day by day, those with a time first.
fn dated(rows: &[&Row], now: i64) -> Vec<(i64, Row)> {
    let start = day_start(now);
    let mut out: Vec<(i64, Row)> = rows.iter().filter_map(|r| Some((due(r)?, (*r).clone()))).collect();
    let place = |at: i64| match (at < start, has_time(Some(at))) {
        (true, _) => (0, false, at),
        (_, true) => (day_start(at), false, at),
        _ => (day_start(at), true, 0),
    };
    out.sort_by(|a, b| place(a.0).cmp(&place(b.0)).then_with(|| untimed_order(&a.1, &b.1)));
    out
}

fn rows_of<'a>(list: impl IntoIterator<Item = &'a (i64, Row)>) -> Vec<Row> {
    list.into_iter().map(|t| t.1.clone()).collect()
}

fn part(label: impl Into<String>, rows: Vec<Row>, end: End) -> Part {
    Part {
        label: label.into(),
        rows,
        end,
        day: None,
        leads: None,
    }
}

// The first rows of a part, and the line that leads to the rest when there is more.
fn cut(mut p: Part, room: usize, leads: impl FnOnce() -> (String, Lead)) -> Part {
    if p.rows.len() > room {
        p.rows.truncate(room);
        p.leads = Some(leads());
    }
    p
}

// Today, Tomorrow, the weekday, and from a week on the date.
pub fn day_name(at: i64, now: i64) -> String {
    match days_from(now, at) {
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        2..WEEK => local(at).strftime("%A").to_string(),
        _ => day(at, now),
    }
}

// How many days `to` is after `from`; a day of 23 or 25 hours counts as one.
pub fn days_from(from: i64, to: i64) -> i64 {
    const DAY: i64 = 24 * 3_600_000;
    (day_start(to) - day_start(from) + DAY / 2).div_euclid(DAY)
}

// Today, Yesterday, or the date.
fn past_day(at: i64, now: i64) -> String {
    match days_from(at, now) {
        0 => "Today".into(),
        1 => "Yesterday".into(),
        _ => day(at, now),
    }
}

// Since when somebody else has it, in the middle of a line.
fn since_words(at: i64, now: i64) -> String {
    match days_from(at, now) {
        0 => "today".into(),
        1 => "yesterday".into(),
        2..WEEK => local(at).strftime("%A").to_string(),
        _ => date(at, now),
    }
}

// When a task was written: its first change. Unknown for one from before the source kept its time.
pub fn made(r: &Row) -> Option<i64> {
    let times = parse_times(r.get("field_times"));
    times.get("source")?;
    times.iter().filter(|(k, _)| !k.contains('@')).map(|(_, t)| *t).min()
}

static WAITS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^waiting\s+(?:on|for)\s").unwrap());

// Someone else does it, or its title says so.
fn waits(r: &Row) -> bool {
    !text(r, "assignee").trim().is_empty() || (due(r).is_none() && WAITS.is_match(&shown_title(r)))
}

fn waits_since(r: &Row) -> Option<i64> {
    if text(r, "assignee").trim().is_empty() {
        made(r)
    } else {
        parse_times(r.get("field_times")).get("assignee").copied()
    }
}

// The next seven days from today, each with its first tasks. What is late is on today.
pub fn week(rows: &[&Row], cap: usize, now: i64) -> Vec<Part> {
    let all = dated(rows, now);
    let day_part = |i: i64| {
        let (from, to) = (at_hour(now, i, 0), at_hour(now, i + 1, 0));
        let on = all.iter().filter(|t| t.0 < to && (i == 0 || t.0 >= from));
        let name = day_name(from, now);
        let (word, to) = if i == 0 {
            ("today".to_owned(), View::Today)
        } else if i == 1 {
            ("tomorrow".to_owned(), View::Day(from))
        } else {
            (name.clone(), View::Day(from))
        };
        let mut p = part(name, rows_of(on), End::Time);
        p.day = Some(from);
        cut(p, cap, || (format!("All of {word}"), Lead::To(to)))
    };
    (0..WEEK).map(day_part).collect()
}

fn all_of_today() -> (String, View) {
    ("All of today".into(), View::Today)
}

fn first(items: &[&Row], rows: &[&Row], now: i64) -> Page {
    let mine = |r: &&&Row| !deleted(r) && (matches!(text(r, "status"), "open" | "suggested") || finished(r));
    if !items.iter().any(|r| mine(&r)) {
        return Page {
            note: Some(NO_TASKS),
            ..Page::default()
        };
    }
    let all = dated(rows, now);
    let (start, end) = (day_start(now), day_end(now));
    let late: Vec<_> = all.iter().filter(|t| t.0 < start).collect();
    let today: Vec<_> = all.iter().filter(|t| t.0 >= start && t.0 < end).collect();
    let next = all.iter().filter(|t| t.0 >= end).take(NEXT);
    let of_today = today.len().min(FIRST - late.len().min(LATE_FIRST));
    let of_late = late.len().min(FIRST - of_today);
    let more = late.len() + today.len() > of_late + of_today;
    let mut parts = vec![
        part("Late", rows_of(late.iter().copied().take(of_late)), End::Time),
        part("Today", rows_of(today.iter().copied().take(of_today)), End::Time),
        part("Coming up", rows_of(next), End::Day),
    ];
    parts.retain(|p| !p.rows.is_empty());
    let folds = [
        more.then(all_of_today),
        Some(("The week".into(), View::Week)),
        Some(("All tasks".into(), View::All(Show::Open))),
    ];
    Page {
        note: (late.is_empty() && today.is_empty()).then_some("Nothing is due today."),
        parts,
        folds: folds.into_iter().flatten().collect(),
        asks: asks(items.iter().copied()),
    }
}

// How high the parts of the first page are, in pixels: the title and the space around the rows, the name of a part, a row
// with one and with two lines, the space over the links, and the question on top about one old task and about many.
const FRAME: f32 = 80.;
const LABEL_H: f32 = 51.;
const ROW_H: f32 = 40.;
const TWO_H: f32 = 58.;
const NOTE_H: f32 = 35.;
const LINKS_H: f32 = 16.;
const ASKS_H: [f32; 2] = [130., 84.];

fn height(p: &Page, two: &impl Fn(&Row, End) -> bool) -> f32 {
    let row = |r: &Row, end| if two(r, end) { TWO_H } else { ROW_H };
    let part = |p: &Part| LABEL_H + p.rows.iter().map(|r| row(r, p.end)).sum::<f32>();
    let asks = p
        .asks
        .as_ref()
        .map_or(0., |a| ASKS_H[usize::from(matches!(a, Asks::Many { .. }))]);
    let note = if p.note.is_some() { NOTE_H } else { 0. };
    FRAME + asks + note + p.parts.iter().map(part).sum::<f32>() + LINKS_H + ROW_H * p.folds.len() as f32
}

// The first page never scrolls: in a low window what comes next goes first, then the end of today. `two` says whether a
// row has a second line. Before the page knows how high it is, all of it shows.
pub fn fit(mut p: Page, tall: f32, two: impl Fn(&Row, End) -> bool) -> Page {
    while tall > 0. && height(&p, &two) > tall && p.parts.iter().map(|p| p.rows.len()).sum::<usize>() > 1 {
        let Some(last) = p.parts.last_mut() else { break };
        last.rows.pop();
        let today = last.end == End::Time;
        if last.rows.is_empty() {
            p.parts.pop();
        }
        if today && p.folds.first().is_none_or(|f| f.1 != View::Today) {
            p.folds.insert(0, all_of_today());
        }
    }
    p
}

fn all_open(items: &[&Row], rows: &[&Row], now: i64) -> Page {
    let all = dated(rows, now);
    let end = at_hour(now, WEEK, 0);
    let (week, later): (Vec<_>, Vec<_>) = all.iter().partition(|t| t.0 < end);
    let week = part("This week", rows_of(week), End::Day);
    let later = part("Later", rows_of(later), End::Day);
    let mut parts = vec![
        cut(week, DAY_ROWS, || ("All of this week".into(), Lead::To(View::ThisWeek))),
        cut(later, LATER_ROWS, || {
            ("All that comes later".into(), Lead::To(View::Later))
        }),
    ];
    parts.retain(|p| !p.rows.is_empty());
    Page {
        note: parts.is_empty().then_some("No task has a date."),
        parts,
        folds: vec![
            (Show::NoDate.label().into(), View::All(Show::NoDate)),
            (Show::Finished.label().into(), View::All(Show::Finished)),
        ],
        asks: asks(items.iter().copied()),
    }
}

// The rows under the month of `at`, in the order they come in.
fn by_month(rows: Vec<(i64, Row)>, end: End, now: i64) -> Vec<Part> {
    let mut out: Vec<Part> = Vec::new();
    for (at, r) in rows {
        let name = month(at, now);
        match out.last_mut().filter(|p| p.label == name) {
            Some(p) => p.rows.push(r),
            None => out.push(part(name, vec![r], end)),
        }
    }
    out
}

fn listed(rows: Vec<Row>, end: End, none: &'static str) -> Page {
    Page {
        note: rows.is_empty().then_some(none),
        parts: if rows.is_empty() {
            Vec::new()
        } else {
            vec![part("", rows, end)]
        },
        ..Page::default()
    }
}

fn people(items: &[&Row]) -> Page {
    let theirs = |r: &Row| {
        !deleted(r)
            && match text(r, "status") {
                "suggested" => !old::waits(r),
                "open" => asked(r) && due(r).is_none() && !waits(r),
                _ => false,
            }
    };
    let mut rows: Vec<Row> = items.iter().filter(|r| theirs(r)).map(|r| (*r).clone()).collect();
    let at = |r: &Row| made(r).unwrap_or_else(|| hubstore::sync::num(r, "updated_at"));
    rows.sort_by_key(|r| (std::cmp::Reverse(at(r)), key(r)));
    listed(rows, End::Asked, "Nobody asks for anything.")
}

fn undated(rows: &[&Row], more: usize) -> Page {
    let bare = |r: &&&Row| due(r).is_none() && !asked(r) && !waits(r);
    let mut rows: Vec<Row> = rows.iter().filter(bare).map(|r| (*r).clone()).collect();
    rows.sort_by_key(|r| (made(r).unwrap_or(i64::MAX), key(r)));
    let mut page = listed(rows, End::Since, "Every task has a date.");
    let more = |p| cut(p, UNDATED + more * MORE, || ("Show more".into(), Lead::More));
    page.parts = page.parts.into_iter().map(more).collect();
    page
}

fn finished_page(items: &[&Row], more: usize, now: i64) -> Page {
    let done = items.iter().filter(|r| !deleted(r) && finished(r));
    let mut done: Vec<(i64, Row)> = done.map(|r| (status_time(r), (*r).clone())).collect();
    done.sort_by_key(|t| (std::cmp::Reverse(t.0), key(&t.1)));
    let mut parts = by_month(done, End::Day, now);
    if let Some(next) = parts.get(more + 1).map(|p| p.label.clone()) {
        parts.truncate(more + 1);
        parts[more].leads = Some((format!("{next} and before"), Lead::More));
    }
    Page {
        note: parts.is_empty().then_some("Nothing is finished yet."),
        parts,
        ..Page::default()
    }
}

// Those that wait for your answer: the first few and the line to the rest, which are read a month at a time.
fn old_page(items: &[&Row], of: Option<i64>, now: i64) -> Page {
    let rows = waiting(items.iter().copied());
    let Some(first) = rows.first().map(old::since) else {
        return Page::default();
    };
    let Some(of) = of else {
        let rest = rows.len().saturating_sub(OLD_ROWS);
        let to = View::Old(Some(old::month_start(first)));
        let all = part("", rows, End::First);
        return Page {
            parts: vec![cut(all, OLD_ROWS, || (format!("{rest} more"), Lead::To(to)))],
            ..Page::default()
        };
    };
    let at = |p: &Part| old::month_start(p.rows.first().map_or(0, old::since));
    let mut months = by_month(rows.into_iter().map(|r| (old::since(&r), r)).collect(), End::First, now);
    // The last one of the month may have its answer now.
    let shown = months.iter().position(|p| at(p) == of).unwrap_or(0);
    for p in &mut months {
        let first = at(p);
        p.label = month(first, old::read_on(first, now));
    }
    let shown = months.remove(shown);
    Page {
        folds: months
            .iter()
            .map(|p| (p.label.clone(), View::Old(Some(at(p)))))
            .collect(),
        parts: vec![shown],
        ..Page::default()
    }
}

// `more` is how often the last line of the page was pressed for more.
pub fn page(items: &[Row], view: View, more: usize, now: i64) -> Page {
    let whose = if let View::All(show) = view {
        show.profile()
    } else {
        None
    };
    let items: Vec<&Row> = items
        .iter()
        .filter(|r| whose.is_none_or(|p| text(r, "profile") == p))
        .collect();
    let rows: Vec<&Row> = items.iter().copied().filter(|r| open(r)).collect();
    let parts = |parts| Page {
        parts,
        ..Page::default()
    };
    match view {
        View::First => first(&items, &rows, now),
        // Home shows it.
        View::Today => Page::default(),
        View::Week | View::ThisWeek => {
            let mut days = week(&rows, DAY_ROWS, now);
            let none = days.iter().all(|p| p.rows.is_empty());
            // The week keeps its empty days, to drag a task to.
            days.retain(|p| view == View::Week || !p.rows.is_empty());
            Page {
                note: none.then_some("Nothing is due this week."),
                ..parts(days)
            }
        }
        View::Day(at) => {
            let end = day_end(at);
            let on = dated(&rows, now).into_iter().filter(|t| t.0 >= at && t.0 < end);
            let mut page = listed(on.map(|t| t.1).collect(), End::Time, "Nothing on this day.");
            for p in &mut page.parts {
                p.day = Some(at);
            }
            page
        }
        View::Old(month) => old_page(&items, month, now),
        View::Later => {
            let from = at_hour(now, WEEK, 0);
            let later = dated(&rows, now).into_iter().filter(|t| t.0 >= from).collect();
            let months = by_month(later, End::Day, now);
            Page {
                note: months.is_empty().then_some("Nothing comes later."),
                ..parts(months)
            }
        }
        View::All(Show::Open | Show::Work | Show::Personal) => all_open(&items, &rows, now),
        View::All(Show::People) => people(&items),
        View::All(Show::Waiting) => {
            let mut rows: Vec<Row> = rows.iter().filter(|r| waits(r)).map(|r| (*r).clone()).collect();
            rows.sort_by_key(|r| (waits_since(r).unwrap_or(i64::MAX), key(r)));
            listed(rows, End::Waits, "You wait for nobody.")
        }
        View::All(Show::NoDate) => undated(&rows, more),
        View::All(Show::Finished) => finished_page(&items, more, now),
    }
}

// How many tasks today has, with those that are late.
pub fn of_today(items: &[Row], now: i64) -> usize {
    let end = day_end(now);
    items
        .iter()
        .filter(|r| open(r) && due(r).is_some_and(|at| at < end))
        .count()
}

// What a search on All tasks finds: the open tasks, then the finished ones.
pub fn found(items: &[Row], show: Show, query: &str, now: i64) -> Page {
    // Open is where the search starts, so it leaves nothing out.
    let among: Option<HashSet<String>> = match show {
        Show::Open | Show::Work | Show::Personal => None,
        _ => {
            let shown = page(items, View::All(show), items.len(), now);
            Some(shown.parts.iter().flat_map(|p| p.rows.iter().map(key)).collect())
        }
    };
    let ours = |r: &&Row| {
        is_task(r)
            && show.profile().is_none_or(|p| text(r, "profile") == p)
            && among.as_ref().is_none_or(|keys| keys.contains(&key(r)))
    };
    let hits = search_tasks(items, query, now).into_iter().filter(ours).cloned();
    let (done, left): (Vec<Row>, Vec<Row>) = hits.partition(closed);
    let mut parts = vec![part("", left, End::Day), part("Finished", done, End::Day)];
    parts.retain(|p| !p.rows.is_empty());
    Page {
        note: parts.is_empty().then_some("No task matches."),
        parts,
        ..Page::default()
    }
}

pub fn closed(r: &Row) -> bool {
    matches!(text(r, "status"), "done" | "dismissed")
}

// "2 days" for a task whose day has passed.
pub fn late(r: &Row, now: i64) -> Option<String> {
    let at = due(r).filter(|at| open(r) && *at < day_start(now))?;
    Some(late_for(at, now))
}

pub fn row_end(r: &Row, end: End, now: i64) -> Option<String> {
    if closed(r) {
        return Some(past_day(status_time(r), now));
    }
    if text(r, "status") == "note" {
        return Some("Note".into());
    }
    if end == End::First {
        let first = old::since(r);
        return Some(date(first, old::read_on(first, now)));
    }
    if let Some(days) = late(r, now) {
        return Some(days);
    }
    let time = |at: i64| has_time(Some(at)).then(|| clock(at));
    match end {
        End::Time => due(r).and_then(time),
        End::Day => due(r).map(|at| {
            let name = day_name(at, now);
            match (days_from(now, at), time(at)) {
                (0, Some(t)) => t,
                (1..WEEK, Some(t)) => format!("{name} {t}"),
                _ => name,
            }
        }),
        End::Since => made(r).map(|at| format!("Since {}", day(at, now))),
        End::Asked => made(r).map(|at| past_day(at, now)),
        End::Waits | End::First => None,
    }
}

// The one muted line under a task's title, the first that is there. `titles` gives a meeting's title by its key.
pub fn row_line(r: &Row, end: End, now: i64, titles: impl Fn(&str) -> Option<String>) -> Option<String> {
    if closed(r) {
        let by_mordin = finished(r) && text(r, "tags").split(' ').any(|t| t == AUTO_DONE);
        return by_mordin.then(|| "Closed by Mordin".into());
    }
    if end == End::Waits {
        let name = text(r, "assignee").trim();
        let since = waits_since(r).map(|at| format!("since {}", since_words(at, now)));
        let words = [Some(name.to_owned()).filter(|n| !n.is_empty()), since];
        let line = words.into_iter().flatten().collect::<Vec<_>>().join(", ");
        return (!line.is_empty()).then(|| capital(&line));
    }
    if end == End::First {
        return None;
    }
    if let Some(first) = first_due(r) {
        return Some(format!("First due {}", date(first, now)));
    }
    if asked(r) {
        let ready = draft_of(r).map_or("", |_| ", the answer is ready to send");
        return Some(format!("{}{ready}", who(r)));
    }
    let notes = text(r, "text");
    let steps = check_items(notes);
    if !steps.is_empty() {
        let done = steps.iter().filter(|s| s.done).count();
        return Some(format!("{done} of {} steps", steps.len()));
    }
    if is_repeat(notes) {
        return Some(repeat_words(notes));
    }
    let meeting = text(r, "meeting_id");
    let meeting = (!meeting.is_empty()).then(|| format!("{}:{meeting}", text(r, "profile")));
    let origin = task_origin(
        meeting.as_deref(),
        text(r, "source"),
        text(r, "people"),
        text(r, "title"),
        titles,
    );
    Some(origin).filter(|o| !o.is_empty())
}
