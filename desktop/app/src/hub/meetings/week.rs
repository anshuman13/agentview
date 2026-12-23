// The Week mode of the Meetings page: a report of one week to read or send. What got done, what its meetings decided and
// what is still open, each open task once with why it stands there.
use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::Meetings;
use super::decisions::{Log, said_key};
use super::inbox::{Mail, Waiting, is_open, made_at, nudge_text, unanswered, waiting};
use super::list::header;
use super::load::monday;
use super::rules::{DAY, starts};
use crate::hub::home::OpenTask;
use crate::hub::long::{card_row, in_column};
use crate::hub::memo::Memo;
use crate::hub::menu;
use crate::hub::now_ms;
use crate::hub::rows::{key, live, meeting_title, status_time};
use crate::hub::tasks::parts::task_title;
use crate::hub::time::{at_time, day_start, local};
use crate::hub::wiki::index::plural;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, kit, tokens};

const STUCK_ROLLS: i64 = 3;
const STUCK_DAYS: i64 = 30;
// Rows of Done and Still open until Show all.
const SHOWN: usize = kit::FOLD;

const DONE: &str = "Done";
const DECIDED: &str = "Decided";
const OPEN: &str = "Still open";

// Why something is still open, in the order of the list. The first that fits is the one that shows.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Why {
    // How long a person has not answered, counted down so that the longest comes first, and who.
    Waits(std::cmp::Reverse<i64>, String),
    // When it was due.
    Slipped(i64),
    // The meeting it comes from.
    From(String),
    // How often it was moved.
    Moved(std::cmp::Reverse<i64>),
    // How many days ago it was made.
    Old(std::cmp::Reverse<i64>),
}

fn days(n: i64) -> String {
    plural(usize::try_from(n).unwrap_or(0), "day")
}

impl Why {
    fn text(&self) -> String {
        match self {
            Self::Waits(n, who) if n.0 == 0 => format!("waiting on {who}"),
            Self::Waits(n, who) => format!("waiting on {who}, {}", days(n.0)),
            Self::Slipped(due) => format!("slipped from {}", local(*due).strftime("%A")),
            Self::From(meeting) => format!("from {meeting}"),
            Self::Moved(n) => format!("moved {} times", n.0),
            Self::Old(n) => format!("open for {}", days(n.0)),
        }
    }
}

pub struct Left {
    key: String,
    pub title: String,
    why: Why,
    // None is sent mail without an answer.
    pub task: Option<Row>,
    url: String,
    nudge: Option<String>,
}

pub struct Week {
    pub start: i64,
    end: i64,
    pub done: Vec<Row>,
    pub open: Vec<Left>,
}

fn capital(s: &str) -> String {
    let mut c = s.chars();
    c.next()
        .map_or_else(String::new, |f| f.to_uppercase().chain(c).collect())
}

fn left(w: Waiting) -> Left {
    Left {
        key: w
            .task
            .as_ref()
            .map_or_else(|| format!("mail:{}:{}", w.name, w.title), key),
        title: capital(&w.title),
        nudge: Some(nudge_text(&w)),
        why: Why::Waits(std::cmp::Reverse(w.days), w.name),
        task: w.task,
        url: w.url,
    }
}

// The week that began so many weeks ago. What is stuck or waits on someone is of today, so only the running week has it.
pub fn week(meetings: &[Row], items: &[Row], mail: &[Mail], now: i64, back: i64) -> Week {
    let (start, end) = (monday(now, back), monday(now, back - 1));
    let inside = |t: i64| t >= start && t < end;
    let held: HashMap<String, String> = live(meetings)
        .filter(|m| starts(m).is_some_and(|s| inside(s) && s <= now))
        .map(|m| (key(m), meeting_title(m)))
        .collect();
    let mut done: Vec<Row> = items
        .iter()
        .filter(|r| num(r, "deleted") == 0 && text(r, "status") == "done" && inside(status_time(r)))
        .cloned()
        .collect();
    done.sort_by_key(|r| std::cmp::Reverse(status_time(r)));

    // Tasks that wait are met again below, so they are looked up there; mail is no task.
    let mut asked: HashMap<String, Waiting> = HashMap::new();
    let mut open: Vec<Left> = Vec::new();
    for w in waiting(items, mail, now) {
        match w.task.as_ref().map(key) {
            Some(k) => {
                asked.insert(k, w);
            }
            None if back == 0 => open.push(left(w)),
            None => {}
        }
    }
    let slipped = |r: &Row| {
        let (at, from) = (at_time(r.get("at")), at_time(r.get("rolled_from")));
        let due = from.or(at).filter(|due| inside(*due))?;
        (from.is_some() || due < day_start(now)).then_some(due)
    };
    for r in items.iter().filter(|r| is_open(r)) {
        let of = held.get(&format!("{}:{}", text(r, "profile"), text(r, "meeting_id")));
        let (rolls, age) = (num(r, "rolls"), (now - made_at(r)) / DAY);
        let of_week = slipped(r)
            .map(Why::Slipped)
            .or_else(|| of.map(|title| Why::From(title.clone())));
        let k = key(r);
        if (of_week.is_some() || back == 0)
            && let Some(w) = asked.remove(&k)
        {
            open.push(left(w));
            continue;
        }
        let today = if back > 0 {
            None
        } else if rolls >= STUCK_ROLLS {
            Some(Why::Moved(std::cmp::Reverse(rolls)))
        } else {
            (age > STUCK_DAYS).then_some(Why::Old(std::cmp::Reverse(age)))
        };
        if let Some(why) = of_week.or(today) {
            open.push(Left {
                key: k,
                title: task_title(r),
                why,
                task: Some(r.clone()),
                url: String::new(),
                nudge: None,
            });
        }
    }
    open.sort_by(|a, b| a.why.cmp(&b.why).then_with(|| a.title.cmp(&b.title)));
    Week { start, end, done, open }
}

fn week_label(start: i64, now: i64) -> String {
    format!("Week of {}", crate::hub::time::day(start, now))
}

// The report as it stands on the page. `decided` has the decisions by meeting title.
fn markdown(label: &str, w: &Week, decided: &[(String, Vec<String>)]) -> String {
    let mut out = vec![format!("# {label}")];
    let list = |rows: Vec<String>| rows.iter().map(|r| format!("- {r}")).collect::<Vec<_>>().join("\n");
    if !w.done.is_empty() {
        out.push(format!("## {DONE}"));
        out.push(list(w.done.iter().map(task_title).collect()));
    }
    if !decided.is_empty() {
        out.push(format!("## {DECIDED}"));
        for (meeting, said) in decided {
            out.push(format!("### {meeting}"));
            out.push(list(said.clone()));
        }
    }
    if !w.open.is_empty() {
        out.push(format!("## {OPEN}"));
        out.push(list(
            w.open
                .iter()
                .map(|o| format!("{} ({})", o.title, o.why.text()))
                .collect(),
        ));
    }
    out.join("\n\n") + "\n"
}

#[derive(Default)]
pub struct WeekView {
    // How many weeks before the running one.
    pub back: i64,
    memo: Memo<((u64, i64), i64), Week>,
}

#[derive(Clone, Copy)]
enum Item {
    Label(&'static str),
    Done(usize),
    // A meeting that decided something, by its place in the log.
    Head(usize),
    // A decision of it, and whether it is the first and the last.
    Said(usize, usize, bool, bool),
    Left(usize),
    All(&'static str, usize),
    Empty,
}

impl Item {
    fn is_row(self) -> bool {
        matches!(self, Self::Done(_) | Self::Said(..) | Self::Left(_))
    }
}

impl Meetings {
    fn week_of(&self, cx: &App) -> Rc<Week> {
        let hub = self.hub.read(cx);
        let back = self.week.back;
        self.week.memo.get((hub.stamp(), back), || {
            let mail = unanswered(hub.rows("briefs"));
            week(hub.rows("meetings"), hub.rows("items"), &mail, now_ms(), back)
        })
    }

    // How many of a group's `n` rows show.
    fn week_shown(&self, label: &str, n: usize) -> usize {
        if self.opened.contains(label) { n } else { n.min(SHOWN) }
    }

    // The rows of the page, each with its key.
    fn week_items(&self, w: &Week, log: &Log) -> Vec<(Item, String)> {
        let mut out: Vec<(Item, String)> = Vec::new();
        let label = |s: &'static str| (Item::Label(s), format!("label:{s}"));
        let all = |s: &'static str, n: usize| (Item::All(s, n), format!("all:{s}"));
        if !w.done.is_empty() {
            let shown = self.week_shown(DONE, w.done.len());
            out.push(label(DONE));
            out.extend((0..shown).map(|i| (Item::Done(i), format!("done:{}", key(&w.done[i])))));
            if shown < w.done.len() {
                out.push(all(DONE, w.done.len()));
            }
        }
        for (n, i) in log.within(w.start, w.end.min(now_ms())).into_iter().enumerate() {
            if n == 0 {
                out.push(label(DECIDED));
            }
            let g = &log.groups[i];
            out.push((Item::Head(i), format!("head:{}", g.key)));
            let last = g.said.len() - 1;
            out.extend((0..g.said.len()).map(|j| (Item::Said(i, j, j == 0, j == last), said_key(g, j))));
        }
        if !w.open.is_empty() {
            let shown = self.week_shown(OPEN, w.open.len());
            out.push(label(OPEN));
            out.extend((0..shown).map(|i| (Item::Left(i), format!("open:{}", w.open[i].key))));
            if shown < w.open.len() {
                out.push(all(OPEN, w.open.len()));
            }
        }
        if out.is_empty() {
            out.push((Item::Empty, "empty".into()));
        }
        out
    }

    // The keys of the rows in screen order, for the cursor.
    pub(super) fn week_keys(&self, cx: &App) -> Vec<String> {
        let items = self.week_items(&self.week_of(cx), &self.log(cx));
        items.into_iter().filter(|(i, _)| i.is_row()).map(|(_, k)| k).collect()
    }

    pub(super) fn open_week_key(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        let w = self.week_of(cx);
        if let Some(of) = k.strip_prefix("done:") {
            if let Some(r) = w.done.iter().find(|r| key(r) == of) {
                cx.emit(OpenTask(r.clone()));
            }
        } else if let Some(of) = k.strip_prefix("open:") {
            match w.open.iter().find(|o| o.key == of) {
                Some(Left { task: Some(r), .. }) => cx.emit(OpenTask(r.clone())),
                Some(o) if o.url.starts_with("https://") => cx.open_url(&o.url),
                _ => {}
            }
        } else {
            self.open_log_key(k, window, cx);
        }
    }

    fn step_week(&mut self, by: i64, cx: &mut Context<Self>) {
        self.week.back = (self.week.back + by).max(0);
        self.cursor = None;
        self.opened.clear();
        self.list.top();
        cx.notify();
    }

    fn copy_week(&mut self, cx: &mut Context<Self>) {
        let (w, log) = (self.week_of(cx), self.log(cx));
        let of = |i: usize| {
            let g = &log.groups[i];
            (
                g.title.clone(),
                g.said.iter().map(|s| s.text.clone()).collect::<Vec<_>>(),
            )
        };
        let decided: Vec<(String, Vec<String>)> =
            log.within(w.start, w.end.min(now_ms())).into_iter().map(of).collect();
        self.copy(markdown(&week_label(w.start, now_ms()), &w, &decided), "Week", cx);
    }

    fn week_head(&self, w: &Week, some: bool, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let earlier = kit::icon_button("week-earlier", "chevron-left", &c)
            .tip("Earlier week")
            .on_click(cx.listener(|p, _, _, cx| p.step_week(1, cx)));
        let later = if self.week.back > 0 {
            kit::icon_button("week-later", "chevron-right", &c)
                .tip("Later week")
                .on_click(cx.listener(|p, _, _, cx| p.step_week(-1, cx)))
        } else {
            kit::icon_button_off("week-later", "chevron-right", &c)
        };
        let copy = some.then(|| {
            kit::icon_button("week-copy", "copy", &c)
                .tip("Copy as Markdown")
                .on_click(cx.listener(|p, _, _, cx| p.copy_week(cx)))
        });
        let steps = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .min_h(px(28.))
            .child(earlier)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(week_label(w.start, now_ms())),
            )
            .child(later)
            .child(div().flex_1())
            .children(copy);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(self.title_el(cx))
            .child(steps)
    }

    fn week_done(&self, r: &Row, (first, last): (bool, bool), cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let id = format!("done:{}", key(r));
        let entries = self.task_menu(r, cx);
        let day = local(status_time(r)).strftime("%A").to_string();
        let at = id.clone();
        let row = kit::row(SharedString::from(id.clone()), &c)
            .when(self.cursor.as_ref() == Some(&id), |d| kit::at(d, Some(&self.focus), &c))
            .child(self.done_check(&id, r, &c, cx))
            .child(kit::lines(task_title(r), None, &c))
            .child(kit::meta(day, c.fg_muted))
            .child(menu::button(&id, entries.clone()))
            .on_click(cx.listener(move |p, _, window, cx| {
                p.cursor = Some(at.clone());
                p.open_week_key(&at, window, cx);
            }));
        let row = card_row(row.into_any_element(), first, last, Some(kit::LEAD_INSET), &c);
        menu::on_right_click(&id, row, entries)
    }

    fn week_left(&self, o: &Left, (first, last): (bool, bool), cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let id = format!("open:{}", o.key);
        let mut entries = o
            .task
            .as_ref()
            .map(|r| (*self.task_menu(r, cx)).clone())
            .unwrap_or_default();
        if let Some(nudge) = o.nudge.clone() {
            let copy = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| p.copy(nudge.clone(), "Nudge", cx);
            entries.insert(entries.len().min(1), self.entry("Copy a nudge", "copy", copy, cx));
        }
        let entries = Rc::new(entries);
        let lead = match &o.task {
            Some(r) => self.done_check(&id, r, &c, cx).into_any_element(),
            None => kit::icon("mail", px(18.), c.fg_muted).into_any_element(),
        };
        let row = if o.task.is_some() || o.url.starts_with("https://") {
            let at = id.clone();
            kit::row(SharedString::from(id.clone()), &c).on_click(cx.listener(move |p, _, window, cx| {
                p.cursor = Some(at.clone());
                p.open_week_key(&at, window, cx);
            }))
        } else {
            kit::still_row(SharedString::from(id.clone()))
        };
        let row = row
            .when(self.cursor.as_ref() == Some(&id), |d| kit::at(d, Some(&self.focus), &c))
            .child(lead)
            .child(kit::lines(o.title.clone(), Some(o.why.text()), &c))
            .child(menu::button(&id, entries.clone()));
        let row = card_row(row.into_any_element(), first, last, Some(kit::LEAD_INSET), &c);
        menu::on_right_click(&id, row, entries)
    }

    fn week_all(&self, label: &'static str, n: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let row = kit::more_row(
            SharedString::from(format!("week-all-{label}")),
            format!("Show all {n}"),
            &c,
        )
        .on_click(cx.listener(move |p, _, _, cx| {
            p.opened.insert(label.to_string());
            cx.notify();
        }));
        card_row(row.into_any_element(), false, true, Some(kit::LEAD_INSET), &c)
    }

    pub(super) fn week_view(&self, cx: &mut Context<Self>) -> Div {
        let (w, log) = (self.week_of(cx), self.log(cx));
        let items = self.week_items(&w, &log);
        let some = items.iter().any(|(i, _)| i.is_row());
        let head = self.week_head(&w, some, cx);
        let cursor = items.iter().position(|(_, k)| self.cursor.as_ref() == Some(k));
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k)| (i, (k, None))).unzip();
        self.list.set(rows, cursor);
        let list = self.list.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let above = |first: bool| if first { tokens::SPACE_8 } else { px(0.) };
            let el = match items[i] {
                Item::Label(label) => in_column(header(label, &c), if i == 0 { tokens::SPACE_4 } else { px(28.) }),
                Item::Done(j) => {
                    let ends = (j == 0, j + 1 == w.done.len());
                    in_column(p.week_done(&w.done[j], ends, cx), above(j == 0))
                }
                Item::Head(g) => {
                    let first = matches!(items[i - 1], Item::Label(_));
                    let above = if first { tokens::SPACE_4 } else { tokens::SPACE_16 };
                    in_column(p.log_group(&log.groups[g], "", cx), above)
                }
                Item::Said(g, j, first, last) => {
                    in_column(p.log_row(&log.groups[g], j, (first, last), "", cx), above(first))
                }
                Item::Left(j) => {
                    let ends = (j == 0, j + 1 == w.open.len());
                    in_column(p.week_left(&w.open[j], ends, cx), above(j == 0))
                }
                Item::All(label, n) => in_column(p.week_all(label, n, cx), px(0.)),
                Item::Empty => in_column(
                    p.hub.read(cx).empty_state(
                        "calendar",
                        "Nothing in this week",
                        "Tasks you finish and decisions of your meetings appear here.",
                        &c,
                    ),
                    tokens::SPACE_4,
                ),
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }));
        kit::held(head, list)
    }

    // The groups with their rows, for the test bridge.
    pub(super) fn week_state(&self, cx: &App) -> Vec<Value> {
        let (w, log) = (self.week_of(cx), self.log(cx));
        let decided: Vec<String> = log
            .within(w.start, w.end.min(now_ms()))
            .into_iter()
            .flat_map(|i| {
                let g = &log.groups[i];
                g.said
                    .iter()
                    .map(|s| format!("{} | {}", s.text, g.title))
                    .collect::<Vec<_>>()
            })
            .collect();
        let open = w.open.iter().map(|o| format!("{} | {}", o.title, o.why.text()));
        [
            (DONE, w.done.iter().map(task_title).collect()),
            (DECIDED, decided),
            (OPEN, open.collect::<Vec<_>>()),
        ]
        .into_iter()
        .filter(|(_, rows)| !rows.is_empty())
        .map(|(label, rows)| json!({ "label": label, "rows": rows }))
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use hubstore::sync::{Row, text};
    use serde_json::{Value, json};

    use super::{Week, markdown, week};
    use crate::hub::meetings::inbox::Mail;
    use crate::hub::time::parse;
    use crate::hub::undo::obj;

    fn at(s: &str) -> i64 {
        parse(s).unwrap()
    }

    // A Thursday.
    fn now() -> i64 {
        at("2026-10-29T12:00")
    }

    fn meeting(id: &str, start: &str) -> Row {
        obj(json!({ "id": id, "profile": "work", "deleted": 0, "title": id, "starts_at": at(start) }))
    }

    fn item(title: &str, more: Value) -> Row {
        let mut r = obj(json!({
            "id": title, "profile": "work", "deleted": 0, "status": "open", "title": title,
            "updated_at": at("2026-10-28T09:00"),
        }));
        r.extend(obj(more));
        r
    }

    fn left(w: &Week) -> Vec<String> {
        w.open
            .iter()
            .map(|o| format!("{} | {}", o.title, o.why.text()))
            .collect()
    }

    #[test]
    fn a_task_with_many_reasons_stands_once() {
        let meetings = [meeting("Sync", "2026-10-27T09:00")];
        let all = json!({
            "meeting_id": "Sync", "at": at("2026-10-26T09:00"), "rolls": 5,
            "field_times": json!({ "title": at("2026-09-01T10:00") }).to_string(),
        });
        let mut waits = all.clone();
        waits["updated_at"] = json!(now());
        waits["field_times"] = json!(json!({ "title": at("2026-10-23T12:00") }).to_string());
        let mut stuck = all.clone();
        stuck["at"] = Value::Null;
        let items = [
            item("Order badges", all),
            item("Waiting on Grace: the login", waits),
            item("Ask for a price", stuck),
        ];
        let w = week(&meetings, &items, &[], now(), 0);
        assert_eq!(
            left(&w),
            [
                "The login | waiting on Grace, 6 days",
                "Order badges | slipped from Monday",
                "Ask for a price | from Sync",
            ]
        );
    }

    #[test]
    fn still_open_says_why() {
        let items = [
            item("late", json!({ "at": at("2026-10-27T10:00") })),
            item(
                "moved on",
                json!({ "at": at("2026-11-04T10:00"), "rolled_from": at("2026-10-26T10:00"), "rolls": 1 }),
            ),
            item("today", json!({ "at": at("2026-10-29T00:00") })),
            item("ahead", json!({ "at": at("2026-10-30T10:00") })),
            item("rolled", json!({ "at": at("2026-11-04T10:00"), "rolls": 3 })),
            item(
                "aged",
                json!({ "field_times": json!({ "title": at("2026-09-19T12:00") }).to_string() }),
            ),
            item("done", json!({ "at": at("2026-10-27T10:00"), "status": "done" })),
        ];
        let mail = [Mail {
            thread: "t".into(),
            url: String::new(),
            to: "Ada Lovelace <ada@example.com>".into(),
            subject: "budget".into(),
            sent_at: at("2026-10-28T11:00"),
        }];
        let w = week(&[], &items, &mail, now(), 0);
        assert_eq!(
            left(&w),
            [
                "Budget | waiting on Ada Lovelace, 1 day",
                "moved on | slipped from Monday",
                "late | slipped from Tuesday",
                "rolled | moved 3 times",
                "aged | open for 40 days",
            ]
        );
    }

    #[test]
    fn an_earlier_week_has_only_its_own() {
        let meetings = [meeting("Sync", "2026-10-20T09:00"), meeting("Now", "2026-10-27T09:00")];
        let items = [
            item("from it", json!({ "meeting_id": "Sync" })),
            item("from now", json!({ "meeting_id": "Now" })),
            item("due then", json!({ "at": at("2026-10-23T10:00") })),
            item("rolled", json!({ "rolls": 3 })),
            item("Waiting on Bo: slides", json!({})),
            item("a", json!({ "status": "done", "updated_at": at("2026-10-25T23:00") })),
            item("b", json!({ "status": "done", "updated_at": at("2026-10-26T01:00") })),
        ];
        let w = week(&meetings, &items, &[], now(), 1);
        assert_eq!(left(&w), ["due then | slipped from Friday", "from it | from Sync"]);
        assert_eq!(w.done.iter().map(|r| text(r, "id")).collect::<Vec<_>>(), ["a"]);
        let decided = [("Sync".to_string(), vec!["Ship it".to_string()])];
        assert_eq!(
            markdown("Week of 19 Oct", &w, &decided),
            "# Week of 19 Oct\n\n## Done\n\n- a\n\n## Decided\n\n### Sync\n\n- Ship it\n\n## Still open\n\n\
             - due then (slipped from Friday)\n- from it (from Sync)\n"
        );
    }
}
