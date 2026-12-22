// The Tasks page over the hub copy: Overdue, Today, the thread sources, later days, Later, No date, To review and
// Done, or the week board; "/" search with filter chips, a selection with the bulk bar, the editor sheet, a row menu,
// drag to another place or day, a profile filter, Undo in the note, and keys
// (j/k or Up/Down, Enter opens, x done, s snooze, Delete, n add, / search, w week, Escape).
pub(crate) mod actions;
mod capture;
mod groups;
pub(crate) mod repeat;
mod rules;
pub(crate) mod search;
mod sheet;
#[cfg(test)]
mod tests;
mod view;
pub(crate) mod when;

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, new_capture, text};
use serde_json::{Value, json};

use super::long::LongList;
use super::memo::Memo;
use super::reveal::Reveal;
use super::rows::{is_block, key, live, meeting_title};
use super::search::recent::Recents;
use super::search::rules::is_task;
use super::time::{at_time, local, when};
use super::undo::{Change, Note};
use super::{Hub, now_ms};
use crate::held::Field;
use crate::shell::history::Spot;
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use actions::{Bulk, Deed};
use capture::{Capture, parse_capture};
use groups::{Day, day_groups, split};
use rules::{DayRow, SOURCE_MORE, week_board, week_strip};
use search::search_tasks;
use sheet::{CloseSheet, Sheet};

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
    // The day the rows are due on, for a day's own group.
    pub day: Option<i64>,
}

impl Section {
    // Whether a task can be dropped among the rows: a day or No date, whose order is the ranks.
    pub fn takes_drops(&self) -> bool {
        self.day.is_some() || self.key == "nodate"
    }
}

// A task on its way to another place in the list or another day.
pub struct TaskDrag(pub Row);

// The hub's stamp and the profile filter.
type Stamp = ((u64, i64), Option<&'static str>);

// The stamp, the query, whether Done is open and the groups shown in full.
type Shown = (Stamp, Option<String>, bool, HashSet<String>);

// What the cursor is on when it is a recent search and not a task.
const RECENT: &str = "recent:";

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
    recent: Entity<Recents>,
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
    note: Note,
    // The profile shown, None for both.
    filter: Option<&'static str>,
    // Where a dragged task would land: the section and the place among its rows.
    over: Option<(String, usize)>,
    done_open: bool,
    more: HashSet<String>,
    list: LongList,
    week: Reveal,
    // What the page computes from all rows, by the hub's stamp and the choices that change it.
    shown: Memo<Shown, Vec<Section>>,
    strip: Memo<Stamp, Vec<StripDay>>,
    titles: Memo<u64, HashMap<String, String>>,
    days: Memo<Stamp, Week>,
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

impl Tasks {
    pub fn new(hub: Entity<Hub>, recent: Entity<Recents>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search =
            cx.new(|cx| InputState::new(window, cx).placeholder("Search tasks (is:open, due:today, #tag, @person)"));
        let add = cx.new(|cx| InputState::new(window, cx).placeholder("New task, like: call Ann friday 10 #home"));
        let subs = vec![
            cx.observe(&hub, |_, _, cx| cx.notify()),
            cx.observe(&recent, |_, _, cx| cx.notify()),
            cx.subscribe(&search, |_, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    cx.notify();
                }
            }),
            cx.subscribe_in(&add, window, |t, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => t.capture(window, cx),
                InputEvent::Blur => t.add.stash(cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            }),
        ];
        let tick = wake::every(Duration::from_secs(60), Scope::Page(Page::Tasks), cx, |_, cx| {
            cx.notify()
        });
        Self {
            hub,
            recent,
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
            note: Note::default(),
            filter: None,
            over: None,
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

    fn stamp(&self, cx: &App) -> Stamp {
        (self.hub.read(cx).stamp(), self.filter)
    }

    fn shows(&self, r: &Row) -> bool {
        self.filter.is_none_or(|p| text(r, "profile") == p)
    }

    fn tasks<'a>(&'a self, cx: &'a App) -> impl Iterator<Item = &'a Row> {
        self.hub.read(cx).rows("items").iter().filter(|r| self.shows(r))
    }

    fn meetings(&self, cx: &App) -> Vec<Row> {
        live(self.hub.read(cx).rows("meetings"))
            .filter(|m| self.shows(m))
            .filter(|m| at_time(m.get("starts_at")).is_some() && !is_block(text(m, "id")))
            .cloned()
            .collect()
    }

    // What the list shows now, in screen order.
    pub fn sections(&self, cx: &App) -> Rc<Vec<Section>> {
        let key = (self.stamp(cx), self.query(cx), self.done_open, self.more.clone());
        self.shown.get(key, || self.make_sections(cx))
    }

    fn make_sections(&self, cx: &App) -> Vec<Section> {
        let now = now_ms();
        let items = self.hub.read(cx).rows("items");
        let section = |key: &str, label: &str, kind, rows: Vec<Row>| Section {
            key: key.into(),
            label: label.into(),
            kind,
            rows,
            hidden: 0,
            day: None,
        };
        if let Some(q) = self.query(cx).filter(|q| !q.trim().is_empty()) {
            let found: Vec<Row> = search_tasks(items, &q, now)
                .into_iter()
                .filter(|r| is_task(r) && self.shows(r))
                .cloned()
                .collect();
            return vec![section("found", "Results", Kind::Found, found)];
        }
        let s = split(self.tasks(cx), now);
        let mut out = Vec::new();
        if !s.overdue.is_empty() {
            out.push(section("overdue", "Overdue", Kind::Overdue, s.overdue.clone()));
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
                    day: d.day,
                });
            }
        };
        if let Some(first) = days.first() {
            day_section(first, &mut out);
        }
        if !s.review.is_empty() {
            out.push(section("review", "To review", Kind::Review, s.review.clone()));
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
            let mut done = section("done", "Done", Kind::Done, rows);
            done.hidden = s.done_today.len();
            out.push(done);
        }
        out
    }

    fn keys(&self, cx: &App) -> Vec<String> {
        if self.board && !self.searching {
            return Vec::new();
        }
        let recent = self.queries(cx).into_iter().map(|q| format!("{RECENT}{q}"));
        recent
            .chain(self.sections(cx).iter().flat_map(|s| s.rows.iter().map(key)))
            .collect()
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
        self.days.get(self.stamp(cx), || {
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
        let s = split(self.tasks(cx), now);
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
        self.strip.get(self.stamp(cx), || self.make_strip(cx))
    }

    fn make_strip(&self, cx: &App) -> Vec<StripDay> {
        let now = now_ms();
        let s = split(self.tasks(cx), now);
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

    // Writes an action's edits and says what it did, with an Undo.
    pub fn run(&mut self, deed: Deed, cx: &mut Context<Self>) {
        self.hub.update(cx, |h, cx| h.apply(&deed.changes, cx));
        if !deed.said.is_empty() {
            self.note.say(deed.said, deed.changes);
        }
        cx.notify();
    }

    fn close_note(&mut self, undo: bool, cx: &mut Context<Self>) {
        self.note.close(undo, &self.hub, cx);
        cx.notify();
    }

    // All, Work, Personal and around.
    fn next_filter(&mut self, cx: &mut Context<Self>) {
        self.filter = match self.filter {
            None => Some("work"),
            Some("work") => Some("personal"),
            _ => None,
        };
        self.list.top();
        cx.notify();
    }

    // The recent searches, shown under the search field while it is empty.
    fn queries(&self, cx: &App) -> Vec<String> {
        let blank = self.picked.is_none() && self.query(cx).is_some_and(|q| q.trim().is_empty());
        if blank {
            self.recent.read(cx).list.queries.clone()
        } else {
            Vec::new()
        }
    }

    // Puts a dragged task where the line shows.
    fn drop_row(&mut self, row: &Row, cx: &mut Context<Self>) {
        let Some((k, index)) = self.over.take() else { return };
        let sections = self.sections(cx);
        if let Some(s) = sections.iter().find(|s| s.key == k)
            && let Some(deed) = actions::drop_in(row, &s.rows, index, s.day, &s.label)
        {
            self.run(deed, cx);
        }
        cx.notify();
    }

    fn drop_on_day(&mut self, row: &Row, day: i64, label: &str, cx: &mut Context<Self>) {
        self.over = None;
        if let Some(deed) = actions::drop_on_day(row, day, label) {
            self.run(deed, cx);
        }
        cx.notify();
    }

    pub fn open(&mut self, row: &Row, window: &mut Window, cx: &mut Context<Self>) {
        let k = key(row);
        self.cursor = Some(k.clone());
        self.note.clear();
        if let Some(p) = self.picked.as_mut() {
            if pickable(row) && !p.remove(&k) {
                p.insert(k);
            }
            self.focus.focus(window, cx);
            cx.notify();
            return;
        }
        if let Some(q) = self.query(cx).filter(|q| !q.trim().is_empty()) {
            let opened = format!("task:{k}");
            self.recent.update(cx, |r, cx| r.opened(&q, &opened, cx));
        }
        if let Some(old) = self.sheet.take() {
            old.update(cx, |s, cx| s.save(cx));
        }
        let sheet = cx.new(|cx| Sheet::new(self.hub.clone(), row, window, cx));
        self.sheet_sub = Some(cx.subscribe_in(&sheet, window, |t, _, close: &CloseSheet, window, cx| {
            t.sheet = None;
            if let Some(deed) = close.0.clone() {
                t.take_cursor(cx);
                t.run(deed, cx);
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
        let deed = match text(row, "status") {
            "open" | "suggested" => actions::done(row, self.hub.read(cx).rows("items"), now_ms()),
            "done" | "dismissed" => actions::reopen(row),
            _ => return,
        };
        self.run(deed, cx);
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
        let query = self
            .cursor
            .as_ref()
            .and_then(|c| c.strip_prefix(RECENT))
            .map(str::to_string);
        if let Some(q) = query.filter(|q| self.queries(cx).contains(q)) {
            self.set_query(q, window, cx);
        } else if let Some(r) = self.cursor_row(cx) {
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
        self.run(actions::snooze(&r, now_ms()), cx);
    }

    fn remove_key(&mut self, _: &Remove, _: &mut Window, cx: &mut Context<Self>) {
        if let Some(r) = self.take_cursor(cx) {
            self.run(actions::remove(&r), cx);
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

    // What the add field says so far.
    fn typed(&self, cx: &App) -> Option<Capture> {
        let typed = self.add.text(cx).trim().to_string();
        (self.adding && !typed.is_empty()).then(|| parse_capture(&typed, &local(now_ms())))
    }

    fn capture(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(new) = self.typed(cx) else { return };
        let now = now_ms();
        let words = match &new.repeat {
            Some(rule) => format!("{}\n{rule}", new.title),
            None => new.title,
        };
        let id = uuid::Uuid::new_v4().to_string();
        let row = new_capture(id, &words, "task", self.filter.unwrap_or("work"), now, new.at, None);
        let tags = if new.tags.is_empty() {
            json!({})
        } else {
            json!({ "tags": new.tags.join(" ") })
        };
        self.add.clear(window, cx);
        let said = new
            .at
            .map_or("Added".into(), |at| format!("Added \u{b7} {}", when(at, now)));
        let changes = vec![Change::added("items", row, tags)];
        self.run(Deed { said, changes }, cx);
    }

    pub fn start_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.searching = true;
        // The first Down goes to the recent searches or the first hit.
        self.cursor = None;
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
            .tasks(cx)
            .filter(|r| pickable(r) && picked.contains(&key(r)))
            .cloned()
            .collect();
        let deed = actions::bulk(kind, &rows, self.hub.read(cx).rows("items"), now_ms());
        self.run(deed, cx);
    }

    fn clear_done(&mut self, cx: &mut Context<Self>) {
        let rows = split(self.tasks(cx), now_ms()).done_today;
        let deed = Deed {
            said: format!("Cleared {}", rows.len()),
            changes: rows.iter().flat_map(|r| actions::remove(r).changes).collect(),
        };
        self.run(deed, cx);
    }

    // What shows, for Back and Forward.
    pub fn place(&self, cx: &App) -> Spot {
        match &self.sheet {
            Some(s) => Spot::new(&["task", &s.read(cx).key], self.list.at()),
            None => Spot::new(&[], self.list.at()),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        match spot.parts().as_slice() {
            [] => {
                if let Some(old) = self.sheet.take() {
                    old.update(cx, |s, cx| s.save(cx));
                    self.focus.focus(window, cx);
                }
            }
            ["task", k] => {
                let row = live(self.hub.read(cx).rows("items")).find(|r| key(r) == *k);
                let Some(row) = row.cloned() else {
                    return false;
                };
                if self.sheet.as_ref().is_none_or(|s| s.read(cx).key != *k) {
                    self.picked = None;
                    self.open(&row, window, cx);
                }
            }
            _ => return false,
        }
        self.list.put(spot.top);
        cx.notify();
        true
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
            "note": self.note.text,
            "undo": self.note.can_undo(),
            "filter": self.filter,
            "recent": self.queries(cx),
            "over": self.over,
        })
    }
}
