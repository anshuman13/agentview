// The Memory page: what every chat is told (Needs your OK, You, Still true?, a folded Retired) and the folders with
// rule or memory files. One search covers both. A folder opens in `folder.rs`; the last edit can be undone.
mod folder;
pub mod groups;
pub mod marks;
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::long::LongList;
use super::memo::Memo;
use super::rows::key;
use super::undo::Change;
use super::wiki::desk::{Desk, Word};
use super::wiki::never_store::never_store;
use super::wiki::rules::{memory_claim, restated_claim};
use super::{Hub, now_ms};
use crate::held::Field;
use folder::{Done, FolderPage};
use groups::{Folder, Groups, memory_groups};

actions!(memory, [Back]);

const CONTEXT: &str = "Memory";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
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

type Shown = ((u64, i64), u64, Option<&'static str>, String);

pub struct Memory {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    search: Entity<InputState>,
    draft: Field<InputState>,
    drafting: bool,
    desk: Desk,
    // The memory whose actions show, by row key.
    cursor: Option<String>,
    retired_open: bool,
    // The profile shown, None for both.
    filter: Option<&'static str>,
    list: LongList,
    groups: Memo<Shown, Groups>,
    folders: Folders,
    folder: Entity<FolderPage>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<OpenSession> for Memory {}

impl Memory {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search memories and files"));
        let draft =
            cx.new(|cx| InputState::new(window, cx).placeholder("What should every chat know? (Enter to save)"));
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
                InputEvent::PressEnter { .. } => m.save_draft(window, cx),
                InputEvent::Blur => m.draft.stash(cx),
                _ => {}
            }),
            cx.subscribe_in(&desk.edit.input, window, |m, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => m.save_edit(window, cx),
                InputEvent::Blur => m.desk.edit.stash(cx),
                _ => {}
            }),
            cx.observe(&folder, |_, _, cx| cx.notify()),
            cx.subscribe_in(&folder, window, |m, _, done: &Done, window, cx| match done {
                Done::Left => {
                    m.focus.focus(window, cx);
                    cx.notify();
                }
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
            retired_open: false,
            filter: None,
            list: LongList::default(),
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
                    Err(e) => f.error = Some(format!("Folders not loaded: {e}")),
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
        if self.folder.read(cx).is_open() {
            self.folder.read(cx).focus.clone().focus(window, cx);
        } else {
            self.focus.focus(window, cx);
        }
    }

    // Shows one memory: found by a search, or linked from elsewhere.
    pub fn open(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.stash(cx);
        self.folder.update(cx, |f, cx| f.close(cx));
        self.search.update(cx, |i, cx| i.set_value("", window, cx));
        self.filter = None;
        self.desk.close();
        self.retired_open = self.shown(cx).retired.iter().any(|f| key(f) == k);
        self.cursor = Some(k.to_string());
        self.list.ask();
        self.focus.focus(window, cx);
        cx.notify();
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
        let k = (self.hub.read(cx).stamp(), self.folders.rev, self.filter, q.clone());
        self.groups.get(k, || {
            let mine = |f: &&Row| self.filter.is_none_or(|p| text(f, "profile") == p);
            let facts: Vec<Row> = self.facts(cx).iter().filter(mine).cloned().collect();
            memory_groups(&facts, &self.folders.list, &q, now_ms())
        })
    }

    // Does something to a memory and shows what the note says of it.
    fn act(&mut self, cx: &mut Context<Self>, f: impl FnOnce(&mut Desk, &mut App)) {
        f(&mut self.desk, cx);
        cx.notify();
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
        self.draft.fill("memory:claim".into(), "", window, cx);
        self.draft.input.update(cx, |i, cx| i.focus(window, cx));
        self.list.top();
        cx.notify();
    }

    // Saves the draft at once, in place of a memory it restates.
    fn save_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let body = self.draft.text(cx).trim().to_string();
        if let Some(kind) = never_store(&body) {
            self.desk.note.say(format!("Not saved: it contains {kind}"), Vec::new());
            return cx.notify();
        }
        self.draft.clear(window, cx);
        self.drafting = false;
        self.focus.focus(window, cx);
        cx.notify();
        let profile = self.filter.unwrap_or("work");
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

    fn open_folder(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.stash(cx);
        self.folder.update(cx, |f, cx| f.open(path, window, cx));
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

    pub fn bridge_state(&self, cx: &App) -> Value {
        let g = self.shown(cx);
        let texts = |rows: &[Row]| rows.iter().map(|f| text(f, "text").to_string()).collect::<Vec<_>>();
        json!({
            "waiting": texts(&g.waiting),
            "yours": texts(&g.yours),
            "stale": texts(&g.stale),
            "retired": texts(&g.retired),
            "retiredOpen": self.retired_open,
            "projects": g.projects.iter().map(|f| json!({ "path": f.path, "files": f.files.len() })).collect::<Vec<_>>(),
            "reach": self.reach(cx),
            "query": self.query(cx),
            "filter": self.filter,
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

impl Render for Memory {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.folder.read(cx).is_open() {
            return div().size_full().child(self.folder.clone()).into_any_element();
        }
        div()
            .id("memory")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .on_action(cx.listener(|m, _: &gpui_kit::component::input::Escape, window, cx| m.escape(window, cx)))
            .relative()
            .size_full()
            .child(self.list_el(cx))
            .children(self.note_el(cx))
            .into_any_element()
    }
}
