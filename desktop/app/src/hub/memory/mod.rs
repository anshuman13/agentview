// The Memory page: what every chat is told and the folders with rule or memory files, with a list of its own in the
// side column (`nav.rs`). Overview has what waits for an answer and one search over everything, Work and Personal have
// their memories, and a folder opens in `folder.rs`. ↑ and ↓ go through the rows, A and R decide on the
// proposal in focus. The last edit can be undone.
mod folder;
pub mod groups;
pub mod marks;
mod nav;
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::Hub;
use super::long::LongList;
use super::memo::Memo;
use super::rows::key;
use super::undo::Change;
use super::wiki::desk::{Desk, Word};
use super::wiki::never_store::never_store;
use super::wiki::rules::{memory_claim, next_claim, restated_claim, step_claim};
use crate::held::Field;
use crate::page_text::{self, PageText};
use crate::shell::history::{Spot, Top};
use crate::theme::{Theme, kit};
use crate::time::now_ms;
use folder::{Done, FolderPage};
use groups::{Folder, Groups, memory_groups};
pub use nav::Nav;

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
    Overview,
    // The memories of `work` or `personal`.
    Profile(&'static str),
    Folder(String),
}

type Shown = ((u64, i64), u64, Option<&'static str>, String);

pub struct Memory {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub search: Entity<InputState>,
    draft: Field<TextareaState>,
    drafting: bool,
    desk: Desk,
    // The row the keys act on, by its key; a search or a link sets it too.
    cursor: Option<String>,
    // The proposal decided on last by the cursor, which Undo goes back to.
    decided: Option<String>,
    // A profile shows what was retired in place of what chats are told.
    retired: bool,
    place: Place,
    list: LongList,
    // Where Overview was scrolled to, its search and its cursor, when something opened from it.
    left: (Top, String, Option<String>),
    groups: Memo<Shown, Groups>,
    // Everything, for the counts in the side list.
    all: Memo<Shown, Groups>,
    folders: Folders,
    folder: Entity<FolderPage>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<OpenSession> for Memory {}

impl Memory {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search all memories and files"));
        let draft = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(3, 8)
                .placeholder("For example: Keep commits small, one change each")
        });
        let desk = Desk::new(hub.clone(), Word::Memory, "What should every chat know?", window, cx);
        let folder = cx.new(|cx| FolderPage::new(hub.clone(), window, cx));
        let subs = vec![
            cx.observe_in(&hub, window, |m, _, window, cx| {
                m.desk.follow(window, cx);
                cx.notify();
            }),
            cx.subscribe(&search, |m, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    m.list.top();
                    cx.notify();
                }
            }),
            cx.subscribe_in(&draft, window, |m, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { secondary: true, .. } => m.save_draft(window, cx),
                InputEvent::Blur => m.draft.stash(cx),
                // Save shows whether there is something to save.
                InputEvent::Change => cx.notify(),
                _ => {}
            }),
            cx.subscribe_in(&desk.edit.input, window, |m, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => m.save_edit(window, cx),
                InputEvent::Blur => m.desk.edit.stash(cx),
                _ => {}
            }),
            cx.observe(&folder, |_, _, cx| cx.notify()),
            cx.subscribe_in(&folder, window, |m, _, done: &Done, window, cx| match done {
                Done::Left => m.overview(window, cx),
                Done::Wrote => m.load(cx),
            }),
        ];
        Self {
            hub,
            focus: cx.focus_handle(),
            search,
            draft: Field::new(draft),
            drafting: false,
            desk,
            cursor: None,
            decided: None,
            retired: false,
            place: Place::Overview,
            list: LongList::default(),
            left: Default::default(),
            groups: Memo::default(),
            all: Memo::default(),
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

    // Shows one memory: found by a search, or linked from elsewhere.
    pub fn open(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        let all = self.all(cx);
        let has = |rows: &[Row]| rows.iter().find(|f| key(f) == k).map(profile_of);
        let retired = has(&all.retired);
        let place = has(&all.yours).or_else(|| has(&all.stale)).or(retired);
        self.go(place.map_or(Place::Overview, Place::Profile), window, cx);
        self.retired = retired.is_some();
        self.cursor = Some(k.to_string());
        self.list.ask();
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Back on Overview as it was left.
    fn overview(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.go(Place::Overview, window, cx);
        let (top, query, cursor) = self.left.clone();
        self.search.update(cx, |i, cx| i.set_value(query, window, cx));
        self.cursor = cursor;
        self.list.put(top);
    }

    pub fn go(&mut self, to: Place, window: &mut Window, cx: &mut Context<Self>) {
        if self.place == Place::Overview && to != Place::Overview {
            self.left = (self.list.at(), self.query(cx), self.cursor.clone());
        }
        self.stash(cx);
        self.desk.close();
        self.drafting = false;
        self.retired = false;
        self.cursor = None;
        let hint = if to == Place::Overview {
            "Search all memories and files"
        } else {
            "Filter memories"
        };
        self.search.update(cx, |i, cx| {
            i.set_value("", window, cx);
            i.set_placeholder(hint, window, cx);
        });
        self.list.top();
        if let Place::Folder(path) = &to {
            self.folder.update(cx, |f, cx| f.open(path, window, cx));
        } else {
            self.folder.update(cx, |f, cx| f.close(cx));
            self.focus.focus(window, cx);
        }
        self.place = to;
        cx.notify();
    }

    fn profile(&self) -> Option<&'static str> {
        match self.place {
            Place::Profile(p) => Some(p),
            _ => None,
        }
    }

    fn all(&self, cx: &App) -> std::rc::Rc<Groups> {
        let k = (self.hub.read(cx).stamp(), self.folders.rev, None, String::new());
        self.all
            .get(k, || memory_groups(self.facts(cx), &self.folders.list, "", now_ms()))
    }

    // Keeps what is typed in the open fields, for when they are left and when the app quits.
    pub fn stash(&self, cx: &mut App) {
        self.draft.stash(cx);
        self.desk.edit.stash(cx);
        self.folder.update(cx, |f, cx| f.stash(cx));
    }

    fn facts<'a>(&self, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows("facts")
    }

    fn query(&self, cx: &App) -> String {
        self.search.read(cx).value().trim().to_string()
    }

    fn shown(&self, cx: &App) -> std::rc::Rc<Groups> {
        let q = self.query(cx);
        let only = self.profile();
        let k = (self.hub.read(cx).stamp(), self.folders.rev, only, q.clone());
        self.groups.get(k, || {
            let mine = |f: &&Row| only.is_none_or(|p| text(f, "profile") == p);
            let facts: Vec<Row> = self.facts(cx).iter().filter(mine).cloned().collect();
            memory_groups(&facts, &self.folders.list, &q, now_ms())
        })
    }

    // Does something to a memory and shows what the note says of it.
    fn act(&mut self, cx: &mut Context<Self>, f: impl FnOnce(&mut Desk, &mut App)) {
        f(&mut self.desk, cx);
        self.decided = None;
        cx.notify();
    }

    // Approves or rejects a proposal. The cursor goes on from it to the next one left.
    fn decide(&mut self, f: &Row, approve: bool, cx: &mut Context<Self>) {
        let k = key(f);
        let order: Vec<String> = self.shown(cx).waiting.iter().map(key).collect();
        self.act(cx, |d, cx| {
            let one = std::slice::from_ref(f);
            if approve {
                d.approve(one, cx);
            } else {
                d.reject(one, None, cx);
            }
        });
        if self.cursor.as_ref() == Some(&k) {
            self.cursor = next_claim(&order, &k, std::slice::from_ref(&k));
            self.decided = Some(k);
            self.list.ask();
        }
    }

    fn decide_key(&mut self, approve: bool, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let at = self.cursor.as_ref().filter(|k| self.desk.editing.as_ref() != Some(*k));
        // A profile does not show what waits.
        let at = at.filter(|_| self.profile().is_none());
        match at.and_then(|k| shown.waiting.iter().find(|f| key(f) == *k)) {
            Some(f) => self.decide(f, approve, cx),
            None => cx.propagate(),
        }
    }

    // From the search field ↓ leads to the first row. The other fields keep their arrows.
    fn step(&mut self, down: bool, window: &mut Window, cx: &mut Context<Self>) {
        let edit = self.desk.edit.input.focus_handle(cx);
        if edit.is_focused(window) || self.draft.input.focus_handle(cx).is_focused(window) {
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
        match at.and_then(|k| view::place_of(k)) {
            Some(to) => self.go(to, window, cx),
            None => cx.propagate(),
        }
    }

    fn close_note(&mut self, undo: bool, cx: &mut Context<Self>) {
        let back = self.decided.take().filter(|_| undo);
        self.act(cx, |d, cx| d.close_note(undo, cx));
        if back.is_some() {
            self.cursor = back;
            self.list.ask();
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

    fn pin(&mut self, f: &Row, cx: &mut Context<Self>) {
        let (to, done) = if num(f, "pinned") > 0 {
            (Value::Null, "Memory unpinned")
        } else {
            (json!(now_ms()), "Memory pinned")
        };
        let change = Change::new("facts", f, json!({ "pinned": to }));
        self.act(cx, |d, cx| d.run(vec![change], done, cx));
    }

    fn take_back(&mut self, f: &Row, cx: &mut Context<Self>) {
        let change = rules::undone(f, now_ms());
        self.act(cx, |d, cx| d.run(vec![change], "Memory removed", cx));
    }

    fn start_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.drafting = true;
        let k = format!("memory:claim:{}", self.profile().unwrap_or("work"));
        self.draft.fill(k, "", window, cx);
        self.draft.input.update(cx, |i, cx| i.focus(window, cx));
        self.list.top();
        cx.notify();
    }

    // Saves the draft at once, in place of a memory it restates.
    fn save_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.draft.text(cx);
        // A memory is one line of what a chat is told.
        let body = typed.split_whitespace().collect::<Vec<_>>().join(" ");
        if body.is_empty() {
            return;
        }
        if let Some(kind) = never_store(&body) {
            self.desk.note.say(format!("Not saved: it contains {kind}"), Vec::new());
            return cx.notify();
        }
        self.draft.clear(window, cx);
        self.drafting = false;
        self.focus.focus(window, cx);
        cx.notify();
        let profile = self.profile().unwrap_or("work");
        let Some(fact) = memory_claim(uuid::Uuid::new_v4().to_string(), &body, profile, now_ms()) else {
            return;
        };
        let old = restated_claim(&body, self.facts(cx), profile).cloned();
        let Some(old) = old else {
            let added = Change::added("facts", fact, json!({}));
            return self.desk.run(vec![added], "Saved to Memory", cx);
        };
        let mut patch = json!({ "replaces": text(&old, "id") });
        if num(&old, "pinned") > 0 {
            patch["pinned"] = json!(now_ms());
        }
        let changes = vec![
            Change::new("facts", &old, json!({ "superseded_by": text(&fact, "id") })),
            Change::added("facts", fact, patch),
        ];
        self.desk.run(changes, "Saved to Memory, replacing a similar one", cx);
    }

    fn close_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.draft.clear(window, cx);
        self.drafting = false;
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn close_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.desk.edit.clear(window, cx);
        self.desk.close();
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Escape closes an open field and gives up the text of the one it is pressed in, then clears the search.
    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        self.escape(window, cx);
    }

    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.draft.escape(window, cx);
        self.desk.edit.escape(window, cx);
        if self.drafting || self.desk.is_open() {
            self.drafting = false;
            self.desk.close();
        } else if !self.query(cx).is_empty() {
            self.search.update(cx, |i, cx| i.set_value("", window, cx));
        } else {
            self.cursor = None;
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    // What shows, for Back and Forward.
    pub fn place(&self, cx: &App) -> Spot {
        match &self.place {
            Place::Overview => Spot::new(&[], self.list.at()),
            Place::Profile(p) => Spot::new(&["profile", p], self.list.at()),
            Place::Folder(path) => Spot::new(&["folder", path], self.folder.read(cx).scroll.at(path)),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let to = match spot.parts().as_slice() {
            [] => Place::Overview,
            ["profile", p] => Place::Profile(if *p == "personal" { "personal" } else { "work" }),
            ["folder", path] if !self.folders.loaded || self.folders.list.iter().any(|f| f.path == *path) => {
                Place::Folder((*path).to_owned())
            }
            _ => return false,
        };
        if to == Place::Overview {
            if self.place != to {
                self.overview(window, cx);
            }
        } else if self.place != to {
            self.go(to, window, cx);
        }
        match &self.place {
            Place::Folder(path) => self.folder.read(cx).scroll.put(path, spot.top),
            _ => self.list.put(spot.top),
        }
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let folder = self.folder.read(cx);
        if folder.is_open() {
            return folder.page_text();
        }
        let g = self.shown(cx);
        let rows = |rows: &[Row]| {
            let rows = rows.iter();
            rows.map(|f| format!("{} ({})", text(f, "text"), page_text::ids(f)))
                .collect::<Vec<_>>()
        };
        PageText::new("Memory")
            .on(self.profile().unwrap_or_default())
            .fact("Search", self.query(cx))
            .list("Needs your OK", rows(&g.waiting))
            .list("You", rows(&g.yours))
            .list("Still true?", rows(&g.stale))
            .list(
                "Projects",
                g.projects
                    .iter()
                    .map(|f| format!("{}: {} files", f.path, f.files.len())),
            )
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let g = self.shown(cx);
        let texts = |rows: &[Row]| rows.iter().map(|f| text(f, "text").to_string()).collect::<Vec<_>>();
        json!({
            "waiting": texts(&g.waiting),
            "yours": texts(&g.yours),
            "stale": texts(&g.stale),
            "retired": texts(&g.retired),
            "retiredOpen": self.retired,
            "place": match &self.place {
                Place::Overview => "overview",
                Place::Profile(p) => p,
                Place::Folder(path) => path,
            },
            "projects": g.projects.iter().map(|f| json!({ "path": f.path, "files": f.files.len() })).collect::<Vec<_>>(),
            "reach": self.reach(cx),
            "query": self.query(cx),
            "filter": self.profile(),
            "cursor": self.cursor,
            "editing": self.desk.editing,
            "drafting": self.drafting,
            "note": self.desk.note.text,
            "undo": self.desk.note.can_undo(),
            "error": self.folders.error,
            "folder": self.folder.read(cx).bridge_state(cx),
        })
    }
}

fn profile_of(f: &Row) -> &'static str {
    if text(f, "profile") == "personal" {
        "personal"
    } else {
        "work"
    }
}

impl Render for Memory {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.folder.read(cx).is_open() {
            return div().size_full().child(self.folder.clone()).into_any_element();
        }
        let c = Theme::of(cx).c;
        let head = self.head_el(cx);
        let list = self.list_el(cx);
        // The edge the rows go under, once they do.
        let edge = if self.list.at() == Top::default() {
            transparent_black()
        } else {
            c.border_strong
        };
        let list = div().size_full().border_t_1().border_color(edge).child(list);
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
            .on_action(cx.listener(Self::back_key))
            .on_action(cx.listener(|m, _: &gpui_kit::component::input::Escape, window, cx| m.escape(window, cx)))
            .relative()
            .size_full()
            .child(kit::noted(kit::held(head, list), self.note_el(cx)))
            .into_any_element()
    }
}
