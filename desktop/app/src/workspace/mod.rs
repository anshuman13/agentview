// The chat folder's workspace: the editor (or the history graph) with the terminal panel under it, the Explorer,
// Search or Source Control pane the sidebar shows, and the ⌘P switcher over the window.
pub mod changes;
pub mod editor;
pub mod files;
pub mod terminal;
mod wide;

use gpui_kit::*;

use crate::page_text::PageText;
use crate::shell::history::Spot;
use crate::store::{Changed, ShowFile, ShowRange, Store};
use changes::history::{CloseHistory, History};
use changes::{Changes, OpenDiff, ShowHistory, StepDiff, Wrote};
use editor::{Editor, GitChanged};
use files::{Explorer, Moved, OpenFile, PreviewFile, Search, ShowCommit, Switcher, search::FilesChanged};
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
    // Where the chat's files are: its worktree, or its folder.
    dir: String,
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
    // No file is open and the terminal is folded.
    empty: bool,
    pub focus: FocusHandle,
    // Chat events seen, and the read of git status and open files that a burst of edits waits for.
    events: usize,
    status_soon: Option<Task<()>>,
    _subs: Vec<Subscription>,
}

impl Workspace {
    pub fn new(store: Entity<Store>, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let api = store.read(cx).api();
        let search = cx.new(|cx| Search::new(api.clone(), window, cx));
        let explorer = cx.new(|cx| Explorer::new(api.clone(), window, cx));
        let switcher = cx.new(|cx| Switcher::new(api.clone(), window, cx));
        let changes = cx.new(|cx| Changes::new(api.clone(), window, cx));
        let history = cx.new(|cx| History::new(api.clone(), window, cx));
        let terminal = cx.new(|cx| Terminal::new(api.clone(), cx));
        let editor = cx.new(|cx| Editor::new(api, dir, window, cx));
        let texts = editor.clone();
        search.update(cx, |s, _| {
            s.unsaved = Box::new(move |chat, path, cx| texts.read(cx).has_unsaved(chat, path));
        });
        let typed = terminal.read(cx).body.clone();
        let subs = vec![
            // A command or an editor in the terminal may have changed the open files.
            cx.on_focus_out(&typed, window, |w, _, window, cx| w.read_soon(window, cx)),
            cx.subscribe_in(&store, window, |w, _, changed: &Changed, window, cx| {
                w.follow_chat(cx);
                if changed.all || !changed.events.is_empty() {
                    w.follow_edits(window, cx);
                }
            }),
            cx.observe_window_activation(window, |w, window, cx| {
                if window.is_window_active() {
                    w.read_disk(window, cx);
                }
            }),
            cx.subscribe_in(&explorer, window, |w, _, ev: &OpenFile, window, cx| {
                w.open(ev, window, cx)
            }),
            cx.subscribe_in(&explorer, window, |w, _, ev: &PreviewFile, window, cx| {
                w.preview(&ev.0, window, cx)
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
                w.editor.update(cx, |e, cx| e.open_diff(&ev.path, !ev.stay, window, cx));
                cx.notify();
            }),
            cx.subscribe(&changes, |w, _, ev: &StepDiff, cx| {
                w.editor.update(cx, |e, cx| e.step_change(ev.0, cx));
            }),
            cx.subscribe_in(&changes, window, |w, _, ev: &OpenFile, window, cx| {
                w.show_history = false;
                w.open(ev, window, cx)
            }),
            cx.subscribe_in(&changes, window, |w, _, _: &ShowHistory, window, cx| {
                w.show_history = true;
                w.history.update(cx, |h, cx| h.open(window, cx));
                cx.notify();
            }),
            cx.subscribe_in(&changes, window, |w, _, _: &Wrote, window, cx| {
                w.editor.update(cx, |e, cx| e.reload_changed(window, cx));
                w.explorer.update(cx, |e, cx| e.refresh(cx));
            }),
            cx.subscribe(&explorer, |w, _, ev: &Moved, cx| {
                w.editor.update(cx, |e, cx| match &ev.to {
                    Some(to) => e.moved(&ev.from, to, cx),
                    None => e.deleted(&ev.from, cx),
                })
            }),
            cx.subscribe_in(&explorer, window, |w, _, ev: &ShowCommit, window, cx| {
                let opens = !std::mem::replace(&mut w.show_history, true);
                w.history.update(cx, |h, cx| {
                    if opens {
                        h.reload(cx);
                    }
                    h.show_commit(&ev.commit, Some(ev.path.clone()), window, cx);
                });
                cx.emit(Opened);
                cx.notify();
            }),
            cx.subscribe_in(&history, window, |w, _, _: &CloseHistory, window, cx| {
                w.show_history = false;
                // The list beside it takes the keys, when the window has room for one.
                let list = w.list_focus(cx);
                if list.is_rendered(window) {
                    list.focus(window, cx);
                } else {
                    w.editor.update(cx, |e, cx| e.focus_shown(cx));
                }
                cx.notify();
            }),
            cx.observe(&editor, |w, editor, cx| {
                let shown = editor.read(cx).shown().map(str::to_owned);
                w.explorer.update(cx, |x, cx| x.set_shown(shown, cx));
                w.see_empty(cx);
            }),
            cx.observe(&terminal, |w, _, cx| w.see_empty(cx)),
            cx.subscribe_in(&editor, window, |w, _, _: &GitChanged, window, cx| {
                w.changes.update(cx, |c, cx| c.refresh(cx));
                w.explorer.update(cx, |e, cx| e.load_git(cx));
                w.editor.update(cx, |e, cx| e.reload_changed(window, cx));
            }),
        ];
        Self {
            store,
            chat: String::new(),
            dir: String::new(),
            pane: Pane::Explorer,
            explorer,
            search,
            switcher,
            editor,
            changes,
            history,
            terminal,
            show_history: false,
            empty: true,
            focus: cx.focus_handle(),
            events: 0,
            status_soon: None,
            _subs: subs,
        }
    }

    // Nothing to show beside the chat, so the chat takes the room.
    pub fn is_bare(&self) -> bool {
        self.empty && !self.show_history
    }

    // What a chat reads of it: the editor or the history, then the list beside it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = if self.show_history {
            self.history.read(cx).page_text()
        } else {
            self.editor.read(cx).page_text(cx)
        };
        page.also(&match self.pane {
            Pane::Explorer => self.explorer.read(cx).page_text(),
            Pane::Search => self.search.read(cx).page_text(cx),
            Pane::Changes => self.changes.read(cx).page_text(cx),
        })
    }

    // What hears the keys of the list in the sidebar.
    fn list_focus(&self, cx: &App) -> FocusHandle {
        match self.pane {
            Pane::Explorer => self.explorer.read(cx).focus.clone(),
            Pane::Search => self.search.read(cx).field(cx),
            Pane::Changes => self.changes.read(cx).focus.clone(),
        }
    }

    // What takes the keys when Source control opens: the history while it shows, else the changed files.
    pub fn changes_focus(&self, cx: &App) -> FocusHandle {
        if self.show_history {
            self.history.read(cx).focus.clone()
        } else {
            self.changes.read(cx).focus.clone()
        }
    }

    // Gives the open file the keys; false when none shows.
    pub fn focus_file(&mut self, cx: &mut Context<Self>) -> bool {
        let shows = !self.show_history && self.editor.read(cx).shown().is_some();
        if shows {
            self.editor.update(cx, |e, cx| e.focus_shown(cx));
        }
        shows
    }

    fn see_empty(&mut self, cx: &mut Context<Self>) {
        let empty = self.editor.read(cx).open_files().is_empty() && !self.terminal.read(cx).open;
        if std::mem::replace(&mut self.empty, empty) != empty {
            cx.notify();
        }
    }

    pub fn chat(&self) -> &str {
        &self.chat
    }

    // A new chat folder resets the tree and search, and the editor shows that chat's tabs.
    fn follow_chat(&mut self, cx: &mut Context<Self>) {
        let id = self.store.read(cx).chat_id().to_owned();
        if id.is_empty() {
            return;
        }
        let (cwd, dir) = self
            .store
            .read(cx)
            .chats
            .rows()
            .find(|c| c.id == id)
            .map(|c| (c.cwd.clone(), c.work_dir.clone().unwrap_or_else(|| c.cwd.clone())))
            .unwrap_or_default();
        let moved = dir != self.dir;
        self.dir = dir.clone();
        if id == self.chat {
            // The chat's worktree was made or removed, so the same page shows other files.
            if moved {
                self.explorer.update(cx, |e, cx| {
                    e.set_root(&cwd, &dir, cx);
                    e.refresh(cx)
                });
                self.changes.update(cx, |c, cx| c.refresh(cx));
            }
            return;
        }
        self.chat = id.clone();
        self.explorer.update(cx, |e, cx| {
            e.set_root(&cwd, &dir, cx);
            e.set_chat(&id, cx)
        });
        self.search.update(cx, |s, cx| s.set_chat(&id, cx));
        self.editor.update(cx, |e, cx| e.set_chat(&id, cx));
        self.changes.update(cx, |c, cx| c.set_chat(&id, cx));
        self.history.update(cx, |h, cx| h.set_chat(&id, cx));
        self.terminal.update(cx, |t, cx| t.set_chat(&id, cx));
    }

    // A new chat event may be an edit; one read after the burst is enough.
    fn follow_edits(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let n = self.store.read(cx).chats.events.len();
        if n == self.events {
            return;
        }
        self.events = n;
        self.read_soon(window, cx);
    }

    fn read_soon(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.status_soon = Some(cx.spawn_in(window, async move |w, cx| {
            cx.background_executor()
                .timer(std::time::Duration::from_millis(300))
                .await;
            let _ = w.update_in(cx, |w, window, cx| w.read_disk(window, cx));
        }));
    }

    // Git status and the open files again, after edits made outside the editor.
    fn read_disk(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.changes.update(cx, |c, cx| c.refresh(cx));
        if self.pane == Pane::Explorer {
            self.explorer.update(cx, |e, cx| e.refresh(cx));
        }
        self.editor.update(cx, |e, cx| e.reload_changed(window, cx));
    }

    fn preview(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.show_history = false;
        self.editor.update(cx, |e, cx| e.preview(path, window, cx));
        cx.emit(Opened);
    }

    fn open(&mut self, ev: &OpenFile, window: &mut Window, cx: &mut Context<Self>) {
        self.show_history = false;
        self.editor.update(cx, |e, cx| e.open(&ev.path, ev.line, window, cx));
        cx.emit(Opened);
    }

    // A file the open chat's agent shows.
    pub fn show_file(&mut self, file: &ShowFile, window: &mut Window, cx: &mut Context<Self>) {
        self.follow_chat(cx);
        self.show_history = false;
        self.editor
            .update(cx, |e, cx| e.show(&file.path, file.line, window, cx));
        cx.emit(Opened);
    }

    // The history graph with what changed between two commits.
    pub fn show_range(&mut self, range: &ShowRange, window: &mut Window, cx: &mut Context<Self>) {
        self.follow_chat(cx);
        self.show_pane(Pane::Changes, cx);
        let opens = !std::mem::replace(&mut self.show_history, true);
        self.history.update(cx, |h, cx| {
            if opens {
                h.reload(cx);
            }
            h.show_range(&range.from, &range.to, window, cx);
        });
        cx.notify();
    }

    // Shows a place of the trail again: a file at its line, or the page with no file. False when that is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        match spot.parts().as_slice() {
            [] => return self.editor.read(cx).shown().is_none(),
            ["file", path, stay] => {
                let (line, stay) = (spot.top.row, stay.parse().unwrap_or(1));
                self.editor
                    .update(cx, |e, cx| e.go_to_place(path, line, stay, window, cx));
            }
            _ => return false,
        }
        self.show_history = false;
        cx.notify();
        true
    }

    pub fn show_switcher(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let chat = self.chat.clone();
        self.switcher.update(cx, |s, cx| s.show(&chat, window, cx));
    }
}

// A file was opened, so the window shows the workspace.
pub struct Opened;

impl EventEmitter<Opened> for Workspace {}

impl Workspace {
    // Another sidebar pane brings the editor back in place of the history and reads its own data again.
    pub fn show_pane(&mut self, pane: Pane, cx: &mut Context<Self>) {
        if self.pane != pane {
            self.show_history = false;
        }
        self.pane = pane;
        match pane {
            Pane::Explorer => self.explorer.update(cx, |e, cx| e.refresh(cx)),
            Pane::Search => {}
            Pane::Changes => self.changes.update(cx, |c, cx| c.refresh(cx)),
        }
        cx.notify();
    }

    // The pane the sidebar shows beside the editor.
    pub fn pane_view(&self) -> AnyView {
        match self.pane {
            Pane::Explorer => self.explorer.clone().into(),
            Pane::Search => self.search.clone().into(),
            Pane::Changes => self.changes.clone().into(),
        }
    }
}

impl Render for Workspace {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let main = if self.show_history {
            self.history.clone().into_any_element()
        } else {
            self.editor.clone().into_any_element()
        };
        div().track_focus(&self.focus).flex().size_full().child(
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

#[cfg(test)]
mod tests {
    use super::{Store, Workspace};
    use crate::net::{Api, local};
    use crate::theme::Theme;
    use gpui_kit::{TestAppContext, WindowAppearance};

    #[gpui_kit::test]
    fn leaving_the_terminal_reads_the_open_files_again(cx: &mut TestAppContext) {
        cx.executor().allow_parking();
        let store = cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
            crate::shell::wake::stand(true, true, cx);
            Store::connect(Api::new(local()), "", cx)
        });
        let dir = std::env::temp_dir().join(format!("agentview-workspace-{}", uuid::Uuid::new_v4()));
        let (w, cx) = cx.add_window_view(|window, cx| Workspace::new(store, dir, window, cx));
        cx.update(|window, cx| {
            // GPUI reports focus only in an active window.
            window.activate_window();
            let body = w.update(cx, |w, cx| {
                w.terminal.update(cx, |t, cx| {
                    t.open = true;
                    cx.notify();
                    t.body.clone()
                })
            });
            body.focus(window, cx);
        });
        cx.run_until_parked();
        assert!(w.read_with(cx, |w, _| w.status_soon.is_none()));
        cx.update(|window, cx| w.read(cx).focus.clone().focus(window, cx));
        cx.run_until_parked();
        assert!(w.read_with(cx, |w, _| w.status_soon.is_some()));
    }
}
