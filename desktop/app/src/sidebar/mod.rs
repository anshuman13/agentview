// The activity bar and the sidebar beside it: the Mordin view (hub pages), GitHub pull requests, Sessions (what needs you,
// then the chats by project).
mod all;
mod folders;
mod list_page;
pub mod parts;
pub mod projects;
mod row_menu;
mod rules;
mod sessions;

use crate::theme::kit::Tip as _;
pub use all::AllChats;
pub(crate) use all::rules::{marks, words};
pub use folders::{Places, chat_place};
use projects::Stand;
use rules::Mark;
pub use rules::{NeedsRow, RowState, next_waiting, row_state, step};

pub use folders::is_personal;
use gpui_kit::prelude::*;
use gpui_kit::*;
pub use list_page::ListPage;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use serde_json::{Value, json};

use crate::net::{Binned, SavedSession};
use crate::protocol::LiveChat;
use crate::settings::prefs::Prefs;
use crate::shell::frames;
use crate::shell::wake::{self, Every, Scope};
use crate::store::{Changed, Kept, Marked, Restored, Store, ToAllChats};
use crate::theme::icons;
use crate::theme::{Theme, tokens};

actions!(sidebar, [SelectPrev, SelectNext, OpenSelected]);

const CONTEXT: &str = "Sidebar";
const ACTIVITY_W: Pixels = px(48.);

// The list's width: at most 30% of a small window, so that the page beside it keeps the most of it.
fn list_w(window: Pixels) -> Pixels {
    tokens::SIDEBAR_W.min(window * 0.3)
}

// The page rows in sidebar order with their titles.
pub const PAGES: [(Page, &str); 24] = [
    (Page::Home, "Home"),
    (Page::Tasks, "Tasks"),
    (Page::Meetings, "Meetings"),
    (Page::Wiki, "Library"),
    (Page::Memory, "Memory"),
    (Page::Board, "Board"),
    (Page::Projects, "Projects"),
    (Page::Jobs, "Routines"),
    (Page::HubSearch, "Search Mordin"),
    (Page::Summary, "Slack summary"),
    (Page::Finance, "Finance"),
    (Page::Travel, "Travel"),
    (Page::Files, "Explorer"),
    (Page::Search, "Search"),
    (Page::Changes, "Source control"),
    (Page::Deploy, "Deploy"),
    (Page::GitHub, "Pull requests"),
    (Page::Mcp, "MCP servers"),
    (Page::Usage, "Usage"),
    (Page::Settings, "Settings"),
    (Page::Design, "Design system"),
    (Page::Sketches, "Sketches"),
    (Page::Needs, "Needs you"),
    (Page::AllChats, "All chats"),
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
    Projects,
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
    // Every chat that waits for you.
    Needs,
    // Any chat, also an archived one.
    AllChats,
    // Every chat of one project, `Sidebar::project`. Not a page to go to by name.
    Project,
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
            Page::Projects => "projects",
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
            Page::Needs => "needs",
            Page::AllChats => "all-chats",
            Page::Project => "project",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        PAGES.iter().map(|(p, _)| *p).find(|p| p.name() == name)
    }

    // A page with nothing in the side lists: they close while it shows, and come back after it.
    fn stands_alone(self) -> bool {
        matches!(
            self,
            Page::Memory
                | Page::Finance
                | Page::Travel
                | Page::Usage
                | Page::Sketches
                | Page::Settings
                | Page::Mcp
                | Page::Design
        )
    }

    // Hub pages show the Ask bar under them.
    pub fn is_workspace(self) -> bool {
        matches!(self, Page::Files | Page::Search | Page::Changes)
    }

    // A list of chats, with the Sessions list beside it.
    pub fn lists_chats(self) -> bool {
        matches!(self, Page::Needs | Page::AllChats | Page::Project)
    }

    // The Board and Projects show the same tasks, with one list of them at the side.
    pub fn has_board(self) -> bool {
        matches!(self, Page::Board | Page::Projects)
    }

    pub fn is_hub(self) -> bool {
        matches!(
            self,
            Page::Home
                | Page::Tasks
                | Page::Meetings
                | Page::Wiki
                | Page::Board
                | Page::Projects
                | Page::Jobs
                | Page::HubSearch
                | Page::Summary
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum View {
    Codex,
    Sessions,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Target {
    View(View),
    Page(Page),
}

// The activity bar after the sidebar toggle: views, then pages, as web's ActivityBar.
const VIEWS: [(&str, &str, Target); 5] = [
    ("sparkle", "Mordin", Target::View(View::Codex)),
    ("files", "Explorer", Target::Page(Page::Files)),
    ("source-control", "Source control", Target::Page(Page::Changes)),
    ("github", "GitHub pull requests", Target::Page(Page::GitHub)),
    ("comment-discussion", "Sessions", Target::View(View::Sessions)),
];
const PAGE_ICONS: [(&str, Page); 6] = [
    ("lightbulb", Page::Memory),
    ("paintcan", Page::Sketches),
    ("briefcase", Page::Travel),
    ("graph-line", Page::Finance),
    ("graph", Page::Usage),
    ("settings-gear", Page::Settings),
];
// The Mordin view's rows by section.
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
    (
        "Planning",
        &[
            ("project", Page::Board),
            ("project-empty", Page::Projects),
            ("history", Page::Jobs),
        ],
    ),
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
    // The Mordin list was closed. It has its own state, so an opened editor or chat list does not bring it back.
    pub mordin_closed: bool,
    // Home shows a page that Tasks opened, so the row of Tasks is the marked one.
    under_tasks: bool,
    // A list was opened beside a page that stands alone, until you go to another page.
    beside: bool,
    // The workspace pane (Explorer, Search or Source Control) the shell puts in the panel for workspace pages.
    pub pane: Option<AnyView>,
    // The Pull requests page's own list, in place of the chats while the page shows.
    pub pulls: Option<AnyView>,
    // The Board's tasks, while one of them is open.
    pub board: Option<AnyView>,
    // The repos and worktrees, by which the chats stand in projects.
    places: Places,
    _places: Entity<Every>,
    // The personal projects show instead of those of work.
    personal: bool,
    // The archived chats, None until they are read.
    bin: Option<Vec<Binned>>,
    // The last read of them failed.
    bin_failed: bool,
    ws_panel: bool,
    // The chat last opened here, shown before its init arrives.
    opened: Option<String>,
    saved: Vec<SavedSession>,
    // The saved chats were read once.
    pub read: bool,
    // The last read of them failed.
    failed: bool,
    filter: Entity<InputState>,
    // The search field shows over the list.
    searching: bool,
    // The projects you folded (true) or opened yourself, by folder.
    pub folds: BTreeMap<String, bool>,
    // The folder of the project whose page shows.
    pub project: String,
    // The listed sessions of the pinned chats, and of the muted ones.
    pins: Vec<String>,
    mutes: Vec<String>,
    unfolded: Vec<String>,
    // The Sessions row the arrow keys are on, by session id; Enter opens it.
    cursor: Option<String>,
    // An arrow key moved the cursor, so its row scrolls into view when it is drawn.
    reveal: Rc<Cell<bool>>,
    scroll: ScrollHandle,
    _subs: [Subscription; 6],
    // Reads the saved chats and the bin, also when a live chat changes what is saved.
    poll: Entity<Every>,
    live: Vec<Saved>,
    now: Now,
    // The ages as last drawn, which change by themselves.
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
    crate::theme::dialog::init(cx);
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

// Each live chat with the listed session it belongs to. An archived one that is open to read stands in no list.
fn live_rows<'a>(saved: &'a [SavedSession], live: &'a [LiveChat]) -> Vec<(&'a str, &'a LiveChat)> {
    live.iter()
        .filter(|l| !l.archived)
        .filter_map(|l| {
            let listed = |id: &&str| saved.iter().any(|s| s.session_id == **id);
            let now = l.session_id.as_deref();
            // A session just cleared is not saved yet; the chat's first one is.
            let id = now.filter(listed).or(l.first_session.as_deref()).or(now)?;
            Some((projects::root(saved, id), l))
        })
        .collect()
}

// The icon of the Explorer or Source control was clicked, also when it shows already: its list takes the keys.
pub struct ListClicked(pub Page);

// The icon of the page that shows was clicked: it closes its open item.
pub struct ClickedAgain;

impl EventEmitter<ClickedAgain> for Sidebar {}

impl EventEmitter<ListClicked> for Sidebar {}

// A new chat was started, so its box takes the keys.
pub struct Started;

impl EventEmitter<Started> for Sidebar {}

impl Sidebar {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let filter = cx.new(|cx| InputState::new(window, cx).placeholder("Search chats"));
        let poll = wake::every(Duration::from_secs(60), Scope::Window, cx, |s, cx| s.load_saved(cx));
        let sessions = Scope::Panel(View::Sessions);
        let places = wake::every(Duration::from_secs(60), sessions, cx, |s, cx| s.load_places(cx));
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
                cx.subscribe(&store, |s, _, k: &Kept, cx| {
                    s.edits += 1;
                    s.keep_lists(Some(k.pins.clone()), Some(k.mutes.clone()), cx);
                }),
                cx.subscribe(&store, |s, _, back: &Restored, cx| {
                    s.unlist(Some(std::slice::from_ref(&back.0)));
                    s.edited(cx);
                }),
                cx.subscribe(&store, |s, _, _: &ToAllChats, cx| s.open_page(Page::AllChats, cx)),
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
            mordin_closed: Prefs::of(cx).mordin_closed,
            under_tasks: false,
            beside: false,
            pane: None,
            pulls: None,
            board: None,
            places: Places::default(),
            _places: places,
            personal: false,
            bin: None,
            bin_failed: false,
            ws_panel: false,
            opened: None,
            saved: Vec::new(),
            read: false,
            failed: false,
            filter,
            searching: false,
            folds: Prefs::of(cx).folds.clone(),
            project: String::new(),
            pins: Vec::new(),
            mutes: Vec::new(),
            unfolded: Vec::new(),
            cursor: None,
            reveal: Rc::default(),
            scroll: ScrollHandle::new(),
        }
    }

    fn load_saved(&self, cx: &mut Context<Self>) {
        let (api, edits) = (self.store.read(cx).api(), self.edits);
        cx.spawn(async move |this, cx| {
            let (saved, bin, pins, mutes) = cx
                .background_spawn(async move { (api.saved_sessions(), api.bin(), api.pins(), api.mutes()) })
                .await;
            let _ = this.update(cx, |s, cx| {
                if s.edits != edits {
                    return s.poll.update(cx, |p, cx| p.due(cx));
                }
                if s.failed != saved.is_err() {
                    s.failed = saved.is_err();
                    cx.notify();
                }
                if let Ok(v) = saved
                    && (s.saved != v || !s.read)
                {
                    (s.saved, s.read) = (v, true);
                    cx.notify();
                }
                s.keep_lists(pins, mutes, cx);
                if s.bin_failed != bin.is_err() {
                    s.bin_failed = bin.is_err();
                    cx.notify();
                }
                if let Some(bin) = bin.ok().filter(|b| s.bin.as_ref() != Some(b)) {
                    s.bin = Some(bin);
                    cx.notify();
                }
                let now = now();
                let ages = s.saved.iter().map(|c| projects::ago(now - c.last_modified)).collect();
                if s.ages != ages {
                    s.ages = ages;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    // The pins and mutes the server holds, by the row they are on. Without an answer they stay as they were.
    fn keep_lists(&mut self, pins: Option<Vec<String>>, mutes: Option<Vec<String>>, cx: &mut Context<Self>) {
        let rows = |ids: Vec<String>| -> Vec<String> {
            ids.iter()
                .map(|id| projects::root(&self.saved, id).to_owned())
                .collect()
        };
        let (pins, mutes) = (pins.map(rows), mutes.map(rows));
        if let Some(pins) = pins.filter(|p| self.pins != *p) {
            self.pins = pins;
            cx.notify();
        }
        if let Some(mutes) = mutes.filter(|m| self.mutes != *m) {
            self.mutes = mutes;
            cx.notify();
        }
    }

    fn load_places(&self, cx: &mut Context<Self>) {
        let api = self.store.read(cx).api();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move {
                let repos = api.repos().ok()?;
                Some(Places {
                    repos,
                    trees: api.worktrees(),
                    root: api.personal_root(),
                })
            });
            let got = got.await;
            let _ = this.update(cx, |s, cx| {
                // Without an answer the projects stay as they were.
                if let Some(places) = got.filter(|p| s.places != *p) {
                    s.places = places;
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
        if self.store.read(cx).fresh().is_some() {
            return None;
        }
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
            self.store.update(cx, |s, cx| {
                s.from_all = false;
                s.look(cx);
            });
        }
        cx.notify();
    }

    fn live_rows<'a>(&'a self, cx: &'a App) -> Vec<(&'a str, &'a LiveChat)> {
        live_rows(&self.saved, &self.store.read(cx).chats.live)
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
            "renaming": self.renaming.as_ref().map(|r| r.text(cx)),
            "menu": self.menu_of,
            "note": self.note.as_ref().map(|n| &n.text),
            "walk": self.walk,
            "icon": self.selected_icon().map(|t| match t {
                Target::View(View::Codex) => "mordin",
                Target::View(View::Sessions) => "sessions",
                Target::Page(p) => p.name(),
            }),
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

    // The page of a new chat in a folder.
    pub fn new_in(&mut self, cwd: &str, cx: &mut Context<Self>) {
        self.walk.clear();
        self.page = Page::Chat;
        self.opened = None;
        self.store.update(cx, |s, cx| s.new_in(cwd, cx));
        cx.emit(Started);
        cx.notify();
    }

    // The same beside the page that shows.
    pub fn new_beside(&mut self, cx: &mut Context<Self>) {
        let cwd = self.store.read(cx).box_session().cwd.clone().unwrap_or_default();
        self.opened = None;
        self.store.update(cx, |s, cx| s.new_in(&cwd, cx));
        cx.notify();
    }

    // A new chat in the open chat's folder.
    pub fn new_here(&mut self, cx: &mut Context<Self>) {
        let cwd = self.store.read(cx).box_session().cwd.clone().unwrap_or_default();
        self.new_in(&cwd, cx);
    }

    // Opens the next chat that needs you, failed or finished.
    pub fn open_next(&mut self, cx: &mut Context<Self>) {
        let mut walk = std::mem::take(&mut self.walk);
        if walk.is_empty() && self.page == Page::Chat {
            walk.extend(self.viewing(cx));
        }
        let rows = self.needs_you(cx);
        let calls = rows
            .iter()
            .filter(|(_, state)| !matches!(state, RowState::Running | RowState::Later));
        let order: Vec<&str> = calls.map(|(r, _)| r.row).collect();
        if let Some(id) = rules::next_need(&order, &mut walk).map(str::to_owned) {
            self.open_saved(&id, cx);
        }
        self.walk = walk;
    }

    // The name and folder of each project with chats, without the open chat's.
    pub fn other_projects(&self, cx: &App) -> Vec<(String, String)> {
        let here = self.store.read(cx).box_session().cwd.as_deref();
        let saved: Vec<&SavedSession> = self.saved.iter().collect();
        projects::groups(&saved, |cwd| self.places.home(cwd), Stand::saved)
            .into_iter()
            .filter(|g| Some(g.cwd) != here)
            .map(|g| (g.name.to_owned(), g.cwd.to_owned()))
            .collect()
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
        if self.page != page {
            self.beside = false;
        }
        self.page = page;
        if page.is_hub() {
            self.view = View::Codex;
            self.ws_panel = page.has_board() && self.board.is_some();
        }
        if page == Page::AllChats {
            self.poll.update(cx, |p, cx| p.due(cx));
        }
        if page.lists_chats() {
            (self.view, self.ws_panel) = (View::Sessions, false);
        }
        if page.is_workspace() || page == Page::GitHub {
            self.ws_panel = true;
            self.shown = true;
        }
        cx.notify();
    }

    pub fn mark_tasks(&mut self, on: bool, cx: &mut Context<Self>) {
        if self.under_tasks != on {
            self.under_tasks = on;
            cx.notify();
        }
    }

    // The page whose row is marked.
    pub fn marked(&self) -> Page {
        if self.page == Page::Home && self.under_tasks {
            Page::Tasks
        } else {
            self.page
        }
    }

    fn open(&self) -> bool {
        if self.page.stands_alone() {
            self.beside
        } else if self.lists_mordin() {
            !self.mordin_closed
        } else {
            self.shown
        }
    }

    // Closing a list beside a page that stands alone leaves it open for the pages after it.
    fn set_open(&mut self, on: bool) {
        self.beside = on;
        if on || !self.page.stands_alone() {
            if self.lists_mordin() {
                self.mordin_closed = !on;
            } else {
                self.shown = on;
            }
        }
    }

    // The Board's tasks have the place of Mordin's pages, and open and close with them.
    fn lists_mordin(&self) -> bool {
        self.view == View::Codex && (self.page.has_board() || !self.pane_shown())
    }

    // With the activity bar, in a window of that width.
    pub fn width(&self, window: Pixels) -> Pixels {
        ACTIVITY_W + if self.open() { list_w(window) } else { px(0.) }
    }

    pub fn toggle(&mut self, cx: &mut Context<Self>) {
        self.set_open(!self.open());
        cx.notify();
    }

    // A task opened on the Board: its list takes the place of Mordin's pages, until it closes or you ask for them.
    pub fn list_board(&mut self, list: Option<AnyView>, cx: &mut Context<Self>) {
        if self.page.has_board() {
            self.ws_panel = list.is_some();
        }
        self.board = list;
        cx.notify();
    }

    // The page's own list: the workspace pane, the pull requests or the Board's tasks.
    fn own_pane(&self) -> Option<&AnyView> {
        match self.page {
            Page::GitHub => self.pulls.as_ref(),
            Page::Board | Page::Projects => self.board.as_ref(),
            p if p.is_workspace() => self.pane.as_ref(),
            _ => None,
        }
    }

    // The panel shows the page's own list instead of a view.
    fn pane_shown(&self) -> bool {
        self.ws_panel && self.own_pane().is_some()
    }

    // That list is on screen.
    pub fn lists_page(&self) -> bool {
        self.open() && self.pane_shown()
    }

    // The list of the view is open, beside a page that goes with it.
    fn shows_view(&self, view: View) -> bool {
        self.open() && self.view == view && !self.pane_shown() && self.fits(view)
    }

    // The Mordin list goes with its pages, the chat lists with the chat and the editor.
    fn fits(&self, view: View) -> bool {
        match view {
            View::Codex => self.page.is_hub(),
            View::Sessions => self.page == Page::Chat || self.page.is_workspace() || self.page.lists_chats(),
        }
    }

    fn show_view(&mut self, view: View, cx: &mut Context<Self>) {
        if self.shows_view(view) {
            self.set_open(false);
        } else {
            let came = !self.fits(view);
            if came {
                self.walk.clear();
                self.page = if view == View::Codex { Page::Home } else { Page::Chat };
            }
            (self.view, self.ws_panel) = (view, false);
            // Coming to Mordin leaves its list as it was; the next click opens it.
            if !(came && view == View::Codex) {
                self.set_open(true);
            }
        }
        cx.notify();
    }

    // Opens the Sessions view, keeping it open when it already shows.
    pub fn show_sessions(&mut self, cx: &mut Context<Self>) {
        if !self.shows_view(View::Sessions) {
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

    // Whether a chat another one started shows under it while folded.
    fn calls(&self, id: &str, live: &[(&str, &LiveChat)]) -> bool {
        let saved = self.saved.iter().find(|s| s.session_id == id);
        Mark::of(saved, live_of(live, id)).calls().is_some()
    }

    // The saved id of the chat the main area shows.
    fn viewing(&self, cx: &App) -> Option<String> {
        let open = self.selected(cx)?;
        let row = self.live_rows(cx).into_iter().find(|(_, l)| l.id == open);
        row.map(|(id, _)| id.to_owned())
    }

    // Up and Down open the next page in the Mordin view, and move a cursor over the chats in Sessions, where Enter opens:
    // opening each chat passed would start an agent for it.
    fn select(&mut self, delta: i32, cx: &mut Context<Self>) {
        if self.page.has_board() && self.pane_shown() {
            return;
        }
        if self.view == View::Codex {
            let pages: Vec<Page> = CODEX.iter().flat_map(|(_, rows)| rows.iter().map(|r| r.1)).collect();
            let names: Vec<&str> = pages.iter().map(|p| p.name()).collect();
            let next = step(&names, Some(self.marked().name()), delta);
            if let Some(page) = pages.iter().find(|p| Some(p.name()) == next) {
                // From a page of Tasks up to Home, which is open already.
                if self.page == *page && self.marked() != *page {
                    cx.emit(ClickedAgain);
                }
                self.open_page(*page, cx);
            }
            return;
        }
        if self.view != View::Sessions || self.pane_shown() {
            return;
        }
        let now = now();
        let live = self.live_rows(cx);
        let q = self.query(cx);
        let list = self.listing(&live, &q, cx);
        let needs = rules::short(&list.needs, Self::needs_shown(&q)).0;
        let ids = projects::listed(
            &list.groups,
            |g| self.group_open(g, &q, now, cx),
            &self.unfolded,
            |id| self.calls(id, &live),
        );
        let ids: Vec<&str> = needs
            .iter()
            .map(|r| r.row)
            .chain(ids.iter().map(String::as_str))
            .collect();
        let held = self.cursor.clone().filter(|c| ids.contains(&c.as_str()));
        let current = held.or_else(|| self.viewing(cx));
        self.cursor = step(&ids, current.as_deref(), delta).map(str::to_owned);
        self.reveal.set(true);
        cx.notify();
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
        let name = format!("act-{id}");
        div()
            .id(SharedString::from(name.clone()))
            .debug_selector(|| name)
            .relative()
            .flex()
            .items_center()
            .justify_center()
            .w_full()
            .h(px(40.))
            // In a low window the icons move closer before the bar scrolls.
            .min_h(px(32.))
            .py(tokens::SPACE_2)
            .cursor_pointer()
            .group("activity")
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_center()
                    .w(px(36.))
                    .h_full()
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
                        .top(relative(0.25))
                        .w(px(3.))
                        .h(relative(0.5))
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

    // The one icon that is selected: the page's own, else the one of the open list.
    fn selected_icon(&self) -> Option<Target> {
        let page = self.page;
        if page.is_hub() {
            Some(Target::View(View::Codex))
        } else if page == Page::GitHub || PAGE_ICONS.iter().any(|(_, p)| *p == page) {
            Some(Target::Page(page))
        } else if page.lists_chats() {
            Some(Target::View(View::Sessions))
        } else if !self.open() {
            None
        } else if self.pane_shown() {
            Some(Target::Page(page))
        } else {
            Some(Target::View(self.view))
        }
    }

    fn activity_bar(&self, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let selected = self.selected_icon();
        let views = VIEWS.iter().map(|&(icon, name, target)| {
            self.activity(name, icon, selected == Some(target), &c)
                .on_click(cx.listener(move |s, _, _, cx| match target {
                    Target::View(v) => s.show_view(v, cx),
                    Target::Page(p) => {
                        s.open_page(p, cx);
                        if matches!(p, Page::Files | Page::Changes) {
                            cx.emit(ListClicked(p));
                        }
                    }
                }))
        });
        let page = |&(icon, page): &(&'static str, Page)| {
            self.activity(page.name(), icon, selected == Some(Target::Page(page)), &c)
                .on_click(cx.listener(move |s, _, _, cx| {
                    if s.page == page {
                        cx.emit(ClickedAgain);
                    }
                    s.open_page(page, cx);
                }))
        };
        let [pages @ .., settings] = &PAGE_ICONS;
        // Settings stays at the foot; in a very low window the rest scrolls above it.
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
                    .restrict_scroll_to_axis()
                    .child(
                        self.activity("toggle", "layout-sidebar-left", false, &c)
                            .tip(if self.open() {
                                "Close sidebar (⌘B)"
                            } else {
                                "Open sidebar (⌘B)"
                            })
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
        let mut list = div().flex().flex_col().gap(tokens::SPACE_2).child(
            parts::title("Mordin", &c).child(div().flex_1()).child(
                parts::act("mordin-close", "layout-sidebar-left", &c)
                    .debug_selector(|| "mordin-close".into())
                    .tip("Close sidebar (⌘B)")
                    .on_click(cx.listener(|s, _, _, cx| s.toggle(cx))),
            ),
        );
        for (head, rows) in CODEX {
            if !head.is_empty() {
                list = list.child(parts::section(head, head, None, &c).mt(tokens::SPACE_8));
            }
            for &(icon, page) in rows {
                let on = self.marked() == page;
                list = list.child(
                    parts::nav_row(format!("page-{}", page.name()), icon, title(page), (on, focused), &c)
                        .debug_selector(move || format!("page-{}", page.name()))
                        .on_click(cx.listener(move |s, _, window, cx| {
                            s.focus.focus(window, cx);
                            if s.page == page {
                                cx.emit(ClickedAgain);
                            }
                            s.open_page(page, cx);
                        })),
                );
            }
        }
        list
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
        let pane = self.own_pane().cloned().filter(|_| self.pane_shown());
        let list_w = list_w(window.viewport_size().width);
        let panel = self.open().then(|| {
            if let Some(pane) = pane {
                return div()
                    .flex()
                    .flex_col()
                    .w(list_w)
                    .h_full()
                    .bg(c.surf_sidebar)
                    .border_r_1()
                    .border_color(c.border)
                    .child(pane);
            }
            div()
                .flex()
                .flex_col()
                .w(list_w)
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
                                .restrict_scroll_to_axis()
                                .track_scroll(&self.scroll)
                                .pb(tokens::SPACE_8)
                                .child(match self.view {
                                    View::Codex => self.codex_view(focused, cx),
                                    _ => self.sessions_view(focused, cx),
                                }),
                        )
                        .when(self.view == View::Sessions, |d| {
                            d.children(self.note_el(window, &c, cx))
                        }),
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
            .on_action(cx.listener(|s, _: &OpenSelected, _, cx| {
                s.open_cursor(cx);
                // The shell hands the keys to the chat.
                cx.propagate();
            }))
            .flex()
            .h_full()
            .child(self.activity_bar(cx))
            .children(panel)
            .children(self.rename_el(cx))
    }
}
