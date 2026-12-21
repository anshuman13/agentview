// The chat folder's workspace: the explorer or search pane beside the opened file, and the ⌘P switcher over the
// window.
pub mod files;

use gpui_kit::*;

use crate::store::Store;
use crate::theme::{Theme, tokens};
use files::{Explorer, OpenFile, Search, Switcher, Viewer, search::FilesChanged};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pane {
    Explorer,
    Search,
}

pub struct Workspace {
    store: Entity<Store>,
    chat: String,
    pub pane: Pane,
    pub explorer: Entity<Explorer>,
    pub search: Entity<Search>,
    pub switcher: Entity<Switcher>,
    pub viewer: Entity<Viewer>,
    focus: FocusHandle,
    _subs: Vec<Subscription>,
}

impl Workspace {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let api = store.read(cx).api();
        let explorer = cx.new(|cx| Explorer::new(api.clone(), window, cx));
        let search = cx.new(|cx| Search::new(api.clone(), window, cx));
        let switcher = cx.new(|cx| Switcher::new(api.clone(), window, cx));
        let viewer = cx.new(|_| Viewer::new(api));
        let subs = vec![
            cx.observe(&store, |w, _, cx| w.follow_chat(cx)),
            cx.subscribe(&explorer, |w, _, ev: &OpenFile, cx| w.open(ev, cx)),
            cx.subscribe(&search, |w, _, ev: &OpenFile, cx| w.open(ev, cx)),
            // The switcher's input is gone once a file is picked, so the workspace takes the keys.
            cx.subscribe_in(&switcher, window, |w, _, ev: &OpenFile, window, cx| {
                w.focus.focus(window, cx);
                w.open(ev, cx);
            }),
            cx.subscribe(&search, |w, _, _: &FilesChanged, cx| {
                let chat = w.chat.clone();
                w.viewer.update(cx, |v, cx| v.reload(&chat, cx));
                w.explorer.update(cx, |e, cx| e.refresh(cx));
            }),
        ];
        Self {
            store,
            chat: String::new(),
            pane: Pane::Explorer,
            explorer,
            search,
            switcher,
            viewer,
            focus: cx.focus_handle(),
            _subs: subs,
        }
    }

    pub fn chat(&self) -> &str {
        &self.chat
    }

    // A new chat folder resets the tree, search and the shown file.
    fn follow_chat(&mut self, cx: &mut Context<Self>) {
        let id = self.store.read(cx).chat_id().to_owned();
        if id.is_empty() || id == self.chat {
            return;
        }
        self.chat = id.clone();
        self.explorer.update(cx, |e, cx| e.set_chat(&id, cx));
        self.search.update(cx, |s, cx| s.set_chat(&id, cx));
        self.viewer.update(cx, |v, cx| v.close(cx));
    }

    fn open(&mut self, ev: &OpenFile, cx: &mut Context<Self>) {
        let chat = self.chat.clone();
        self.viewer.update(cx, |v, cx| v.open(&chat, &ev.path, ev.line, cx));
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
            .child(div().flex_1().min_w_0().h_full().child(self.viewer.clone()))
    }
}
