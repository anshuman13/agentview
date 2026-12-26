// The planning board over the hub copy's card items: four columns, the project filter kept on this Mac, a page for one
// task or a new one, a drag or Alt with an arrow to move a card, and arrow keys to move the cursor. The Projects page is the
// same tasks by project (`projects.rs`).
mod body;
pub(crate) mod figure;
mod larger;
mod link;
mod nav;
pub(crate) mod pictures;
mod projects;
mod projects_view;
mod refine;
pub mod rules;
pub mod sketch;
mod subtasks;
mod task;
mod task_view;
#[cfg(test)]
mod tests;
mod view;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, new_capture, text};
use serde_json::{Value, json};

use super::Hub;
use super::long::LongList;
use super::memo::Memo;
use super::memory::OpenSession;
use super::rows::deleted;
use super::undo::{Change, Note};
use crate::page_text::PageText;
use crate::shell::history::{Spot, Top};
use crate::store::{Changed, SketchDrawn, Store};
use crate::theme::tokens;
use crate::time::now_ms;
pub use nav::Nav;
use pictures::Pictures;
pub use projects::BuildProject;
use projects::Projects;
use refine::Pinned;
use rules::{
    CARD, COLUMNS, Card, FIRST_COLUMN, Grid, PROJECT, Progress, Project, drop_order, read_view, to_card, view_cards,
    view_json,
};
use task::{Seen, TaskEvent, TaskPage};

actions!(
    board,
    [Up, Down, Left, Right, MoveUp, MoveDown, MoveLeft, MoveRight, Open, Back]
);

const CONTEXT: &str = "Board";
// The fields of a task are inside the board, so every key but Escape is left to them.
const CARDS_ONLY: &str = "Board && !Input";
const FILE: &str = "gpui-board.json";

const COLUMN_W: Pixels = px(276.);
const COLUMN_GAP: Pixels = tokens::SPACE_8;
// A card with a title of one line and a project, with the gap under it.
const CARD_H: Pixels = px(84.);

// A card on its way to another place.
pub struct CardDrag {
    id: String,
    title: String,
}

// How far the columns are scrolled sideways once column `i` is in view, from `x` in a page `view` wide.
fn column_x(i: usize, x: Pixels, view: Pixels) -> Pixels {
    let left = tokens::SPACE_16 + (COLUMN_W + COLUMN_GAP) * i as f32;
    let right = left + COLUMN_W;
    if left - tokens::SPACE_16 < -x {
        tokens::SPACE_16 - left
    } else if right + tokens::SPACE_16 > view - x {
        view - right - tokens::SPACE_16
    } else {
        x
    }
}

fn bindings() -> Vec<KeyBinding> {
    vec![
        KeyBinding::new("up", Up, Some(CARDS_ONLY)),
        KeyBinding::new("down", Down, Some(CARDS_ONLY)),
        KeyBinding::new("left", Left, Some(CARDS_ONLY)),
        KeyBinding::new("right", Right, Some(CARDS_ONLY)),
        KeyBinding::new("alt-up", MoveUp, Some(CARDS_ONLY)),
        KeyBinding::new("alt-down", MoveDown, Some(CARDS_ONLY)),
        KeyBinding::new("alt-left", MoveLeft, Some(CARDS_ONLY)),
        KeyBinding::new("alt-right", MoveRight, Some(CARDS_ONLY)),
        KeyBinding::new("enter", Open, Some(CARDS_ONLY)),
        KeyBinding::new("escape", Back, Some(CONTEXT)),
    ]
}

pub fn init(cx: &mut App) {
    cx.bind_keys(bindings());
}

// What the board shows, computed once per change of the rows.
pub struct Shown {
    // The project the board is filtered by, or the open one on Projects, and all of them by name.
    pub project: Option<String>,
    pub projects: Vec<String>,
    // The table of projects, in its order.
    list: Vec<Project>,
    pub cards: Vec<Card>,
    pub columns: Vec<(&'static str, Vec<Card>)>,
    // The subtasks of each task that has any.
    subtasks: HashMap<String, Vec<Card>>,
}

impl Shown {
    fn card(&self, id: &str) -> Option<&Card> {
        self.cards.iter().find(|c| c.id == id)
    }

    fn subtasks_of(&self, id: &str) -> &[Card] {
        self.subtasks.get(id).map_or(&[], Vec::as_slice)
    }

    // How far a task is by its subtasks.
    fn under(&self, id: &str) -> Progress {
        Progress::of(self.subtasks_of(id))
    }

    // The task itself, or the one it is under.
    fn top_of<'a>(&'a self, id: &'a str) -> &'a str {
        self.card(id).and_then(|c| c.parent.as_deref()).unwrap_or(id)
    }
}

// The task whose page is open.
struct OpenTask {
    page: Entity<TaskPage>,
    _subs: [Subscription; 2],
}

pub struct Board {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    // The card the keys act on, by id.
    cursor: Option<String>,
    task: Option<OpenTask>,
    // Pages that were left while an image or a change was on its way. The same page shows when its task opens again.
    waiting: Vec<OpenTask>,
    // Kept for the next task.
    pictures: Entity<Pictures>,
    // The notes that were not sent, by task.
    pinned: HashMap<String, Pinned>,
    // A task just made of which a sketch is drawn as soon as it is read, and what that shows.
    draws: Option<(String, String)>,
    // The page shows and nothing lies over it.
    clear: bool,
    // The columns side by side, and the cards of each.
    scroll: ScrollHandle,
    lists: [LongList; COLUMNS.len()],
    // Where a dragged card would land: the column and the place among its shown cards.
    over: Option<(&'static str, usize)>,
    // The hub's count of reads when the keys moved a card: it is in its new place after the next one.
    moved: Option<u64>,
    // The remembered project and where it is kept.
    saved: Option<String>,
    file: PathBuf,
    projects: Projects,
    shown: Memo<(u64, bool, Option<String>), Shown>,
    note: Note,
    // The list of tasks in the side column, and its unfolded column.
    nav: UniformListScrollHandle,
    unfolded: Option<&'static str>,
    // The page's width, set by the window.
    pub room: Pixels,
    _subs: [Subscription; 3],
}

impl EventEmitter<OpenSession> for Board {}

impl Board {
    pub fn new(
        hub: Entity<Hub>,
        store: &Entity<Store>,
        dir: &Path,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let rows = cx.observe_in(&hub, window, |b, _, window, cx| {
            b.follow_project(window, cx);
            b.follow_task(window, cx);
            b.draw_made(window, cx);
            if b.moved.is_some_and(|rev| rev != b.hub.read(cx).rev) {
                b.moved = None;
                b.show_cursor(cx);
            }
            cx.notify();
        });
        let drawn = cx.subscribe(store, |b, _, ev: &SketchDrawn, cx| {
            if let Some(open) = &b.task {
                let key = (ev.slug.clone(), ev.screen.clone());
                open.page.update(cx, |p, cx| p.heard(&ev.card, key, cx));
            }
        });
        // What the server said while the link was down is lost.
        let linked = cx.subscribe(store, |b, store, changed: &Changed, cx| {
            if let Some(open) = b.task.as_ref().filter(|_| changed.link && store.read(cx).linked) {
                open.page.update(cx, |p, cx| p.refresh(cx));
            }
        });
        let file = dir.join(FILE);
        Self {
            hub,
            focus: cx.focus_handle(),
            cursor: None,
            task: None,
            waiting: Vec::new(),
            pictures: cx.new(|_| Pictures::default()),
            pinned: HashMap::new(),
            draws: None,
            clear: false,
            scroll: ScrollHandle::new(),
            lists: COLUMNS.map(|_| LongList::with_bar(CARD_H)),
            over: None,
            moved: None,
            saved: read_view(std::fs::read_to_string(&file).ok().as_deref()),
            file,
            projects: Projects::new(window, cx),
            shown: Memo::default(),
            note: Note::default(),
            nav: UniformListScrollHandle::new(),
            unfolded: None,
            room: px(0.),
            _subs: [rows, drawn, linked],
        }
    }

    pub fn shown(&self, cx: &App) -> Rc<Shown> {
        let on = self.projects.on;
        let picked = if on { &self.projects.open } else { &self.saved };
        self.shown.get((self.hub.read(cx).rev, on, picked.clone()), || {
            let cards = self.cards(cx);
            let rows: Vec<Row> = self.live(PROJECT, cx).cloned().collect();
            let projects = rules::projects(&cards, &rows);
            let project = if on {
                picked.clone()
            } else {
                rules::shown_project(&projects, picked.clone())
            };
            let mut subtasks: HashMap<String, Vec<Card>> = HashMap::new();
            for card in &cards {
                if let Some(parent) = &card.parent {
                    subtasks.entry(parent.clone()).or_default().push(card.clone());
                }
            }
            subtasks.values_mut().for_each(|cards| rules::sort_cards(cards));
            Shown {
                list: rules::project_list(&rows, &cards),
                projects,
                columns: view_cards(&cards, project.as_deref()),
                project,
                cards,
                subtasks,
            }
        })
    }

    // The rows of a kind that are not deleted.
    fn live<'a>(&self, status: &'static str, cx: &'a App) -> impl Iterator<Item = &'a Row> + use<'a> {
        let rows = self.hub.read(cx).rows("items").iter();
        rows.filter(move |r| text(r, "status") == status && !deleted(r))
    }

    fn cards(&self, cx: &App) -> Vec<Card> {
        rules::link_parents(self.live(CARD, cx).filter_map(to_card).collect())
    }

    fn filter_by(&mut self, project: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        if self.projects.on {
            if let Some(name) = project {
                self.set_project(name, window, cx);
            }
            return;
        }
        if let Err(e) = std::fs::write(&self.file, view_json(project.as_deref()).to_string()) {
            log::warn!("{} not saved: {e}", self.file.display());
        }
        self.saved = project;
        self.lists.iter().for_each(LongList::top);
        cx.notify();
    }

    // Brings the card the keys act on into view, sideways and in its column.
    fn show_cursor(&self, cx: &App) {
        if self.projects.on {
            return self.projects.ask();
        }
        let shown = self.shown(cx);
        let at = self.cursor.as_deref().and_then(|id| Grid::new(&shown.columns).find(id));
        if let Some((column, _)) = at {
            self.lists[column].ask();
            self.show_column(column);
        }
    }

    fn show_column(&self, i: usize) {
        let (at, view) = (self.scroll.offset(), self.scroll.bounds().size.width);
        // Not drawn yet: the page starts at its first column.
        if view > px(0.) {
            self.scroll.set_offset(point(column_x(i, at.x, view), at.y));
        }
    }

    // Edits a card and says so, with an Undo.
    fn run(&mut self, card: &Card, patch: Value, text: String, cx: &mut Context<Self>) {
        let changes = vec![Change::new("items", &card.row, patch)];
        self.hub.update(cx, |h, cx| h.apply(&changes, cx));
        self.note.say(text, changes);
        cx.notify();
    }

    // Moves a card to `index` among the other shown cards of column `to`, and says so with an Undo.
    pub fn move_card(&mut self, card: &Card, to: &'static str, index: usize, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let column = shown.columns.iter().filter(|(col, _)| *col == to);
        let others: Vec<Card> = column
            .flat_map(|(_, cards)| cards)
            .filter(|c| c.id != card.id)
            .cloned()
            .collect();
        let order = drop_order(&others, index);
        let moved = to != card.column;
        if !moved && Some(order) == card.board_order {
            return;
        }
        let text = if moved {
            rules::moved_text(to)
        } else {
            format!("Moved within {}", rules::column_label(to))
        };
        self.run(card, json!({ "board": to, "board_order": order }), text, cx);
    }

    fn drop_card(&mut self, drag: &CardDrag, cx: &mut Context<Self>) {
        let Some((to, at)) = self.over.take() else { return };
        cx.notify();
        let shown = self.shown(cx);
        let Some(card) = shown.cards.iter().find(|c| c.id == drag.id) else {
            return;
        };
        let column = shown.columns.iter().filter(|(col, _)| *col == to);
        let from = column.flat_map(|(_, cards)| cards).position(|c| c.id == card.id);
        // The places are counted with the card itself still in its old one.
        let index = at - usize::from(from.is_some_and(|i| i < at));
        if from != Some(index) {
            self.move_card(card, to, index, cx);
        }
    }

    // Puts a task at the end of another column. A subtask keeps its place under its task.
    fn move_to(&mut self, card: &Card, to: &'static str, cx: &mut Context<Self>) {
        if to == card.column {
            return;
        }
        if card.parent.is_some() {
            self.run(card, json!({ "board": to }), rules::moved_text(to), cx);
        } else {
            self.move_card(card, to, usize::MAX, cx);
        }
    }

    pub fn remove(&mut self, card: &Card, cx: &mut Context<Self>) {
        self.run(card, json!({ "deleted": 1 }), "Task deleted".into(), cx);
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

    // What an open page knows of its task; none when the card is gone.
    fn seen(&self, id: &str, cx: &App) -> Option<Seen> {
        let shown = self.shown(cx);
        let card = shown.card(id)?.clone();
        let parent = card.parent.as_deref().and_then(|p| shown.card(p)).cloned();
        let place = if let Some(parent) = &parent {
            let all = shown.subtasks_of(&parent.id);
            all.iter().position(|c| c.id == id).map(|at| (at + 1, all.len()))
        } else {
            let place = Grid::new(&shown.columns).find(id);
            place.map(|(column, at)| (at + 1, shown.columns[column].1.len()))
        };
        Some(Seen {
            subtasks: shown.subtasks_of(id).to_vec(),
            on_projects: self.projects.on,
            from: self.projects.shown_name(),
            column: card.column,
            project: card.project.clone(),
            projects: shown.projects.clone(),
            parent,
            place,
            card: Some(card),
        })
    }

    fn show_task(&mut self, seen: Seen, window: &mut Window, cx: &mut Context<Self>) {
        self.leave_task(cx);
        self.over = None;
        cx.notify();
        let clear = self.clear;
        let id = seen.card.as_ref().map_or("", |c| c.id.as_str());
        if let Some(i) = self.waiting.iter().position(|open| open.page.read(cx).id() == id) {
            let open = self.waiting.remove(i);
            open.page.update(cx, |p, cx| {
                p.follow(seen, window, cx);
                p.refresh(cx);
                p.set_shown(clear, cx);
            });
            self.task = Some(open);
            return;
        }
        let (hub, pictures, focus) = (self.hub.clone(), self.pictures.clone(), self.focus.clone());
        let pinned = seen.card.as_ref().and_then(|c| self.pinned.remove(&c.id));
        let page = cx.new(|cx| TaskPage::new(hub, pictures, focus, seen, window, cx));
        page.update(cx, |p, cx| {
            p.set_pinned(pinned.unwrap_or_default());
            p.set_shown(clear, cx);
        });
        let subs = [
            cx.subscribe_in(&page, window, |b, _, ev: &TaskEvent, window, cx| b.told(ev, window, cx)),
            cx.observe(&page, |b, _, cx| {
                b.let_go(cx);
                cx.notify();
            }),
        ];
        self.task = Some(OpenTask { page, _subs: subs });
    }

    pub fn open(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(seen) = self.seen(id, cx) else { return };
        self.cursor = Some(id.to_string());
        self.follow_nav(id, cx);
        self.show_task(seen, window, cx);
        self.focus.focus(window, cx);
    }

    // The page of a new task, for column `col` and the project the board is filtered by.
    pub fn new_task(&mut self, col: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let seen = Seen {
            card: None,
            column: col,
            project: shown.project.clone(),
            projects: shown.projects.clone(),
            parent: None,
            subtasks: Vec::new(),
            on_projects: self.projects.on,
            from: self.projects.shown_name(),
            place: None,
        };
        self.unfolded = Some(col);
        self.show_task(seen, window, cx);
        if let Some(open) = &self.task {
            open.page.update(cx, |p, cx| p.focus_title(window, cx));
        }
    }

    pub fn has_task(&self) -> bool {
        self.task.is_some()
    }

    fn task_id(&self, cx: &App) -> Option<String> {
        self.task.as_ref().map(|open| open.page.read(cx).id().to_string())
    }

    // The rows changed under the open page. One that another device deleted closes.
    fn follow_task(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for open in std::mem::take(&mut self.waiting) {
            let id = open.page.read(cx).id().to_owned();
            // One that another device deleted has nothing to wait for.
            if let Some(seen) = self.seen(&id, cx) {
                open.page.update(cx, |p, cx| p.follow(seen, window, cx));
            } else if !id.is_empty() {
                continue;
            }
            self.waiting.push(open);
        }
        let Some(id) = self.task_id(cx).filter(|id| !id.is_empty()) else {
            return;
        };
        let Some(seen) = self.seen(&id, cx) else {
            return self.close_task(window, cx);
        };
        if let Some(open) = &self.task {
            open.page.update(cx, |p, cx| p.follow(seen, window, cx));
        }
    }

    fn told(&mut self, ev: &TaskEvent, window: &mut Window, cx: &mut Context<Self>) {
        let Some(page) = self.task.as_ref().map(|open| open.page.clone()) else {
            return;
        };
        let seen = page.read(cx).seen.clone();
        match (ev, seen.card) {
            (TaskEvent::Close, _) => self.close_task(window, cx),
            (TaskEvent::Root, _) => {
                self.close_task(window, cx);
                self.close_project(window, cx);
            }
            (TaskEvent::Open(id), _) => self.open(id, window, cx),
            (TaskEvent::Subtask(title), Some(card)) => self.add_subtask(&card, title, cx),
            (TaskEvent::Row(card, deed), _) => self.do_deed(card, *deed, cx),
            (TaskEvent::Create, _) => {
                self.create(&page, window, cx);
            }
            (TaskEvent::Draw(shows), _) => {
                self.draws = self.create(&page, window, cx).map(|id| (id, shows.clone()));
            }
            (TaskEvent::Chat(id), _) => cx.emit(OpenSession(id.clone())),
            (TaskEvent::Step(by), Some(card)) => {
                let shown = self.shown(cx);
                if let Some(parent) = &card.parent {
                    let all = shown.subtasks_of(parent);
                    let at = all.iter().position(|c| c.id == card.id);
                    let next = at.and_then(|at| all.get(at.checked_add_signed(*by as isize)?));
                    if let Some(next) = next {
                        self.open(&next.id, window, cx);
                    }
                } else if let Some(id) = Grid::new(&shown.columns).next(&card.id, 0, *by) {
                    self.open(id, window, cx);
                    self.show_cursor(cx);
                }
            }
            (TaskEvent::Column(to), Some(card)) => self.move_to(&card, to, cx),
            (TaskEvent::Project(to), Some(card)) => {
                let text = match to {
                    Some(p) => format!("Added to {p}"),
                    None => "Taken out of its project".to_string(),
                };
                self.run(&card, json!({ "group_name": to }), text, cx);
                // The way back goes with it.
                if self.projects.on
                    && let Some(name) = to
                {
                    self.set_project(name.clone(), window, cx);
                }
            }
            // A new task has no row yet.
            (TaskEvent::Column(to), None) => page.update(cx, |p, cx| {
                p.seen.column = *to;
                cx.notify();
            }),
            (TaskEvent::Project(to), None) => page.update(cx, |p, cx| {
                p.seen.project.clone_from(to);
                cx.notify();
            }),
            (TaskEvent::Step(_) | TaskEvent::Subtask(_), None) => {}
        }
    }

    // A new card goes on top of its column. Answers its id, none without a title.
    fn create(&mut self, page: &Entity<TaskPage>, window: &mut Window, cx: &mut Context<Self>) -> Option<String> {
        let (title, body) = page.read(cx).draft(cx)?;
        let (col, project) = (page.read(cx).seen.column, page.read(cx).seen.project.clone());
        let first = self
            .cards(cx)
            .iter()
            .filter(|c| c.column == col)
            .map(|c| c.board_order.unwrap_or(0.0) - 1.0)
            .fold(0.0, f64::min);
        let id = uuid::Uuid::new_v4().to_string();
        let row = new_capture(id.clone(), &title, CARD, "work", now_ms(), None, None);
        let mut patch = json!({ "board": col, "board_order": first, "group_name": project });
        if !body.is_empty() {
            patch["text"] = json!(body);
        }
        let patch = patch.as_object().cloned().unwrap_or_default();
        self.hub.update(cx, |h, cx| h.capture_with(row, patch, cx));
        page.update(cx, |p, cx| p.clear(window, cx));
        // It comes into view once it is read.
        self.cursor = Some(id.clone());
        self.moved = Some(self.hub.read(cx).rev);
        self.close_task(window, cx);
        Some(id)
    }

    // A subtask goes last under its task.
    fn add_subtask(&mut self, card: &Card, title: &str, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let under = shown.subtasks_of(&card.id);
        let row = new_capture(
            uuid::Uuid::new_v4().to_string(),
            title,
            CARD,
            "work",
            now_ms(),
            None,
            None,
        );
        let patch = json!({
            "board": FIRST_COLUMN,
            "board_order": drop_order(under, usize::MAX),
            "group_name": card.project,
            "parent": card.id,
        });
        let patch = patch.as_object().cloned().unwrap_or_default();
        self.hub.update(cx, |h, cx| h.capture_with(row, patch, cx));
    }

    // Opens the task that Draw one made, once its row is read, and has its sketch drawn.
    fn draw_made(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let made = self.draws.take_if(|(id, _)| {
            let rows = self.hub.read(cx).rows("items");
            rows.iter().any(|r| text(r, "id") == id.as_str())
        });
        let Some((id, shows)) = made else { return };
        self.open(&id, window, cx);
        if let Some(open) = &self.task {
            open.page.update(cx, |p, cx| p.draw(shows, window, cx));
        }
    }

    // Saves the open task's text and keeps that of a new one.
    pub fn save_typed(&mut self, cx: &mut Context<Self>) {
        if let Some(open) = &self.task {
            open.page.update(cx, |p, cx| p.save(cx));
        }
        self.save_project(cx);
    }

    fn leave_task(&mut self, cx: &mut Context<Self>) {
        if let Some(open) = self.task.take() {
            open.page.update(cx, |p, cx| p.leave(cx));
            self.waiting.push(open);
            self.let_go(cx);
        }
    }

    // Drops the left pages that wait for nothing any more, and keeps their notes that were not sent.
    fn let_go(&mut self, cx: &mut Context<Self>) {
        let done: Vec<OpenTask> = self
            .waiting
            .extract_if(.., |open| !open.page.read(cx).waits())
            .collect();
        for open in done {
            let (id, pinned) = open.page.update(cx, |p, _| (p.id().to_owned(), p.take_pinned()));
            if !pinned.is_empty() {
                self.pinned.insert(id, pinned);
            }
        }
    }

    pub fn close_task(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.leave_task(cx);
        self.focus.focus(window, cx);
        cx.notify();
    }

    // From the window: the Board shows and nothing lies over it, so a sketch in a web view may.
    pub fn set_shown(&mut self, clear: bool, cx: &mut Context<Self>) {
        self.clear = clear;
        if let Some(open) = &self.task {
            open.page.update(cx, |p, cx| p.set_shown(clear, cx));
        }
    }

    fn back(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(open) = &self.task {
            if !open.page.update(cx, |p, cx| p.escape(window, cx)) {
                // A subtask goes back to its task.
                let parent = open.page.read(cx).seen.parent.as_ref().map(|c| c.id.clone());
                match parent {
                    Some(parent) => self.open(&parent, window, cx),
                    None => self.close_task(window, cx),
                }
            }
        } else if self.projects.on && self.leave_project(window, cx) {
        } else if self.cursor.take().is_some() {
            cx.notify();
        }
    }

    fn step(&mut self, dx: i32, dy: i32, cx: &mut Context<Self>) {
        // With a task open, up and down go through the list beside it.
        if let Some(open) = &self.task {
            if dy != 0 {
                open.page.update(cx, |_, cx| cx.emit(TaskEvent::Step(dy)));
            }
            return;
        }
        if self.projects.on {
            return self.step_table(dy, cx);
        }
        let shown = self.shown(cx);
        let grid = Grid::new(&shown.columns);
        let next = match self.cursor.as_deref().filter(|id| grid.has(id)) {
            Some(id) => grid.next(id, dx, dy),
            None => grid.first(),
        };
        if let Some(id) = next {
            self.cursor = Some(id.to_string());
        }
        self.show_cursor(cx);
        cx.notify();
    }

    // Alt with an arrow: up and down within the column, left and right to the next column at the same place.
    fn shift(&mut self, dx: i32, dy: i32, cx: &mut Context<Self>) {
        if self.task.is_some() {
            return;
        }
        if self.projects.on {
            return self.shift_project(dy, cx);
        }
        let shown = self.shown(cx);
        let grid = Grid::new(&shown.columns);
        let Some(id) = self.cursor.as_deref() else { return };
        if let Some((card, to, index)) = grid.drop_at(id, dx, dy) {
            self.moved = Some(self.hub.read(cx).rev);
            self.move_card(card, to, index, cx);
        }
    }

    // What shows, for Back and Forward.
    pub fn place(&self, cx: &App) -> Spot {
        let mut item = match &self.projects.open {
            Some(name) if self.projects.on => vec!["project", name.as_str()],
            _ => Vec::new(),
        };
        let Some(open) = &self.task else {
            let top = if self.projects.on {
                self.projects.at()
            } else {
                Top::of(&self.scroll)
            };
            return Spot::new(&item, top);
        };
        let page = open.page.read(cx);
        if page.is_new() {
            item.push("new");
        } else {
            item.extend(["card", page.id()]);
        }
        if let Some((slug, screen)) = page.larger() {
            item.extend(["sketch", slug.as_str(), screen.as_str()]);
        }
        Spot::new(&item, Top::of(&page.scroll))
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let parts = spot.parts();
        let (task, larger) = match parts.as_slice() {
            [task @ .., "sketch", slug, screen] => (task, Some(((*slug).to_string(), (*screen).to_string()))),
            task => (task, None),
        };
        let (project, task) = match task {
            ["project", name, task @ ..] => (Some(*name), task),
            task => (None, task),
        };
        if self.projects.on && self.projects.open.as_deref() != project {
            let shown = self.shown(cx);
            match project {
                Some(name) if shown.list.iter().any(|p| p.name == name) => {
                    self.close_task(window, cx);
                    self.set_project(name.to_owned(), window, cx);
                }
                Some(_) => return false,
                None => {
                    self.close_task(window, cx);
                    self.close_project(window, cx);
                }
            }
        }
        let at = self.task_id(cx);
        match task {
            [] => {
                if at.is_some() {
                    self.close_task(window, cx);
                }
                if self.projects.on {
                    self.projects.put(spot.top);
                } else {
                    spot.top.put(&self.scroll);
                }
                cx.notify();
                return true;
            }
            ["new"] if at.as_deref() == Some("") => {}
            ["new"] => self.new_task(COLUMNS[0], window, cx),
            ["card", id] => {
                if at.as_deref() != Some(*id) {
                    self.open(id, window, cx);
                }
                if self.task_id(cx).as_deref() != Some(*id) {
                    return false;
                }
            }
            _ => return false,
        }
        if let Some(open) = &self.task {
            open.page.update(cx, |p, cx| {
                p.set_larger(larger, window, cx);
                spot.top.put(&p.scroll);
                cx.notify();
            });
        }
        true
    }

    // What a chat reads of it: the open card, else the cards or projects that show.
    pub fn page_text(&self, cx: &App) -> PageText {
        let shown = self.shown(cx);
        let page = PageText::new(if self.projects.on { "Projects" } else { "Board" });
        if let Some(open) = &self.task {
            let card = open.page.read(cx);
            return page.on(&card.title.text(cx)).also(&card.page_text(cx).text);
        }
        let project = shown.project.as_deref();
        let mut page = page.on(project.unwrap_or_default());
        if self.projects.on && project.is_none() {
            let list = shown.list.iter();
            return page.list(
                "Projects",
                list.map(|p| format!("{}: {} tasks, {}% done", p.name, p.progress.total, p.progress.percent())),
            );
        }
        page = page.fact("Shows the project", project.unwrap_or("All projects"));
        if let Some(on) = self.cursor.as_deref().and_then(|id| shown.card(id)) {
            page = page.fact("Selected card", format!("{} (id {})", on.title, on.id));
        }
        for (column, cards) in &shown.columns {
            page = page.list(column, cards.iter().map(|c| format!("{} (id {})", c.title, c.id)));
        }
        page
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let shown = self.shown(cx);
        json!({
            "project": shown.project,
            "columns": shown.columns.iter().map(|(c, cs)| json!({
                "column": c, "cards": cs.iter().map(|x| x.title.clone()).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
            "cursor": self.cursor,
            "projects": self.projects_state(&shown),
            "task": self.task.as_ref().map(|open| open.page.read(cx).bridge_state(cx)),
            "note": self.note.text,
        })
    }
}
