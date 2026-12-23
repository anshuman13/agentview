// The Load mode of the Meetings page: how much of the week goes to meetings, a bar per week, and which series the time
// goes to and what comes out of them.
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::list::{header, muted};
use super::rules::{DAY, display_name, ends, is_event, list_of, people_of, series_title, starts};
use super::{Meetings, View};
use crate::format::plural;
use crate::hub::long::{card_row, in_column};
use crate::hub::memo::Memo;
use crate::hub::rows::{key, live, meeting_title};
use crate::theme::menu;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{at_hour, day, hour_minute, local, now_ms};

const HOUR: i64 = 3_600_000;
// A longer meeting counts as this much.
const MAX_MS: i64 = 8 * HOUR;
// The bars.
const WEEKS: i64 = 8;
// How far back the list, the people and the recorded meetings go.
const LIST_WEEKS: i64 = 4;
const PEOPLE: usize = 5;
// Series until Show all.
const SHOWN: usize = kit::FOLD;
const CHART_H: f32 = 96.;
const METER_W: Pixels = px(96.);
const HOURS_W: Pixels = px(48.);

const SERIES: &str = "Where the time goes, last 4 weeks";

pub fn hours_text(h: f64) -> String {
    if h < 0.05 {
        return "0 h".into();
    }
    if h < 9.95 {
        format!("{h:.1} h")
    } else {
        format!("{h:.0} h")
    }
}

fn hours(ms: i64) -> f64 {
    ms as f64 / HOUR as f64
}

pub fn monday(now: i64, weeks_back: i64) -> i64 {
    let day = i64::from(local(now).weekday().to_monday_zero_offset());
    at_hour(now, -day - 7 * weeks_back, 0)
}

// When a meeting starts and how long it takes. None is an all-day event or a meeting without an end.
fn timed(m: &Row) -> Option<(i64, i64)> {
    let (s, e) = (starts(m)?, ends(m)?);
    let all_day = hour_minute(s) == (0, 0) && hour_minute(e) == (0, 0);
    (e > s && !all_day).then_some((s, (e - s).min(MAX_MS)))
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LoadWeek {
    pub start: i64,
    pub hours: f64,
}

pub struct SeriesTime {
    pub latest: Row,
    pub times: usize,
    pub ms: i64,
    pub decisions: usize,
    // Mine, open or done.
    pub actions: usize,
}

pub struct Load {
    // Oldest first. The running week has its coming meetings too, so it is a whole week as the others are.
    pub weeks: Vec<LoadWeek>,
    // Most time first.
    pub series: Vec<SeriesTime>,
    pub people: Vec<(String, i64)>,
    pub recorded: usize,
    pub held: usize,
}

pub fn load(meetings: &[Row], items: &[Row], now: i64) -> Load {
    let mut weeks: Vec<LoadWeek> = (0..WEEKS)
        .rev()
        .map(|back| LoadWeek {
            start: monday(now, back),
            hours: 0.,
        })
        .collect();
    let end = monday(now, -1);
    let span = LIST_WEEKS * 7 * DAY;
    let mut actions: HashMap<String, usize> = HashMap::new();
    for r in items {
        if num(r, "deleted") == 0 && matches!(text(r, "status"), "open" | "done") {
            let of = format!("{}:{}", text(r, "profile"), text(r, "meeting_id"));
            *actions.entry(of).or_default() += 1;
        }
    }
    let mut with: HashMap<String, i64> = HashMap::new();
    // With how often each met in twice the time, so that a monthly meeting is a series too.
    let mut series: HashMap<String, (usize, SeriesTime)> = HashMap::new();
    let (mut recorded, mut held) = (0, 0);
    for m in live(meetings) {
        let Some((s, ms)) = timed(m).filter(|_| !is_event(m)) else {
            continue;
        };
        if s < end
            && let Some(week) = weeks.iter_mut().rev().find(|w| w.start <= s)
        {
            week.hours += hours(ms);
        }
        if s > now || s < now - 2 * span {
            continue;
        }
        let recent = s >= now - span;
        if recent {
            held += 1;
            recorded += usize::from(num(m, "recorded_ms") > 0);
            let names: HashSet<String> = people_of(m).iter().map(|p| display_name(p)).collect();
            for name in names {
                *with.entry(name).or_default() += ms;
            }
        }
        let title = series_title(text(m, "title"));
        if title.is_empty() {
            continue;
        }
        let (met, row) = series
            .entry(format!("{}:{title}", text(m, "profile")))
            .or_insert_with(|| {
                let row = SeriesTime {
                    latest: m.clone(),
                    times: 0,
                    ms: 0,
                    decisions: 0,
                    actions: 0,
                };
                (0, row)
            });
        *met += 1;
        if starts(&row.latest).unwrap_or(0) < s {
            row.latest = m.clone();
        }
        if recent {
            row.times += 1;
            row.ms += ms;
            row.decisions += list_of(text(m, "decisions")).len();
            row.actions += actions.get(&key(m)).copied().unwrap_or(0);
        }
    }
    let mut series: Vec<SeriesTime> = series
        .into_values()
        .filter(|(met, row)| *met > 1 && row.times > 0)
        .map(|(_, row)| row)
        .collect();
    series.sort_by_key(|s| (Reverse(s.ms), meeting_title(&s.latest)));
    let mut people: Vec<(String, i64)> = with.into_iter().collect();
    people.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    people.truncate(PEOPLE);
    Load {
        weeks,
        series,
        people,
        recorded,
        held,
    }
}

// What the weeks before the running one took on average. A week without meetings, as in a holiday, does not count.
fn average(weeks: &[LoadWeek]) -> Option<f64> {
    let (_, before) = weeks.split_last()?;
    let worked: Vec<f64> = before.iter().map(|w| w.hours).filter(|h| *h > 0.).collect();
    (!worked.is_empty()).then(|| worked.iter().sum::<f64>() / worked.len() as f64)
}

fn sentence(weeks: &[LoadWeek]) -> String {
    let now = weeks.last().map_or(0., |w| w.hours);
    let this = format!("{} this week", hours_text(now));
    let Some(usual) = average(weeks) else {
        return format!("{this}.");
    };
    let tenths = ((now - usual) * 10.).round() as i64;
    let apart = hours_text(tenths.abs() as f64 / 10.);
    match tenths {
        0 => format!("{this}, the same as your average."),
        1.. => format!("{this}, {apart} more than your average."),
        _ => format!("{this}, {apart} less than your average."),
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub enum Sort {
    #[default]
    Hours,
    Least,
}

impl Sort {
    const ALL: [Self; 2] = [Self::Hours, Self::Least];

    fn label(self) -> &'static str {
        match self {
            Self::Hours => "Most hours",
            Self::Least => "Least came out of it",
        }
    }
}

// The series in the order of the list. Those with as little come by hours, as they are.
fn sorted(series: &[SeriesTime], by: Sort) -> Vec<usize> {
    let mut out: Vec<usize> = (0..series.len()).collect();
    if by == Sort::Least {
        out.sort_by_key(|&i| series[i].decisions + series[i].actions);
    }
    out
}

// How often a series met, for how long and what came out.
fn came_out(s: &SeriesTime) -> String {
    let often = if s.times == 1 {
        "Once".to_string()
    } else {
        format!("{} times", s.times)
    };
    let minutes = (s.ms as f64 / s.times.max(1) as f64 / 60_000.).round() as i64;
    let made: Vec<String> = [(s.decisions, "decision"), (s.actions, "action")]
        .into_iter()
        .filter(|m| m.0 > 0)
        .map(|(n, word)| plural(n, word))
        .collect();
    let mut out = vec![often, format!("{minutes} min"), made.join(", ")];
    out.retain(|p| !p.is_empty());
    out.join(" \u{b7} ")
}

#[derive(Default)]
pub struct LoadView {
    memo: Memo<(u64, i64), Load>,
    sort: Sort,
    // Whether Most time with is open.
    people: bool,
}

#[derive(Clone, Copy)]
enum Item {
    Weeks,
    Label,
    // A series, its place in the list and whether it is the last row of the card.
    Series(usize, usize, bool),
    All,
    People,
    Person(usize),
    Recorded,
    Empty,
}

impl Item {
    fn is_row(self) -> bool {
        matches!(self, Self::Series(..) | Self::Person(_))
    }
}

// The sentence, and a bar per week with its hours on top.
fn weeks_el(weeks: &[LoadWeek], c: &Colors) -> Div {
    let most = weeks.iter().map(|w| w.hours).fold(1., f64::max);
    let last = weeks.len().saturating_sub(1);
    let bars = weeks.iter().enumerate().map(|(i, w)| {
        let (bar, tone) = if i == last {
            (c.primary, c.fg_strong)
        } else {
            (c.border_strong, c.fg_muted)
        };
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .items_center()
            .gap(tokens::SPACE_4)
            .child(div().whitespace_nowrap().text_color(tone).child(hours_text(w.hours)))
            .child(
                div()
                    .w_full()
                    .max_w(px(48.))
                    .h(px((w.hours / most) as f32 * CHART_H))
                    .rounded_t(px(4.))
                    .bg(bar),
            )
    });
    let days = weeks.iter().enumerate().map(|(i, w)| {
        div()
            .flex_1()
            .min_w_0()
            .text_center()
            .whitespace_nowrap()
            .text_color(if i == last { c.fg_strong } else { c.fg_muted })
            .child(day(w.start, now_ms()))
    });
    let chart = div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_4)
        .text_size(tokens::TEXT_META)
        .child(
            div()
                .flex()
                .items_end()
                .gap(tokens::SPACE_8)
                .h(px(CHART_H + 24.))
                .border_b_1()
                .border_color(c.chart_grid)
                .children(bars),
        )
        .child(div().flex().gap(tokens::SPACE_8).children(days));
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_16)
        .child(
            div()
                .text_size(tokens::TEXT_HEADLINE)
                .text_color(c.fg_strong)
                .child(sentence(weeks)),
        )
        .child(chart)
}

fn hours_el(ms: i64, c: &Colors) -> Div {
    kit::meta(hours_text(hours(ms)), c.fg).w(HOURS_W).text_right()
}

impl Meetings {
    fn load_of(&self, cx: &App) -> Rc<Load> {
        let hub = self.hub.read(cx);
        self.load
            .memo
            .get(hub.stamp(), || load(hub.rows("meetings"), hub.rows("items"), now_ms()))
    }

    // The rows of the page, each with its key.
    fn load_items(&self, load: &Load) -> Vec<(Item, String)> {
        if load.weeks.iter().all(|w| w.hours <= 0.) {
            return vec![(Item::Empty, "empty".into())];
        }
        let mut out = vec![(Item::Weeks, "weeks".to_string())];
        let n = load.series.len();
        if n > 0 {
            let shown = if self.opened.contains(SERIES) { n } else { n.min(SHOWN) };
            out.push((Item::Label, "label".into()));
            let order = sorted(&load.series, self.load.sort).into_iter().take(shown);
            out.extend(order.enumerate().map(|(at, i)| {
                let k = format!("series:{}", key(&load.series[i].latest));
                (Item::Series(i, at, at + 1 == n), k)
            }));
            if shown < n {
                out.push((Item::All, "all".into()));
            }
        }
        if !load.people.is_empty() {
            out.push((Item::People, "people".into()));
            if self.load.people {
                let who = load.people.iter().enumerate();
                out.extend(who.map(|(i, (name, _))| (Item::Person(i), format!("person:{name}"))));
            }
        }
        if load.held > 0 {
            out.push((Item::Recorded, "recorded".into()));
        }
        out
    }

    // The keys of the rows in screen order, for the cursor.
    pub(super) fn load_keys(&self, cx: &App) -> Vec<String> {
        let items = self.load_items(&self.load_of(cx));
        items.into_iter().filter(|(i, _)| i.is_row()).map(|(_, k)| k).collect()
    }

    pub(super) fn open_load_key(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(name) = k.strip_prefix("person:") {
            self.go(View::Person(name.to_string()), window, cx);
        } else if let Some(m) = k.strip_prefix("series:").and_then(|m| self.find(m, cx)) {
            self.open_series(&m, window, cx);
        }
    }

    fn sort_load(&mut self, by: Sort, cx: &mut Context<Self>) {
        self.load.sort = by;
        self.cursor = None;
        cx.notify();
    }

    fn series_label(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = self.load.sort;
        let entries = Sort::ALL.map(|by| {
            let icon = if by == now { "check" } else { "blank" };
            self.entry(by.label(), icon, move |p, _, cx| p.sort_load(by, cx), cx)
        });
        header(SERIES, &c).child(menu::select("load-sort", now.label(), Rc::new(entries.to_vec())))
    }

    // A row that opens what its key says.
    fn load_row(&self, id: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let at = id.to_string();
        kit::row(SharedString::from(at.clone()), &c)
            .when(self.cursor.as_deref() == Some(id), |d| {
                kit::at(d, Some(&self.focus), &c)
            })
            .on_click(cx.listener(move |p, _, window, cx| {
                p.cursor = Some(at.clone());
                p.open_load_key(&at, window, cx);
            }))
    }

    fn series_row(&self, id: &str, s: &SeriesTime, most: i64, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let full = (s.ms as f64 / most.max(1) as f64) as f32;
        let meter = div()
            .flex_none()
            .w(METER_W)
            .h(px(6.))
            .rounded_full()
            .bg(c.card_hover)
            .child(div().h_full().w(relative(full)).rounded_full().bg(c.primary));
        self.load_row(id, cx)
            .child(kit::lines(meeting_title(&s.latest), Some(came_out(s)), &c))
            .child(meter)
            .child(hours_el(s.ms, &c))
    }

    fn people_label(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let icon = if self.load.people {
            "chevron-down"
        } else {
            "chevron-right"
        };
        let fold = kit::action("load-people", "Most time with", icon, &c)
            .ml(-tokens::SPACE_4)
            .on_click(cx.listener(|p, _, _, cx| {
                p.load.people = !p.load.people;
                cx.notify();
            }));
        div().flex().child(fold)
    }

    pub(super) fn load_view(&self, cx: &mut Context<Self>) -> Div {
        let load = self.load_of(cx);
        let items = self.load_items(&load);
        let cursor = items.iter().position(|(_, k)| self.cursor.as_ref() == Some(k));
        let rows = items.iter().map(|(_, k)| (k.clone(), None)).collect();
        self.list.set(rows, cursor);
        let list = self.list.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let (item, k) = &items[i];
            let above = |first: bool| if first { tokens::SPACE_8 } else { px(0.) };
            let card = |row: Stateful<Div>, first: bool, last: bool| {
                let row = card_row(row.into_any_element(), first, last, Some(kit::ROW_PAD), &c);
                in_column(row, above(first))
            };
            let el = match *item {
                Item::Weeks => in_column(weeks_el(&load.weeks, &c), tokens::SPACE_4),
                Item::Label => in_column(p.series_label(cx), px(28.)),
                Item::Series(s, at, last) => {
                    // The series stand by hours, so the first took the most.
                    let row = p.series_row(k, &load.series[s], load.series[0].ms, cx);
                    card(row, at == 0, last)
                }
                Item::All => {
                    let more = kit::more_row("load-all", format!("Show all {}", load.series.len()), &c)
                        .pl(kit::ROW_PAD)
                        .on_click(cx.listener(|p, _, _, cx| {
                            p.opened.insert(SERIES.to_string());
                            cx.notify();
                        }));
                    card(more, false, true)
                }
                Item::People => in_column(p.people_label(cx), px(28.)),
                Item::Person(j) => {
                    let (name, ms) = &load.people[j];
                    let row = p
                        .load_row(k, cx)
                        .child(kit::lines(name.clone(), None, &c))
                        .child(hours_el(*ms, &c));
                    card(row, j == 0, j + 1 == load.people.len())
                }
                Item::Recorded => {
                    let part = (load.recorded as f64 / load.held as f64 * 100.).round();
                    let said = format!("{} of {} meetings recorded ({part}%)", load.recorded, load.held);
                    in_column(muted(said, &c).px(tokens::SPACE_4), px(28.))
                }
                Item::Empty => in_column(
                    p.hub.read(cx).empty_state(
                        "calendar",
                        "No meetings yet",
                        "The hours of the meetings in your calendar appear here.",
                        &c,
                    ),
                    tokens::SPACE_4,
                ),
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }));
        kit::held(self.title_el(cx), list)
    }

    // What the page says, for the test bridge.
    pub(super) fn load_state(&self, cx: &App) -> Vec<Value> {
        let load = self.load_of(cx);
        let weeks = load.weeks.iter().map(|w| hours_text(w.hours)).collect::<Vec<_>>();
        let series = sorted(&load.series, self.load.sort).into_iter().map(|i| {
            let s = &load.series[i];
            format!(
                "{} | {} | {}",
                meeting_title(&s.latest),
                came_out(s),
                hours_text(hours(s.ms))
            )
        });
        vec![
            json!({ "label": sentence(&load.weeks), "rows": weeks }),
            json!({ "label": SERIES, "rows": series.collect::<Vec<_>>() }),
        ]
    }
}

#[cfg(test)]
mod tests {
    use hubstore::sync::{Row, text};
    use serde_json::{Value, json};

    use super::{HOUR, LoadWeek, Sort, average, came_out, load, sentence, sorted};
    use crate::hub::undo::obj;
    use crate::time::{local, parse};

    fn meeting(id: &str, start: &str, hours: f64, more: Value) -> Row {
        let at = parse(start).unwrap();
        let mut row = obj(json!({
            "id": id, "profile": "work", "deleted": 0, "title": id, "people": "Ann, Bo",
            "starts_at": at, "ends_at": at + (hours * HOUR as f64) as i64,
        }));
        row.extend(obj(more));
        row
    }

    fn weeks(hours: &[f64]) -> Vec<LoadWeek> {
        hours.iter().map(|&hours| LoadWeek { start: 0, hours }).collect()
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
            meeting("friday", "2026-10-30T09:00", 1., json!({})),
            meeting("next week", "2026-11-02T09:00", 1., json!({})),
            meeting("gone", "2026-10-28T09:00", 1., json!({ "deleted": 1 })),
            meeting("open", "2026-10-28T09:00", 1., json!({ "ends_at": null })),
            meeting("old", "2026-09-10T09:00", 1., json!({})),
            meeting("older", "2026-09-06T09:00", 1., json!({})),
            meeting("all-day", "2026-10-27T00:00", 24., json!({})),
            meeting("now", "2026-10-29T11:30", 2., json!({ "people": "Cy" })),
        ];
        let got = load(&all, &[], now);
        let days: Vec<i8> = got.weeks.iter().map(|w| local(w.start).day()).collect();
        assert_eq!(days, [7, 14, 21, 28, 5, 12, 19, 26]);
        let hours: Vec<f64> = got.weeks.iter().map(|w| w.hours).collect();
        assert_eq!(hours, [1., 0., 0., 0., 0., 0., 1., 13.]);
        assert_eq!((got.recorded, got.held), (1, 4));
        assert_eq!(got.people[0], ("Ann".to_string(), 11 * HOUR));
    }

    #[test]
    fn the_average_is_of_the_earlier_weeks_with_meetings() {
        assert_eq!(average(&weeks(&[0., 2., 0., 4., 9.])), Some(3.));
        assert_eq!(average(&weeks(&[0., 0., 9.])), None);
        let said = |hours: &[f64]| sentence(&weeks(hours));
        assert_eq!(
            said(&[0., 2.6, 4., 4.6]),
            "4.6 h this week, 1.3 h more than your average."
        );
        assert_eq!(said(&[4., 0.]), "0 h this week, 4.0 h less than your average.");
        assert_eq!(said(&[4., 4.02]), "4.0 h this week, the same as your average.");
        assert_eq!(said(&[0., 1.]), "1.0 h this week.");
    }

    #[test]
    fn a_series_says_what_came_out() {
        let now = parse("2026-10-29T12:00").unwrap();
        let sync = |id: &str, day: &str, hours: f64, more: Value| {
            let mut m = meeting(id, day, hours, json!({ "title": format!("Sync #{id}") }));
            m.extend(obj(more));
            m
        };
        let all = [
            sync("3", "2026-10-28T09:00", 1., json!({ "decisions": "[\"Ship it\"]" })),
            sync("2", "2026-10-21T09:00", 0.5, json!({})),
            // Over four weeks ago: it makes the series, and does not count in it.
            sync("1", "2026-09-16T09:00", 1., json!({ "decisions": "[\"Old\"]" })),
            meeting("monthly", "2026-10-27T09:00", 0.5, json!({ "title": "Numbers" })),
            meeting("before", "2026-09-22T09:00", 0.5, json!({ "title": "Numbers" })),
            meeting("once", "2026-10-28T11:00", 3., json!({ "title": "Offsite" })),
            // Nobody else and no call, such as a flight.
            meeting(
                "cal:f1",
                "2026-10-27T15:00",
                2.,
                json!({ "title": "Flight", "people": "[]" }),
            ),
            meeting(
                "cal:f2",
                "2026-10-28T15:00",
                2.,
                json!({ "title": "Flight", "people": "[]" }),
            ),
        ];
        let item = |of: &str, status: &str| {
            obj(json!({ "profile": "work", "meeting_id": of, "status": status, "deleted": 0 }))
        };
        let items = [
            item("3", "done"),
            item("2", "open"),
            item("2", "suggested"),
            item("1", "open"),
        ];
        let got = load(&all, &items, now).series;
        let latest: Vec<&str> = got.iter().map(|s| text(&s.latest, "id")).collect();
        assert_eq!(latest, ["3", "monthly"]);
        assert_eq!(came_out(&got[0]), "2 times \u{b7} 45 min \u{b7} 1 decision, 2 actions");
        assert_eq!(came_out(&got[1]), "Once \u{b7} 30 min");
        assert_eq!(sorted(&got, Sort::Hours), [0, 1]);
        assert_eq!(sorted(&got, Sort::Least), [1, 0]);
    }
}
