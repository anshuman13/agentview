// The activity bar and the sidebar beside it: the Codex view (hub pages), GitHub pull requests, Sessions (chats by
// project) or Workspace (repos by kind).
mod folders;
pub mod parts;
mod projects;
mod row_menu;
mod rules;
mod workspace;

use crate::theme::kit::Tip as _;
pub use folders::chat_place;
use rules::Mark;
pub use rules::{NeedsRow, RowState, row_state, step, work_lines};

pub use folders::is_personal;
use gpui_kit::prelude::*;
use gpui_kit::*;

use std::cell::Cell;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::menu::ContextMenuExt;
use serde_json::{Value, json};

use crate::net::{Binned, SavedSession};
use crate::ops::pulls::Pulls;
use crate::protocol::LiveChat;
use crate::shell::frames;
use crate::shell::wake::{self, Every, Scope};
use crate::store::{Changed, Marked, Store};
use crate::theme::icons;
use crate::theme::{Theme, kit, tokens};
use workspace::{WorkspaceEvent, WorkspaceView};

actions!(sidebar, [SelectPrev, SelectNext, OpenSelected]);

const CONTEXT: &str = "Sidebar";
const ACTIVITY_W: Pixels = px(48.);

// The page rows in sidebar order with their titles.
pub const PAGES: [(Page, &str); 21] = [
    (Page::Home, "Home"),
    (Page::Tasks, "Tasks"),
    (Page::Meetings, "Meetings"),
    (Page::Wiki, "Library"),
    (Page::Memory, "Memory"),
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
    (Page::Sketches, "Sketches"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    Chat,
    Home,
    Tasks,
    Meetings,
    Wiki,
    Memory,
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
    Sketches,
}

impl Page {
    pub fn name(self) -> &'static str {
        match self {
            Page::Chat => "chat",
            Page::Home => "home",
            Page::Tasks => "tasks",
            Page::Meetings => "meetings",
            Page::Wiki => "wiki",
            Page::Memory => "memory",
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
            Page::Sketches => "sketches",
        }
    }

    // A page with nothing in the side lists: they close while it shows, and come back after it.
    fn stands_alone(self) -> bool {
        matches!(
            self,
            Page::Finance
                | Page::Travel
                | Page::Usage
                | Page::Sketches
                | Page::Memory
                | Page::Settings
                | Page::Mcp
                | Page::Design
        )
    }

    // Hub pages show the Ask bar under them.
    pub fn is_workspace(self) -> bool {
        matches!(self, Page::Files | Page::Search | Page::Changes)
    }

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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum View {
    Codex,
    GitHub,
    Sessions,
    Workspace,
}

#[derive(Clone, Copy)]
enum Target {
    View(View),
    Page(Page),
}

// The activity bar after the sidebar toggle: views, then pages, as web's ActivityBar.
const VIEWS: [(&str, &str, Target); 6] = [
    ("sparkle", "Codex", Target::View(View::Codex)),
    ("files", "Explorer", Target::Page(Page::Files)),
    ("source-control", "Source control", Target::Page(Page::Changes)),
    ("github", "GitHub pull requests", Target::View(View::GitHub)),
    ("comment-discussion", "Sessions", Target::View(View::Sessions)),
    ("repo", "Workspace", Target::View(View::Workspace)),
];
const PAGE_ICONS: [(&str, Page); 6] = [
    ("lightbulb", Page::Memory),
    ("paintcan", Page::Sketches),
    ("briefcase", Page::Travel),
    ("graph-line", Page::Finance),
    ("graph", Page::Usage),
    ("settings-gear", Page::Settings),
];
// The Codex view's rows by section.
const CODEX: [(&str, &[(&str, Page)]); 2] = [
    (
        "",
        &[
            ("home", Page::Home),
            ("tasklist", Page::Tasks),
            ("calendar", Page::Meetings),
            ("book", Page::Wiki),
        ],
    ),
    ("Planning", &[("project", Page::Board), ("history", Page::Jobs)]),
];

fn title(page: Page) -> &'static str {
    PAGES.iter().find(|(p, _)| *p == page).map_or("", |(_, t)| t)
}

pub struct Sidebar {
    store: Entity<Store>,
    pub focus: FocusHandle,
    pub page: Page,
    pub view: View,
    pub shown: bool,
    // A list was opened beside a page that stands alone, until you go to another page.
    beside: bool,
    // The workspace pane (Explorer, Search or Source Control) the shell puts in the panel for workspace pages.
    pub pane: Option<AnyView>,
    // The GitHub view's list, which the shell also keeps for its bridge state.
    pub pulls: Option<Entity<Pulls>>,
    workspace: Entity<WorkspaceView>,
    bin: Vec<Binned>,
    bin_open: bool,
    ws_panel: bool,
    // The chat last opened here, shown before its init arrives.
    opened: Option<String>,
    saved: Vec<SavedSession>,
    // The saved chats were read once.
    pub read: bool,
    filter: Entity<InputState>,
    folded: Vec<String>,
    unfolded: Vec<String>,
    // The Sessions row the arrow keys are on, by session id; Enter opens it.
    cursor: Option<String>,
    // An arrow key moved the cursor, so its row scrolls into view when it is drawn.
    reveal: Rc<Cell<bool>>,
    scroll: ScrollHandle,
    _subs: [Subscription; 4],
    // Reads the saved chats and the bin, also when a live chat changes what is saved.
    poll: Entity<Every>,
    live: Vec<Saved>,
    now: Now,
    // The ages and days left as last drawn, which change by themselves.
    ages: Vec<String>,
    // Counts what changed in `saved` since a read of it began, which may not have that change yet.
    edits: u64,
    renaming: Option<row_menu::Renaming>,
    note: Option<row_menu::Note>,
    // The chat whose menu is open from its button.
    menu_of: Option<String>,
    // The chats ⇧⌘N opened in a row; going anywhere else ends it.
    walk: Vec<String>,
}

// A chat by name, for the palette.
pub struct ChatName {
    // The live chat's id, or the session of a closed one.
    pub id: String,
    pub title: String,
    pub project: String,
    pub open: bool,
}

// What the sidebar shows of the open chat: its id, folder, and whether it is here and the stream is up.
#[derive(Debug, Default, PartialEq)]
struct Now(String, Option<String>, bool, bool);

impl Now {
    fn of(store: &Store) -> Self {
        let chats = &store.chats;
        Self(
            chats.session.id.clone(),
            chats.session.cwd.clone(),
            chats.settled,
            store.linked,
        )
    }
}

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("up", SelectPrev, Some(CONTEXT)),
        KeyBinding::new("down", SelectNext, Some(CONTEXT)),
        KeyBinding::new("enter", OpenSelected, Some(CONTEXT)),
    ]);
}

fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_millis() as f64)
}

// What the saved list shows of a live chat: its session, its title and whether it runs.
type Saved = (Option<String>, String, bool);

fn saved_as(live: &[LiveChat]) -> Vec<Saved> {
    live.iter()
        .map(|c| (c.session_id.clone(), c.title.clone(), c.running))
        .collect()
}

fn live_of<'a>(live: &[(&str, &'a LiveChat)], session: &str) -> Option<&'a LiveChat> {
    live.iter().find(|(row, _)| *row == session).map(|(_, l)| *l)
}

struct ChatRow<'a> {
    chat: &'a SavedSession,
    live: Option<&'a LiveChat>,
    // How many chats it started.
    under: usize,
    // Another chat started it.
    started: bool,
    menu: row_menu::Menu,
}

impl Sidebar {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let filter = cx.new(|cx| InputState::new(window, cx).placeholder("Search chats"));
        let poll = wake::every(Duration::from_secs(60), Scope::Window, cx, |s, cx| s.load_saved(cx));
        let workspace = cx.new(|cx| WorkspaceView::new(store.clone(), window, cx));
        Self {
            _subs: [
                cx.subscribe(&store, |s, store, changed: &Changed, cx| {
                    // The chat asked for is open now, or did not open and the last one stays.
                    if store.read(cx).chats.settled {
                        s.opened = None;
                    }
                    let live = saved_as(&store.read(cx).chats.live);
                    if s.live != live {
                        s.live = live;
                        s.poll.update(cx, |p, cx| p.due(cx));
                    }
                    let now = Now::of(store.read(cx));
                    // Marks that changed while the stream was down did not arrive.
                    if now.3 && !s.now.3 {
                        s.poll.update(cx, |p, cx| p.due(cx));
                    }
                    if changed.live || s.now != now {
                        s.now = now;
                        cx.notify();
                    }
                }),
                cx.subscribe(&store, |s, _, m: &Marked, cx| {
                    s.edits += 1;
                    if let Some(c) = s.saved.iter_mut().find(|c| c.session_id == m.row) {
                        (c.unseen, c.failed) = (m.unseen, m.failed);
                        cx.notify();
                    }
                }),
                cx.subscribe(&workspace, |s, _, e: &WorkspaceEvent, cx| match e {
                    WorkspaceEvent::Open(id) => s.open_saved(id, cx),
                    WorkspaceEvent::New(cwd) => s.new_in(cwd, cx),
                }),
                cx.subscribe(&filter, |_, _, e: &InputEvent, cx| {
                    if matches!(e, InputEvent::Change) {
                        cx.notify();
                    }
                }),
            ],
            poll,
            live: Vec::new(),
            now: Now::default(),
            ages: Vec::new(),
            edits: 0,
            renaming: None,
            note: None,
            menu_of: None,
            walk: Vec::new(),
            store,
            focus: cx.focus_handle(),
            page: Page::Chat,
            view: View::Sessions,
            shown: true,
            beside: false,
            pane: None,
            pulls: None,
            workspace,
            bin: Vec::new(),
            bin_open: false,
            ws_panel: false,
            opened: None,
            saved: Vec::new(),
            read: false,
            filter,
            folded: Vec::new(),
            unfolded: Vec::new(),
            cursor: None,
            reveal: Rc::default(),
            scroll: ScrollHandle::new(),
        }
    }

    fn load_saved(&self, cx: &mut Context<Self>) {
        let (api, edits) = (self.store.read(cx).api(), self.edits);
        cx.spawn(async move |this, cx| {
            let (saved, bin) = cx
                .background_spawn(async move { (api.saved_sessions(), api.bin()) })
                .await;
            let _ = this.update(cx, |s, cx| {
                if s.edits != edits {
                    return s.poll.update(cx, |p, cx| p.due(cx));
                }
                if let Ok(v) = saved
                    && (s.saved != v || !s.read)
                {
                    (s.saved, s.read) = (v, true);
                    cx.notify();
                }
                if s.bin != bin {
                    s.bin = bin;
                    cx.notify();
                }
                let now = now();
                let saved = s.saved.iter().map(|c| projects::ago(now - c.last_modified));
                let ages = saved
                    .chain(s.bin.iter().map(|b| projects::bin_left(b.deleted_at, now)))
                    .collect();
                if s.ages != ages {
                    s.ages = ages;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    // The saved chats as if the server had just answered them.
    #[cfg(test)]
    pub fn answer(&mut self, saved: Vec<SavedSession>, cx: &mut Context<Self>) {
        (self.saved, self.read) = (saved, true);
        cx.notify();
    }

    // The view the side panel shows, None while it is closed or holds the workspace pane.
    pub fn panel(&self) -> Option<View> {
        (self.open() && !self.pane_shown()).then_some(self.view)
    }

    // The chat the main area shows or is about to show.
    pub fn selected<'a>(&'a self, cx: &'a App) -> Option<&'a str> {
        self.opened
            .as_deref()
            .or_else(|| Some(self.store.read(cx).chat_id()).filter(|id| !id.is_empty()))
    }

    pub fn open_chat(&mut self, id: &str, cx: &mut Context<Self>) {
        self.walk.clear();
        self.page = Page::Chat;
        if self.selected(cx) != Some(id) {
            self.opened = Some(id.to_owned());
            self.store.update(cx, |s, cx| s.open(id, cx));
        } else {
            self.store.update(cx, |s, cx| s.look(cx));
        }
        cx.notify();
    }

    // Each live chat with the listed session it belongs to.
    fn live_rows<'a>(&'a self, cx: &'a App) -> Vec<(&'a str, &'a LiveChat)> {
        let live = self.store.read(cx).chats.live.iter();
        live.filter_map(|l| {
            let saved = |id: &&str| self.saved.iter().any(|s| s.session_id == **id);
            let now = l.session_id.as_deref();
            // A session just cleared is not saved yet; the chat's first one is.
            let id = now.filter(saved).or(l.first_session.as_deref()).or(now)?;
            Some((projects::root(&self.saved, id), l))
        })
        .collect()
    }

    // The open and saved chats that need you, failed, finished or run, in the order of `rules::needs_you`.
    pub fn needs_you<'a>(&'a self, cx: &'a App) -> Vec<(NeedsRow<'a>, RowState)> {
        let live = self.live_rows(cx);
        let saved = self.saved.iter().filter(|s| s.parent_id.is_none());
        let saved = saved.map(|s| NeedsRow::saved(s, live_of(&live, &s.session_id)));
        let unsaved = |row: &str| !self.saved.iter().any(|s| s.session_id == row);
        let new = live.iter().filter(|(row, _)| unsaved(row));
        rules::needs_you(saved.chain(new.map(|(row, c)| NeedsRow::new(row, c))))
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let live = self.live_rows(cx);
        let rows = self.saved.iter().map(|s| {
            let mark = Mark::of(Some(s), live_of(&live, &s.session_id));
            json!({ "id": s.session_id, "title": s.title, "state": mark.state.map(RowState::name), "unseen": mark.unseen })
        });
        let needs = self.needs_you(cx).into_iter().map(|(r, s)| json!([r.id, s.name()]));
        json!({
            "saved": rows.collect::<Vec<_>>(),
            "needsYou": needs.collect::<Vec<_>>(),
            "bin": self.bin.iter().map(|b| &b.title).collect::<Vec<_>>(),
            "renaming": self.renaming.as_ref().map(|r| r.text(cx)),
            "menu": self.menu_of,
            "note": self.note.as_ref().map(|n| &n.text),
            "walk": self.walk,
        })
    }

    // A saved chat: its live chat when one is open, else the server opens it.
    pub fn open_saved(&mut self, session: &str, cx: &mut Context<Self>) {
        let live = self.live_rows(cx).into_iter().find(|(row, _)| *row == session);
        match live.map(|(_, c)| c.id.clone()) {
            Some(id) => self.open_chat(&id, cx),
            None => {
                self.walk.clear();
                self.page = Page::Chat;
                self.store.update(cx, |s, cx| s.open_saved(session, cx));
                cx.notify();
            }
        }
    }

    // A new chat in a folder; the stream switches to it.
    fn new_in(&mut self, cwd: &str, cx: &mut Context<Self>) {
        self.walk.clear();
        self.page = Page::Chat;
        self.opened = None;
        self.store.update(cx, |s, cx| s.new_in(cwd, cx));
        cx.notify();
    }

    // A new chat in the open chat's folder.
    pub fn new_here(&mut self, cx: &mut Context<Self>) {
        let cwd = self.store.read(cx).chats.session.cwd.clone().unwrap_or_default();
        self.new_in(&cwd, cx);
    }

    // Opens the next chat that needs you, failed or finished.
    pub fn open_next(&mut self, cx: &mut Context<Self>) {
        let mut walk = std::mem::take(&mut self.walk);
        if walk.is_empty() && self.page == Page::Chat {
            walk.extend(self.viewing(cx));
        }
        let rows = self.needs_you(cx);
        let calls = rows.iter().filter(|(_, state)| *state != RowState::Running);
        let order: Vec<&str> = calls.map(|(r, _)| r.row).collect();
        if let Some(id) = rules::next_need(&order, &mut walk).map(str::to_owned) {
            self.open_saved(&id, cx);
        }
        self.walk = walk;
    }

    // Every open chat, then the saved ones that are closed.
    pub fn chat_names(&self, cx: &App) -> Vec<ChatName> {
        let name = |id: &str, title: &str, cwd: &str, open| ChatName {
            id: id.to_owned(),
            title: if title.is_empty() { "New chat" } else { title }.to_owned(),
            project: cwd.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_owned(),
            open,
        };
        let live = self.live_rows(cx);
        let closed = self.saved.iter().filter(|s| live_of(&live, &s.session_id).is_none());
        let open = self.store.read(cx).chats.rows();
        open.map(|c| name(&c.id, &c.title, &c.cwd, true))
            .chain(closed.map(|s| name(&s.session_id, &s.title, &s.cwd, false)))
            .collect()
    }

    // The chat list beside whatever page shows.
    pub fn show_chats(&mut self, cx: &mut Context<Self>) {
        (self.view, self.ws_panel) = (View::Sessions, false);
        self.set_open(true);
        cx.notify();
    }

    pub fn open_page(&mut self, page: Page, cx: &mut Context<Self>) {
        self.walk.clear();
        if page == Page::GitHub {
            self.ws_panel = false;
            self.set_open(false);
            return self.show_view(View::GitHub, cx);
        }
        if self.page != page {
            self.beside = false;
        }
        self.page = page;
        if page.is_hub() {
            self.view = View::Codex;
            self.ws_panel = false;
        }
        if page.is_workspace() {
            self.ws_panel = true;
            self.shown = true;
        }
        cx.notify();
    }

    fn open(&self) -> bool {
        if self.page.stands_alone() {
            self.beside
        } else {
            self.shown
        }
    }

    // Closing a list beside a page that stands alone leaves it open for the pages after it.
    fn set_open(&mut self, on: bool) {
        self.beside = on;
        if on || !self.page.stands_alone() {
            self.shown = on;
        }
    }

    pub fn width(&self) -> Pixels {
        ACTIVITY_W + if self.open() { tokens::SIDEBAR_W } else { px(0.) }
    }

    pub fn toggle(&mut self, cx: &mut Context<Self>) {
        self.set_open(!self.open());
        cx.notify();
    }

    // The panel shows the workspace pane instead of a view.
    fn pane_shown(&self) -> bool {
        self.ws_panel && self.page.is_workspace() && self.pane.is_some()
    }

    fn show_view(&mut self, view: View, cx: &mut Context<Self>) {
        let was_pane = self.pane_shown();
        self.ws_panel = false;
        if self.open() && self.view == view && !was_pane {
            self.set_open(false);
        } else {
            self.view = view;
            self.set_open(true);
            if view == View::Codex && !self.page.is_hub() {
                self.page = Page::Home;
            }
            if view == View::GitHub
                && let Some(p) = &self.pulls
            {
                p.update(cx, |p, cx| p.load(false, cx));
            }
        }
        cx.notify();
    }

    // Opens the Sessions view, keeping it open when it already shows.
    pub fn show_sessions(&mut self, cx: &mut Context<Self>) {
        if !(self.open() && self.view == View::Sessions && !self.pane_shown()) {
            self.show_view(View::Sessions, cx);
        }
    }

    fn footer(&self, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_4)
            .h(tokens::H_HEADER)
            .px(tokens::SPACE_8)
            .child(
                parts::act("foot-help", "question", &c)
                    .tip("Help")
                    .on_click(|_, window, cx| window.dispatch_action(Box::new(crate::shell::OpenPalette), cx)),
            )
    }

    // The saved chats that match the search, and the search in lower case.
    fn matching(&self, cx: &App) -> (Vec<SavedSession>, String) {
        let q = self.filter.read(cx).value().to_lowercase();
        let hit = |s: &&SavedSession| q.is_empty() || s.title.to_lowercase().contains(&q);
        (self.saved.iter().filter(hit).cloned().collect(), q)
    }

    fn group_open(&self, g: &projects::Group, q: &str, now: f64, cx: &App) -> bool {
        let live = &self.store.read(cx).chats.live;
        let busy = live.iter().any(|l| projects::inside(&l.cwd, g.cwd));
        let last = g.rows.first().map_or(0.0, |r| r.chat.last_modified);
        !q.is_empty() || (projects::idle(busy, last, now) == self.folded.iter().any(|f| f == g.cwd))
    }

    // Whether a chat another one started shows under it while folded.
    fn calls(&self, id: &str, live: &[(&str, &LiveChat)]) -> bool {
        let saved = self.saved.iter().find(|s| s.session_id == id);
        Mark::of(saved, live_of(live, id)).calls().is_some()
    }

    // The saved id of the chat the main area shows.
    fn viewing(&self, cx: &App) -> Option<String> {
        let open = self.store.read(cx).chat_id();
        let row = self.live_rows(cx).into_iter().find(|(_, l)| l.id == open);
        row.map(|(id, _)| id.to_owned())
    }

    // Up and Down open the next page in the Codex view, and move a cursor over the chats in Sessions, where Enter opens:
    // opening each chat passed would start an agent for it.
    fn select(&mut self, delta: i32, cx: &mut Context<Self>) {
        if self.view == View::Codex {
            let pages: Vec<Page> = CODEX.iter().flat_map(|(_, rows)| rows.iter().map(|r| r.1)).collect();
            let names: Vec<&str> = pages.iter().map(|p| p.name()).collect();
            let next = step(&names, Some(self.page.name()), delta);
            if let Some(page) = pages.iter().find(|p| Some(p.name()) == next) {
                self.open_page(*page, cx);
            }
            return;
        }
        if self.view != View::Sessions || self.pane_shown() {
            return;
        }
        let (chats, q) = self.matching(cx);
        let now = now();
        let live = self.live_rows(cx);
        let ids = projects::listed(
            &projects::groups(&chats),
            |g| self.group_open(g, &q, now, cx),
            &self.unfolded,
            |id| self.calls(id, &live),
        );
        let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
        let held = self.cursor.clone().filter(|c| ids.contains(&c.as_str()));
        let current = held.or_else(|| self.viewing(cx));
        self.cursor = step(&ids, current.as_deref(), delta).map(str::to_owned);
        self.reveal.set(true);
        cx.notify();
    }

    // Lies over the cursor's row and scrolls the list just enough to show it after an arrow key.
    fn revealer(&self) -> impl IntoElement + use<> {
        let (reveal, scroll) = (self.reveal.clone(), self.scroll.clone());
        let place = move |row: Bounds<Pixels>, window: &mut Window, _: &mut App| {
            let view = scroll.bounds();
            let by = if row.top() < view.top() {
                view.top() - row.top()
            } else {
                (view.bottom() - row.bottom()).min(px(0.))
            };
            if reveal.take() && by != px(0.) {
                scroll.set_offset(scroll.offset() + point(px(0.), by));
                window.refresh();
            }
        };
        canvas(place, |_, (), _, _| {}).absolute().inset_0()
    }

    fn open_cursor(&mut self, cx: &mut Context<Self>) {
        if self.view == View::Sessions
            && !self.pane_shown()
            && let Some(id) = self.cursor.clone()
        {
            self.open_saved(&id, cx);
        }
    }

    fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
        svg().path(icons::path(name)).size(size).flex_none().text_color(color)
    }

    fn activity(&self, id: &str, icon: &str, on: bool, c: &crate::theme::Colors) -> Stateful<Div> {
        // These glyphs fill their box; the others leave a margin and show 16px of 18.
        let size = match icon {
            "files" | "git-branch" | "source-control" | "github" | "settings-gear" => px(16.),
            _ => px(18.),
        };
        div()
            .id(SharedString::from(format!("act-{id}")))
            .relative()
            .flex()
            .items_center()
            .justify_center()
            .w_full()
            .h(px(40.))
            .flex_none()
            .cursor_pointer()
            .group("activity")
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_center()
                    .size(px(36.))
                    .rounded(px(9.))
                    .border_1()
                    .border_color(if on { c.border_strong } else { transparent_black() })
                    .when(on, |d| d.bg(c.list_selected))
                    .when(!on, |d| d.group_hover("activity", |d| d.bg(c.list_hover)))
                    .child(Self::icon(icon, size, if on { c.fg } else { c.fg_muted })),
            )
            .when(on, |d| {
                d.child(
                    div()
                        .absolute()
                        .left_0()
                        .top(px(10.))
                        .w(px(3.))
                        .h(px(20.))
                        .rounded_r(px(3.))
                        .bg(c.fg),
                )
            })
    }

    fn divider(c: &crate::theme::Colors) -> Div {
        div()
            .flex_none()
            .w(tokens::SPACE_24)
            .h(px(1.))
            .my(tokens::SPACE_4)
            .mx_auto()
            .bg(c.border)
    }

    fn activity_bar(&self, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let views = VIEWS.iter().map(|&(icon, name, target)| {
            let on = match target {
                Target::View(View::Codex) => self.page.is_hub(),
                Target::View(v) => self.open() && self.view == v && !self.pane_shown(),
                Target::Page(p) => self.shown && self.pane_shown() && self.page == p,
            };
            self.activity(name, icon, on, &c)
                .on_click(cx.listener(move |s, _, _, cx| match target {
                    Target::View(v) => s.show_view(v, cx),
                    Target::Page(p) => s.open_page(p, cx),
                }))
        });
        let page = |&(icon, page): &(&'static str, Page)| {
            self.activity(page.name(), icon, self.page == page, &c)
                .on_click(cx.listener(move |s, _, _, cx| s.open_page(page, cx)))
        };
        let [pages @ .., settings] = &PAGE_ICONS;
        // Settings stays at the foot; in a low window the rest scrolls above it.
        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(ACTIVITY_W)
            .h_full()
            .bg(c.surf_chrome)
            .border_r_1()
            .border_color(c.border)
            .child(
                div()
                    .id("activity-bar")
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .child(
                        self.activity("toggle", "layout-sidebar-left", false, &c)
                            .on_click(cx.listener(|s, _, _, cx| s.toggle(cx))),
                    )
                    .child(Self::divider(&c))
                    .children(views)
                    .child(Self::divider(&c))
                    .children(pages.iter().map(page)),
            )
            .child(page(settings))
    }

    fn codex_view(&self, focused: bool, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut list = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_2)
            .child(parts::title("Codex", &c));
        for (head, rows) in CODEX {
            if !head.is_empty() {
                list = list.child(parts::section(head, head, None, &c).mt(tokens::SPACE_8));
            }
            for &(icon, page) in rows {
                let on = self.page == page;
                list = list.child(
                    div()
                        .id(SharedString::from(format!("page-{}", page.name())))
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_6)
                        .h(tokens::H_NAV)
                        .mx(parts::ROW_INSET)
                        .px(parts::INSET - parts::ROW_INSET)
                        .rounded(tokens::R_ROW)
                        .cursor_pointer()
                        .when(on, |d| {
                            d.bg(if focused {
                                c.list_focus_selected
                            } else {
                                c.list_selected
                            })
                            .text_color(c.fg_strong)
                            .font_weight(FontWeight::MEDIUM)
                        })
                        .when(!on, |d| d.text_color(c.fg).hover(|d| d.bg(c.list_hover)))
                        .child(Self::icon(icon, px(16.), if on { c.accent } else { c.fg_muted }))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .overflow_hidden()
                                .text_ellipsis()
                                .whitespace_nowrap()
                                .child(title(page)),
                        )
                        .on_click(cx.listener(move |s, _, window, cx| {
                            s.focus.focus(window, cx);
                            s.open_page(page, cx);
                        })),
                );
            }
        }
        list
    }

    fn dot(state: RowState, c: &crate::theme::Colors) -> AnyElement {
        let dot = |color| div().size(tokens::SPACE_6).rounded_full().bg(color).into_any_element();
        match state {
            RowState::Running => dot(c.agent),
            RowState::Needs => dot(c.accent),
            RowState::Failed => dot(c.err),
            RowState::Finished => dot(c.ok),
        }
    }

    fn chat_row(&self, row: ChatRow, viewing: Option<&str>, focused: bool, cx: &Context<Self>) -> AnyElement {
        let ChatRow {
            chat,
            live,
            under,
            started,
            menu,
        } = row;
        let c = Theme::of(cx).c;
        let on = viewing == Some(chat.session_id.as_str()) && self.page == Page::Chat;
        let mark = menu.mark;
        let state = mark.state;
        let renaming = self.renaming.as_ref().filter(|r| r.id == chat.session_id);
        let work = live.filter(|_| state == Some(RowState::Running)).map(work_lines);
        let last = live.map_or(0.0, |l| l.last_active as f64).max(chat.last_modified);
        let open = self.unfolded.contains(&chat.session_id);
        let indent = if started { tokens::SPACE_16 } else { px(0.) };
        let id = chat.session_id.clone();
        let fold_id = id.clone();
        let menu_open = self.menu_of.as_ref() == Some(&id);
        let cursor = focused && self.cursor.as_deref() == Some(chat.session_id.as_str());
        let row = parts::chat_row(
            SharedString::from(format!("chat-{id}")),
            px(10.) + indent,
            tokens::SPACE_4,
        )
        .relative()
        .cursor_pointer()
        .when(on, |d| d.bg(c.list_selected))
        .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
        .when(cursor, |d| d.bg(c.list_focus_selected).child(self.revealer()))
        .child(
            div()
                .id(SharedString::from(format!("fold-{id}")))
                .w(px(16.))
                .h(px(22.))
                .flex()
                .items_center()
                .flex_none()
                .when(under > 0, |d| {
                    d.child(Self::icon(
                        if open { "chevron-down" } else { "chevron-right" },
                        px(14.),
                        c.fg_muted,
                    ))
                    .on_click(cx.listener(move |s, _, _, cx| {
                        cx.stop_propagation();
                        if let Some(i) = s.unfolded.iter().position(|x| *x == fold_id) {
                            s.unfolded.remove(i);
                        } else {
                            s.unfolded.push(fold_id.clone());
                        }
                        cx.notify();
                    }))
                }),
        )
        .child(
            div()
                .w(px(16.))
                .h(px(22.))
                .flex()
                .items_center()
                .flex_none()
                .children(state.map(|s| Self::dot(s, &c))),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(match renaming {
                    Some(r) => r.field(cx).into_any_element(),
                    None => div()
                        .line_clamp(2)
                        .text_ellipsis()
                        .when(mark.news(), |d| {
                            d.font_weight(FontWeight::MEDIUM).text_color(c.fg_strong)
                        })
                        .child(if chat.title.is_empty() {
                            "New chat".to_string()
                        } else {
                            chat.title.clone()
                        })
                        .into_any_element(),
                })
                .children(work.into_iter().flatten().map(|line| {
                    div()
                        .truncate()
                        .text_size(tokens::TEXT_META)
                        .text_color(c.fg_muted)
                        .child(line)
                })),
        )
        .child(
            div()
                .flex_none()
                .h(px(22.))
                .pr(tokens::SPACE_4)
                .flex()
                .items_center()
                .text_size(tokens::TEXT_META)
                .text_color(c.fg_muted)
                .relative()
                .min_w(px(22.))
                .justify_end()
                .child(
                    div()
                        .when(menu_open, |d| d.opacity(0.))
                        .group_hover(kit::ROW_GROUP, |s| s.opacity(0.))
                        .child(projects::ago(now() - last)),
                )
                .child(menu.clone().button(menu_open, cx.entity())),
        );
        if renaming.is_some() {
            return row.into_any_element();
        }
        row.on_click(cx.listener(move |s, _, window, cx| {
            s.focus.focus(window, cx);
            s.cursor = Some(id.clone());
            s.open_saved(&id, cx);
        }))
        .context_menu(menu.build(cx.entity()))
        .into_any_element()
    }

    fn sessions_view(&self, focused: bool, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now();
        let viewing = self.viewing(cx);
        let (chats, q) = self.matching(cx);
        let live = self.live_rows(cx);
        let mut list = div().flex().flex_col();
        for g in projects::groups(&chats) {
            let open = self.group_open(&g, &q, now, cx);
            // A folded project shows the most urgent state of the chats it hides.
            let rows = g
                .rows
                .iter()
                .flat_map(|r| std::iter::once(r.chat).chain(r.under.iter().copied()));
            let hidden = rows
                .filter(|_| !open)
                .map(|s| Mark::of(Some(s), live_of(&live, &s.session_id)))
                .collect::<Vec<_>>();
            let hidden = rules::folded(&hidden);
            let key = g.cwd.to_owned();
            let start = key.clone();
            let group: SharedString = format!("group-{key}").into();
            list = list.child(
                div()
                    .id(group.clone())
                    .group(group.clone())
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .h(tokens::H_NAV)
                    .mt(tokens::SPACE_2)
                    .mx(parts::ROW_INSET)
                    .px(parts::INSET - parts::ROW_INSET)
                    .rounded(tokens::R_ROW)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .child(Self::icon(
                        if open { "folder-opened" } else { "folder" },
                        px(16.),
                        c.fg_muted,
                    ))
                    .child(div().flex_1().font_weight(FontWeight::MEDIUM).child(g.name.to_owned()))
                    .children(hidden.map(|s| Self::dot(s, &c)))
                    .child(
                        div().invisible().group_hover(group, |s| s.visible()).child(
                            parts::act(SharedString::from(format!("group-new-{key}")), "add", &c)
                                .tip("New chat in this project")
                                .on_click(cx.listener(move |s, _, _, cx| {
                                    cx.stop_propagation();
                                    s.new_in(&start, cx);
                                })),
                        ),
                    )
                    .on_click(cx.listener(move |s, _, _, cx| {
                        if let Some(i) = s.folded.iter().position(|f| *f == key) {
                            s.folded.remove(i);
                        } else {
                            s.folded.push(key.clone());
                        }
                        cx.notify();
                    })),
            );
            if !open {
                continue;
            }
            for row in &g.rows {
                let of = |id: &str| live_of(&live, id);
                let row_live = of(&row.chat.session_id);
                let view = viewing.as_deref();
                let menu = |chat: &SavedSession| row_menu::Menu {
                    id: chat.session_id.clone(),
                    title: chat.title.clone(),
                    mark: Mark::of(Some(chat), of(&chat.session_id)),
                    alone: projects::started(chat, &self.saved),
                    deletable: projects::deletable(chat, &self.saved, |id| of(id).is_some_and(rules::busy)),
                };
                let first = ChatRow {
                    chat: row.chat,
                    live: row_live,
                    under: row.under.len(),
                    started: false,
                    menu: menu(row.chat),
                };
                list = list.child(self.chat_row(first, view, focused, cx));
                for u in projects::under(row, &self.unfolded, |id| self.calls(id, &live)) {
                    let row = ChatRow {
                        chat: u,
                        live: of(&u.session_id),
                        under: 0,
                        started: true,
                        menu: menu(u),
                    };
                    list = list.child(self.chat_row(row, view, focused, cx));
                }
            }
        }
        let head = parts::section("projects", "Projects", None, &c)
            .child(
                parts::act("projects-new", "add", &c)
                    .tip("New chat here (⌘N)")
                    .on_click(cx.listener(|s, _, _, cx| s.new_here(cx))),
            )
            .child(
                parts::act("projects-folder", "new-folder", &c)
                    .tip("Start a chat in a folder")
                    .on_click(cx.listener(|_, _, _, cx| {
                        let pick = cx.prompt_for_paths(PathPromptOptions {
                            files: false,
                            directories: true,
                            multiple: false,
                            prompt: Some("Start a chat".into()),
                        });
                        cx.spawn(async move |this, cx| {
                            if let Ok(Ok(Some(paths))) = pick.await
                                && let Some(p) = paths.first()
                            {
                                let cwd = p.to_string_lossy().into_owned();
                                let _ = this.update(cx, |s, cx| s.new_in(&cwd, cx));
                            }
                        })
                        .detach();
                    })),
            );
        div()
            .flex()
            .flex_col()
            .child(parts::search(&self.filter, &c).mt(tokens::SPACE_8).mb(tokens::SPACE_4))
            .child(head)
            .child(list)
            .children(self.bin_el(&q, now, &c, cx))
    }

    // The Bin fold: binned chats with the time left and a Restore button.
    fn bin_el(&self, q: &str, now: f64, c: &crate::theme::Colors, cx: &Context<Self>) -> Option<Div> {
        let shown: Vec<&Binned> = self
            .bin
            .iter()
            .filter(|b| q.is_empty() || b.title.to_lowercase().contains(q))
            .collect();
        if shown.is_empty() {
            return None;
        }
        let open = self.bin_open;
        let rows = shown.into_iter().filter(|_| open).map(|b| {
            let id = b.session_id.clone();
            let repo = b.cwd.rsplit('/').next().unwrap_or("").to_owned();
            parts::chat_row(SharedString::from(format!("bin-{id}")), px(30.), tokens::SPACE_6)
                .hover(|d| d.bg(c.list_hover))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .flex_1()
                        .min_w_0()
                        .child(
                            div()
                                .line_clamp(2)
                                .text_ellipsis()
                                .text_color(c.fg_muted)
                                .child(b.title.clone()),
                        )
                        .child(
                            div()
                                .text_size(tokens::TEXT_META)
                                .text_color(c.fg_muted)
                                .child(format!("{repo} · {}", projects::bin_left(b.deleted_at, now))),
                        ),
                )
                .child(
                    div().invisible().group_hover(kit::ROW_GROUP, |s| s.visible()).child(
                        parts::act(SharedString::from(format!("bin-restore-{id}")), "discard", c)
                            .tip("Restore")
                            .on_click(cx.listener(move |s, _, _, cx| s.restore(id.clone(), cx))),
                    ),
                )
        });
        Some(
            div()
                .flex()
                .flex_col()
                .mt(tokens::SPACE_8)
                .pt(tokens::SPACE_4)
                .border_t_1()
                .border_color(c.border)
                .child(
                    parts::section("bin", "Bin", Some(open), c)
                        .text_color(c.fg_muted)
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.bin_open = !s.bin_open;
                            cx.notify();
                        })),
                )
                .children(rows),
        )
    }

    fn restore(&mut self, id: String, cx: &mut Context<Self>) {
        let api = self.store.read(cx).api();
        cx.spawn(async move |this, cx| {
            let done = cx.background_spawn(async move { api.restore(&id).map(|_| id) }).await;
            let _ = this.update(cx, |s, cx| match done {
                Ok(id) => {
                    s.bin.retain(|b| b.session_id != id);
                    s.edited(cx);
                }
                Err(e) => s.say(format!("Not restored: {e}"), None, cx),
            });
        })
        .detach();
    }
}

impl Render for Sidebar {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("sidebar", cx);
        let c = Theme::of(cx).c;
        let focused = self.focus.is_focused(window);
        let store = self.store.read(cx);
        // The chat the store shows settles the selection once its init is in.
        if store.chats.settled && self.opened.as_deref() == Some(store.chat_id()) {
            self.opened = None;
        }
        let linked = store.linked;
        let pane = self.pane.clone().filter(|_| self.pane_shown());
        let panel = self.open().then(|| {
            let own: Option<AnyView> = match self.view {
                View::GitHub => self.pulls.clone().map(Into::into),
                View::Workspace => Some(self.workspace.clone().into()),
                _ => None,
            };
            if let Some(pane) = pane.or(own) {
                return div()
                    .flex()
                    .flex_col()
                    .w(tokens::SIDEBAR_W)
                    .h_full()
                    .bg(c.surf_sidebar)
                    .border_r_1()
                    .border_color(c.border)
                    .child(pane);
            }
            div()
                .flex()
                .flex_col()
                .w(tokens::SIDEBAR_W)
                .h_full()
                .bg(c.surf_sidebar)
                .border_r_1()
                .border_color(c.border)
                .child(
                    div()
                        .relative()
                        .flex()
                        .flex_col()
                        .flex_1()
                        .min_h_0()
                        .child(
                            div()
                                .id("sidebar-rows")
                                .flex_1()
                                .overflow_y_scroll()
                                .track_scroll(&self.scroll)
                                .pb(tokens::SPACE_8)
                                .child(match self.view {
                                    View::Codex => self.codex_view(focused, cx),
                                    _ => self.sessions_view(focused, cx),
                                }),
                        )
                        .when(self.view == View::Sessions, |d| d.children(self.note_el(&c, cx))),
                )
                .when(!linked, |d| {
                    d.child(
                        div()
                            .px(tokens::SPACE_16)
                            .text_size(tokens::TEXT_META)
                            .text_color(c.fg_muted)
                            .child("Connecting"),
                    )
                })
                .when(self.view == View::Sessions, |d| d.child(self.footer(cx)))
        });
        div()
            .id("sidebar")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|s, _: &SelectPrev, _, cx| s.select(-1, cx)))
            .on_action(cx.listener(|s, _: &SelectNext, _, cx| s.select(1, cx)))
            .on_action(cx.listener(|s, _: &OpenSelected, _, cx| s.open_cursor(cx)))
            .flex()
            .h_full()
            .child(self.activity_bar(cx))
            .children(panel)
    }
}
