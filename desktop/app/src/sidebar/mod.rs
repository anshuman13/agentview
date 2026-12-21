// The chat list in web's order with each chat's busy state, and the rows for pages shown through the web view.
mod rules;

pub use rules::{RowState, row_state, step};

use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::store::Store;
use crate::theme::{Theme, tokens};
use crate::webview::PAGES;

actions!(sidebar, [SelectPrev, SelectNext]);

const CONTEXT: &str = "Sidebar";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    Chat,
    Home,
    Tasks,
    Meetings,
    Wiki,
    Board,
    Jobs,
    HubSearch,
    Summary,
    Finance,
    Travel,
    Deploy,
    GitHub,
    Mcp,
    Usage,
    Settings,
    Design,
    Files,
    Search,
    Changes,
    // A page shown through the web view, by its id in `webview::PAGES`.
    Web(&'static str),
}

impl Page {
    pub fn name(self) -> &'static str {
        match self {
            Page::Chat => "chat",
            Page::Home => "home",
            Page::Tasks => "tasks",
            Page::Meetings => "meetings",
            Page::Wiki => "wiki",
            Page::Board => "board",
            Page::Jobs => "jobs",
            Page::HubSearch => "hub-search",
            Page::Summary => "summary",
            Page::Finance => "finance",
            Page::Travel => "travel",
            Page::Deploy => "deploy",
            Page::GitHub => "github",
            Page::Mcp => "mcp",
            Page::Usage => "usage",
            Page::Settings => "settings",
            Page::Design => "design",
            Page::Files => "files",
            Page::Search => "search",
            Page::Changes => "changes",
            Page::Web(id) => id,
        }
    }

    // Hub pages show the Ask bar under them.
    pub fn is_hub(self) -> bool {
        matches!(
            self,
            Page::Home
                | Page::Tasks
                | Page::Meetings
                | Page::Wiki
                | Page::Board
                | Page::Jobs
                | Page::HubSearch
                | Page::Summary
        )
    }
}

pub struct Sidebar {
    store: Entity<Store>,
    pub focus: FocusHandle,
    pub page: Page,
    // The chat last opened here, shown before its init arrives.
    opened: Option<String>,
    _sub: Subscription,
}

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("up", SelectPrev, Some(CONTEXT)),
        KeyBinding::new("down", SelectNext, Some(CONTEXT)),
    ]);
}

impl Sidebar {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        Self {
            _sub: cx.observe(&store, |_, _, cx| cx.notify()),
            store,
            focus: cx.focus_handle(),
            page: Page::Chat,
            opened: None,
        }
    }

    // The chat the main area shows or is about to show.
    pub fn selected<'a>(&'a self, cx: &'a App) -> Option<&'a str> {
        self.opened
            .as_deref()
            .or_else(|| Some(self.store.read(cx).chat_id()).filter(|id| !id.is_empty()))
    }

    pub fn open_chat(&mut self, id: &str, cx: &mut Context<Self>) {
        self.page = Page::Chat;
        if self.selected(cx) != Some(id) {
            self.opened = Some(id.to_owned());
            self.store.update(cx, |s, cx| s.open(id, cx));
        }
        cx.notify();
    }

    pub fn open_page(&mut self, page: Page, cx: &mut Context<Self>) {
        self.page = page;
        cx.notify();
    }

    fn select(&mut self, delta: i32, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let ids: Vec<&str> = store.chats.rows().map(|c| c.id.as_str()).collect();
        let current = (self.page == Page::Chat).then(|| self.selected(cx)).flatten();
        if let Some(id) = step(&ids, current, delta).map(str::to_owned) {
            self.open_chat(&id, cx);
        }
    }

    fn row(
        &self,
        id: ElementId,
        title: SharedString,
        state: Option<RowState>,
        on: bool,
        focused: bool,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let dot = state.map(|s| match s {
            RowState::Needs => c.warn,
            RowState::Failed => c.err,
            RowState::Running => c.agent,
        });
        div()
            .id(id)
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(tokens::H_NAV)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .when(on, |d| {
                d.bg(if focused {
                    c.list_focus_selected
                } else {
                    c.list_selected
                })
            })
            .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .child(title),
            )
            .children(dot.map(|color| div().size(tokens::SPACE_6).rounded_full().bg(color)))
    }
}

impl Render for Sidebar {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let focused = self.focus.is_focused(window);
        let store = self.store.read(cx);
        // The chat the store shows settles the selection once its init is in.
        if store.chats.settled && self.opened.as_deref() == Some(store.chat_id()) {
            self.opened = None;
        }
        let selected = (self.page == Page::Chat)
            .then(|| self.selected(cx).map(str::to_owned))
            .flatten();
        let rows: Vec<_> = store
            .chats
            .rows()
            .map(|chat| {
                let id = chat.id.clone();
                let title = if chat.title.is_empty() {
                    "New chat".to_string()
                } else {
                    chat.title.clone()
                };
                let on = selected.as_deref() == Some(id.as_str());
                self.row(
                    ElementId::Name(id.clone().into()),
                    title.into(),
                    row_state(chat),
                    on,
                    focused,
                    cx,
                )
                .on_click(cx.listener(move |s, _, window, cx| {
                    s.focus.focus(window, cx);
                    s.open_chat(&id, cx);
                }))
            })
            .collect();
        let pages: Vec<_> = [
            (Page::Home, "Home"),
            (Page::Tasks, "Tasks"),
            (Page::Meetings, "Meetings"),
            (Page::Wiki, "Library"),
            (Page::Board, "Board"),
            (Page::Jobs, "Routines"),
            (Page::HubSearch, "Search hub"),
            (Page::Summary, "Slack summary"),
            (Page::Finance, "Finance"),
            (Page::Travel, "Travel"),
            (Page::Files, "Files"),
            (Page::Search, "Search"),
            (Page::Changes, "Source Control"),
            (Page::Deploy, "Deploy"),
            (Page::GitHub, "Pull requests"),
            (Page::Mcp, "MCP servers"),
            (Page::Usage, "Usage"),
            (Page::Settings, "Settings"),
            (Page::Design, "Design system"),
        ]
        .into_iter()
        .chain(PAGES.iter().map(|&(id, title)| (Page::Web(id), title)))
        .map(|(page, title)| {
            self.row(
                ElementId::Name(format!("page-{}", page.name()).into()),
                title.into(),
                None,
                self.page == page,
                focused,
                cx,
            )
            .on_click(cx.listener(move |s, _, window, cx| {
                s.focus.focus(window, cx);
                s.open_page(page, cx);
            }))
        })
        .collect();
        let linked = store.linked;
        div()
            .id("sidebar")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|s, _: &SelectPrev, _, cx| s.select(-1, cx)))
            .on_action(cx.listener(|s, _: &SelectNext, _, cx| s.select(1, cx)))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_2)
            .w(tokens::SIDEBAR_W)
            .h_full()
            .p(tokens::SPACE_8)
            .bg(c.surf_sidebar)
            .border_r_1()
            .border_color(c.border)
            .child(
                div()
                    .id("sidebar-rows")
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_2)
                    .flex_1()
                    .overflow_y_scroll()
                    .children(pages)
                    .child(
                        div()
                            .flex()
                            .justify_between()
                            .px(tokens::SPACE_8)
                            .pt(tokens::SPACE_12)
                            .pb(tokens::SPACE_4)
                            .text_size(tokens::TEXT_META)
                            .text_color(c.fg_muted)
                            .child("CHATS")
                            .when(!linked, |d| d.child("Connecting")),
                    )
                    .children(rows),
            )
    }
}
