// The Tasks page over the hub copy: a few tasks for today and what comes next, and pages for the week, a day, all tasks
// with one search and one filter, this week and later. All of today is Home's page. It has a selection with the bulk
// bar, a page for one task, a row menu, drag to another day in the week, Undo in the note, and keys
// (j/k or Up/Down, Enter opens, d done, x selects, s moves, Delete, n add, / search, w week, Escape; in the week also
// Left/Right, with alt to move the task). An opened task takes the keys: d, s and Delete act on it.
pub(crate) mod actions;
mod answer;
mod ask;
pub(crate) mod capture;
mod choices;
mod date;
mod from;
mod moves;
pub(crate) mod old;
pub(crate) mod pages;
pub(crate) mod parts;
pub(crate) mod repeat;
pub(crate) mod rules;
pub(crate) mod search;
mod shift;
mod task;
mod task_view;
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
use super::home::{OpenMeeting, sentence};
use super::long::LongList;
use super::memo::Memo;
use super::memory::OpenSession;
use super::rows::{deleted, key, live};
use super::search::recent::Recents;
use super::setup::ShowSettings;
use super::undo::Note;
use super::wiki::AskChat;
use crate::held::Field;
use crate::shell::history::Spot;
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::theme::rest::Rest;
use crate::time::{local, now_ms};
use actions::{Bulk, Deed};
use answer::{Answers, Went};
use ask::Told;
use capture::{Capture, parse_capture};
use choices::Choices;
use date::DateDialog;
use old::Asks;
use pages::{Lead, Page as Shows, Part, Show, View};
use task::TaskPage;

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
        MoveTask,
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
const TASK: &str = "TaskPage";
const TASK_ONLY: &str = "TaskPage && !Input";

pub(super) fn bindings() -> Vec<KeyBinding> {
    let list = [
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
        KeyBinding::new("s", MoveTask, Some(LIST_ONLY)),
        KeyBinding::new("backspace", Remove, Some(LIST_ONLY)),
        KeyBinding::new("delete", Remove, Some(LIST_ONLY)),
        KeyBinding::new("n", AddTask, Some(LIST_ONLY)),
        KeyBinding::new("/", SearchTasks, Some(LIST_ONLY)),
        KeyBinding::new("cmd-f", SearchTasks, Some(LIST_ONLY)),
        KeyBinding::new("w", ToggleWeek, Some(LIST_ONLY)),
        KeyBinding::new("escape", Cancel, Some(CONTEXT)),
        KeyBinding::new("d", ToggleDone, Some(TASK_ONLY)),
        KeyBinding::new("s", MoveTask, Some(TASK_ONLY)),
        KeyBinding::new("backspace", Remove, Some(TASK_ONLY)),
        KeyBinding::new("delete", Remove, Some(TASK_ONLY)),
        KeyBinding::new("enter", EditTitle, Some(TASK_ONLY)),
        KeyBinding::new("tab", NextField, Some(TASK_ONLY)),
        KeyBinding::new("shift-tab", PrevField, Some(TASK_ONLY)),
        KeyBinding::new("escape", Cancel, Some(TASK_ONLY)),
    ];
    list.into_iter()
        .chain(choices::bindings())
        .chain(date::bindings())
        .collect()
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
    task: Option<Entity<TaskPage>>,
    answers: Entity<Answers>,
    // The note says that an answer goes out, and its Undo stops it.
    sending: bool,
    // The choices or the calendar over the page.
    choosing: Option<(Entity<Choices>, Subscription)>,
    dating: Option<(Entity<DateDialog>, Subscription)>,
    note: Note,
    told: Told,
    rest: Rest,
    list: LongList,
    // What the page computes from all rows, by the hub's stamp and the choices that change it.
    shown: Memo<Shown, Shows>,
    // The width the page has in the window, set by the shell.
    pub room: Pixels,
    task_sub: Option<Subscription>,
    _subs: Vec<Subscription>,
    _tick: Entity<Every>,
}

pub fn pickable(r: &Row) -> bool {
    matches!(text(r, "status"), "open" | "suggested")
}

impl EventEmitter<AllOfToday> for Tasks {}
impl EventEmitter<ShowSettings> for Tasks {}
impl EventEmitter<OpenMeeting> for Tasks {}
impl EventEmitter<OpenSession> for Tasks {}
impl EventEmitter<AskChat> for Tasks {}

// The page as Back and Forward keep it.
fn view_name(view: View) -> String {
    match view {
        View::First | View::Today => "first".into(),
        View::Week => "week".into(),
        View::Day(at) => format!("day:{at}"),
        View::All(show) => format!("all:{}", show.label()),
        View::ThisWeek => "this week".into(),
        View::Later => "later".into(),
        View::Old(None) => "old".into(),
        View::Old(Some(month)) => format!("old:{month}"),
    }
}

fn view_of(name: &str) -> View {
    let show = |label: &str| Show::ALL.into_iter().find(|s| s.label() == label);
    match name.split_once(':') {
        Some(("day", at)) => at.parse().map_or(View::First, View::Day),
        Some(("all", label)) => View::All(show(label).unwrap_or(Show::Open)),
        Some(("old", month)) => View::Old(month.parse().ok()),
        _ => match name {
            "old" => View::Old(None),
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
        let answers = cx.new(|_| Answers::new(hub.clone()));
        let subs = vec![
            cx.observe_in(&hub, window, |t, _, window, cx| {
                t.follow_task(window, cx);
                cx.notify();
            }),
            cx.subscribe(&answers, |t, _, went: &Went, cx| {
                match went {
                    // Nothing is left to undo, so its line goes.
                    Went::Out if t.sending => t.note.clear(),
                    Went::Out => {}
                    Went::Failed(why) => t.note.say(format!("{} It is still here.", sentence(why)), Vec::new()),
                }
                t.sending = false;
                cx.notify();
            }),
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
            task: None,
            answers,
            sending: false,
            choosing: None,
            dating: None,
            note: Note::default(),
            told: Told::default(),
            rest: Rest::default(),
            list: LongList::default(),
            shown: Memo::default(),
            room: px(0.),
            task_sub: None,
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
        self.sending = false;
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
        self.leave_task(cx);
        // The months of those that wait are one selection.
        if !(self.is_old() && matches!(view, View::Old(_))) {
            self.picked = None;
            self.told = Told::default();
        }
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
            View::Old(month) => Some(month.map_or(View::First, |_| View::Old(None))),
        }
    }

    fn leave_task(&mut self, cx: &mut Context<Self>) {
        if let Some(old) = self.task.take() {
            old.update(cx, |s, cx| s.save(cx));
        }
    }

    // What hears the keys: what is chosen over the page, the open task, else the list.
    pub fn takes_keys(&self, cx: &App) -> FocusHandle {
        if let Some((d, _)) = &self.dating {
            return d.read(cx).focus.clone();
        }
        if let Some((c, _)) = &self.choosing {
            return c.read(cx).focus.clone();
        }
        self.task.as_ref().map_or(&self.focus, |t| &t.read(cx).focus).clone()
    }

    pub fn open(&mut self, row: &Row, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() || self.is_old() {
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
        self.leave_task(cx);
        let over = self.path().into_iter().chain([(self.title(), self.view)]).collect();
        let of = (self.hub.clone(), self.answers.clone());
        let page = cx.new(|cx| TaskPage::new(of, row, over, window, cx));
        self.task_sub = Some(cx.subscribe_in(&page, window, Self::task_event));
        self.task = Some(page);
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
        if let Some(s) = &self.task {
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

    fn done_key(&mut self, _: &ToggleDone, _: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() {
            self.bulk(Bulk::Done, cx);
            return;
        }
        // The page stays, so a second press opens its task again.
        if let Some(page) = self.task.clone() {
            self.cursor = Some(page.read(cx).key.clone());
            if let Some(r) = page.update(cx, |s, cx| s.saved(cx)) {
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

    fn remove_key(&mut self, _: &Remove, _: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() {
            self.bulk(Bulk::Delete, cx);
            return;
        }
        if let Some(page) = &self.task {
            return page.update(cx, |s, cx| s.remove(cx));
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
        self.leave_task(cx);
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

    // Escape steps back: the open task, the add field, the selection, what is typed in the search, then the page.
    pub fn cancel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(page) = self.task.clone() {
            if page.update(cx, |p, cx| p.step_back(cx)) {
                return;
            }
            page.update(cx, |p, cx| p.escape(window, cx));
            self.task = None;
            self.keep_card();
        } else if self.adding {
            self.add.escape(window, cx);
            self.adding = false;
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

    // The tasks of the selection that are still open.
    fn picked_rows(&self, cx: &App) -> Vec<Row> {
        let Some(picked) = &self.picked else { return Vec::new() };
        live(self.hub.read(cx).rows("items"))
            .filter(|r| pickable(r) && picked.contains(&key(r)))
            .cloned()
            .collect()
    }

    pub fn bulk(&mut self, kind: Bulk, cx: &mut Context<Self>) {
        let rows = self.picked_rows(cx);
        self.picked = None;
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
        match &self.task {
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
            Some(row) if self.task.as_ref().is_none_or(|s| s.read(cx).key != key(&row)) => {
                self.picked = None;
                self.open(&row, window, cx);
            }
            None if self.task.is_some() => {
                self.leave_task(cx);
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
            "asks": shows.asks.as_ref().map(|a| match a {
                Asks::One(row) => key(row),
                Asks::Many { n, .. } => n.to_string(),
            }),
            "folds": shows.folds.iter().map(|f| &f.0).collect::<Vec<_>>(),
            "cursor": self.cursor,
            "picked": self.picked.as_ref().map(HashSet::len),
            "task": self.task.as_ref().map(|s| s.read(cx).bridge_state(cx)),
            "choices": self.choosing.as_ref().map(|c| c.0.read(cx).labels()),
            "date": self.dating.is_some(),
            "adding": self.adding,
            "typed": self.add.text(cx),
            "note": self.note.text,
            "undo": self.note.can_undo(),
        })
    }
}
