// The Tasks page over the hub copy: Overdue, Today, To review, This week, Later, No date, Waiting on others and Done, or
// one day of them, or the week board; search, a filter menu, a selection with the bulk bar, the editor sheet, a row
// menu, drag to another place or day, Undo in the note, and keys
// (j/k or Up/Down, Enter opens, d done, x selects, s snooze, Delete, n add, / search, w week, Escape; in the week also
// Left/Right, with alt to move the task). An opened sheet takes the keys: d, s and Delete act on its task.
pub(crate) mod actions;
pub(crate) mod capture;
mod groups;
pub(crate) mod parts;
pub(crate) mod repeat;
mod rules;
pub(crate) mod search;
mod sheet;
#[cfg(test)]
mod tests;
mod view;
mod week;
pub(crate) mod when;

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::Hub;
use super::long::LongList;
use super::memo::Memo;
use super::rows::{is_block, key, live, meeting_title};
use super::search::recent::Recents;
use super::search::rules::is_task;
use super::undo::Note;
use crate::held::Field;
use crate::page_text::{self, PageText};
use crate::shell::history::Spot;
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::theme::reveal::Reveal;
use crate::time::{at_time, day_start, local, now_ms};
use actions::{Bulk, Deed};
use capture::{Capture, parse_capture};
use groups::{day_label, groups, on_day, split};
use rules::{DayRow, week_board, week_strip};
use search::search_tasks;
use sheet::{CloseSheet, Sheet};

actions!(
    tasks,
    [
        NextRow,
        PrevRow,
        DayBefore,
        DayAfter,
        MoveBefore,
        MoveAfter,
        OpenRow,
        ToggleDone,
        PickRow,
        Snooze,
        Remove,
        AddTask,
        SearchTasks,
        ToggleWeek,
        EditTitle,
        NextField,
        PrevField,
        Cancel
    ]
);

const CONTEXT: &str = "TaskList";
// The add and search fields are inside the list, so keys that type or delete text are left to them.
const LIST_ONLY: &str = "TaskList && !Input";
const SHEET: &str = "TaskSheet";
const SHEET_ONLY: &str = "TaskSheet && !Input";

pub(super) fn bindings() -> Vec<KeyBinding> {
    vec![
        KeyBinding::new("j", NextRow, Some(LIST_ONLY)),
        KeyBinding::new("down", NextRow, Some(CONTEXT)),
        KeyBinding::new("k", PrevRow, Some(LIST_ONLY)),
        KeyBinding::new("up", PrevRow, Some(CONTEXT)),
        KeyBinding::new("left", DayBefore, Some(LIST_ONLY)),
        KeyBinding::new("right", DayAfter, Some(LIST_ONLY)),
        KeyBinding::new("alt-left", MoveBefore, Some(LIST_ONLY)),
        KeyBinding::new("alt-right", MoveAfter, Some(LIST_ONLY)),
        KeyBinding::new("enter", OpenRow, Some(CONTEXT)),
        KeyBinding::new("space", OpenRow, Some(LIST_ONLY)),
        KeyBinding::new("d", ToggleDone, Some(LIST_ONLY)),
        KeyBinding::new("x", PickRow, Some(LIST_ONLY)),
        KeyBinding::new("s", Snooze, Some(LIST_ONLY)),
        KeyBinding::new("backspace", Remove, Some(LIST_ONLY)),
        KeyBinding::new("delete", Remove, Some(LIST_ONLY)),
        KeyBinding::new("n", AddTask, Some(LIST_ONLY)),
        KeyBinding::new("/", SearchTasks, Some(LIST_ONLY)),
        KeyBinding::new("cmd-f", SearchTasks, Some(LIST_ONLY)),
        KeyBinding::new("w", ToggleWeek, Some(LIST_ONLY)),
        KeyBinding::new("escape", Cancel, Some(CONTEXT)),
        KeyBinding::new("d", ToggleDone, Some(SHEET_ONLY)),
        KeyBinding::new("s", Snooze, Some(SHEET_ONLY)),
        KeyBinding::new("backspace", Remove, Some(SHEET_ONLY)),
        KeyBinding::new("delete", Remove, Some(SHEET_ONLY)),
        KeyBinding::new("enter", EditTitle, Some(SHEET_ONLY)),
        KeyBinding::new("tab", NextField, Some(SHEET_ONLY)),
        KeyBinding::new("shift-tab", PrevField, Some(SHEET_ONLY)),
        KeyBinding::new("escape", Cancel, Some(SHEET_ONLY)),
    ]
}

pub fn init(cx: &mut App) {
    cx.bind_keys(bindings());
}

// How many rows a group shows before "Show all"; Today always shows all.
const SHOWN: usize = 7;
const OVERDUE_SHOWN: usize = 5;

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
    // All rows of the group.
    pub rows: Vec<Row>,
    // How many of the last ones are left out until "Show all" or Done's Show is clicked.
    pub hidden: usize,
    // The day the rows are due on, for a day's own group.
    pub day: Option<i64>,
}

impl Section {
    pub fn shown(&self) -> &[Row] {
        &self.rows[..self.rows.len() - self.hidden]
    }

    // Whether a task can be dropped among the rows: a day or No date, whose order is the ranks.
    pub fn takes_drops(&self) -> bool {
        self.day.is_some() || self.key == "nodate"
    }
}

// A task on its way to another place in the list or another day.
pub struct TaskDrag(pub Row);

// The hub's stamp and the profile filter.
type Stamp = ((u64, i64), Option<&'static str>);

// The stamp, the query, the day picked in the strip, whether Done is open and the groups shown in full.
type Shown = (Stamp, Option<String>, Option<i64>, bool, HashSet<String>);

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
    // The day picked in the strip: the list shows only it, and the week marks it.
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

    // The picked day; one that has passed since is no longer in the strip.
    fn day_shown(&self) -> Option<i64> {
        self.day.filter(|d| *d >= day_start(now_ms()))
    }

    // What the list shows now, in screen order.
    pub fn sections(&self, cx: &App) -> Rc<Vec<Section>> {
        let key = (
            self.stamp(cx),
            self.query(cx),
            self.day_shown(),
            self.done_open,
            self.more.clone(),
        );
        self.shown.get(key, || self.make_sections(cx))
    }

    fn make_sections(&self, cx: &App) -> Vec<Section> {
        let now = now_ms();
        let section = |key: &str, label: &str, kind, rows: Vec<Row>| Section {
            key: key.into(),
            label: label.into(),
            kind,
            rows,
            hidden: 0,
            day: None,
        };
        if let Some(q) = self.query(cx).filter(|q| !q.trim().is_empty()) {
            let found: Vec<Row> = search_tasks(self.hub.read(cx).rows("items"), &q, now)
                .into_iter()
                .filter(|r| is_task(r) && self.shows(r))
                .cloned()
                .collect();
            return vec![section("found", "Results", Kind::Found, found)];
        }
        let s = split(self.tasks(cx), now);
        let today = day_start(now);
        if let Some(day) = self.day_shown() {
            let label: String = if day == today {
                "Today".into()
            } else {
                day_label(day, now)
            };
            let mut one = section(&day.to_string(), &label, Kind::Day, on_day(&s, day));
            one.day = Some(day);
            return if one.rows.is_empty() { Vec::new() } else { vec![one] };
        }
        let g = groups(&s, now);
        let mut out = vec![
            section("overdue", "Overdue", Kind::Overdue, s.overdue),
            section("today", "Today", Kind::Day, g.today),
            section("review", "To review", Kind::Review, s.review),
            section("week", "This week", Kind::Day, g.week),
            section("later", "Later", Kind::Day, g.later),
            section("nodate", "No date", Kind::Day, g.nodate),
            section("waiting", "Waiting on others", Kind::Day, g.waiting),
            section("done", "Done", Kind::Done, s.done_today),
        ];
        out.retain(|s| !s.rows.is_empty());
        for s in &mut out {
            let shown = match (s.kind, s.key.as_str()) {
                (Kind::Done, _) if self.done_open => usize::MAX,
                (Kind::Done, _) => 0,
                (_, "today") => usize::MAX,
                (_, k) if self.more.contains(k) => usize::MAX,
                (Kind::Overdue, _) => OVERDUE_SHOWN,
                _ => SHOWN,
            };
            s.hidden = s.rows.len().saturating_sub(shown);
            if s.key == "today" {
                s.day = Some(today);
            }
        }
        out
    }

    fn keys(&self, cx: &App) -> Vec<String> {
        if self.week_shown() {
            let week = self.days(cx);
            return week.board.columns.iter().flat_map(|c| c.tasks.clone()).collect();
        }
        let recent = self.queries(cx).into_iter().map(|q| format!("{RECENT}{q}"));
        recent
            .chain(self.sections(cx).iter().flat_map(|s| s.shown().iter().map(key)))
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

    // What the shown Undo does, for ⌘Z.
    pub fn undo_last(&mut self, cx: &mut Context<Self>) {
        if self.note.can_undo() {
            self.close_note(true, cx);
        }
    }

    fn set_filter(&mut self, profile: Option<&'static str>, cx: &mut Context<Self>) {
        self.filter = profile;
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

    // What hears the keys: the open sheet, else the list.
    pub fn takes_keys(&self, cx: &App) -> FocusHandle {
        self.sheet.as_ref().map_or(&self.focus, |s| &s.read(cx).focus).clone()
    }

    fn in_sheet(&self, window: &Window, cx: &App) -> bool {
        self.sheet
            .as_ref()
            .is_some_and(|s| s.read(cx).focus.contains_focused(window, cx))
    }

    pub fn open(&mut self, row: &Row, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() {
            self.focus.focus(window, cx);
            self.pick(row, cx);
            return;
        }
        let k = key(row);
        self.cursor = Some(k.clone());
        self.note.clear();
        if let Some(q) = self.query(cx).filter(|q| !q.trim().is_empty()) {
            self.recent.update(cx, |r, cx| r.searched(&q, cx));
        }
        if let Some(old) = self.sheet.take() {
            old.update(cx, |s, cx| s.save(cx));
        }
        let sheet = cx.new(|cx| Sheet::new(self.hub.clone(), row, window, cx));
        self.sheet_sub = Some(
            cx.subscribe_in(&sheet, window, |t, sheet, close: &CloseSheet, window, cx| {
                t.sheet = None;
                if let Some(deed) = close.0.clone() {
                    // The arrows may have moved on from the task of the sheet.
                    t.cursor = Some(sheet.read(cx).key.clone());
                    t.take_cursor(cx);
                    t.run(deed, cx);
                }
                t.keep_card();
                t.focus.focus(window, cx);
                cx.notify();
            }),
        );
        self.sheet = Some(sheet);
        self.keep_card();
        cx.notify();
    }

    // Adds a task to the selection or takes it out; the first one starts the selection, the last one ends it.
    fn pick(&mut self, row: &Row, cx: &mut Context<Self>) {
        let k = key(row);
        self.cursor = Some(k.clone());
        self.note.clear();
        if pickable(row) {
            let picked = self.picked.get_or_insert_with(HashSet::new);
            if !picked.remove(&k) {
                picked.insert(k);
            }
            if picked.is_empty() {
                self.picked = None;
            }
        }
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
        let beside = keys.get(i + 1).or(i.checked_sub(1).and_then(|j| keys.get(j))).cloned();
        if self.week_shown() {
            self.cursor = self.day_beside(&k, cx).or(beside);
            self.keep_card();
        } else {
            self.cursor = beside;
            self.list.ask();
        }
        Some(row)
    }

    // Up and down stay within a day of the week.
    fn next_row(&mut self, _: &NextRow, _: &mut Window, cx: &mut Context<Self>) {
        if self.week_shown() {
            return self.week_step(0, 1, cx);
        }
        self.step(1, cx);
    }

    fn prev_row(&mut self, _: &PrevRow, _: &mut Window, cx: &mut Context<Self>) {
        if self.week_shown() {
            return self.week_step(0, -1, cx);
        }
        self.step(-1, cx);
    }

    fn day_before(&mut self, _: &DayBefore, _: &mut Window, cx: &mut Context<Self>) {
        self.week_step(-1, 0, cx);
    }

    fn day_after(&mut self, _: &DayAfter, _: &mut Window, cx: &mut Context<Self>) {
        self.week_step(1, 0, cx);
    }

    fn move_before(&mut self, _: &MoveBefore, _: &mut Window, cx: &mut Context<Self>) {
        self.week_move(-1, cx);
    }

    fn move_after(&mut self, _: &MoveAfter, _: &mut Window, cx: &mut Context<Self>) {
        self.week_move(1, cx);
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

    // Without a row under the cursor it goes to the first one.
    fn pick_key(&mut self, _: &PickRow, _: &mut Window, cx: &mut Context<Self>) {
        match self.cursor_row(cx) {
            Some(r) => self.pick(&r, cx),
            None if self.week_shown() => self.week_step(0, 1, cx),
            None => self.step(1, cx),
        }
    }

    fn done_key(&mut self, _: &ToggleDone, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() && !self.in_sheet(window, cx) {
            self.bulk(Bulk::Done, cx);
            return;
        }
        // The sheet stays, so a second press opens its task again.
        if let Some(sheet) = self.sheet.clone() {
            self.cursor = Some(sheet.read(cx).key.clone());
            if let Some(r) = sheet.update(cx, |s, cx| s.saved(cx)) {
                self.toggle_done(&r, cx);
            }
            return;
        }
        let stays = self.searching;
        let keep = self.cursor.clone();
        if let Some(r) = self.take_cursor(cx) {
            self.toggle_done(&r, cx);
        }
        if stays {
            self.cursor = keep;
        }
    }

    fn snooze_key(&mut self, _: &Snooze, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() && !self.in_sheet(window, cx) {
            self.bulk(Bulk::Snooze, cx);
            return;
        }
        if let Some(sheet) = &self.sheet {
            return sheet.update(cx, |s, cx| s.snooze(cx));
        }
        let Some(r) = self.cursor_row(cx) else {
            return;
        };
        if !pickable(&r) {
            return;
        }
        self.take_cursor(cx);
        self.run(actions::snooze(&r, now_ms()), cx);
    }

    fn remove_key(&mut self, _: &Remove, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() && !self.in_sheet(window, cx) {
            self.bulk(Bulk::Delete, cx);
            return;
        }
        if let Some(sheet) = &self.sheet {
            return sheet.update(cx, |s, cx| s.remove(cx));
        }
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
        self.add.clear(window, cx);
        self.run(actions::add(new, self.profile(), now_ms()), cx);
    }

    // The profile a new task gets.
    fn profile(&self) -> &'static str {
        self.filter.unwrap_or("work")
    }

    // What the command menu's typed line adds.
    pub fn new_task(&self, typed: &str) -> Deed {
        let now = now_ms();
        actions::add(parse_capture(typed, &local(now)), self.profile(), now)
    }

    // The add field from another page, which an open task or a selection would hide.
    pub fn open_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.picked = None;
        if let Some(old) = self.sheet.take() {
            old.update(cx, |s, cx| s.save(cx));
        }
        self.start_add(window, cx);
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

    // Shows only this day in the list, or all again when it is picked already.
    fn pick_day(&mut self, day: i64, cx: &mut Context<Self>) {
        self.day = Some(day).filter(|d| self.day != Some(*d));
        self.list.top();
        cx.notify();
    }

    // Results have no week view, so the week ends the search.
    fn show_week(&mut self, on: bool, window: &mut Window, cx: &mut Context<Self>) {
        if on && self.searching {
            self.end_search(window, cx);
            self.focus.focus(window, cx);
        }
        self.board = on;
        if on {
            self.week_opened(cx);
        }
        cx.notify();
    }

    fn week_key(&mut self, _: &ToggleWeek, window: &mut Window, cx: &mut Context<Self>) {
        self.show_week(self.searching || !self.board, window, cx);
    }

    // Escape steps back: the sheet that has the keys, the add field, the sheet, the selection, the search, then the picked day.
    pub fn cancel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.adding && !self.in_sheet(window, cx) {
            self.add.escape(window, cx);
            self.adding = false;
        } else if let Some(s) = self.sheet.take() {
            s.update(cx, |s, cx| s.escape(window, cx));
            self.keep_card();
        } else if self.picked.is_some() {
            self.picked = None;
        } else if self.searching {
            self.end_search(window, cx);
        } else {
            self.day = None;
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
        if rows.is_empty() {
            cx.notify();
            return;
        }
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
                    self.keep_card();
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

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = PageText::new("Tasks");
        if let Some(open) = self.sheet.as_ref().and_then(|s| s.read(cx).page_text(cx)) {
            return page.on("a task").also(&open.text);
        }
        let picked = self.picked.iter().flatten().cloned().collect::<Vec<_>>();
        let mut page = page
            .on(if self.board { "Week" } else { "" })
            .fact("Search", self.query(cx).unwrap_or_default())
            .fact("Shows only", self.filter.unwrap_or_default())
            .fact("Picked", picked.join(", "));
        if self.board {
            let week = self.days(cx);
            for col in &week.board.columns {
                let meetings = col.meetings.iter().filter_map(|k| week.meetings.get(k));
                let rows = meetings.chain(col.tasks.iter().filter_map(|k| week.items.get(k)));
                page = page.list(&day_label(col.day, now_ms()), rows.map(page_text::row));
            }
            return page;
        }
        for s in self.sections(cx).iter() {
            page = page.list(&s.label, s.shown().iter().map(page_text::row));
        }
        page
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let sections: Vec<Value> = self
            .sections(cx)
            .iter()
            .map(|s| json!({ "key": s.key, "label": s.label, "rows": s.shown().len(), "hidden": s.hidden }))
            .collect();
        json!({
            "layout": if self.board { "board" } else { "list" },
            "day": self.day_shown().map(|d| crate::time::local(d).date().to_string()),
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
