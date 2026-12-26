// The one window: single instance, saved frame, theme from the macOS appearance, the quick entry key and the test
// bridge. Views go inside `Shell`.
pub mod bridge;
pub mod frame;
pub mod frames;
pub mod history;
pub mod instance;
pub mod link;
pub mod menubar;
mod quick;
mod repeat;
mod root;
mod settle;
mod statusbar;
mod steps;
pub mod swipe;
pub mod system;
mod titlebar;
pub(crate) mod update;
pub mod wake;
pub mod words;

use std::path::PathBuf;
use std::time::{Duration, Instant};

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use crate::chat::{self, Transcript};
use crate::design::Design;
use crate::design::step::ShowChat;
use crate::finance::{self, Finance};
use crate::held::Unsaved;
use crate::hub::Hub;
use crate::hub::ask::AskBar;
use crate::hub::board::{self, Board, BuildProject};
use crate::hub::home::{self, Go, GoThrough, Home, OpenMeeting, OpenTask, Said, Ticked};
use crate::hub::jobs::{self, Jobs};
use crate::hub::meetings::{self, Meetings};
use crate::hub::memory::{self, Memory, OpenSession};
use crate::hub::search::recent::Recents;
use crate::hub::search::rules::Kind;
use crate::hub::search::{self, HubSearch};
use crate::hub::setup::ShowSettings;
use crate::hub::summary::Summary;
use crate::hub::tasks::{self, Tasks};
use crate::hub::undo::Note;
use crate::hub::wiki::{self, AskChat, OpenMemory, Wiki};
use crate::needs::Needs;
use crate::net::in_flight;
use crate::ops::OpenChat;
use crate::ops::deploy::Deploy;
use crate::ops::mcp::{self, McpPage};
use crate::ops::pulls::{self, Pulls, StartChat};
use crate::ops::usage_page::UsagePage;
use crate::page_picture::{self, Taken};
use crate::page_text::PageText;
use crate::palette::{self, Closed, Palette, Run};
use crate::protocol::ClientMessage;
use crate::settings::Settings;
use crate::settings::prefs::{self, Prefs};
use crate::sidebar::{
    self, AllChats, ClickedAgain, ListClicked, ListPage, OpenSelected, PAGES, Page, RowState, Sidebar, Started,
};
use crate::sketches::{self, Sketches, rules::is_sketch_path};
use crate::store::{Changed, Drafts, LookAtPage, ShowFile, ShowRange, Store, UNDO};
use crate::theme::{Colors, Theme, keys, kit, tokens};
use crate::travel::{self, Travel};
use crate::workspace::editor::Placed;
use crate::workspace::files::Moved;
use crate::workspace::terminal::Folded;
use crate::workspace::{Opened, Pane, Workspace};
use bridge::{Click, Label, Press, Request, Route, Swipe, WindowTo};
use frame::Rect;
use frames::{Cause, Frames};
use history::{Place, Trail};
use quick::QuickEntry;
use root::Root;
use settle::{Seen, Settle};
use statusbar::StatusBar;
use titlebar::TitleBar;
use update::Restart;
use update::restart::{self, Return};
use words::Hit;

actions!(
    shell,
    [
        FocusComposer,
        GoToFile,
        FindInFiles,
        ReplaceInFiles,
        ShowExplorer,
        ShowChanges,
        FindInChat,
        ToggleTerminal,
        ToggleSidebar,
        OpenPalette,
        OpenSettings,
        NewChat,
        NextChat,
        Back,
        Forward,
        UndoLast,
        Quit
    ]
);

// Types a command into the chat's terminal: a `!` message or a code block's Run button.
#[derive(Debug, Clone, PartialEq, Action)]
#[action(namespace = shell, no_json)]
pub struct RunInTerminal {
    pub cmd: String,
}

pub struct Shell {
    store: Entity<Store>,
    titlebar: Entity<TitleBar>,
    sidebar: Entity<Sidebar>,
    statusbar: Entity<StatusBar>,
    transcript: Entity<Transcript>,
    workspace: Entity<Workspace>,
    hub: Entity<Hub>,
    // The hub's own, held here so that only a change of it draws the window again.
    unsynced: Option<String>,
    needs: Entity<Needs>,
    home: Entity<Home>,
    tasks: Entity<Tasks>,
    meetings: Entity<Meetings>,
    wiki: Entity<Wiki>,
    memory: Entity<Memory>,
    board: Entity<Board>,
    jobs: Entity<Jobs>,
    hub_search: Entity<HubSearch>,
    summary: Entity<Summary>,
    finance: Entity<Finance>,
    travel: Entity<Travel>,
    deploy: Entity<Deploy>,
    pulls: Entity<Pulls>,
    mcp: Entity<McpPage>,
    usage: Entity<UsagePage>,
    settings: Entity<Settings>,
    design: Entity<Design>,
    ask: Entity<AskBar>,
    sketches: Entity<Sketches>,
    chat_list: Entity<ListPage>,
    all_chats: Entity<AllChats>,
    palette: Entity<Palette>,
    // What the palette added, until another page shows.
    note: Note,
    note_leaves: Task<()>,
    page: Page,
    // The transcript is drawn, as `wake` was told.
    chat_shows: bool,
    // The chat's page shows, and nothing lies over it, as the design beside the chat was told.
    design_shows: (bool, bool),
    // The same for the Board, and for the page of a build.
    board_shows: bool,
    chat_clear: bool,
    focus: FocusHandle,
    drafts: Entity<Drafts>,
    quick: QuickEntry,
    dir: PathBuf,
    save: Option<Task<()>>,
    frames: Frames,
    trail: Trail,
    // The file Back or Forward shows once its chat is here.
    going: Option<Place>,
    // The edge that shows the swipe's arrow: true for back.
    edge: Option<bool>,
    _subs: Vec<Subscription>,
}

fn bindings() -> Vec<KeyBinding> {
    // Inside the window the key works even while another app holds the global one.
    vec![
        KeyBinding::new("cmd-shift-space", FocusComposer, None),
        KeyBinding::new("cmd-p", GoToFile, None),
        KeyBinding::new("cmd-shift-f", FindInFiles, None),
        KeyBinding::new("cmd-shift-h", ReplaceInFiles, None),
        KeyBinding::new("cmd-shift-e", ShowExplorer, None),
        KeyBinding::new("ctrl-shift-g", ShowChanges, None),
        KeyBinding::new("cmd-f", FindInChat, None),
        // On a page whose rows the arrows walk over; the pages with a cursor of their own bind it themselves.
        KeyBinding::new("/", FindInChat, Some("(Rows || Memory) && !Input")),
        // A binding for the whole window outranks an earlier one for a field, so the code editor's comes after it.
        KeyBinding::new("cmd-f", gpui_kit::component::input::Search, Some("CodeEditor > Input")),
        KeyBinding::new("cmd-j", ToggleTerminal, None),
        KeyBinding::new("cmd-b", ToggleSidebar, None),
        KeyBinding::new("cmd-shift-p", OpenPalette, None),
        KeyBinding::new("f1", OpenPalette, None),
        // In the terminal it clears.
        KeyBinding::new("cmd-k", OpenPalette, Some("!Terminal")),
        KeyBinding::new("cmd-n", NewChat, None),
        KeyBinding::new("cmd-shift-n", NextChat, None),
        // They come before the code editor's outdent and indent, which Tab keeps.
        KeyBinding::new("cmd-[", Back, None),
        KeyBinding::new("cmd-]", Forward, None),
        // A field, the editor and the terminal keep their own.
        KeyBinding::new("cmd-z", UndoLast, Some("!Input && !Terminal")),
        KeyBinding::new("cmd-,", OpenSettings, None),
        KeyBinding::new("cmd-q", Quit, None),
    ]
}

fn menus() -> [Menu; 2] {
    [
        Menu::new("Mekk").items([MenuItem::action("Quit Mekk", Quit)]),
        Menu::new("Go").items([MenuItem::action("Back", Back), MenuItem::action("Forward", Forward)]),
    ]
}

// Opens the window and wires the raise requests, the quick entry key and the bridge to it.
pub fn run(dir: PathBuf, raises: async_channel::Receiver<Option<link::Target>>, cx: &mut App) {
    init(cx);
    wake::init(cx);
    sidebar::init(cx);
    tasks::init(cx);
    meetings::init(cx);
    wiki::init(cx);
    memory::init(cx);
    chat::init(cx);
    board::init(cx);
    jobs::init(cx);
    search::init(cx);
    finance::init(cx);
    travel::init(cx);
    mcp::init(cx);
    crate::ops::deploy::init(cx);
    pulls::init(cx);
    sketches::init(cx);
    crate::design::init(cx);
    crate::settings::init(cx);
    crate::theme::fonts::load(cx);
    keys::init(cx);
    crate::workspace::editor::init(cx);
    crate::workspace::changes::init(cx);
    crate::workspace::files::init(cx);
    home::init(cx);
    cx.bind_keys(bindings());
    cx.set_menus(menus());
    cx.on_action(|_: &Quit, cx| cx.quit());
    cx.set_global(Unsaved::open(&dir));
    let back = restart::take(&dir);
    let show = !system::hidden() && !back.as_ref().is_some_and(|b| b.quiet);
    if back.is_none() {
        menubar::start();
    }
    if let Some(back) = &back {
        cx.set_global(back.clone());
    }
    let prefs = Prefs::load(&dir);
    prefs::apply(prefs, cx);
    Theme::follow(cx.window_appearance(), cx);
    let (quick, presses) = QuickEntry::register();
    let displays: Vec<Rect> = cx
        .primary_display()
        .into_iter()
        .chain(cx.displays())
        .map(|d| rect(d.bounds()))
        .collect();
    let saved = std::fs::read_to_string(dir.join(frame::FILE))
        .ok()
        .and_then(|t| frame::parse(&t));
    let options = WindowOptions {
        window_bounds: frame::place(saved, &displays).map(|f| WindowBounds::Windowed(bounds(f))),
        window_min_size: Some(size(px(frame::MIN_W as f32), px(frame::MIN_H as f32))),
        titlebar: Some(TitlebarOptions {
            title: Some("Mekk".into()),
            appears_transparent: true,
            traffic_light_position: Some(titlebar::LIGHTS),
        }),
        focus: show,
        show: !system::hidden(),
        ..Default::default()
    };
    let opened = open_window(options, cx, move |window, cx| {
        cx.new(|cx| Root::new(quick, dir, window, cx))
    });
    cx.on_window_closed(|cx, _| cx.quit()).detach();
    cx.spawn(async move |cx| {
        while presses.recv().await.is_ok() {
            cx.update(|cx| raise(true, cx));
        }
    })
    .detach();
    cx.spawn(async move |cx| {
        let Ok((handle, root)) = opened.await else {
            return;
        };
        if show {
            cx.update(|cx| cx.activate(true));
        }
        // Holds the shell, since a closed window drops its views before the app quits.
        let typed = root.clone();
        cx.update(|cx| {
            cx.on_app_quit(move |cx| {
                let shell = typed.read(cx).shell.clone();
                let held = shell.update(cx, |s, cx| {
                    s.save_typed(cx);
                    s.send_held(cx)
                });
                async move {
                    for answer in held {
                        answer.await;
                    }
                }
            })
            .detach();
        });
        // After a restart for an update the app shows what it showed before.
        if let Some(back) = back {
            cx.update(|cx| {
                let sidebar = root.read(cx).shell.read(cx).sidebar.clone();
                sidebar.update(cx, |b, cx| {
                    if !back.chat.is_empty() {
                        b.open_chat(&back.chat, cx);
                    }
                    if let Some(page) = Page::named(&back.page) {
                        b.open_page(page, cx);
                    }
                });
            });
        }
        // Links that arrive before the window is open wait in the channel.
        let linked = root.clone();
        cx.spawn(async move |cx| {
            while let Ok(asked) = raises.recv().await {
                cx.update(|cx| {
                    raise(false, cx);
                    let sidebar = linked.read(cx).shell.read(cx).sidebar.clone();
                    sidebar.update(cx, |b, cx| match asked {
                        Some(link::Target::Chat(id)) => b.open_chat(&id, cx),
                        Some(link::Target::Home) => {
                            // One of Home's pages may be open.
                            cx.emit(ClickedAgain);
                            b.open_page(Page::Home, cx);
                        }
                        None => {}
                    });
                });
            }
        })
        .detach();
        let requests = bridge::start();
        while let Ok(Request { route, reply }) = requests.recv().await {
            let out = match route {
                Route::Keys(keys) => keys
                    .iter()
                    .try_for_each(|k| press(handle, k, cx))
                    .map(|()| (200, format!("sent {} keys", keys.len()))),
                Route::Settle => settled(&root, handle, cx).await,
                route => handle.update(cx, |_, window, cx| {
                    let shell = root.read(cx).shell.clone();
                    answer(&shell, route, window, cx)
                }),
            };
            let _ = reply.send(out.unwrap_or((500, "window closed".to_string())));
        }
    })
    .detach();
}

// Brings the window to the front; with `focus` the composer takes the keys (the quick entry key).
pub fn raise(focus: bool, cx: &mut App) {
    if system::hidden() {
        return;
    }
    cx.activate(true);
    let Some(handle) = cx.windows().into_iter().next() else {
        return;
    };
    let _ = handle.update(cx, |_, window, cx| {
        window.activate_window();
        if focus {
            window.dispatch_action(Box::new(FocusComposer), cx);
        }
    });
}

impl Shell {
    fn new(store: Entity<Store>, quick: QuickEntry, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let sidebar = cx.new(|cx| Sidebar::new(store.clone(), window, cx));
        let drafts = cx.new(|_| Drafts::open(&dir));
        let needs = cx.new(|cx| Needs::new(store.clone(), sidebar.clone(), cx));
        let transcript = cx.new(|cx| Transcript::new(store.clone(), drafts.clone(), window, cx));
        let build = transcript.read(cx).build();
        let workspace = cx.new(|cx| Workspace::new(store.clone(), dir.clone(), window, cx));
        let hub = Hub::open(store.read(cx).api(), dir.clone(), cx);
        let setup = transcript.read(cx).setup.clone();
        let summary = cx.new(|cx| Summary::new(hub.clone(), cx));
        let (from, lists) = ((hub.clone(), store.clone()), (needs.clone(), setup.clone()));
        let home = cx.new(|cx| Home::new(from, lists, &dir, window, cx));
        transcript.update(cx, |t, cx| t.follow_memory(hub.clone(), cx));
        let recent = cx.new(|_| Recents::open(&dir));
        let tasks = cx.new(|cx| Tasks::new(hub.clone(), recent.clone(), window, cx));
        let meetings = cx.new(|cx| Meetings::new(hub.clone(), &dir, window, cx));
        let wiki = cx.new(|cx| Wiki::new(hub.clone(), window, cx));
        let memory = cx.new(|cx| Memory::new(hub.clone(), home.clone(), window, cx));
        let board = cx.new(|cx| Board::new(hub.clone(), &store, &dir, window, cx));
        let jobs = cx.new(|cx| Jobs::new(hub.clone(), window, cx));
        let hub_search = cx.new(|cx| HubSearch::new(hub.clone(), recent, window, cx));
        let finance = cx.new(|cx| Finance::new(store.read(cx).api(), dir.clone(), window, cx));
        let travel = cx.new(|cx| Travel::new(store.read(cx).api(), window, cx));
        let deploy = cx.new(|cx| Deploy::new(store.read(cx).api(), store.clone(), window, cx));
        let pulls = cx.new(|cx| Pulls::new(store.read(cx).api(), store.clone(), cx));
        let board_nav = cx.new(|cx| board::Nav::new(board.clone(), cx));
        let pulls_nav = cx.new(|cx| pulls::Nav::new(pulls.clone(), cx));
        sidebar.update(cx, |s, _| s.pulls = Some(pulls_nav.into()));
        let mcp = cx.new(|cx| McpPage::new(store.read(cx).api(), store.clone(), window, cx));
        let usage = cx.new(|cx| UsagePage::new(store.read(cx).api(), cx));
        let settings = cx.new(|cx| Settings::new(store.read(cx).api(), setup.clone(), dir.clone(), window, cx));
        let parts = (sidebar.clone(), build, settings.clone());
        let statusbar = cx.new(|cx| StatusBar::new(store.clone(), parts, window, cx));
        let update = statusbar.read(cx).update.clone();
        let design = cx.new(|cx| Design::new(window, cx));
        let sketches = cx.new(|cx| Sketches::new(store.read(cx).api(), store.clone(), window, cx));
        let chat_list = cx.new(|cx| ListPage::new(sidebar.clone(), window, cx));
        let all_chats = cx.new(|cx| AllChats::new(sidebar.clone(), window, cx));
        let ask = cx.new(|cx| AskBar::new(hub.clone(), drafts.clone(), window, cx));
        let palette = cx.new(|cx| Palette::new(&dir, window, cx));
        let beside_chat = transcript.read(cx).design.clone();
        let focus = sidebar.read(cx).focus.clone();
        focus.focus(window, cx);
        let (editor, explorer, terminal) = {
            let w = workspace.read(cx);
            (w.editor.clone(), w.explorer.clone(), w.terminal.clone())
        };
        let frames = Frames::default();
        cx.set_global(frames.clone());
        let mut subs = vec![
            cx.subscribe_in(&store, window, |s, _, _: &Changed, window, cx| {
                s.frames.ask(Cause::Store);
                s.trace(window, cx);
            }),
            cx.subscribe_in(&store, window, |s, _, file: &ShowFile, window, cx| {
                s.show_file(file, window, cx)
            }),
            cx.subscribe_in(&store, window, |_, _, ask: &LookAtPage, window, cx| {
                let (shell, ask) = (cx.entity(), ask.clone());
                // A picture draws the window, which can't be done while the shell is updated.
                window.defer(cx, move |window, cx| Self::tell_page(&shell, &ask, window, cx));
            }),
            cx.subscribe_in(&store, window, |s, _, range: &ShowRange, window, cx| {
                s.workspace.update(cx, |w, cx| w.show_range(range, window, cx));
                s.sidebar.update(cx, |b, cx| b.open_page(Page::Changes, cx));
            }),
            cx.intercept_keystrokes({
                let frames = frames.clone();
                let mut down = repeat::Down::default();
                move |e, window, cx| {
                    frames.input();
                    if down.stops(e, window, cx) {
                        cx.stop_propagation();
                    }
                }
            }),
            cx.observe_in(&sidebar, window, |s, _, window, cx| {
                s.keep_sidebar(cx);
                s.follow_page(window, cx);
                s.trace(window, cx);
            }),
            cx.observe(&board, move |s, board, cx| {
                let on = board.read(cx).has_task();
                if s.sidebar.read(cx).board.is_some() != on {
                    let list = on.then(|| board_nav.clone().into());
                    s.sidebar.update(cx, |b, cx| b.list_board(list, cx));
                }
            }),
            cx.subscribe_in(&sidebar, window, |_, _, _: &Started, window, cx| {
                // After the page took the focus.
                cx.defer_in(window, |s, window, cx| {
                    let composer = s.transcript.read(cx).composer.clone();
                    composer.update(cx, |b, cx| b.focus(window, cx));
                });
            }),
            cx.subscribe_in(&sidebar, window, |s, _, ev: &ListClicked, window, cx| {
                s.show_list(ev.0, window, cx)
            }),
            cx.subscribe_in(&editor, window, |s, _, _: &Placed, window, cx| s.trace(window, cx)),
            cx.subscribe(&explorer, |s, _, ev: &Moved, cx| {
                let chat = s.workspace.read(cx).chat();
                s.trail.moved(chat, &ev.from, ev.to.as_deref());
            }),
            cx.subscribe_in(&terminal, window, |s, _, _: &Folded, window, cx| {
                s.leave_terminal(false, window, cx);
            }),
            cx.subscribe(&workspace, |s, _, _: &Opened, cx| {
                if !matches!(s.page, Page::Files | Page::Search | Page::Changes) {
                    s.sidebar.update(cx, |b, cx| b.open_page(Page::Files, cx));
                }
            }),
            cx.subscribe(&home, |s, _, go: &Go, cx| {
                let page = go.0;
                s.sidebar.update(cx, |b, cx| b.open_page(page, cx));
            }),
            cx.subscribe(&settings, |s, _, go: &Go, cx| {
                let page = go.0;
                s.sidebar.update(cx, |b, cx| b.open_page(page, cx));
            }),
            cx.subscribe_in(&setup, window, |s, _, show: &ShowSettings, window, cx| {
                s.show_settings(show.0, window, cx)
            }),
            cx.subscribe_in(&statusbar, window, |s, _, show: &ShowSettings, window, cx| {
                s.show_settings(show.0, window, cx)
            }),
            cx.subscribe(&update, |s, _, ask: &Restart, cx| s.restart(ask.quiet, cx)),
            cx.subscribe_in(&home, window, |s, _, open: &OpenMeeting, window, cx| {
                s.visit_meeting(open, window, cx)
            }),
            cx.subscribe_in(&tasks, window, |s, _, open: &OpenMeeting, window, cx| {
                s.visit_meeting(open, window, cx)
            }),
            cx.subscribe(&tasks, |s, _, open: &OpenSession, cx| {
                s.sidebar.update(cx, |b, cx| b.open_saved(&open.0, cx));
            }),
            // The task stays, with the chat that works on it beside it.
            cx.subscribe_in(&tasks, window, |s, _, ask: &AskChat, window, cx| {
                let sent = s
                    .store
                    .update(cx, |s, cx| s.ask(ask.text.clone(), &ask.profile, None, cx));
                cx.spawn_in(window, async move |this, cx| {
                    let sent = sent.await;
                    let _ = this.update(cx, |s, cx| s.tasks.update(cx, |t, cx| t.asked(sent, cx)));
                })
                .detach();
            }),
            cx.subscribe_in(&meetings, window, |s, _, _: &meetings::StepBack, window, cx| {
                if s.trail.has(true) {
                    s.travel(true, window, cx);
                } else {
                    s.meetings.update(cx, |m, cx| m.back(window, cx));
                }
            }),
            cx.subscribe_in(&sketches, window, |s, _, _: &sketches::StepBack, window, cx| {
                if !s.travel(true, window, cx) {
                    s.sketches.update(cx, |k, cx| k.close(window, cx));
                }
            }),
            cx.subscribe_in(&sidebar, window, |s, _, _: &ClickedAgain, window, cx| {
                // Its tasks are listed again, for the arrow keys too.
                if s.page.has_board() {
                    s.board.update(cx, |b, cx| b.to_top(window, cx));
                }
                if s.page == Page::Home {
                    s.home.update(cx, |h, cx| h.to_top(window, cx));
                }
                if s.page == Page::Tasks {
                    s.tasks.update(cx, |t, cx| t.to_top(window, cx));
                }
                if s.page == Page::Sketches {
                    s.sketches.update(cx, |k, cx| k.close(window, cx));
                }
            }),
            cx.observe(&home, |s, home, cx| {
                let on = home.read(cx).from_tasks;
                s.sidebar.update(cx, |b, cx| b.mark_tasks(on, cx));
            }),
            cx.subscribe_in(&home, window, |s, _, _: &GoThrough, window, cx| {
                s.sidebar.update(cx, |b, cx| b.open_page(Page::Tasks, cx));
                s.tasks.update(cx, |t, cx| t.show_old(window, cx));
            }),
            cx.subscribe_in(&tasks, window, |s, _, _: &tasks::AllOfToday, window, cx| {
                s.sidebar.update(cx, |b, cx| b.open_page(Page::Home, cx));
                s.home.update(cx, |h, cx| h.show_today(window, cx));
            }),
            cx.subscribe(&home, |s, _, ticked: &Ticked, cx| {
                s.note.say(ticked.0.said.clone(), ticked.0.changes.clone());
                cx.notify();
            }),
            cx.subscribe(&home, |s, _, said: &Said, cx| {
                s.note.say_back(said.text.clone(), said.back.clone());
                s.close_note_later(cx);
                cx.notify();
            }),
            cx.subscribe_in(&home, window, |s, _, open: &OpenTask, window, cx| {
                s.sidebar.update(cx, |b, cx| b.open_page(Page::Tasks, cx));
                s.tasks.update(cx, |t, cx| t.open(&open.0, window, cx));
            }),
            cx.subscribe_in(&meetings, window, |s, _, open: &OpenTask, window, cx| {
                s.sidebar.update(cx, |b, cx| b.open_page(Page::Tasks, cx));
                s.tasks.update(cx, |t, cx| t.open(&open.0, window, cx));
            }),
            cx.subscribe_in(&wiki, window, |s, _, ask: &AskChat, window, cx| {
                s.ask_chat(ask, window, cx, |s, sent, window, cx| {
                    s.wiki.update(cx, |p, cx| p.asked(sent, window, cx));
                });
            }),
            cx.subscribe_in(&wiki, window, |s, _, open: &OpenMemory, window, cx| {
                s.open_memory(&open.0, window, cx);
            }),
            cx.subscribe_in(&transcript, window, |s, _, open: &OpenMemory, window, cx| {
                s.open_memory(&open.0, window, cx);
            }),
            cx.subscribe(&wiki, |s, _, open: &OpenSession, cx| {
                s.sidebar.update(cx, |b, cx| b.open_saved(&open.0, cx));
            }),
            cx.subscribe(&memory, |s, _, open: &OpenSession, cx| {
                s.sidebar.update(cx, |b, cx| b.open_saved(&open.0, cx));
            }),
            cx.subscribe_in(&board, window, |s, _, build: &BuildProject, window, cx| {
                let composer = s.transcript.read(cx).composer.clone();
                composer.update(cx, |c, cx| c.start_with(build.0.clone(), cx));
                s.sidebar.update(cx, |b, cx| b.new_beside(cx));
                s.focus_composer(&FocusComposer, window, cx);
            }),
            cx.subscribe(&board, |s, _, open: &OpenSession, cx| {
                s.sidebar.update(cx, |b, cx| b.open_saved(&open.0, cx));
            }),
            cx.subscribe_in(&ask, window, |s, _, ask: &AskChat, window, cx| {
                s.ask_chat(ask, window, cx, |s, sent, window, cx| {
                    s.ask.update(cx, |p, cx| p.asked(sent, window, cx));
                });
            }),
            cx.subscribe_in(&ask, window, |s, _, open: &OpenTask, window, cx| {
                s.sidebar.update(cx, |b, cx| b.open_page(Page::Tasks, cx));
                s.tasks.update(cx, |t, cx| t.open(&open.0, window, cx));
            }),
            cx.subscribe_in(&finance, window, |s, _, ask: &AskChat, window, cx| {
                s.ask_chat(ask, window, cx, |s, sent, window, cx| {
                    s.finance.update(cx, |p, cx| p.asked(sent, window, cx));
                });
            }),
            cx.subscribe_in(&travel, window, |s, _, ask: &AskChat, window, cx| {
                s.ask_chat(ask, window, cx, |s, sent, window, cx| {
                    s.travel.update(cx, |p, cx| p.asked(sent, window, cx));
                });
            }),
            cx.subscribe(&pulls, |s, _, open: &OpenChat, cx| {
                s.sidebar.update(cx, |b, cx| b.open_chat(&open.0, cx));
            }),
            cx.subscribe_in(&pulls, window, |s, _, start: &StartChat, window, cx| {
                // It took a while, and the window shows something else by now.
                if s.page != Page::GitHub {
                    return;
                }
                s.sidebar.update(cx, |b, cx| b.new_in(&start.cwd, cx));
                let composer = s.transcript.read(cx).composer.clone();
                composer.update(cx, |c, cx| c.start_with(start.text.clone(), cx));
                s.focus_composer(&FocusComposer, window, cx);
            }),
            cx.subscribe_in(&hub_search, window, |s, _, open: &search::Open, window, cx| {
                s.open_hit(open, window, cx);
            }),
            cx.subscribe_in(&meetings, window, |s, _, open: &search::Open, window, cx| {
                s.open_hit(open, window, cx);
            }),
            cx.subscribe_in(&summary, window, |s, _, open: &search::Open, window, cx| {
                s.open_hit(open, window, cx);
            }),
            cx.subscribe(&summary, |s, _, go: &Go, cx| {
                let page = go.0;
                s.sidebar.update(cx, |b, cx| b.open_page(page, cx));
            }),
            cx.subscribe(&beside_chat, |s, _, _: &ShowChat, cx| {
                s.sidebar.update(cx, |b, cx| b.open_page(Page::Chat, cx));
            }),
            cx.subscribe_in(&palette, window, |s, _, run: &Run, window, cx| {
                s.run_command(&run.0, window, cx)
            }),
            cx.subscribe_in(&palette, window, |s, _, _: &Closed, window, cx| {
                let on = s.page == Page::Sketches;
                s.sketches.update(cx, |k, cx| k.set_shown(on, window, cx));
            }),
            // Keys and menu actions follow the focus: with it on nothing no shortcut reaches the shell.
            cx.on_focus_lost(window, |s, window, cx| {
                if s.leave_terminal(true, window, cx) {
                    return;
                }
                // A row that opened its item is gone: the page itself hears the arrows and Escape then.
                let to = s.page_focus(cx).filter(|f| f.is_rendered(window));
                let to = to.unwrap_or_else(|| s.focus.clone());
                to.focus(window, cx);
            }),
            cx.observe_window_visibility(window, |_, _, window, cx| wake::window(window, cx)),
            cx.observe_window_activation(window, |_, window, cx| wake::window(window, cx)),
            cx.observe_window_bounds(window, |s, window, cx| s.remember(window, cx)),
            cx.observe_window_appearance(window, |_, window, cx| {
                if Theme::follow(window.appearance(), cx) {
                    Theme::sync_components(window, cx);
                    // Also the views kept from the frame before.
                    window.refresh();
                }
            }),
        ];
        // Each page's own redraws, for the bridge's `frames` and the trail.
        macro_rules! pages {
            ($($page:ident),*) => { $(subs.push(cx.observe_in(&$page, window, |s, _, window, cx| {
                s.frames.ask(Cause::Page);
                s.trace(window, cx);
            }));)* };
        }
        pages!(
            transcript, workspace, home, tasks, meetings, wiki, memory, board, jobs, hub_search, summary, finance,
            travel, deploy, pulls, mcp, usage, settings, design, sketches, chat_list, all_chats
        );
        subs.push(cx.observe(&hub, |s, hub, cx| {
            let now = &hub.read(cx).unsynced;
            if s.unsynced != *now {
                s.unsynced.clone_from(now);
                cx.notify();
            }
        }));
        Theme::sync_components(window, cx);
        wake::window(window, cx);
        wake::showing(Page::Chat, sidebar.read(cx).panel(), cx);
        Self {
            titlebar: cx.new(|cx| TitleBar::new(&store, cx)),
            store,
            sidebar,
            statusbar,
            transcript,
            workspace,
            hub,
            unsynced: None,
            needs,
            home,
            tasks,
            meetings,
            wiki,
            memory,
            board,
            jobs,
            hub_search,
            summary,
            finance,
            travel,
            deploy,
            pulls,
            mcp,
            usage,
            settings,
            design,
            ask,
            sketches,
            chat_list,
            all_chats,
            palette,
            note: Note::default(),
            note_leaves: Task::ready(()),
            page: Page::Chat,
            chat_shows: false,
            design_shows: (false, false),
            board_shows: false,
            chat_clear: false,
            focus: cx.focus_handle(),
            drafts,
            quick,
            dir,
            save: None,
            frames,
            trail: Trail::default(),
            going: None,
            edge: None,
            _subs: subs,
        }
    }

    // The answers that still wait for their Undo go out now.
    fn send_held(&mut self, cx: &mut Context<Self>) -> Vec<Task<()>> {
        self.store.update(cx, |s, cx| s.deliver_all(None, cx))
    }

    // Fields save when they lose the focus, which a quit or another Mac does not wait for.
    fn save_typed(&mut self, cx: &mut Context<Self>) {
        self.drafts.update(cx, |d, _| d.write());
        self.transcript.update(cx, |t, cx| t.save_place(cx));
        self.hub.update(cx, |h, _| h.quitting = true);
        self.tasks.update(cx, |p, cx| p.save_typed(cx));
        self.meetings.update(cx, |p, cx| p.save_typed(cx));
        self.wiki.update(cx, |p, cx| p.stash(cx));
        self.memory.update(cx, |p, cx| p.stash(cx));
        self.board.update(cx, |p, cx| p.save_typed(cx));
        self.jobs.update(cx, |p, cx| p.save(cx));
        self.travel.update(cx, |p, cx| p.hold_typed(cx));
        self.settings.update(cx, |p, cx| p.hold_label(cx));
    }

    // By itself only while another app is in front and nobody speaks a message. Quitting saves what was typed.
    fn restart(&mut self, quiet: bool, cx: &mut Context<Self>) {
        let speaking = self.transcript.read(cx).composer.read(cx).listening();
        if quiet && (speaking || system::in_front()) {
            return;
        }
        let Some(app) = restart::bundle() else {
            return;
        };
        let back = Return {
            built: self.statusbar.read(cx).update.read(cx).built.clone(),
            page: self.page.name().into(),
            chat: self.store.read(cx).chat_id().to_owned(),
            quiet,
        };
        match restart::leave(&self.dir, &back).and_then(|()| restart::reopen_after(&app, quiet)) {
            Ok(()) => cx.quit(),
            Err(e) => log::warn!("restart for an update: {e}"),
        }
    }

    // The Mordin list and the folds of the projects stay as you left them, also after a restart.
    fn keep_sidebar(&self, cx: &mut Context<Self>) {
        let (sidebar, prefs) = (self.sidebar.read(cx), Prefs::of(cx));
        if prefs.mordin_closed != sidebar.mordin_closed || prefs.folds != sidebar.folds {
            let prefs = Prefs {
                mordin_closed: sidebar.mordin_closed,
                folds: sidebar.folds.clone(),
                ..Prefs::of(cx).clone()
            };
            prefs.save(&self.dir);
            prefs::apply(prefs, cx);
        }
    }

    fn follow_page(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (page, panel) = {
            let s = self.sidebar.read(cx);
            (s.page, s.panel())
        };
        wake::showing(page, panel, cx);
        let left = std::mem::replace(&mut self.page, page);
        if left == page {
            return;
        }
        if left == Page::Home {
            self.home.update(cx, |h, cx| h.left(cx));
        }
        self.note.clear();
        if left == Page::Tasks && self.tasks.update(cx, |t, cx| t.leave_add(cx)) {
            self.note.say_kept();
        }
        // The mic button goes off the screen with the chat, so the microphone closes.
        if !self.chat_in_view(window, cx) {
            let composer = self.transcript.read(cx).composer.clone();
            composer.update(cx, |c, cx| c.stop_voice(cx));
        }
        let pane = match page {
            Page::Files => Some(Pane::Explorer),
            Page::Search => Some(Pane::Search),
            Page::Changes => Some(Pane::Changes),
            _ => None,
        };
        if let Some(pane) = pane {
            let view = self.workspace.update(cx, |w, cx| {
                w.show_pane(pane, cx);
                w.pane_view()
            });
            self.sidebar.update(cx, |s, cx| {
                s.pane = Some(view);
                cx.notify();
            });
        }
        self.ask.update(cx, |a, cx| a.on_page(page, cx));
        if page == Page::Chat {
            self.type_in_chat(window, cx);
        }
        if page == Page::Home {
            self.home.read(cx).focus.clone().focus(window, cx);
        }
        if page == Page::Search {
            let search = self.workspace.read(cx).search.clone();
            search.update(cx, |s, cx| s.focus(window, cx));
        }
        if page == Page::Changes {
            self.workspace.read(cx).changes_focus(cx).focus(window, cx);
        }
        if page == Page::Tasks {
            self.tasks.read(cx).takes_keys(cx).focus(window, cx);
        }
        if page == Page::Meetings {
            self.meetings.read(cx).takes_keys(cx).focus(window, cx);
        }
        if page == Page::Wiki {
            self.wiki.read(cx).focus.clone().focus(window, cx);
        }
        if page == Page::Memory {
            self.memory.update(cx, |m, cx| m.show(window, cx));
        }
        if page.has_board() {
            self.board.update(cx, |b, cx| {
                b.show_projects(page == Page::Projects, window, cx);
                b.focus.focus(window, cx);
            });
        }
        if page == Page::Jobs {
            self.jobs.read(cx).focus.clone().focus(window, cx);
        }
        if page == Page::Finance {
            self.finance.update(cx, |f, cx| {
                f.load(cx);
                f.focus.focus(window, cx);
            });
        }
        if page == Page::Travel {
            self.travel.update(cx, |t, cx| {
                t.load(cx);
                t.focus.focus(window, cx);
            });
        }
        if page == Page::Deploy {
            self.deploy.update(cx, |d, cx| {
                d.load(cx);
                d.focus.focus(window, cx);
            });
        }
        if page == Page::GitHub {
            self.pulls.update(cx, |p, cx| {
                p.load(false, cx);
                p.focus.focus(window, cx);
            });
        }
        if page == Page::Mcp {
            self.mcp.update(cx, |m, cx| {
                m.load(false, cx);
                m.focus.focus(window, cx);
            });
        }
        if matches!(page, Page::Needs | Page::Project) {
            self.chat_list.read(cx).focus.clone().focus(window, cx);
        }
        if page == Page::AllChats {
            self.all_chats.read(cx).focus.clone().focus(window, cx);
        }
        if page == Page::Usage {
            self.usage.update(cx, |u, cx| {
                u.load(cx);
                u.focus.focus(window, cx);
            });
        }
        if page == Page::Design {
            let focus = self.design.read(cx).focus.clone();
            focus.focus(window, cx);
        }
        if page == Page::Settings {
            self.settings.update(cx, |s, cx| {
                s.load(window, cx);
                s.focus.focus(window, cx);
            });
        }
        if page == Page::Summary {
            let focus = self.summary.read(cx).focus.clone();
            focus.focus(window, cx);
        }
        if page == Page::HubSearch {
            self.hub_search.update(cx, |s, cx| s.focus_field(window, cx));
        }
        // The sketch preview is a native web view over the window: it is hidden while another page shows.
        self.sketches.update(cx, |s, cx| {
            s.set_shown(page == Page::Sketches, window, cx);
            if page == Page::Sketches {
                s.focus.focus(window, cx);
            }
        });
        cx.notify();
    }

    // A meeting opened from another page, which Back returns to.
    fn visit_meeting(&mut self, open: &OpenMeeting, window: &mut Window, cx: &mut Context<Self>) {
        self.sidebar.update(cx, |b, cx| b.open_page(Page::Meetings, cx));
        let view = meetings::View::Meeting(open.0.clone());
        self.meetings.update(cx, |m, cx| {
            m.visiting = true;
            m.go(view, window, cx);
        });
    }

    // Starts an Ask chat and shows it once the server has the question. `done` tells the page it came from, which stays
    // when that failed.
    fn ask_chat(
        &mut self,
        ask: &AskChat,
        window: &mut Window,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, Result<(), String>, &mut Window, &mut Context<Self>) + 'static,
    ) {
        let (text, id) = (ask.text.clone(), ask.id.clone());
        let sent = self.store.update(cx, |s, cx| s.ask(text, &ask.profile, id, cx));
        cx.spawn_in(window, async move |this, cx| {
            let sent = sent.await;
            let _ = this.update_in(cx, |s, window, cx| {
                if sent.is_ok() {
                    s.sidebar.update(cx, |b, cx| b.open_page(Page::Chat, cx));
                }
                done(s, sent, window, cx);
            });
        })
        .detach();
    }

    // Shows a memory by its row key, or the page for none.
    fn open_memory(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.sidebar.update(cx, |b, cx| b.open_page(Page::Memory, cx));
        self.memory.update(cx, |m, cx| m.open(k, window, cx));
    }

    // A Search hit opens its page: a task, a meeting, a Library page or a routine.
    fn open_hit(&mut self, open: &search::Open, window: &mut Window, cx: &mut Context<Self>) {
        let k = format!("{}:{}", open.profile, open.id);
        let find = |table: &str, cx: &App| {
            self.hub
                .read(cx)
                .rows(table)
                .iter()
                .find(|r| crate::hub::rows::key(r) == k)
                .cloned()
        };
        if matches!(open.kind, Kind::Meeting | Kind::Decision) && self.page != Page::Meetings {
            self.meetings.update(cx, |m, _| m.visiting = true);
        }
        match open.kind {
            Kind::Task => {
                self.sidebar.update(cx, |b, cx| b.open_page(Page::Tasks, cx));
                if let Some(r) = find("items", cx) {
                    self.tasks.update(cx, |t, cx| t.open(&r, window, cx));
                }
            }
            Kind::Meeting => {
                self.sidebar.update(cx, |b, cx| b.open_page(Page::Meetings, cx));
                let said = open.said.clone();
                self.meetings.update(cx, |m, cx| m.open_at(k, said, window, cx));
            }
            Kind::Decision => {
                self.sidebar.update(cx, |b, cx| b.open_page(Page::Meetings, cx));
                let said = open.said.clone().unwrap_or_default();
                self.meetings.update(cx, |m, cx| m.open_decision(k, said, window, cx));
            }
            Kind::Wiki => {
                self.sidebar.update(cx, |b, cx| b.open_page(Page::Wiki, cx));
                self.wiki.update(cx, |w, cx| w.open(&open.id, window, cx));
            }
            Kind::Memory => self.open_memory(&k, window, cx),
            Kind::Job => {
                self.sidebar.update(cx, |b, cx| b.open_page(Page::Jobs, cx));
                if let Some(j) = find("jobs", cx) {
                    self.jobs.update(cx, |p, cx| p.open_job(&j, window, cx));
                }
            }
        }
    }

    // The chat's agent shows a file: a sketch on the Sketches page, any other in the editor. Beside a page only while the
    // message box has the keys, so a page you work on is never taken away.
    fn show_file(&mut self, file: &ShowFile, window: &mut Window, cx: &mut Context<Self>) {
        let chat = matches!(self.page, Page::Chat | Page::Sketches) || self.page.is_workspace();
        let typing = self.transcript.read(cx).composer.read(cx).has_keys(window, cx);
        if !chat && !(typing && self.chat_in_view(window, cx)) {
            return;
        }
        if !is_sketch_path(&file.path) {
            return self.workspace.update(cx, |w, cx| w.show_file(file, window, cx));
        }
        self.close_overlay(window, cx);
        self.sidebar.update(cx, |b, cx| b.open_page(Page::Sketches, cx));
        self.sketches.update(cx, |k, cx| k.open_path(&file.path, window, cx));
    }

    // The sketch preview covers anything drawn over it, so it hides while the palette shows.
    fn open_palette(&mut self, _: &OpenPalette, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        self.sketches.update(cx, |k, cx| k.set_shown(false, window, cx));
        let sidebar = self.sidebar.read(cx);
        let mut commands = palette::commands(sidebar.other_projects(cx), sidebar.chat_names(cx));
        commands.extend(palette::hub_commands(self.hub.read(cx)));
        self.palette.update(cx, |p, cx| p.show(commands, window, cx));
    }

    // One picker at a time: a shortcut pressed in the palette or the file switcher closes it first.
    fn close_overlay(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.palette.update(cx, |p, cx| p.close(window, cx));
        let switcher = self.workspace.read(cx).switcher.clone();
        switcher.update(cx, |s, cx| s.hide(window, cx));
    }

    fn open_settings(&mut self, _: &OpenSettings, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        self.sidebar.update(cx, |s, cx| s.open_page(Page::Settings, cx));
    }

    fn show_settings(&mut self, group: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        self.sidebar.update(cx, |b, cx| b.open_page(Page::Settings, cx));
        self.settings.update(cx, |p, cx| p.open(group, window, cx));
    }

    fn run_command(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(name) = id.strip_prefix("page:") {
            let page = PAGES
                .iter()
                .map(|p| p.0)
                .find(|p| p.name() == name)
                .unwrap_or(Page::Chat);
            self.sidebar.update(cx, |s, cx| s.open_page(page, cx));
            if matches!(page, Page::Files | Page::Changes) {
                self.show_list(page, window, cx);
            }
        } else if let Some(chat) = id.strip_prefix("chat:") {
            self.sidebar.update(cx, |s, cx| s.open_chat(chat, cx));
            self.type_in_chat(window, cx);
        } else if let Some(session) = id.strip_prefix("saved:") {
            self.sidebar.update(cx, |s, cx| s.open_saved(session, cx));
            self.type_in_chat(window, cx);
        } else if let Some(cwd) = id.strip_prefix(palette::NEW_IN) {
            self.sidebar.update(cx, |s, cx| s.new_in(cwd, cx));
        } else if let Some(text) = id.strip_prefix(palette::EVERYTHING) {
            self.sidebar.update(cx, |s, cx| s.open_page(Page::HubSearch, cx));
            self.hub_search
                .update(cx, |s, cx| s.set_query(text.to_owned(), window, cx));
        } else if let Some(typed) = id.strip_prefix(palette::ADD) {
            self.add_task(typed, cx);
        } else if let Some(hit) = id.strip_prefix("hit:") {
            let mut parts = hit.splitn(3, ':');
            let kind = parts.next().and_then(Kind::from_name);
            if let (Some(kind), Some(profile), Some(id)) = (kind, parts.next(), parts.next()) {
                let (profile, id) = (profile.to_owned(), id.to_owned());
                let said = None;
                self.open_hit(
                    &search::Open {
                        kind,
                        profile,
                        id,
                        said,
                    },
                    window,
                    cx,
                );
            }
        } else {
            match id {
                "file" => self.go_to_file(&GoToFile, window, cx),
                "findInFiles" => self.find_in_files(&FindInFiles, window, cx),
                "terminal" => self.toggle_terminal(&ToggleTerminal, window, cx),
                "sidebar" => self.toggle_sidebar(&ToggleSidebar, window, cx),
                "composer" => self.focus_composer(&FocusComposer, window, cx),
                "settings" => self.open_settings(&OpenSettings, window, cx),
                "newChat" => self.new_chat(&NewChat, window, cx),
                "nextChat" => self.next_chat(&NextChat, window, cx),
                "addTask" => self.open_add(window, cx),
                "told" => {
                    self.sidebar.update(cx, |s, cx| s.open_page(Page::Home, cx));
                    self.home.update(cx, |h, cx| h.show_told(window, cx));
                }
                "back" => _ = self.travel(true, window, cx),
                "forward" => _ = self.travel(false, window, cx),
                _ => {}
            }
        }
    }

    fn open_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.sidebar.update(cx, |s, cx| s.open_page(Page::Tasks, cx));
        // After the page took the focus.
        cx.defer_in(window, |s, window, cx| {
            s.tasks.update(cx, |t, cx| t.open_add(window, cx))
        });
    }

    // Adds a task and stays on the page, which gets the line with its Undo.
    fn add_task(&mut self, typed: &str, cx: &mut Context<Self>) {
        let deed = self.tasks.read(cx).new_task(typed, cx);
        if self.page == Page::Tasks {
            return self.tasks.update(cx, |t, cx| t.run(deed, cx));
        }
        self.hub.update(cx, |h, cx| h.apply(&deed.changes, cx));
        self.note.say(deed.said, deed.changes);
        cx.notify();
    }

    // `yes` is a press on Undo or Go on.
    fn close_note(&mut self, yes: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.note.close(yes, &self.hub, cx) {
            self.open_add(window, cx);
        }
        cx.notify();
    }

    // An answer or a reply that went out has nothing to undo any more.
    fn close_note_later(&mut self, cx: &mut Context<Self>) {
        let text = self.note.text.clone();
        self.note_leaves = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(UNDO).await;
            let _ = this.update(cx, |s, cx| {
                if s.note.text == text {
                    s.note.clear();
                    cx.notify();
                }
            });
        });
    }

    // Does what the Undo on screen does, the window's own before the page's.
    fn undo_last(&mut self, _: &UndoLast, window: &mut Window, cx: &mut Context<Self>) {
        if self.note.can_undo() {
            return self.close_note(true, window, cx);
        }
        match self.page {
            Page::Tasks => self.tasks.update(cx, |p, cx| p.undo_last(cx)),
            Page::Meetings => self.meetings.update(cx, |p, cx| p.undo_last(cx)),
            Page::Wiki => self.wiki.update(cx, |p, cx| p.undo_last(cx)),
            Page::Memory => self.memory.update(cx, |p, cx| p.undo_last(cx)),
            Page::Board | Page::Projects => self.board.update(cx, |p, cx| p.undo_last(cx)),
            Page::Jobs => self.jobs.update(cx, |p, cx| p.undo_last(cx)),
            _ if self.chat_shows => self.transcript.update(cx, |t, cx| t.undo_last(cx)),
            _ => {}
        }
    }

    fn focus_composer(&mut self, _: &FocusComposer, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        if !self.chat_in_view(window, cx) {
            self.sidebar.update(cx, |s, cx| s.open_page(Page::Chat, cx));
        }
        self.transcript.update(cx, |t, cx| t.uncover(cx));
        let composer = self.transcript.read(cx).composer.clone();
        composer.update(cx, |c, cx| c.focus(window, cx));
    }

    fn new_chat(&mut self, _: &NewChat, window: &mut Window, cx: &mut Context<Self>) {
        self.sidebar.update(cx, |s, cx| s.new_here(cx));
        self.focus_composer(&FocusComposer, window, cx);
    }

    fn next_chat(&mut self, _: &NextChat, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        self.sidebar.update(cx, |s, cx| s.open_next(cx));
        self.open_selected(&OpenSelected, window, cx);
    }

    // A chat that was opened takes the keys.
    fn type_in_chat(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.transcript.update(cx, |t, cx| t.take_keys(window, cx));
    }

    // After the sidebar opened the chat its cursor is on.
    fn open_selected(&mut self, _: &OpenSelected, window: &mut Window, cx: &mut Context<Self>) {
        if self.sidebar.read(cx).page == Page::Chat {
            self.type_in_chat(window, cx);
        }
    }

    // Page Up, Page Down and End for the transcript, when it is what the window shows.
    fn in_chat(&self, cx: &mut Context<Self>, act: impl FnOnce(&mut Transcript, &mut Context<Transcript>)) {
        if self.chat_alone(cx) {
            self.transcript.update(cx, act);
        } else {
            cx.propagate();
        }
    }

    // The editor's own ⌘F comes first when it has the keys, and the chat's beside a page when they are in the chat.
    fn find_in_chat(&mut self, _: &FindInChat, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        let first = self.chat_alone(cx) || self.page.is_workspace();
        if !first && self.find_on_page(window, cx) {
            return;
        }
        if self.chat_in_view(window, cx) {
            self.open_chat_find(window, cx);
        } else {
            cx.propagate();
        }
    }

    fn open_chat_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.transcript.update(cx, |t, cx| {
            t.uncover(cx);
            t.open_find(window, cx);
        });
    }

    // Puts the focus in the shown page's search; false when it has none.
    fn find_on_page(&self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        // These pages go to the view that has the search first.
        let own: Option<(FocusHandle, Box<dyn Action>)> = match self.page {
            Page::Tasks => Some((self.tasks.read(cx).focus.clone(), Box::new(tasks::SearchTasks))),
            Page::Meetings => Some((self.meetings.read(cx).focus.clone(), Box::new(meetings::SearchMeetings))),
            Page::Design => Some((self.design.read(cx).focus.clone(), Box::new(crate::design::FocusSearch))),
            _ => None,
        };
        if let Some((page, find)) = own {
            window.defer(cx, move |window, cx| page.dispatch_action(find.as_ref(), window, cx));
            return true;
        }
        if self.page == Page::Memory {
            self.memory.update(cx, |m, cx| m.find(window, cx));
            return true;
        }
        let field = match self.page {
            Page::Wiki => self.wiki.read(cx).search.clone(),
            Page::HubSearch => self.hub_search.read(cx).field.clone(),
            Page::Finance => self.finance.read(cx).search_field(),
            Page::Mcp => self.mcp.read(cx).query.clone(),
            Page::Sketches => self.sketches.read(cx).query.clone(),
            Page::Project => self.chat_list.read(cx).search.clone(),
            Page::AllChats => self.all_chats.read(cx).search.clone(),
            Page::Settings => self.settings.read(cx).find.clone(),
            _ => return false,
        };
        keys::find(&field, window, cx)
    }

    // What hears the keys on a page of rows; none on the chat.
    fn page_focus(&self, cx: &App) -> Option<FocusHandle> {
        let focus = match self.page {
            Page::Home => &self.home.read(cx).focus,
            Page::Tasks => return Some(self.tasks.read(cx).takes_keys(cx)),
            Page::Meetings => return Some(self.meetings.read(cx).takes_keys(cx)),
            Page::Wiki => &self.wiki.read(cx).focus,
            Page::Memory => return Some(self.memory.read(cx).takes_keys(cx)),
            Page::Board | Page::Projects => &self.board.read(cx).focus,
            Page::Jobs => &self.jobs.read(cx).focus,
            Page::HubSearch => &self.hub_search.read(cx).focus,
            Page::Summary => &self.summary.read(cx).focus,
            Page::Finance => &self.finance.read(cx).focus,
            Page::Travel => &self.travel.read(cx).focus,
            Page::Deploy => &self.deploy.read(cx).focus,
            Page::GitHub => return Some(self.pulls.read(cx).takes_keys(self.sidebar.read(cx).lists_page())),
            Page::Mcp => &self.mcp.read(cx).focus,
            Page::Usage => &self.usage.read(cx).focus,
            Page::Settings => &self.settings.read(cx).focus,
            Page::Design => &self.design.read(cx).focus,
            Page::Sketches => &self.sketches.read(cx).focus,
            Page::Needs | Page::Project => &self.chat_list.read(cx).focus,
            Page::AllChats => &self.all_chats.read(cx).focus,
            Page::Changes => &self.workspace.read(cx).changes.read(cx).focus,
            Page::Files => &self.workspace.read(cx).explorer.read(cx).focus,
            Page::Search => return Some(self.workspace.read(cx).search.read(cx).field(cx)),
            Page::Chat => return None,
        };
        Some(focus.clone())
    }

    // What a chat reads of the page in the middle pane.
    fn page_text(&self, cx: &App) -> PageText {
        match self.page {
            Page::Home => self.home.read(cx).page_text(cx),
            Page::Tasks => self.tasks.read(cx).page_text(cx),
            Page::Meetings => self.meetings.read(cx).page_text(cx),
            Page::Wiki => self.wiki.read(cx).page_text(cx),
            Page::Memory => self.memory.read(cx).page_text(cx),
            Page::Board | Page::Projects => self.board.read(cx).page_text(cx),
            Page::Jobs => self.jobs.read(cx).page_text(cx),
            Page::HubSearch => self.hub_search.read(cx).page_text(cx),
            Page::Summary => self.summary.read(cx).page_text(cx),
            Page::Finance => self.finance.read(cx).page_text(),
            Page::Travel => self.travel.read(cx).page_text(),
            Page::Deploy => self.deploy.read(cx).page_text(),
            Page::GitHub => self.pulls.read(cx).page_text(),
            Page::Mcp => self.mcp.read(cx).page_text(cx),
            Page::Usage => self.usage.read(cx).page_text(),
            Page::Settings => self.settings.read(cx).page_text(cx),
            Page::Design => self.design.read(cx).page_text(),
            Page::Sketches => self.sketches.read(cx).page_text(cx),
            Page::Needs | Page::Project => self.chat_list.read(cx).page_text(cx),
            Page::AllChats => self.all_chats.read(cx).page_text(cx),
            Page::Files | Page::Search | Page::Changes => self.workspace.read(cx).page_text(cx),
            Page::Chat => {
                let build = self.transcript.read(cx).page_text(cx);
                build.unwrap_or_else(|| PageText::new("the chat alone").line("No other page is open beside the chat."))
            }
        }
    }

    // Answers the chat that asks which page is open. One that is no longer shown gets nothing of the page.
    fn told_page(&self, ask: &LookAtPage, cx: &App) -> ClientMessage {
        let store = self.store.read(cx);
        let here = store.chat_id() == ask.chat && store.chats.settled;
        let page = here.then(|| self.page_text(cx));
        ClientMessage::LookAtPageResult {
            id: ask.id.clone(),
            error: page.is_none().then_some("Mekk shows another chat now"),
            text: page.as_ref().map(|p| p.text.clone()),
            page: page.map(|p| p.name),
            picture: None,
            note: None,
        }
    }

    fn picture(shell: &Entity<Self>, window: &mut Window, cx: &mut App) -> Result<Taken, &'static str> {
        let s = shell.read(cx);
        if s.palette.read(cx).open || s.workspace.read(cx).switcher.read(cx).open {
            return Err("a search lies over the page");
        }
        page_picture::take(window, cx)
    }

    // Without an answer the server says so itself after 5 seconds.
    fn tell_page(shell: &Entity<Self>, ask: &LookAtPage, window: &mut Window, cx: &mut App) {
        let mut msg = shell.read(cx).told_page(ask, cx);
        let store = shell.read(cx).store.clone();
        let mut image = None;
        if let ClientMessage::LookAtPageResult { note, error: None, .. } = &mut msg
            && ask.picture
        {
            match Self::picture(shell, window, cx) {
                Ok(taken) => (image, *note) = (Some(taken.image), taken.note),
                Err(why) => *note = Some(why),
            }
        }
        let Some(image) = image else {
            return store.read(cx).call(msg, cx).detach();
        };
        let made = cx.background_spawn(async move { page_picture::encode(image) });
        cx.spawn(async move |cx| {
            let made = made.await;
            if let ClientMessage::LookAtPageResult { picture, note, .. } = &mut msg {
                if made.is_none() {
                    *note = Some(page_picture::TOO_LARGE);
                }
                *picture = made;
            }
            cx.update(|cx| store.read(cx).call(msg, cx).detach());
        })
        .detach();
    }

    // The chat has the whole page: its own, or a workspace page with nothing open.
    fn chat_alone(&self, cx: &App) -> bool {
        self.page == Page::Chat || (self.page.is_workspace() && self.workspace.read(cx).is_bare())
    }

    // The chat's width at the right of the page, none when it has the page to itself or both do not fit.
    fn chat_beside(&self, room: Pixels, cx: &App) -> Option<f32> {
        let width = if self.page.is_workspace() {
            beside_width
        } else {
            page_chat_width
        };
        width(f32::from(room)).filter(|_| !self.chat_alone(cx))
    }

    fn chat_in_view(&self, window: &Window, cx: &App) -> bool {
        let wide = window.viewport_size().width;
        let room = wide - self.sidebar.read(cx).width(wide);
        self.chat_alone(cx) || self.chat_beside(room, cx).is_some()
    }

    // New sketch: the chat's composer starts the command.
    fn new_sketch(&mut self, _: &sketches::NewSketch, window: &mut Window, cx: &mut Context<Self>) {
        self.sidebar.update(cx, |s, cx| s.open_page(Page::Chat, cx));
        self.transcript.update(cx, |t, cx| t.uncover(cx));
        let composer = self.transcript.read(cx).composer.clone();
        composer.update(cx, |c, cx| c.start_command("/sketch ", window, cx));
    }

    // ⌘P over Sketches shows the files first: the sketch preview covers anything drawn over it.
    fn go_to_file(&mut self, _: &GoToFile, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        if self.page == Page::Sketches {
            self.sidebar.update(cx, |s, cx| s.open_page(Page::Files, cx));
        }
        self.workspace.update(cx, |w, cx| w.show_switcher(window, cx));
    }

    // The terminal sits under the editor, so it shows the files page first.
    fn show_workspace(&mut self, cx: &mut Context<Self>) -> bool {
        if matches!(self.page, Page::Files | Page::Search | Page::Changes) {
            return false;
        }
        self.sidebar.update(cx, |s, cx| s.open_page(Page::Files, cx));
        true
    }

    fn toggle_sidebar(&mut self, _: &ToggleSidebar, _: &mut Window, cx: &mut Context<Self>) {
        self.sidebar.update(cx, |s, cx| s.toggle(cx));
    }

    fn toggle_terminal(&mut self, _: &ToggleTerminal, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        let shown = self.show_workspace(cx);
        let terminal = self.workspace.read(cx).terminal.clone();
        terminal.update(cx, |t, cx| {
            if shown && t.open {
                t.take_keys(window, cx);
            } else {
                t.toggle(window, cx);
            }
        });
    }

    fn run_in_terminal(&mut self, a: &RunInTerminal, window: &mut Window, cx: &mut Context<Self>) {
        self.show_workspace(cx);
        let terminal = self.workspace.read(cx).terminal.clone();
        terminal.update(cx, |t, cx| t.run(&a.cmd, window, cx));
    }

    // The keys the terminal had go back to where they were, or else to the open file or the chat box. The frame without
    // the panel may come before the panel says that it closed, so a lost focus asks too. True when the keys moved.
    fn leave_terminal(&mut self, lost: bool, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let (terminal, page) = {
            let w = self.workspace.read(cx);
            (w.terminal.clone(), w.focus.clone())
        };
        if !terminal.update(cx, |t, _| std::mem::take(&mut t.folded)) {
            return false;
        }
        let (back, body) = terminal.update(cx, |t, _| (t.back.take(), t.body.clone()));
        // A click on the panel's bar leaves them with the page around it, which has no use for them.
        let idle = |f: &FocusHandle| *f == page || *f == self.focus;
        let held = |f: FocusHandle| idle(&f) || body.contains(&f, window);
        let free = lost || window.focused(cx).is_none_or(held);
        if !free || !self.page.is_workspace() {
            return false;
        }
        // The chat list gave its place to the files when the panel opened from the chat page.
        let list = self.sidebar.read(cx).focus.clone();
        if let Some(back) = back.filter(|f| !idle(f) && *f != list && f.is_rendered(window)) {
            back.focus(window, cx);
        } else if !self.workspace.update(cx, |w, cx| w.focus_file(cx)) {
            self.type_in_chat(window, cx);
        }
        true
    }

    fn find_in_files(&mut self, _: &FindInFiles, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        self.sidebar.update(cx, |s, cx| s.open_page(Page::Search, cx));
        let search = self.workspace.read(cx).search.clone();
        search.update(cx, |s, cx| s.focus(window, cx));
    }

    fn replace_in_files(&mut self, _: &ReplaceInFiles, window: &mut Window, cx: &mut Context<Self>) {
        self.find_in_files(&FindInFiles, window, cx);
        let search = self.workspace.read(cx).search.clone();
        search.update(cx, |s, cx| s.open_replace(window, cx));
    }

    // From the editor to the tree, where the arrows move and `n` makes a file.
    fn show_explorer(&mut self, _: &ShowExplorer, window: &mut Window, cx: &mut Context<Self>) {
        self.show_list(Page::Files, window, cx);
    }

    // From the editor back to the changed files.
    fn show_changes(&mut self, _: &ShowChanges, window: &mut Window, cx: &mut Context<Self>) {
        self.show_list(Page::Changes, window, cx);
    }

    // Shows the Explorer or Source control and gives its list the keys, also when it shows already.
    fn show_list(&mut self, page: Page, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlay(window, cx);
        self.sidebar.update(cx, |s, cx| s.open_page(page, cx));
        // The list has to be on the page before it can have the keys.
        self.follow_page(window, cx);
        let workspace = self.workspace.read(cx);
        let focus = if page == Page::Changes {
            workspace.changes.read(cx).focus.clone()
        } else {
            workspace.explorer.read(cx).focus.clone()
        };
        focus.focus(window, cx);
    }

    // Saves the frame half a second after the last move or resize.
    // The origin is the frame's top left and the size the content's, as a new window takes them.
    fn remember(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let WindowBounds::Windowed(b) = window.window_bounds() else {
            return;
        };
        let content = window.viewport_size();
        let path = self.dir.join(frame::FILE);
        let text = frame::render(&rect(Bounds {
            origin: b.origin,
            size: content,
        }));
        self.save = Some(cx.spawn(async move |_, cx| {
            cx.background_executor().timer(Duration::from_millis(500)).await;
            let tmp = path.with_extension("tmp");
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }));
    }

    fn state(&self, window: &Window, cx: &App) -> serde_json::Value {
        let store = self.store.read(cx);
        let ws = self.workspace.read(cx);
        let switcher = ws.switcher.read(cx);
        let b = rect(window.bounds());
        let mut state = json!({
            "window": { "x": b.x, "y": b.y, "width": b.w, "height": b.h, "active": window.is_window_active(), "visible": window.is_visible() },
            "dark": Theme::of(cx).dark,
            "system": system::desk().map(|d| d.state()),
            "quickEntry": self.quick.failure.as_deref().map_or(json!(true), |e| json!(e)),
            "linked": store.linked,
            "chat": store.chat_id(),
            "events": store.chats.events.len(),
            "lastEventId": store.chats.events.last().and_then(|e| e.id()),
            "earlier": store.chats.earlier,
            "unpaged": store.unpaged(),
            "atLatest": store.chats.at_latest,
            "transcriptRows": self.transcript.read(cx).row_count(),
            "transcriptTop": self.transcript.read(cx).top(cx).map(|(key, offset)| (key, f32::from(offset))),
            "composer": self.transcript.read(cx).composer.read(cx).text(cx),
            "box": self.transcript.read(cx).composer.read(cx).box_state(window, cx),
            "find": self.transcript.read(cx).find_state(cx),
            "line": self.transcript.read(cx).line_state(window),
            "failure": store.failure(),
            "voice": self.transcript.read(cx).composer.read(cx).voice_state(),
            "running": store.chats.session.running == Some(true),
            "pending": store.chats.pending.iter().map(|p| p.id()).collect::<Vec<_>>(),
            "page": self.page.name(),
            "chatAlone": self.chat_alone(cx),
            "rows": store.chats.rows().map(|c| json!({ "id": c.id, "title": c.title, "state": sidebar::row_state(c).map(RowState::name) })).collect::<Vec<_>>(),
            "sessions": self.sidebar.read(cx).bridge_state(cx),
            "pages": std::iter::once("chat").chain(PAGES.iter().map(|p| p.0.name())).collect::<Vec<_>>(),
            "editor": ws.editor.read(cx).bridge_state(cx),
            "explorerRows": ws.explorer.read(cx).rows.iter().map(|r| &r.path).collect::<Vec<_>>(),
            "switcher": switcher.open.then(|| switcher.shown()),
            "searchHits": ws.search.read(cx).hits.len(),
            "changes": ws.changes.read(cx).bridge_state(cx),
            "history": ws.show_history.then(|| ws.history.read(cx).bridge_state()),
            "terminal": ws.terminal.read(cx).bridge_state(cx),
            "hub": self.hub.read(cx).bridge_state(),
            "home": self.home.read(cx).bridge_state(cx),
            "tasks": self.tasks.read(cx).bridge_state(cx),
            "meetings": self.meetings.read(cx).bridge_state(cx),
            "wiki": self.wiki.read(cx).bridge_state(cx),
            "memory": self.memory.read(cx).bridge_state(cx),
            "board": self.board.read(cx).bridge_state(cx),
            "jobs": self.jobs.read(cx).bridge_state(cx),
            "hubSearch": self.hub_search.read(cx).bridge_state(cx),
            "finance": self.finance.read(cx).bridge_state(),
            "travel": self.travel.read(cx).bridge_state(cx),
            "deploy": self.deploy.read(cx).bridge_state(),
            "pulls": self.pulls.read(cx).bridge_state(),
            "mcp": self.mcp.read(cx).bridge_state(cx),
            "usage": self.usage.read(cx).bridge_state(),
            "settings": self.settings.read(cx).bridge_state(cx),
            "ask": self.ask.read(cx).bridge_state(cx),
        });
        let start = self.transcript.read(cx).start.read(cx);
        state["newChat"] = start.bridge_state(cx);
        state["more"] = start.more_open().into();
        state["build"] = self.transcript.read(cx).build_state(cx);
        state["buildPage"] = self.transcript.read(cx).page_state(cx);
        state["buildDesign"] = self.transcript.read(cx).design.read(cx).bridge_state(cx);
        state["needs"] = self.needs.read(cx).bridge_state();
        state["setup"] = self.transcript.read(cx).setup.read(cx).bridge_state();
        state["above"] = self.transcript.read(cx).above_state(cx);
        state["learned"] = self.transcript.read(cx).learned_state(cx);
        state["used"] = self.transcript.read(cx).used_state(cx);
        state["design"] = self.design.read(cx).bridge_state(cx);
        state["summary"] = self.summary.read(cx).bridge_state(cx);
        state["sketches"] = self.sketches.read(cx).bridge_state(cx);
        state["allChats"] = self.all_chats.read(cx).bridge_state(cx);
        state["note"] = json!(self.note.text);
        state["palette"] = self.palette.read(cx).bridge_state(cx);
        state["appUpdate"] = self.statusbar.read(cx).update.read(cx).state_json();
        state
    }
}

// Where the command menu and Go to file start.
const OVER_TOP: Pixels = px(64.);

// Their height: `most`, or what a low window has above the status bar.
pub fn over_h(most: Pixels, window: &Window) -> Pixels {
    most.min(window.viewport_size().height - OVER_TOP - statusbar::H - tokens::SPACE_8)
}

// The chat's width beside the editor in `room`: 574 with at least 320 left for the editor, none when both do not fit.
fn beside_width(room: f32) -> Option<f32> {
    (room >= 640.).then(|| (room - 320.).min(574.))
}

// The chat's width beside any other page: a good third of `room`, so the page keeps most of it.
fn page_chat_width(room: f32) -> Option<f32> {
    (room >= 640.).then(|| (room * 0.38).clamp(300., 480.).floor())
}

// Moves the pointer and draws a frame, so the hover is painted before what comes next: menus take the click then, and a
// hidden window draws no frames of its own.
fn move_mouse(x: f32, y: f32, window: &mut Window, cx: &mut App) -> Point<Pixels> {
    let position = point(px(x), px(y));
    window.dispatch_event(
        PlatformInput::MouseMove(MouseMoveEvent {
            position,
            pressed_button: None,
            modifiers: Modifiers::default(),
        }),
        cx,
    );
    window.draw(cx).clear(cx);
    position
}

fn press_mouse(button: MouseButton, position: Point<Pixels>, click_count: usize, window: &mut Window, cx: &mut App) {
    let modifiers = Modifiers::default();
    window.dispatch_event(
        PlatformInput::MouseDown(MouseDownEvent {
            button,
            position,
            modifiers,
            click_count,
            first_mouse: false,
        }),
        cx,
    );
    window.dispatch_event(
        PlatformInput::MouseUp(MouseUpEvent {
            button,
            position,
            modifiers,
            click_count,
        }),
        cx,
    );
}

fn middle(window: &Window) -> (f32, f32) {
    let size = window.viewport_size();
    (f32::from(size.width) / 2., f32::from(size.height) / 2.)
}

// What a trackpad sends for two fingers: Started and Ended without a distance, and the pixels in between.
fn swipe(s: Swipe, window: &mut Window, cx: &mut App) -> (u16, String) {
    const STEPS: u8 = 10;
    const STEP: f32 = 24.;
    let (dx, word) = match s.to {
        NavigationDirection::Back => (STEP, "back"),
        NavigationDirection::Forward => (-STEP, "forward"),
    };
    let (x, y) = s.at.unwrap_or_else(|| middle(window));
    let position = move_mouse(x, y, window, cx);
    let mut send = |touch_phase, dx: f32| {
        window.dispatch_event(
            PlatformInput::Scroll(ScrollEvent {
                position,
                delta: ScrollDelta::Pixels(point(px(dx), px(0.))),
                touch_phase,
                ..Default::default()
            }),
            cx,
        );
        window.draw(cx).clear(cx);
    };
    send(TouchPhase::Started, 0.);
    for _ in 0..STEPS {
        send(TouchPhase::Moved, dx);
    }
    send(TouchPhase::Ended, 0.);
    window.refresh();
    (200, format!("swiped {word} at {x} {y}"))
}

// Presses at `from`, moves to `to` in steps with a frame after each, so a drag starts and its targets see it, and lets go.
fn drag(from: Point<Pixels>, to: Point<Pixels>, window: &mut Window, cx: &mut App) {
    const STEPS: u8 = 8;
    let (button, modifiers) = (MouseButton::Left, Modifiers::default());
    move_mouse(from.x.into(), from.y.into(), window, cx);
    window.dispatch_event(
        PlatformInput::MouseDown(MouseDownEvent {
            button,
            position: from,
            modifiers,
            click_count: 1,
            first_mouse: false,
        }),
        cx,
    );
    for step in 1..=STEPS {
        window.dispatch_event(
            PlatformInput::MouseMove(MouseMoveEvent {
                position: from + (to - from) * (f32::from(step) / f32::from(STEPS)),
                pressed_button: Some(button),
                modifiers,
            }),
            cx,
        );
        window.draw(cx).clear(cx);
    }
    window.dispatch_event(
        PlatformInput::MouseUp(MouseUpEvent {
            button,
            position: to,
            modifiers,
            click_count: 1,
        }),
        cx,
    );
    window.refresh();
}

fn on_desk(f: impl FnOnce(&system::Desk)) -> (u16, String) {
    match system::desk() {
        Some(desk) => {
            f(&desk);
            (200, "set".to_string())
        }
        None => (409, "only in a test copy (AGENTVIEW_BRIDGE_PORT)".to_string()),
    }
}

// How often a held key repeats before it is let go.
const REPEATS: usize = 5;

// Each key in an update of its own: what it changed, such as the page, is in place before the frame that gives its views
// the focus and before the next key.
fn press(handle: AnyWindowHandle, key: &Press, cx: &mut AsyncApp) -> Result<()> {
    let repeats = if key.held { REPEATS } else { 0 };
    for n in 0..=repeats {
        let moved = handle.update(cx, |_, window, cx| {
            repeat::pretend(n > 0);
            let before = window.focused(cx);
            let keystroke = key.stroke.clone();
            if n == 0 {
                window.dispatch_keystroke(keystroke.clone(), cx);
            } else {
                let again = KeyDownEvent {
                    keystroke: keystroke.clone(),
                    is_held: true,
                    prefer_character_input: false,
                };
                let left = window.dispatch_event(PlatformInput::KeyDown(again), cx).propagate;
                // As on the Mac, a letter that nothing took is typed.
                if left && keystroke.key_char.is_some() {
                    window.dispatch_keystroke(keystroke.clone(), cx);
                }
            }
            repeat::pretend(false);
            // A focused button acts when Space or Enter is let go.
            if n == repeats {
                window.dispatch_event(PlatformInput::KeyUp(KeyUpEvent { keystroke }), cx);
            }
            window.focused(cx) != before
        })?;
        // What took the keys hears them once it is drawn.
        if moved {
            handle.update(cx, |_, window, cx| window.draw(cx).clear(cx))?;
        }
    }
    Ok(())
}

// Answers once the window is at rest. A hidden window gets no frames from macOS, so each look draws one. It asks the hub
// for its rows first, so a picture shows those of now.
async fn settled(root: &Entity<Root>, handle: AnyWindowHandle, cx: &mut AsyncApp) -> Result<(u16, String)> {
    let start = Instant::now();
    let mut settle = Settle::default();
    handle.update(cx, |_, _, cx| {
        let hub = root.read(cx).shell.read(cx).hub.clone();
        hub.update(cx, |h, cx| h.sync(cx));
    })?;
    loop {
        let seen = handle.update(cx, |_, window, cx| {
            let frame = window.simulate_next_frame(cx) > 0;
            window.draw(cx).clear(cx);
            let shell = root.read(cx).shell.read(cx);
            Seen {
                linked: shell.store.read(cx).linked,
                requests: in_flight() + usize::from(shell.hub.read(cx).syncing),
                frame,
                layout: words::layout(window),
            }
        })?;
        match settle.look(start.elapsed().as_millis() as u64, seen) {
            Some(Ok(said)) => return Ok((200, said)),
            Some(Err(said)) => return Ok((504, said)),
            None => wake::tick(Duration::from_millis(settle::TICK_MS), cx).await,
        }
    }
}

fn open(shell: &Entity<Shell>, id: &str, window: &mut Window, cx: &mut App) -> (u16, String) {
    let page = PAGES.iter().map(|p| p.0).chain([Page::Chat]).find(|p| p.name() == id);
    shell.update(cx, |s, cx| {
        s.close_overlay(window, cx);
        let chat = s.sidebar.read(cx).chat_names(cx).into_iter().find(|c| c.id == id);
        if page.is_none() && chat.is_none() {
            let pages: Vec<&str> = PAGES.iter().map(|p| p.0.name()).collect();
            return (404, format!("no page or chat {id}. Pages: chat, {}", pages.join(", ")));
        }
        s.sidebar.update(cx, |b, cx| {
            match (page, chat) {
                (Some(page), _) => b.open_page(page, cx),
                (None, Some(c)) if c.open => b.open_chat(id, cx),
                (None, _) => b.open_saved(id, cx),
            }
            if page.is_none_or(|p| p == Page::Chat) {
                b.show_chats(cx);
            }
        });
        (200, format!("opened {id}"))
    })
}

fn at_label(shell: &Entity<Shell>, l: &Label, window: &mut Window, cx: &mut App) -> (u16, String) {
    let hit = match words::locate(&l.text, window, cx) {
        Ok(hit) => hit,
        Err(e) => return (404, e),
    };
    let Hit { x, y, what, others } = hit;
    let (right, count) = (l.right, l.count);
    let route = if l.hover {
        Route::Hover(x, y)
    } else {
        Route::Click(Click { x, y, right, count })
    };
    let (status, done) = answer(shell, route, window, cx);
    let more = if others > 0 {
        format!(", the first of {}", others + 1)
    } else {
        String::new()
    };
    (status, format!("{done}: {what}{more}"))
}

// Outside any update of the shell, so the views it reaches can update.
fn answer(shell: &Entity<Shell>, route: Route, window: &mut Window, cx: &mut App) -> (u16, String) {
    match route {
        Route::State => (200, shell.read(cx).state(window, cx).to_string()),
        Route::Read | Route::Inspect if system::desk().is_none() => {
            (409, "only in a test copy (AGENTVIEW_BRIDGE_PORT)".to_owned())
        }
        Route::Read => (200, words::read(window, cx)),
        Route::Inspect => (200, words::inspect(window, cx)),
        Route::Keys(_) | Route::Settle => unreachable!("answered over several frames"),
        Route::Open(id) => open(shell, &id, window, cx),
        Route::Label(l) => at_label(shell, &l, window, cx),
        Route::Theme(theme) => {
            let theme = theme.to_owned();
            prefs::apply(
                Prefs {
                    theme,
                    ..Prefs::of(cx).clone()
                },
                cx,
            );
            Theme::follow(window.appearance(), cx);
            Theme::sync_components(window, cx);
            window.refresh();
            (200, format!("theme {}", Prefs::of(cx).theme))
        }
        Route::Sheet(sheet) => match words::sheet::write(&sheet) {
            Ok(()) => (200, "saved".to_string()),
            Err(e) => (500, e.to_string()),
        },
        Route::Click(c) => {
            let button = if c.right { MouseButton::Right } else { MouseButton::Left };
            let position = move_mouse(c.x, c.y, window, cx);
            for n in 1..=c.count {
                press_mouse(button, position, n, window, cx);
            }
            window.refresh();
            (200, format!("clicked {} {}", c.x, c.y))
        }
        Route::Side(to) => {
            let (x, y) = middle(window);
            let position = move_mouse(x, y, window, cx);
            press_mouse(MouseButton::Navigate(to), position, 1, window, cx);
            window.refresh();
            (200, format!("pressed the {to:?} button").to_lowercase())
        }
        Route::Swipe(s) => swipe(s, window, cx),
        Route::Hover(x, y) => {
            move_mouse(x, y, window, cx);
            window.refresh();
            (200, format!("hovered {x} {y}"))
        }
        Route::Scroll([x, y, dy, dx]) => {
            let position = move_mouse(x, y, window, cx);
            window.dispatch_event(
                PlatformInput::Scroll(ScrollEvent {
                    position,
                    delta: ScrollDelta::Pixels(point(px(-dx), px(-dy))),
                    ..Default::default()
                }),
                cx,
            );
            window.refresh();
            let sideways = if dx == 0. {
                String::new()
            } else {
                format!(" and {dx} sideways")
            };
            (200, format!("scrolled {dy}{sideways} at {x} {y}"))
        }
        Route::Drag([x1, y1, x2, y2]) => {
            drag(point(px(x1), px(y1)), point(px(x2), px(y2)), window, cx);
            (200, format!("dragged {x1} {y1} to {x2} {y2}"))
        }
        Route::Window(to) => {
            match to {
                WindowTo::Minimise => window.minimize_window(),
                WindowTo::Hide => cx.hide(),
                WindowTo::Size(w, h) => window.resize(size(px(w), px(h))),
                WindowTo::Show => {
                    cx.activate(true);
                    window.activate_window();
                }
            }
            (200, format!("{to:?}").to_lowercase())
        }
        Route::Frames => (200, shell.read(cx).frames.take().to_string()),
        Route::Clipboard(item) => on_desk(|d| d.set_clipboard(item)),
        Route::Pick(paths) => on_desk(|d| d.set_picks(paths)),
        Route::Shot(path) => match {
            // A hidden or occluded window stops drawing, so the last frame can be stale.
            window.draw(cx).clear(cx);
            window.render_to_image()
        }
        .and_then(|img| Ok(img.save(&path)?))
        {
            Ok(()) => (200, "saved".to_string()),
            Err(e) => (500, e.to_string()),
        },
    }
}

impl Shell {
    // Above a page of the hub's rows while the sync fails: they are old, or there are none.
    fn unsynced_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let why = self.unsynced.as_ref()?;
        let what = match self.page {
            // These say it themselves.
            Page::Home | Page::Memory => return None,
            // The line under a task that was added meanwhile says it.
            Page::Tasks if self.hub.read(cx).holds_new() => return None,
            Page::Tasks => "the tasks",
            Page::Meetings => "the meetings",
            Page::Wiki => "the Library",
            Page::Board => "the board",
            Page::Projects => "the projects",
            Page::Jobs => "the routines",
            Page::HubSearch => "anything to search",
            Page::Summary => "the Slack summary",
            _ => return None,
        };
        let line = if self.hub.read(cx).unread() {
            format!("Could not load {what}: {why}")
        } else {
            format!("Could not sync, your changes stay on this Mac: {why}")
        };
        let retry = kit::button("hub-retry", "Retry", c)
            .on_click(cx.listener(|s, _, _, cx| s.hub.update(cx, |hub, cx| hub.sync(cx))));
        Some(
            div()
                .flex_none()
                .w_full()
                // The board is as wide as the window.
                .when(!self.page.has_board(), |d| d.max_w(kit::COLUMN_W))
                .mx_auto()
                .px(px(32.))
                .pt(tokens::SPACE_16)
                .child(kit::failed(line, Some(retry), c)),
        )
    }
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        Theme::sync_menus(window, cx);
        let c = Theme::of(cx).c;
        let wide = window.viewport_size().width;
        let side = self.sidebar.read(cx).width(wide);
        let room = wide - side;
        let alone = self.chat_alone(cx);
        // The chat sits at the right of every page.
        let width = self.chat_beside(room, cx);
        let left = room - px(width.unwrap_or(0.));
        let main = match self.page {
            _ if alone => self.transcript.clone().into_any_element(),
            Page::Sketches => self.sketches.clone().into_any_element(),
            Page::Needs | Page::Project => self.chat_list.clone().into_any_element(),
            Page::AllChats => self.all_chats.clone().into_any_element(),
            Page::Chat => self.transcript.clone().into_any_element(),
            Page::Home => self.home.clone().into_any_element(),
            Page::Tasks => {
                self.tasks.update(cx, |p, _| p.room = left);
                self.tasks.clone().into_any_element()
            }
            Page::Meetings => self.meetings.clone().into_any_element(),
            Page::Wiki => self.wiki.clone().into_any_element(),
            Page::Memory => self.memory.clone().into_any_element(),
            Page::Board | Page::Projects => {
                self.board.update(cx, |p, _| p.room = left);
                self.board.clone().into_any_element()
            }
            Page::Jobs => self.jobs.clone().into_any_element(),
            Page::HubSearch => self.hub_search.clone().into_any_element(),
            Page::Summary => self.summary.clone().into_any_element(),
            Page::Finance => self.finance.clone().into_any_element(),
            Page::Travel => self.travel.clone().into_any_element(),
            Page::Deploy => self.deploy.clone().into_any_element(),
            Page::GitHub => self.pulls.clone().into_any_element(),
            Page::Mcp => self.mcp.clone().into_any_element(),
            Page::Usage => self.usage.clone().into_any_element(),
            Page::Settings => {
                self.settings.update(cx, |p, _| p.room = left);
                self.settings.clone().into_any_element()
            }
            Page::Design => {
                self.design.update(cx, |p, _| p.room = left);
                self.design.clone().into_any_element()
            }
            Page::Files | Page::Search | Page::Changes => self.workspace.clone().into_any_element(),
        };
        let shows = alone || width.is_some();
        if self.chat_shows != shows {
            self.chat_shows = shows;
            cx.defer(move |cx| wake::showing_chat(shows, cx));
        }
        let clear = !self.palette.read(cx).open && !self.workspace.read(cx).switcher.read(cx).open;
        // The page of a build on the engine has the design's place.
        let on_page = self.page == Page::Chat && !self.transcript.read(cx).has_page(cx);
        let design_shows = (on_page, clear);
        if self.design_shows != design_shows {
            self.design_shows = design_shows;
            let design = self.transcript.read(cx).design.clone();
            cx.defer(move |cx| design.update(cx, |d, cx| d.set_shown(design_shows.0, clear, cx)));
        }
        let board_shows = self.page.has_board() && clear;
        if self.board_shows != board_shows {
            self.board_shows = board_shows;
            let board = self.board.clone();
            cx.defer(move |cx| board.update(cx, |b, cx| b.set_shown(board_shows, cx)));
        }
        let chat_clear = shows && clear;
        if self.chat_clear != chat_clear {
            self.chat_clear = chat_clear;
            let chat = self.transcript.clone();
            cx.defer(move |cx| chat.update(cx, |t, cx| t.set_clear(chat_clear, cx)));
        }
        let chat = width.map_or(room, px);
        // Only where it shows: a view touched here redraws the window whenever it changes.
        if shows {
            self.transcript.update(cx, |t, _| t.room = chat);
        }
        let beside = width.map(|w| {
            div()
                .flex_none()
                .w(px(w))
                .h_full()
                .border_l_1()
                .border_color(c.border)
                // With the keys in the chat, its shortcuts come before those of the page.
                .on_action(cx.listener(|s, _: &FindInChat, window, cx| {
                    s.close_overlay(window, cx);
                    s.open_chat_find(window, cx);
                }))
                .on_action(cx.listener(|s, _: &chat::PageUp, window, cx| {
                    s.transcript.update(cx, |t, cx| t.page(true, window, cx))
                }))
                .on_action(cx.listener(|s, _: &chat::PageDown, window, cx| {
                    s.transcript.update(cx, |t, cx| t.page(false, window, cx))
                }))
                .on_action(cx.listener(|s, _: &chat::ToLatest, _, cx| s.transcript.update(cx, |t, cx| t.to_latest(cx))))
                .on_action(cx.listener(|s, _: &chat::Allow, _, cx| s.transcript.update(cx, |t, cx| t.allow(false, cx))))
                .on_action(
                    cx.listener(|s, _: &chat::AlwaysAllow, _, cx| s.transcript.update(cx, |t, cx| t.allow(true, cx))),
                )
                .on_action(cx.listener(|s, _: &chat::Deny, _, cx| s.transcript.update(cx, |t, cx| t.refuse(cx))))
                .child(self.transcript.clone())
        });
        let switcher = self.workspace.read(cx).switcher.clone();
        let shown = if self.palette.read(cx).open {
            Some(self.palette.clone().into_any_element())
        } else {
            switcher.read(cx).open.then(|| switcher.into_any_element())
        };
        let close = cx.listener(|s, yes: &bool, window, cx| s.close_note(*yes, window, cx));
        let note = self.note.el("shell-note", close, &c);
        let overlay = shown.map(|over| {
            div()
                .absolute()
                .top(OVER_TOP)
                .left_0()
                .right_0()
                .flex()
                .justify_center()
                .child(over)
        });
        // Drawn again only when they change themselves.
        let fixed = || StyleRefinement::default().flex_none();
        let content = div()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .relative()
            .on_action(cx.listener(Self::focus_composer))
            .on_action(cx.listener(Self::new_sketch))
            .on_action(cx.listener(Self::go_to_file))
            .on_action(cx.listener(Self::find_in_files))
            .on_action(cx.listener(Self::replace_in_files))
            .on_action(cx.listener(Self::show_explorer))
            .on_action(cx.listener(Self::show_changes))
            .on_action(cx.listener(Self::find_in_chat))
            .on_action(cx.listener(|s, _: &chat::PageUp, window, cx| s.in_chat(cx, |t, cx| t.page(true, window, cx))))
            .on_action(
                cx.listener(|s, _: &chat::PageDown, window, cx| s.in_chat(cx, |t, cx| t.page(false, window, cx))),
            )
            .on_action(cx.listener(|s, _: &chat::ToLatest, _, cx| s.in_chat(cx, |t, cx| t.to_latest(cx))))
            .on_action(cx.listener(|s, _: &chat::Allow, _, cx| s.in_chat(cx, |t, cx| t.allow(false, cx))))
            .on_action(cx.listener(|s, _: &chat::AlwaysAllow, _, cx| s.in_chat(cx, |t, cx| t.allow(true, cx))))
            .on_action(cx.listener(|s, _: &chat::Deny, _, cx| s.in_chat(cx, |t, cx| t.refuse(cx))))
            .on_action(cx.listener(Self::toggle_terminal))
            .on_action(cx.listener(Self::toggle_sidebar))
            .on_action(cx.listener(Self::run_in_terminal))
            .on_action(cx.listener(Self::open_palette))
            .on_action(cx.listener(Self::open_settings))
            .on_action(cx.listener(Self::new_chat))
            .on_action(cx.listener(Self::next_chat))
            .on_action(cx.listener(Self::open_selected))
            .on_action(cx.listener(Self::undo_last))
            .on_action(cx.listener(Self::on_back))
            .on_action(cx.listener(Self::on_forward))
            .child(self.gestures(cx))
            // Its own element, so a click beside a control does not take the focus from the page.
            .child(div().absolute().track_focus(&self.focus))
            .child(self.titlebar.clone().cached(fixed().w_full().h(titlebar::H)))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .child(self.sidebar.clone().cached(fixed().w(side).h_full()))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_w_0()
                            .children(self.unsynced_el(&c, cx))
                            .child(
                                div()
                                    .relative()
                                    .flex_1()
                                    .min_h_0()
                                    .child(kit::noted(main, note))
                                    .children((!alone).then(page_picture::pane).flatten()),
                            )
                            // Only where the chat has no room. The Board has New task, and a sketch its own field.
                            .when(self.page.is_hub() && !self.page.has_board() && !shows, |d| {
                                d.child(self.ask.clone())
                            }),
                    )
                    .children(beside),
            )
            .child(self.statusbar.clone().cached(fixed().w_full().h(statusbar::H)))
            .children(overlay)
            .children(self.edge.map(|back| kit::swipe_arrow(back, &c)));
        self.frames.wrap(content)
    }
}

fn rect(b: Bounds<Pixels>) -> Rect {
    Rect {
        x: f64::from(f32::from(b.origin.x)),
        y: f64::from(f32::from(b.origin.y)),
        w: f64::from(f32::from(b.size.width)),
        h: f64::from(f32::from(b.size.height)),
    }
}

fn bounds(f: Rect) -> Bounds<Pixels> {
    Bounds {
        origin: point(px(f.x as f32), px(f.y as f32)),
        size: size(px(f.w as f32), px(f.h as f32)),
    }
}

#[cfg(test)]
mod board_tests;
#[cfg(test)]
mod design_tests;
#[cfg(test)]
mod keys_tests;
#[cfg(test)]
mod learned_tests;
#[cfg(test)]
mod needs_tests;
#[cfg(test)]
mod new_chat_tests;
#[cfg(test)]
mod open_file_tests;
#[cfg(all(test, target_os = "macos"))]
mod page_picture_tests;
#[cfg(test)]
mod page_text_tests;
#[cfg(test)]
mod redraw_tests;

#[cfg(test)]
mod tests {
    use super::beside_width;

    #[test]
    fn the_chat_beside_the_editor_never_leaves_the_window() {
        assert_eq!(beside_width(1092.), Some(574.));
        assert_eq!(beside_width(700.), Some(380.));
        assert_eq!(beside_width(452.), None);
    }
}
