// The Memory page: the one memory that waits for an answer (`ask.rs`, `page.rs`), and behind it All memories, with a
// search and a filter over what every chat is told and the folders with rule or memory files, of which one opens in
// `folder.rs`. In the list ↑ and ↓ go through the rows. A and R decide on the suggestion that shows or has the cursor.
// The last edit can be undone.
pub mod ask;
mod folder;
pub mod groups;
pub mod marks;
mod page;
pub mod rules;
#[cfg(test)]
mod tests;
mod view;
mod write;

use std::rc::Rc;

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::Hub;
use super::home::Home;
use super::long::LongList;
use super::memo::Memo;
use super::rows::key;
use super::undo::Change;
use super::wiki::desk::{Desk, Word};
use super::wiki::rules::{next_claim, reject_changes, step_claim};
use crate::held::Field;
use crate::shell::history::{PageScroll, Spot, Top};
use crate::theme::rest::Rest;
use crate::theme::{Theme, kit};
use crate::time::now_ms;
use ask::{Ask, approved, ask};
use folder::{Done, FolderPage};
use groups::{Folder, Groups, memory_groups};
use write::Failed;

actions!(memory, [Back, NextRow, PrevRow, OpenRow, Approve, Reject]);

const CONTEXT: &str = "Memory";
const ROWS_ONLY: &str = "Memory && !Input";

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("escape", Back, Some(CONTEXT)),
        KeyBinding::new("down", NextRow, Some(CONTEXT)),
        KeyBinding::new("up", PrevRow, Some(CONTEXT)),
        KeyBinding::new("enter", OpenRow, Some(ROWS_ONLY)),
        KeyBinding::new("a", Approve, Some(ROWS_ONLY)),
        KeyBinding::new("r", Reject, Some(ROWS_ONLY)),
    ]);
    folder::init(cx);
}

// Opens the chat a memory came from, by its session id.
pub struct OpenSession(pub String);

#[derive(Default)]
struct Folders {
    list: Vec<Folder>,
    // Counts the reads, for what is computed from the list.
    rev: u64,
    loaded: bool,
    busy: bool,
    error: Option<String>,
}

// What the page shows.
#[derive(Debug, Clone, PartialEq)]
pub enum Place {
    // The one that waits.
    Ask,
    // Other words for it, by its key.
    Words(String),
    // One memory in place of two, by their keys.
    Again(String, String),
    New,
    All,
    Folder(String),
}

// What All memories shows.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Filter {
    #[default]
    All,
    Work,
    Personal,
    Waiting,
    Folders,
    Retired,
}

impl Filter {
    fn profile(self) -> Option<&'static str> {
        match self {
            Self::Work => Some("work"),
            Self::Personal => Some("personal"),
            _ => None,
        }
    }
}

type Shown = ((u64, i64), u64, Option<&'static str>, String);

pub struct Memory {
    hub: Entity<Hub>,
    // Knows the name of Mordin's Mac.
    home: Entity<Home>,
    pub focus: FocusHandle,
    pub search: Entity<InputState>,
    // The words of a new memory, or other words for one.
    words: Field<TextareaState>,
    // Why they were not saved.
    failed: Option<Failed>,
    // Retry saves them once the hub answers.
    retrying: bool,
    desk: Desk,
    // The suggestion that shows before the others: a link asked for it, or Undo brought it back.
    first: Option<String>,
    asked: Memo<((u64, i64), Option<String>), Ask>,
    // The row of the list the keys act on, by its key; a search or a link sets it too.
    cursor: Option<String>,
    // The suggestion decided on last, which Undo goes back to.
    decided: Option<String>,
    // The one after it came up just now.
    rest: Rest,
    filter: Filter,
    place: Place,
    scroll: PageScroll,
    list: LongList,
    // Where the list was scrolled to, its search and its cursor, when a folder opened from it.
    left: (Top, String, Option<String>),
    groups: Memo<Shown, Groups>,
    folders: Folders,
    folder: Entity<FolderPage>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<OpenSession> for Memory {}

impl Memory {
    pub fn new(hub: Entity<Hub>, home: Entity<Home>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search"));
        let words = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(4, 10)
                .placeholder("What should chats remember?")
        });
        let desk = Desk::new(hub.clone(), Word::Memory, "What should every chat know?", window, cx);
        let folder = cx.new(|cx| FolderPage::new(hub.clone(), window, cx));
        let subs = vec![
            cx.observe_in(&hub, window, |m, _, window, cx| {
                m.desk.follow(window, cx);
                m.follow_words(window, cx);
                m.save_again(window, cx);
                cx.notify();
            }),
            cx.subscribe(&search, |m, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    m.list.top();
                    cx.notify();
                }
            }),
            cx.subscribe_in(&words, window, |m, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { secondary: true, .. } => m.save_words(window, cx),
                InputEvent::Blur => m.words.stash(cx),
                InputEvent::Change => {
                    // The failure was about the words before.
                    m.failed = m.failed.take().filter(|f| *f == Failed::Away);
                    cx.notify();
                }
                _ => {}
            }),
            cx.subscribe_in(&desk.edit.input, window, |m, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => m.save_edit(window, cx),
                InputEvent::Blur => m.desk.edit.stash(cx),
                _ => {}
            }),
            cx.observe(&folder, |_, _, cx| cx.notify()),
            cx.subscribe_in(&folder, window, |m, _, done: &Done, window, cx| match done {
                Done::Left => m.back_to_all(window, cx),
                Done::Wrote => m.load(cx),
            }),
        ];
        Self {
            hub,
            home,
            focus: cx.focus_handle(),
            search,
            words: Field::new(words),
            failed: None,
            retrying: false,
            desk,
            first: None,
            asked: Memo::default(),
            cursor: None,
            decided: None,
            rest: Rest::default(),
            filter: Filter::All,
            place: Place::Ask,
            scroll: PageScroll::default(),
            list: LongList::default(),
            left: Default::default(),
            groups: Memo::default(),
            folders: Folders::default(),
            folder,
            _subs: subs,
        }
    }

    // Reads the folders with rule or memory files; what is shown stays until they are here.
    pub fn load(&mut self, cx: &mut Context<Self>) {
        if self.folders.busy {
            return;
        }
        self.folders.busy = true;
        let api = self.hub.read(cx).api();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.memory_folders() }).await;
            let _ = this.update(cx, |m, cx| {
                let f = &mut m.folders;
                f.busy = false;
                match got {
                    Ok(list) => {
                        f.error = None;
                        f.loaded = true;
                        if f.list != list {
                            f.list = list;
                            f.rev += 1;
                        }
                    }
                    Err(e) => f.error = Some(format!("Could not load the project folders: {e}")),
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    // The page takes the keys, or the folder open on it.
    pub fn show(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.load(cx);
        if self.words.key().is_empty() {
            self.fill_words(window, cx);
        }
        self.takes_keys(cx).focus(window, cx);
    }

    pub fn takes_keys(&self, cx: &App) -> FocusHandle {
        let folder = self.folder.read(cx);
        if folder.is_open() {
            folder.focus.clone()
        } else {
            self.focus.clone()
        }
    }

    // Shows one memory: found by a search, or linked from elsewhere. One that waits comes first on the page.
    pub fn open(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        let state = self.desk.find(k, cx).map(|f| text(&f, "state").to_owned());
        match state.as_deref() {
            Some("proposed") => {
                self.first = Some(k.to_owned());
                self.go(Place::Ask, window, cx);
            }
            Some(state) => {
                self.filter = if state == "retired" {
                    Filter::Retired
                } else {
                    Filter::All
                };
                self.go(Place::All, window, cx);
                self.cursor = Some(k.to_owned());
                self.list.ask();
            }
            None => self.go(Place::Ask, window, cx),
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Out of a folder, with the list as it was left.
    fn back_to_all(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.go(Place::All, window, cx);
        let (top, query, cursor) = self.left.clone();
        self.search.update(cx, |i, cx| i.set_value(query, window, cx));
        self.cursor = cursor;
        self.list.put(top);
    }

    pub fn go(&mut self, to: Place, window: &mut Window, cx: &mut Context<Self>) {
        if self.place == Place::All && matches!(to, Place::Folder(_)) {
            self.left = (self.list.at(), self.query(cx), self.cursor.clone());
        }
        self.stash(cx);
        self.desk.close();
        self.failed = None;
        self.retrying = false;
        self.cursor = None;
        self.search.update(cx, |i, cx| i.set_value("", window, cx));
        self.list.top();
        if let Place::Folder(path) = &to {
            self.folder.update(cx, |f, cx| f.open(path, window, cx));
        } else {
            self.folder.update(cx, |f, cx| f.close(cx));
            self.focus.focus(window, cx);
        }
        self.place = to;
        self.fill_words(window, cx);
        cx.notify();
    }

    // Keeps what is typed in the open fields, for when they are left and when the app quits.
    pub fn stash(&self, cx: &mut App) {
        self.words.stash(cx);
        self.desk.edit.stash(cx);
        self.folder.update(cx, |f, cx| f.stash(cx));
    }

    fn facts<'a>(&self, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows("facts")
    }

    fn query(&self, cx: &App) -> String {
        self.search.read(cx).value().trim().to_string()
    }

    fn ask(&self, cx: &App) -> Rc<Ask> {
        let k = (self.hub.read(cx).stamp(), self.first.clone());
        self.asked
            .get(k, || ask(self.facts(cx), self.first.as_deref(), now_ms()))
    }

    fn shown(&self, cx: &App) -> Rc<Groups> {
        let q = self.query(cx);
        let only = self.filter.profile();
        let k = (self.hub.read(cx).stamp(), self.folders.rev, only, q.clone());
        self.groups.get(k, || {
            let mine = |f: &&Row| only.is_none_or(|p| text(f, "profile") == p);
            let facts: Vec<Row> = self.facts(cx).iter().filter(mine).cloned().collect();
            memory_groups(&facts, &self.folders.list, &q)
        })
    }

    // Does something to a memory and shows what the note says of it.
    fn act(&mut self, cx: &mut Context<Self>, f: impl FnOnce(&mut Desk, &mut App)) {
        f(&mut self.desk, cx);
        self.decided = None;
        cx.notify();
    }

    fn answer(&mut self, changes: Vec<Change>, said: &str, cx: &mut Context<Self>) {
        self.act(cx, |d, cx| d.run(changes, said, cx));
    }

    // Approves or rejects a suggestion. The cursor of the list goes on from it to the next one left.
    fn decide(&mut self, f: &Row, approve: bool, cx: &mut Context<Self>) {
        if self.rest.now(cx) {
            return;
        }
        self.rest.start(cx);
        let k = key(f);
        let order: Vec<String> = self.shown(cx).waiting.iter().map(key).collect();
        let (facts, now) = (self.facts(cx), now_ms());
        let (changes, said) = if approve {
            (approved(f, None, facts, now), "Saved")
        } else {
            let one = std::slice::from_ref(f);
            (
                reject_changes(one, &[], facts, None, now),
                "Rejected. It is not suggested again.",
            )
        };
        self.answer(changes, said, cx);
        if self.cursor.as_ref() == Some(&k) {
            self.cursor = next_claim(&order, &k, std::slice::from_ref(&k));
            self.list.ask();
        }
        self.decided = Some(k);
    }

    fn decide_key(&mut self, approve: bool, cx: &mut Context<Self>) {
        let fact = match self.place {
            Place::Ask if self.hub.read(cx).unsynced.is_none() => match &*self.ask(cx) {
                Ask::Suggested { fact, .. } => Some(fact.clone()),
                _ => None,
            },
            Place::All => {
                let at = self.cursor.as_ref().filter(|k| self.desk.editing.as_ref() != Some(*k));
                let at = at.filter(|k| self.order(cx).contains(k));
                at.and_then(|k| self.shown(cx).waiting.iter().find(|f| key(f) == *k).cloned())
            }
            _ => None,
        };
        match fact {
            Some(f) => self.decide(&f, approve, cx),
            None => cx.propagate(),
        }
    }

    // From the search field ↓ leads to the first row. The other fields keep their arrows.
    fn step(&mut self, down: bool, window: &mut Window, cx: &mut Context<Self>) {
        let editing = self.desk.edit.input.focus_handle(cx).is_focused(window);
        if self.place != Place::All || editing {
            return cx.propagate();
        }
        let searching = self.search.focus_handle(cx).is_focused(window);
        let from = self.cursor.as_deref().filter(|_| !searching);
        let Some(to) = step_claim(&self.order(cx), from, down) else {
            return cx.propagate();
        };
        self.cursor = Some(to);
        self.list.ask();
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn open_key(&mut self, _: &OpenRow, window: &mut Window, cx: &mut Context<Self>) {
        let at = self.cursor.as_ref().filter(|k| self.order(cx).contains(k));
        match at.and_then(|k| view::folder_of(k)) {
            Some(to) => self.go(to, window, cx),
            None => cx.propagate(),
        }
    }

    fn close_note(&mut self, undo: bool, cx: &mut Context<Self>) {
        let back = self.decided.take().filter(|_| undo);
        self.act(cx, |d, cx| d.close_note(undo, cx));
        if back.is_some() {
            if self.place == Place::All {
                self.cursor.clone_from(&back);
                self.list.ask();
            }
            self.first = back;
        }
    }

    // What the shown Undo does, for ⌘Z; an open folder has its own.
    pub fn undo_last(&mut self, cx: &mut Context<Self>) {
        if self.folder.read(cx).is_open() {
            self.folder.update(cx, |f, cx| f.undo(cx));
        } else if self.desk.note.can_undo() {
            self.close_note(true, cx);
        }
    }

    fn start_edit(&mut self, f: &Row, window: &mut Window, cx: &mut Context<Self>) {
        self.desk.edit.stash(cx);
        self.act(cx, |d, cx| d.start_edit(f, false, window, cx));
    }

    fn save_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.desk.save_edit(window, cx) {
            self.focus.focus(window, cx);
        }
        cx.notify();
    }

    fn close_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.desk.edit.clear(window, cx);
        self.desk.close();
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn pin(&mut self, f: &Row, cx: &mut Context<Self>) {
        let (to, done) = if num(f, "pinned") > 0 {
            (Value::Null, "Memory unpinned")
        } else {
            (json!(now_ms()), "Memory pinned")
        };
        self.answer(vec![Change::new("facts", f, json!({ "pinned": to }))], done, cx);
    }

    fn take_back(&mut self, f: &Row, cx: &mut Context<Self>) {
        self.answer(vec![rules::undone(f, now_ms())], "Memory removed", cx);
    }

    // Escape gives up the text of the field it is pressed in, clears the search, then leads back a page.
    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.desk.edit.escape(window, cx);
        if self.desk.is_open() {
            self.desk.close();
        } else if matches!(self.place, Place::Words(_) | Place::Again(..) | Place::New) {
            return self.cancel_words(window, cx);
        } else if !self.query(cx).is_empty() {
            self.search.update(cx, |i, cx| i.set_value("", window, cx));
        } else if self.cursor.take().is_none() && self.place == Place::All {
            return self.go(Place::Ask, window, cx);
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    // What shows, for Back and Forward.
    pub fn place(&self, cx: &App) -> Spot {
        let at = |name: &str| Spot::new(&[name], self.scroll.at(name));
        match &self.place {
            Place::Ask => Spot::new(&[], self.scroll.at("ask")),
            Place::Words(k) => Spot::new(&["words", k], self.scroll.at("words")),
            Place::Again(new, old) => Spot::new(&["again", new, old], self.scroll.at("again")),
            Place::New => at("new"),
            Place::All => Spot::new(&["all"], self.list.at()),
            Place::Folder(path) => Spot::new(&["folder", path], self.folder.read(cx).scroll.at(path)),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let folder = |path: &str| !self.folders.loaded || self.folders.list.iter().any(|f| f.path == path);
        let to = match spot.parts().as_slice() {
            [] => Place::Ask,
            ["words", k] if self.asks_words(k, cx) => Place::Words((*k).to_owned()),
            ["again", new, old] if self.asks_again(new, old, cx) => Place::Again((*new).to_owned(), (*old).to_owned()),
            ["new"] => Place::New,
            ["all"] => Place::All,
            ["folder", path] if folder(path) => Place::Folder((*path).to_owned()),
            _ => return false,
        };
        let name = page::name_of(&to);
        if self.place != to {
            if to == Place::All && matches!(self.place, Place::Folder(_)) {
                self.back_to_all(window, cx);
            } else {
                self.go(to, window, cx);
            }
        }
        match &self.place {
            Place::Folder(path) => self.folder.read(cx).scroll.put(path, spot.top),
            Place::All => self.list.put(spot.top),
            _ => self.scroll.put(name, spot.top),
        }
        cx.notify();
        true
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let g = self.shown(cx);
        let texts = |rows: &[Row]| rows.iter().map(|f| text(f, "text").to_string()).collect::<Vec<_>>();
        json!({
            "asks": self.ask(cx).id(),
            "waiting": texts(&g.waiting),
            "yours": texts(&g.yours),
            "retired": texts(&g.retired),
            "place": page::name_of(&self.place),
            "projects": g.projects.iter().map(|f| json!({ "path": f.path, "files": f.files.len() })).collect::<Vec<_>>(),
            "query": self.query(cx),
            "filter": self.filter.name(),
            "cursor": self.cursor,
            "editing": self.desk.editing,
            "words": self.words.text(cx),
            "failed": self.failed_line(cx),
            "note": self.desk.note.text,
            "undo": self.desk.note.can_undo(),
            "error": self.folders.error,
            "folder": self.folder.read(cx).bridge_state(cx),
        })
    }
}

impl Render for Memory {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let bar = self.bar_el(&c, cx);
        let body = match self.place {
            Place::Folder(_) => self.folder.clone().into_any_element(),
            Place::All => self.list_page(&c, cx),
            _ => self.page_el(&c, cx),
        };
        let page = div()
            .flex()
            .flex_col()
            .size_full()
            .child(bar)
            .child(div().flex_1().min_h_0().child(body));
        div()
            .id("memory")
            .role(Role::Group)
            .aria_label("Memory")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|m, _: &NextRow, window, cx| m.step(true, window, cx)))
            .on_action(cx.listener(|m, _: &PrevRow, window, cx| m.step(false, window, cx)))
            .on_action(cx.listener(|m, _: &Approve, _, cx| m.decide_key(true, cx)))
            .on_action(cx.listener(|m, _: &Reject, _, cx| m.decide_key(false, cx)))
            .on_action(cx.listener(Self::open_key))
            .on_action(cx.listener(|m, _: &Back, window, cx| m.escape(window, cx)))
            .on_action(cx.listener(|m, _: &gpui_kit::component::input::Escape, window, cx| m.escape(window, cx)))
            .relative()
            .size_full()
            .child(kit::noted(page, self.note_el(cx)))
    }
}
