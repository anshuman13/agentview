// The Tasks page over the hub copy: Overdue, Today, the thread sources, later days, Later, No date, To review and
// Done, or the week board; "/" search with filter chips, a selection with the bulk bar, the editor sheet, and keys
// (j/k or Up/Down, Enter opens, x done, s snooze, Delete, n add, / search, w week, Escape).
mod groups;
mod rules;
pub(crate) mod search;
mod sheet;
#[cfg(test)]
mod tests;
mod view;

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, new_capture, reopen_patch, text};
use serde_json::{Map, Value, json};

use super::long::LongList;
use super::memo::Memo;
use super::reveal::Reveal;
use super::rows::{is_block, key, live, meeting_title};
use super::search::rules::is_task;
use super::time::at_time;
use super::{Hub, now_ms};
use crate::held::Field;
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use groups::{Day, day_groups, split};
use rules::{DayRow, SOURCE_MORE, next_nine, snooze_later_at, week_board, week_strip};
use search::search_tasks;
use sheet::{CloseSheet, Sheet, due_patch};

actions!(
    tasks,
    [
        NextRow,
        PrevRow,
        OpenRow,
        ToggleDone,
        Snooze,
        Remove,
        AddTask,
        SearchTasks,
        ToggleWeek,
        Cancel
    ]
);

const CONTEXT: &str = "TaskList";
// The add and search fields are inside the list, so keys that type or delete text are left to them.
const LIST_ONLY: &str = "TaskList && !Input";

pub(super) fn bindings() -> Vec<KeyBinding> {
    vec![
        KeyBinding::new("j", NextRow, Some(LIST_ONLY)),
        KeyBinding::new("down", NextRow, Some(CONTEXT)),
        KeyBinding::new("k", PrevRow, Some(LIST_ONLY)),
        KeyBinding::new("up", PrevRow, Some(CONTEXT)),
        KeyBinding::new("enter", OpenRow, Some(CONTEXT)),
        KeyBinding::new("space", OpenRow, Some(LIST_ONLY)),
        KeyBinding::new("x", ToggleDone, Some(LIST_ONLY)),
        KeyBinding::new("s", Snooze, Some(LIST_ONLY)),
        KeyBinding::new("backspace", Remove, Some(LIST_ONLY)),
        KeyBinding::new("delete", Remove, Some(LIST_ONLY)),
        KeyBinding::new("n", AddTask, Some(LIST_ONLY)),
        KeyBinding::new("/", SearchTasks, Some(LIST_ONLY)),
        KeyBinding::new("w", ToggleWeek, Some(LIST_ONLY)),
        KeyBinding::new("escape", Cancel, Some(CONTEXT)),
    ]
}

pub fn init(cx: &mut App) {
    cx.bind_keys(bindings());
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Overdue,
    Day,
    Review,
    Found,
    Done,
}

pub struct Section {
    pub key: String,
    pub label: String,
    pub kind: Kind,
    pub rows: Vec<Row>,
    // Rows left out of a thread source group until "more" is clicked.
    pub hidden: usize,
    pub in_day: bool,
}

#[derive(Clone, Copy)]
pub enum Bulk {
    Done,
    Tomorrow,
    Snooze,
    Delete,
}

// The hub's stamp, the query, whether Done is open and the groups shown in full.
type Shown = ((u64, i64), Option<String>, bool, HashSet<String>);

// A day in the strip: its start, its tasks and its meetings.
type StripDay = (i64, usize, usize);

// The week's columns with the rows they name.
struct Week {
    board: rules::WeekBoard,
    items: HashMap<String, Row>,
    meetings: HashMap<String, Row>,
}

pub struct Tasks {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    board: bool,
    // The day the week was opened at from the strip, marked in the week.
    day: Option<i64>,
    search: Entity<InputState>,
    searching: bool,
    add: Field<InputState>,
    adding: bool,
    picked: Option<HashSet<String>>,
    cursor: Option<String>,
    sheet: Option<Entity<Sheet>>,
    note: Option<String>,
    done_open: bool,
    more: HashSet<String>,
    list: LongList,
    week: Reveal,
    // What the page computes from all rows, by the hub's stamp and the choices that change it.
    shown: Memo<Shown, Vec<Section>>,
    strip: Memo<(u64, i64), Vec<StripDay>>,
    titles: Memo<u64, HashMap<String, String>>,
    days: Memo<(u64, i64), Week>,
    // The width the page has in the window, set by the shell.
    pub room: Pixels,
    sheet_sub: Option<Subscription>,
    _subs: Vec<Subscription>,
    _tick: Entity<Every>,
}

pub fn pickable(r: &Row) -> bool {
    matches!(text(r, "status"), "open" | "suggested")
}

fn day_row(r: &Row, at: Option<i64>) -> DayRow {
    DayRow {
        key: key(r),
        at,
        status: Some(text(r, "status").to_string()),
        rank: r.get("rank").and_then(Value::as_f64),
    }
}

fn plural(n: usize) -> String {
    if n == 1 { "1 task".into() } else { format!("{n} tasks") }
}

impl Tasks {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search =
            cx.new(|cx| InputState::new(window, cx).placeholder("Search tasks (is:open, due:today, #tag, @person)"));
        let add = cx.new(|cx| InputState::new(window, cx).placeholder("New task, Enter to add"));
        let subs = vec![
            cx.observe(&hub, |_, _, cx| cx.notify()),
            cx.subscribe(&search, |_, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    cx.notify();
                }
            }),
            cx.subscribe_in(&add, window, |t, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => t.capture(window, cx),
                InputEvent::Blur => t.add.stash(cx),
                _ => {}
            }),
        ];
        let tick = wake::every(Duration::from_secs(60), Scope::Page(Page::Tasks), cx, |_, cx| {
            cx.notify()
        });
        Self {
            hub,
            focus: cx.focus_handle(),
            board: false,
            day: None,
            search,
            searching: false,
            add: Field::new(add),
            adding: false,
            picked: None,
            cursor: None,
            sheet: None,
            note: None,
            done_open: false,
            more: HashSet::new(),
            list: LongList::default(),
            week: Reveal::default(),
            shown: Memo::default(),
            strip: Memo::default(),
            titles: Memo::default(),
            days: Memo::default(),
            room: px(0.),
            sheet_sub: None,
            _subs: subs,
            _tick: tick,
        }
    }

    fn query(&self, cx: &App) -> Option<String> {
        self.searching.then(|| self.search.read(cx).value().to_string())
    }

    fn meetings(&self, cx: &App) -> Vec<Row> {
        live(self.hub.read(cx).rows("meetings"))
            .filter(|m| at_time(m.get("starts_at")).is_some() && !is_block(text(m, "id")))
            .cloned()
            .collect()
    }

    // What the list shows now, in screen order.
    pub fn sections(&self, cx: &App) -> Rc<Vec<Section>> {
        let key = (
            self.hub.read(cx).stamp(),
            self.query(cx),
            self.done_open,
            self.more.clone(),
        );
        self.shown.get(key, || self.make_sections(cx))
    }

    fn make_sections(&self, cx: &App) -> Vec<Section> {
        let now = now_ms();
        let items = self.hub.read(cx).rows("items");
        let section = |key: &str, label: &str, kind, rows: Vec<Row>, in_day| Section {
            key: key.into(),
            label: label.into(),
            kind,
            rows,
            hidden: 0,
            in_day,
        };
        if let Some(q) = self.query(cx).filter(|q| !q.trim().is_empty()) {
            let found: Vec<Row> = search_tasks(items, &q, now)
                .into_iter()
                .filter(|r| is_task(r))
                .cloned()
                .collect();
            return vec![section("found", "Results", Kind::Found, found, false)];
        }
        let s = split(items, now);
        let mut out = Vec::new();
        if !s.overdue.is_empty() {
            out.push(section("overdue", "Overdue", Kind::Overdue, s.overdue.clone(), false));
        }
        let days = day_groups(&s, now);
        let day_section = |d: &Day, out: &mut Vec<Section>| {
            let cut = d.key.starts_with("src:") && !self.more.contains(&d.key) && d.rows.len() > SOURCE_MORE;
            let rows = if cut {
                d.rows[..SOURCE_MORE].to_vec()
            } else {
                d.rows.clone()
            };
            if !rows.is_empty() {
                out.push(Section {
                    key: d.key.clone(),
                    label: d.label.clone(),
                    kind: Kind::Day,
                    hidden: if cut { d.rows.len() - SOURCE_MORE } else { 0 },
                    rows,
                    in_day: d.day.is_some(),
                });
            }
        };
        if let Some(first) = days.first() {
            day_section(first, &mut out);
        }
        if !s.review.is_empty() {
            out.push(section("review", "To review", Kind::Review, s.review.clone(), false));
        }
        for d in days.iter().skip(1) {
            day_section(d, &mut out);
        }
        if !s.done_today.is_empty() {
            let rows = if self.done_open {
                s.done_today.clone()
            } else {
                Vec::new()
            };
            let mut done = section("done", "Done", Kind::Done, rows, false);
            done.hidden = s.done_today.len();
            out.push(done);
        }
        out
    }

    fn keys(&self, cx: &App) -> Vec<String> {
        if self.board && !self.searching {
            return Vec::new();
        }
        self.sections(cx).iter().flat_map(|s| s.rows.iter().map(key)).collect()
    }

    fn find(&self, k: &str, cx: &App) -> Option<Row> {
        self.hub.read(cx).rows("items").iter().find(|r| key(r) == k).cloned()
    }

    fn titles(&self, cx: &App) -> Rc<HashMap<String, String>> {
        self.titles.get(self.hub.read(cx).rev, || {
            let named = |m: &Row| (key(m), meeting_title(m));
            self.meetings(cx).iter().map(named).collect()
        })
    }

    fn days(&self, cx: &App) -> Rc<Week> {
        self.days.get(self.hub.read(cx).stamp(), || {
            let board = self.board(cx);
            let of = |rows: Vec<Row>, keys: HashSet<&String>| -> HashMap<String, Row> {
                let named = rows.into_iter().map(|r| (key(&r), r));
                named.filter(|(k, _)| keys.contains(k)).collect()
            };
            Week {
                items: of(
                    self.hub.read(cx).rows("items").to_vec(),
                    board.columns.iter().flat_map(|c| &c.tasks).collect(),
                ),
                meetings: of(
                    self.meetings(cx),
                    board.columns.iter().flat_map(|c| &c.meetings).collect(),
                ),
                board,
            }
        })
    }

    fn board(&self, cx: &App) -> rules::WeekBoard {
        let now = now_ms();
        let s = split(self.hub.read(cx).rows("items"), now);
        let tasks: Vec<DayRow> = s
            .overdue
            .iter()
            .chain(&s.today)
            .chain(&s.later)
            .map(|r| day_row(r, at_time(r.get("at"))))
            .collect();
        let meetings: Vec<DayRow> = self
            .meetings(cx)
            .iter()
            .map(|m| day_row(m, at_time(m.get("starts_at"))))
            .collect();
        week_board(&tasks, &meetings, now)
    }

    pub fn strip(&self, cx: &App) -> Rc<Vec<StripDay>> {
        self.strip.get(self.hub.read(cx).stamp(), || self.make_strip(cx))
    }

    fn make_strip(&self, cx: &App) -> Vec<StripDay> {
        let now = now_ms();
        let s = split(self.hub.read(cx).rows("items"), now);
        let tasks: Vec<DayRow> = s
            .today
            .iter()
            .chain(&s.later)
            .map(|r| day_row(r, at_time(r.get("at"))))
            .collect();
        let meetings: Vec<DayRow> = self
            .meetings(cx)
            .iter()
            .map(|m| day_row(m, at_time(m.get("starts_at"))))
            .collect();
        week_strip(&tasks, &meetings, now)
    }

    fn edit(&mut self, row: &Row, patch: Map<String, Value>, cx: &mut Context<Self>) {
        let row = row.clone();
        self.hub.update(cx, |h, cx| h.update(row, patch, cx));
    }

    fn patch(&mut self, row: &Row, patch: Value, cx: &mut Context<Self>) {
        if let Ok(p) = serde_json::from_value(patch) {
            self.edit(row, p, cx);
        }
    }

    fn say(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.note = Some(text.into());
        cx.notify();
    }

    pub fn open(&mut self, row: &Row, window: &mut Window, cx: &mut Context<Self>) {
        let k = key(row);
        self.cursor = Some(k.clone());
        self.note = None;
        if let Some(p) = self.picked.as_mut() {
            if pickable(row) && !p.remove(&k) {
                p.insert(k);
            }
            self.focus.focus(window, cx);
            cx.notify();
            return;
        }
        if let Some(old) = self.sheet.take() {
            old.update(cx, |s, cx| s.save(cx));
        }
        let sheet = cx.new(|cx| Sheet::new(self.hub.clone(), row, window, cx));
        self.sheet_sub = Some(cx.subscribe_in(&sheet, window, |t, _, close: &CloseSheet, window, cx| {
            t.sheet = None;
            if let Some(done) = close.0 {
                t.take_cursor(cx);
                t.say(done, cx);
            }
            t.focus.focus(window, cx);
            cx.notify();
        }));
        self.sheet = Some(sheet);
        cx.notify();
    }

    pub fn save_typed(&self, cx: &mut Context<Self>) {
        self.add.stash(cx);
        if let Some(s) = &self.sheet {
            s.update(cx, |s, cx| s.save(cx));
        }
    }

    pub fn toggle_done(&mut self, row: &Row, cx: &mut Context<Self>) {
        match text(row, "status") {
            "open" | "suggested" => {
                self.patch(row, json!({ "status": "done" }), cx);
                self.say("Done", cx);
            }
            "done" | "dismissed" => {
                let p = reopen_patch(row.get("tags").and_then(Value::as_str), "open");
                self.patch(row, json!(p), cx);
                self.say("Moved back to Today", cx);
            }
            _ => {}
        }
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let keys = self.keys(cx);
        if keys.is_empty() {
            return;
        }
        let at = self.cursor.as_ref().and_then(|c| keys.iter().position(|k| k == c));
        let i = match at {
            None => 0,
            Some(i) => (i as isize + by).clamp(0, keys.len() as isize - 1) as usize,
        };
        self.cursor = Some(keys[i].clone());
        self.list.ask();
        cx.notify();
    }

    // The row under the cursor while the list shows it: a key never acts on a task that is out of the list.
    fn cursor_row(&self, cx: &App) -> Option<Row> {
        let k = self.cursor.as_ref()?;
        self.keys(cx).contains(k).then(|| self.find(k, cx)).flatten()
    }

    // The row under the cursor, and the cursor moves to its neighbour when the row leaves the list.
    fn take_cursor(&mut self, cx: &mut Context<Self>) -> Option<Row> {
        let row = self.cursor_row(cx)?;
        let (k, keys) = (key(&row), self.keys(cx));
        let i = keys.iter().position(|x| *x == k)?;
        self.cursor = keys.get(i + 1).or(i.checked_sub(1).and_then(|j| keys.get(j))).cloned();
        self.list.ask();
        Some(row)
    }

    fn next_row(&mut self, _: &NextRow, _: &mut Window, cx: &mut Context<Self>) {
        self.step(1, cx);
    }

    fn prev_row(&mut self, _: &PrevRow, _: &mut Window, cx: &mut Context<Self>) {
        self.step(-1, cx);
    }

    fn open_row(&mut self, _: &OpenRow, window: &mut Window, cx: &mut Context<Self>) {
        // Enter in the add field adds the task and nothing else.
        if self.adding && self.add.input.focus_handle(cx).is_focused(window) {
            return;
        }
        if let Some(r) = self.cursor_row(cx) {
            self.open(&r, window, cx);
        }
    }

    fn done_key(&mut self, _: &ToggleDone, _: &mut Window, cx: &mut Context<Self>) {
        let stays = self.searching;
        let keep = self.cursor.clone();
        if let Some(r) = self.take_cursor(cx) {
            self.toggle_done(&r, cx);
        }
        if stays {
            self.cursor = keep;
        }
    }

    fn snooze_key(&mut self, _: &Snooze, _: &mut Window, cx: &mut Context<Self>) {
        let Some(r) = self.cursor_row(cx) else {
            return;
        };
        if !pickable(&r) {
            return;
        }
        self.take_cursor(cx);
        let now = now_ms();
        let at = snooze_later_at(at_time(r.get("at")), now, text(&r, "profile"));
        self.edit(&r, due_patch(Some(at), now), cx);
        self.say(format!("Snoozed to {}", super::time::when(at, now)), cx);
    }

    fn remove_key(&mut self, _: &Remove, _: &mut Window, cx: &mut Context<Self>) {
        if let Some(r) = self.take_cursor(cx) {
            self.patch(&r, json!({ "deleted": 1 }), cx);
            self.say("Deleted", cx);
        }
    }

    pub fn start_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() {
            return;
        }
        self.adding = true;
        self.list.top();
        self.add.stash(cx);
        self.add.fill("task:new".into(), "", window, cx);
        self.add.input.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn add_key(&mut self, _: &AddTask, window: &mut Window, cx: &mut Context<Self>) {
        self.start_add(window, cx);
    }

    fn capture(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.add.text(cx).trim().to_string();
        if typed.is_empty() {
            return;
        }
        let row = new_capture(
            uuid::Uuid::new_v4().to_string(),
            &typed,
            "task",
            "work",
            now_ms(),
            None,
            None,
        );
        self.hub.update(cx, |h, cx| h.capture(row, cx));
        self.add.clear(window, cx);
        self.say("Added", cx);
    }

    pub fn start_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.searching = true;
        self.list.top();
        self.search.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn search_key(&mut self, _: &SearchTasks, window: &mut Window, cx: &mut Context<Self>) {
        self.start_search(window, cx);
    }

    pub fn set_query(&mut self, q: String, window: &mut Window, cx: &mut Context<Self>) {
        self.search.update(cx, |i, cx| i.set_value(q, window, cx));
        cx.notify();
    }

    fn end_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.searching = false;
        self.search.update(cx, |i, cx| i.set_value("", window, cx));
    }

    fn open_day(&mut self, day: i64, cx: &mut Context<Self>) {
        self.board = true;
        self.day = Some(day);
        self.list.top();
        self.week.ask();
        cx.notify();
    }

    // Results have no week view, so the switch leaves the search and shows the week.
    fn toggle_week(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.day = None;
        if self.searching {
            self.end_search(window, cx);
            self.board = true;
            self.focus.focus(window, cx);
        } else {
            self.board = !self.board;
        }
        cx.notify();
    }

    fn week_key(&mut self, _: &ToggleWeek, window: &mut Window, cx: &mut Context<Self>) {
        self.toggle_week(window, cx);
    }

    // Escape steps back: the add field, the sheet, the selection, then the search.
    pub fn cancel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.adding {
            self.add.escape(window, cx);
            self.adding = false;
        } else if let Some(s) = self.sheet.take() {
            s.update(cx, |s, cx| s.escape(window, cx));
        } else if self.picked.is_some() {
            self.picked = None;
        } else if self.searching {
            self.end_search(window, cx);
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn cancel_key(&mut self, _: &Cancel, window: &mut Window, cx: &mut Context<Self>) {
        self.cancel(window, cx);
    }

    pub fn bulk(&mut self, kind: Bulk, cx: &mut Context<Self>) {
        let Some(picked) = self.picked.take() else {
            return;
        };
        let rows: Vec<Row> = self
            .hub
            .read(cx)
            .rows("items")
            .iter()
            .filter(|r| pickable(r) && picked.contains(&key(r)))
            .cloned()
            .collect();
        let now = now_ms();
        for r in &rows {
            let patch = match kind {
                Bulk::Done => json!({ "status": "done" }),
                Bulk::Delete => json!({ "deleted": 1 }),
                Bulk::Tomorrow => {
                    json!({ "at": next_nine(now, text(r, "profile")), "rolls": null, "rolled_from": null })
                }
                Bulk::Snooze => Value::Object(due_patch(
                    Some(snooze_later_at(at_time(r.get("at")), now, text(r, "profile"))),
                    now,
                )),
            };
            self.patch(r, patch, cx);
        }
        let n = plural(rows.len());
        let first = rows.first().map_or("work", |r| text(r, "profile"));
        self.say(
            match kind {
                Bulk::Done => format!("Done {n}"),
                Bulk::Tomorrow => format!("Moved {n} to {}", super::time::when(next_nine(now, first), now)),
                Bulk::Snooze => format!("Snoozed {n}"),
                Bulk::Delete => format!("Deleted {n}"),
            },
            cx,
        );
    }

    fn move_overdue(&mut self, rows: Vec<Row>, cx: &mut Context<Self>) {
        let now = now_ms();
        for r in &rows {
            let at = super::time::today_at(at_time(r.get("at")), now);
            self.patch(r, json!({ "at": at, "rolls": null, "rolled_from": null }), cx);
        }
        self.say(
            if rows.len() == 1 {
                "Moved to Today".into()
            } else {
                format!("Moved {} to Today", rows.len())
            },
            cx,
        );
    }

    fn clear_done(&mut self, cx: &mut Context<Self>) {
        let rows = split(self.hub.read(cx).rows("items"), now_ms()).done_today;
        for r in &rows {
            self.patch(r, json!({ "deleted": 1 }), cx);
        }
        self.say(format!("Cleared {}", rows.len()), cx);
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let sections: Vec<Value> = self
            .sections(cx)
            .iter()
            .map(|s| json!({ "key": s.key, "label": s.label, "rows": s.rows.len(), "hidden": s.hidden }))
            .collect();
        json!({
            "layout": if self.board { "board" } else { "list" },
            "day": self.day.filter(|_| self.board).map(|d| crate::hub::time::local(d).date().to_string()),
            "query": self.query(cx),
            "sections": sections,
            "cursor": self.cursor,
            "picked": self.picked.as_ref().map(HashSet::len),
            "sheet": self.sheet.as_ref().map(|s| s.read(cx).bridge_state(cx)),
            "adding": self.adding,
            "typed": self.add.text(cx),
            "strip": self.strip(cx).iter().map(|c| [c.1, c.2]).collect::<Vec<_>>(),
            "note": self.note,
        })
    }
}
