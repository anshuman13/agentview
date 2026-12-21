// The chat folder's workspace: the explorer, search or Source Control pane beside the editor (or the history graph),
// the terminal panel under them, and the ⌘P switcher over the window.
pub mod changes;
pub mod editor;
pub mod files;
pub mod terminal;

use gpui_kit::*;

use crate::store::Store;
use crate::theme::{Theme, tokens};
use changes::history::{CloseHistory, History};
use changes::{Changes, OpenDiff, ShowHistory};
use editor::{Editor, GitChanged};
use files::{Explorer, OpenFile, Search, Switcher, search::FilesChanged};
use std::path::PathBuf;
use terminal::Terminal;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pane {
    Explorer,
    Search,
    Changes,
}

pub struct Workspace {
    store: Entity<Store>,
    chat: String,
    pub pane: Pane,
    pub explorer: Entity<Explorer>,
    pub search: Entity<Search>,
    pub switcher: Entity<Switcher>,
    pub editor: Entity<Editor>,
    pub changes: Entity<Changes>,
    pub history: Entity<History>,
    pub terminal: Entity<Terminal>,
    // The history graph shows in place of the editor.
    pub show_history: bool,
    focus: FocusHandle,
    _subs: Vec<Subscription>,
}

impl Workspace {
    pub fn new(store: Entity<Store>, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let api = store.read(cx).api();
        let explorer = cx.new(|cx| Explorer::new(api.clone(), window, cx));
        let search = cx.new(|cx| Search::new(api.clone(), window, cx));
        let switcher = cx.new(|cx| Switcher::new(api.clone(), window, cx));
        let changes = cx.new(|cx| Changes::new(api.clone(), window, cx));
        let history = cx.new(|cx| History::new(api.clone(), window, cx));
        let terminal = cx.new(|_| Terminal::new(api.clone()));
        let editor = cx.new(|cx| Editor::new(api, dir, window, cx));
        let subs = vec![
            cx.observe(&store, |w, _, cx| w.follow_chat(cx)),
            cx.subscribe_in(&explorer, window, |w, _, ev: &OpenFile, window, cx| {
                w.open(ev, window, cx)
            }),
            cx.subscribe_in(&search, window, |w, _, ev: &OpenFile, window, cx| {
                w.open(ev, window, cx)
            }),
            // The switcher's input is gone once a file is picked, so the workspace takes the keys.
            cx.subscribe_in(&switcher, window, |w, _, ev: &OpenFile, window, cx| {
                w.focus.focus(window, cx);
                w.open(ev, window, cx);
            }),
            cx.subscribe_in(&search, window, |w, _, _: &FilesChanged, window, cx| {
                w.editor.update(cx, |e, cx| e.reload_clean(window, cx));
                w.explorer.update(cx, |e, cx| e.refresh(cx));
            }),
            cx.subscribe_in(&changes, window, |w, _, ev: &OpenDiff, window, cx| {
                w.show_history = false;
                w.editor.update(cx, |e, cx| e.open_diff(&ev.0, window, cx));
                cx.notify();
            }),
            cx.subscribe(&changes, |w, _, _: &ShowHistory, cx| {
                w.show_history = true;
                w.history.update(cx, |h, cx| h.reload(cx));
                cx.notify();
            }),
            cx.subscribe(&history, |w, _, _: &CloseHistory, cx| {
                w.show_history = false;
                cx.notify();
            }),
            cx.subscribe(&editor, |w, _, _: &GitChanged, cx| {
                w.changes.update(cx, |c, cx| c.refresh(cx))
            }),
        ];
        Self {
            store,
            chat: String::new(),
            pane: Pane::Explorer,
            explorer,
            search,
            switcher,
            editor,
            changes,
            history,
            terminal,
            show_history: false,
            focus: cx.focus_handle(),
            _subs: subs,
        }
    }

    pub fn chat(&self) -> &str {
        &self.chat
    }

    // A new chat folder resets the tree and search, and the editor shows that chat's tabs.
    fn follow_chat(&mut self, cx: &mut Context<Self>) {
        let id = self.store.read(cx).chat_id().to_owned();
        if id.is_empty() || id == self.chat {
            return;
        }
        self.chat = id.clone();
        self.explorer.update(cx, |e, cx| e.set_chat(&id, cx));
        self.search.update(cx, |s, cx| s.set_chat(&id, cx));
        self.editor.update(cx, |e, cx| e.set_chat(&id, cx));
        self.changes.update(cx, |c, cx| c.set_chat(&id, cx));
        self.history.update(cx, |h, cx| h.set_chat(&id, cx));
        self.terminal.update(cx, |t, cx| t.set_chat(&id, cx));
    }

    fn open(&mut self, ev: &OpenFile, window: &mut Window, cx: &mut Context<Self>) {
        self.show_history = false;
        self.editor.update(cx, |e, cx| e.open(&ev.path, ev.line, window, cx));
        cx.emit(Opened);
    }

    pub fn show_switcher(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let chat = self.chat.clone();
        self.switcher.update(cx, |s, cx| s.show(&chat, window, cx));
    }
}

// A file was opened, so the window shows the workspace.
pub struct Opened;

impl EventEmitter<Opened> for Workspace {}

impl Render for Workspace {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let pane = match self.pane {
            Pane::Explorer => self.explorer.clone().into_any_element(),
            Pane::Search => self.search.clone().into_any_element(),
            Pane::Changes => self.changes.clone().into_any_element(),
        };
        let main = if self.show_history && self.pane == Pane::Changes {
            self.history.clone().into_any_element()
        } else {
            self.editor.clone().into_any_element()
        };
        div()
            .track_focus(&self.focus)
            .flex()
            .size_full()
            .child(
                div()
                    .w(tokens::SIDEBAR_W)
                    .h_full()
                    .flex_none()
                    .bg(c.surf_sidebar)
                    .border_r_1()
                    .border_color(c.border)
                    .child(pane),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .child(div().flex_1().min_h_0().child(main))
                    .child(self.terminal.clone()),
            )
    }
}
