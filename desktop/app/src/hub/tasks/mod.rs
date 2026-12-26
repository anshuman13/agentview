// The Tasks page over the hub copy: a few tasks for today and what comes next, and pages for the week, a day, all tasks
// with one search and one filter, this week and later. All of today is Home's page. It has a selection with the bulk
// bar, the editor sheet, a row menu, drag to another day in the week, Undo in the note, and keys
// (j/k or Up/Down, Enter opens, d done, x selects, s snooze, Delete, n add, / search, w week, Escape; in the week also
// Left/Right, with alt to move the task). An opened sheet takes the keys: d, s and Delete act on its task.
pub(crate) mod actions;
pub(crate) mod capture;
pub(crate) mod pages;
pub(crate) mod parts;
pub(crate) mod repeat;
pub(crate) mod rules;
pub(crate) mod search;
mod sheet;
#[cfg(test)]
mod tests;
mod view;
mod week;
pub(crate) mod when;

use std::collections::HashSet;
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
use super::rows::{deleted, key, live};
use super::search::recent::Recents;
use super::setup::ShowSettings;
use super::undo::Note;
use crate::held::Field;
use crate::shell::history::Spot;
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::time::{local, now_ms};
use actions::{Bulk, Deed};
use capture::{Capture, parse_capture};
use pages::{Lead, Page as Shows, Part, Show, View};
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

// A task on its way to another day.
pub struct TaskDrag(pub Row);

// Asks the shell for All of today, a page of Home.
pub struct AllOfToday;

// The hub's stamp, the page, how often its last line was pressed for more, and the query.
type Shown = ((u64, i64), View, usize, Option<String>);

pub struct Tasks {
    hub: Entity<Hub>,
    recent: Entity<Recents>,
    pub focus: FocusHandle,
    view: View,
    // How often the last line of the page was pressed for more rows.
    more: usize,
    search: Entity<InputState>,
    add: Field<InputState>,
    adding: bool,
    picked: Option<HashSet<String>>,
    cursor: Option<String>,
    sheet: Option<Entity<Sheet>>,
    note: Note,
    list: LongList,
    // What the page computes from all rows, by the hub's stamp and the choices that change it.
    shown: Memo<Shown, Shows>,
    // The width the page has in the window, set by the shell.
    pub room: Pixels,
    sheet_sub: Option<Subscription>,
    _subs: Vec<Subscription>,
    _tick: Entity<Every>,
}

pub fn pickable(r: &Row) -> bool {
    matches!(text(r, "status"), "open" | "suggested")
}

impl EventEmitter<AllOfToday> for Tasks {}
impl EventEmitter<ShowSettings> for Tasks {}

// The page as Back and Forward keep it.
fn view_name(view: View) -> String {
    match view {
        View::First | View::Today => "first".into(),
        View::Week => "week".into(),
        View::Day(at) => format!("day:{at}"),
        View::All(show) => format!("all:{}", show.label()),
        View::ThisWeek => "this week".into(),
        View::Later => "later".into(),
    }
}

fn view_of(name: &str) -> View {
    let show = |label: &str| Show::ALL.into_iter().find(|s| s.label() == label);
    match name.split_once(':') {
        Some(("day", at)) => at.parse().map_or(View::First, View::Day),
        Some(("all", label)) => View::All(show(label).unwrap_or(Show::Open)),
        _ => match name {
            "week" => View::Week,
            "this week" => View::ThisWeek,
            "later" => View::Later,
            _ => View::First,
        },
    }
}

impl Tasks {
    pub fn new(hub: Entity<Hub>, recent: Entity<Recents>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Find a task"));
        let add = cx.new(|cx| InputState::new(window, cx).placeholder("New task, like: call Ann friday 10 #home"));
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
            view: View::First,
            more: 0,
            search,
            add: Field::new(add),
            adding: false,
            picked: None,
            cursor: None,
            sheet: None,
            note: Note::default(),
            list: LongList::default(),
            shown: Memo::default(),
            room: px(0.),
            sheet_sub: None,
            _subs: subs,
            _tick: tick,
        }
    }

    // What is typed in the search of All tasks; None on every other page.
    fn query(&self, cx: &App) -> Option<String> {
        matches!(self.view, View::All(_)).then(|| self.search.read(cx).value().to_string())
    }

    fn searching(&self, cx: &App) -> bool {
        self.query(cx).is_some_and(|q| !q.trim().is_empty())
    }

    // What the page shows now, in screen order.
    fn shows(&self, cx: &App) -> Rc<Shows> {
        let hub = self.hub.read(cx);
        let query = self.query(cx).filter(|q| !q.trim().is_empty());
        self.shown.get((hub.stamp(), self.view, self.more, query.clone()), || {
            let (items, now) = (hub.rows("items"), now_ms());
            match (self.view, query) {
                (View::All(show), Some(q)) => pages::found(items, show, &q, now),
                (view, _) => pages::page(items, view, self.more, now),
            }
        })
    }

    fn keys(&self, cx: &App) -> Vec<String> {
        self.shows(cx)
            .parts
            .iter()
            .flat_map(|p| p.rows.iter().map(key))
            .collect()
    }

    fn find(&self, k: &str, cx: &App) -> Option<Row> {
        self.hub.read(cx).rows("items").iter().find(|r| key(r) == k).cloned()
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

    fn drop_on_day(&mut self, row: &Row, day: i64, label: &str, cx: &mut Context<Self>) {
        if let Some(deed) = actions::drop_on_day(row, day, label) {
            self.run(deed, cx);
        }
        cx.notify();
    }

    // Shows a page of Tasks; All of today opens on Home.
    pub fn show(&mut self, view: View, window: &mut Window, cx: &mut Context<Self>) {
        if view == View::Today {
            return cx.emit(AllOfToday);
        }
        self.leave_sheet(cx);
        self.picked = None;
        if !matches!(view, View::All(_)) {
            self.search.update(cx, |i, cx| i.set_value("", window, cx));
        }
        if self.adding {
            self.add.escape(window, cx);
            self.adding = false;
        }
        // The week opens at the card the list was on.
        if view != View::Week {
            self.cursor = None;
        }
        self.view = view;
        self.more = 0;
        self.list.top();
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Tasks was asked for while one of its pages is open.
    pub fn to_top(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.show(View::First, window, cx);
    }

    fn filter(&mut self, show: Show, cx: &mut Context<Self>) {
        self.view = View::All(show);
        self.more = 0;
        self.cursor = None;
        self.picked = None;
        self.list.top();
        cx.notify();
    }

    fn follow(&mut self, lead: Lead, window: &mut Window, cx: &mut Context<Self>) {
        match lead {
            Lead::To(view) => self.show(view, window, cx),
            Lead::More => {
                self.more += 1;
                cx.notify();
            }
        }
    }

    // The page this one was opened from.
    fn out(&self) -> Option<View> {
        match self.view {
            View::First | View::Today => None,
            View::Week | View::All(_) => Some(View::First),
            View::Day(_) => Some(View::Week),
            View::ThisWeek | View::Later => Some(View::All(Show::Open)),
        }
    }

    fn leave_sheet(&mut self, cx: &mut Context<Self>) {
        if let Some(old) = self.sheet.take() {
            old.update(cx, |s, cx| s.save(cx));
        }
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
        self.leave_sheet(cx);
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
        if self.columns_shown() {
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
        if self.columns_shown() {
            return self.week_step(0, 1, cx);
        }
        self.step(1, cx);
    }

    fn prev_row(&mut self, _: &PrevRow, _: &mut Window, cx: &mut Context<Self>) {
        if self.columns_shown() {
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
        if let Some(r) = self.cursor_row(cx) {
            self.open(&r, window, cx);
        }
    }

    // Without a row under the cursor it goes to the first one.
    fn pick_key(&mut self, _: &PickRow, _: &mut Window, cx: &mut Context<Self>) {
        match self.cursor_row(cx) {
            Some(r) => self.pick(&r, cx),
            None if self.columns_shown() => self.week_step(0, 1, cx),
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
        let stays = self.searching(cx);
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
        let mut new = (self.adding && !typed.is_empty()).then(|| parse_capture(&typed, &local(now_ms())))?;
        // On the page of a day it is for that day.
        if let View::Day(day) = self.view {
            new.at = new.at.or(Some(day));
        }
        Some(new)
    }

    fn capture(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(new) = self.typed(cx) else { return };
        self.add.clear(window, cx);
        self.run(actions::add(new, self.profile(), now_ms()), cx);
    }

    // The profile a new task gets.
    fn profile(&self) -> &'static str {
        let View::All(show) = self.view else { return "work" };
        show.profile().unwrap_or("work")
    }

    // What the command menu's typed line adds.
    pub fn new_task(&self, typed: &str) -> Deed {
        let now = now_ms();
        actions::add(parse_capture(typed, &local(now)), self.profile(), now)
    }

    // The add field from another page, which an open task or a selection would hide.
    pub fn open_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.picked = None;
        self.leave_sheet(cx);
        self.start_add(window, cx);
    }

    pub fn start_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !matches!(self.view, View::All(_)) {
            self.show(View::All(Show::Open), window, cx);
        }
        // The first Down goes to the first hit.
        self.cursor = None;
        self.list.top();
        self.search.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn search_key(&mut self, _: &SearchTasks, window: &mut Window, cx: &mut Context<Self>) {
        self.start_search(window, cx);
    }

    fn week_key(&mut self, _: &ToggleWeek, window: &mut Window, cx: &mut Context<Self>) {
        let to = if self.view == View::Week {
            View::First
        } else {
            View::Week
        };
        self.show(to, window, cx);
        self.week_opened(cx);
    }

    // Escape steps back: the sheet that has the keys, the add field, the sheet, the selection, what is typed in the
    // search, then the page.
    pub fn cancel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.adding && !self.in_sheet(window, cx) {
            self.add.escape(window, cx);
            self.adding = false;
        } else if let Some(s) = self.sheet.take() {
            s.update(cx, |s, cx| s.escape(window, cx));
            self.keep_card();
        } else if self.picked.is_some() {
            self.picked = None;
        } else if self.searching(cx) {
            self.search.update(cx, |i, cx| i.set_value("", window, cx));
        } else if let Some(out) = self.out() {
            self.show(out, window, cx);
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
        let rows: Vec<Row> = live(self.hub.read(cx).rows("items"))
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

    // What shows, for Back and Forward.
    pub fn place(&self, cx: &App) -> Spot {
        let view = view_name(self.view);
        match &self.sheet {
            Some(s) => Spot::new(&[&view, &s.read(cx).key], self.list.at()),
            None => Spot::new(&[&view], self.list.at()),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let parts = spot.parts();
        let view = parts.first().map_or(View::First, |name| view_of(name));
        let row = parts.get(1).map(|k| self.find(k, cx).filter(|r| !deleted(r)));
        if row == Some(None) {
            return false;
        }
        if view != self.view {
            self.show(view, window, cx);
        }
        match row.flatten() {
            Some(row) if self.sheet.as_ref().is_none_or(|s| s.read(cx).key != key(&row)) => {
                self.picked = None;
                self.open(&row, window, cx);
            }
            None if self.sheet.is_some() => {
                self.leave_sheet(cx);
                self.keep_card();
                self.focus.focus(window, cx);
            }
            _ => {}
        }
        self.list.put(spot.top);
        cx.notify();
        true
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let shows = self.shows(cx);
        let leads = |p: &Part| p.leads.as_ref().map(|l| l.0.clone());
        let parts = shows.parts.iter();
        let parts: Vec<Value> = parts
            .map(|p| json!({ "label": p.label, "rows": p.rows.len(), "leads": leads(p) }))
            .collect();
        json!({
            "view": view_name(self.view),
            "columns": self.columns_shown(),
            "query": self.query(cx),
            "says": shows.note,
            "parts": parts,
            "folds": shows.folds.iter().map(|f| f.0).collect::<Vec<_>>(),
            "cursor": self.cursor,
            "picked": self.picked.as_ref().map(HashSet::len),
            "sheet": self.sheet.as_ref().map(|s| s.read(cx).bridge_state(cx)),
            "adding": self.adding,
            "typed": self.add.text(cx),
            "note": self.note.text,
            "undo": self.note.can_undo(),
        })
    }
}
