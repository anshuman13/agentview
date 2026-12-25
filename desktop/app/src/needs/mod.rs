// What needs you, over every project: the chats that wait on you or failed, those that finished since you looked, and
// the ones that run. Only Home draws it. It listens to the store and the sidebar and reads nothing.
mod rules;
#[cfg(test)]
mod tests;
mod view;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use crate::sidebar::{NeedsRow, Page, RowState, Sidebar};
use crate::store::{Changed, Chats, Store};
use rules::{Line, List};

// What a chat that needs you asks, in one line.
pub fn asks(row: &NeedsRow) -> String {
    row.live.and_then(rules::ask).unwrap_or_else(|| "Needs you".into())
}

// The order is taken once, so it waits for both the open and the saved chats.
fn at_home(sidebar: &Sidebar, chats: &Chats) -> bool {
    sidebar.page == Page::Home && sidebar.read && chats.listed
}

pub struct Needs {
    store: Entity<Store>,
    sidebar: Entity<Sidebar>,
    home: bool,
    calls: List,
    finished: List,
    running: List,
    _subs: [Subscription; 2],
}

impl Needs {
    pub fn new(store: Entity<Store>, sidebar: Entity<Sidebar>, cx: &mut Context<Self>) -> Self {
        Self {
            _subs: [
                // It notifies for the page, the live chats and the marks and list of the saved ones.
                cx.observe(&sidebar, |n, _, cx| n.follow(cx)),
                cx.subscribe(&store, |n, store, changed: &Changed, cx| {
                    let moved = || at_home(n.sidebar.read(cx), &store.read(cx).chats) != n.home;
                    if changed.runs || moved() {
                        n.follow(cx);
                    }
                }),
            ],
            store,
            sidebar,
            home: false,
            calls: List::default(),
            finished: List::default(),
            running: List::default(),
        }
    }

    fn shows(&self) -> bool {
        [&self.calls, &self.finished, &self.running]
            .iter()
            .any(|l| !l.rows.is_empty())
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let (sidebar, chats) = (self.sidebar.read(cx), &self.store.read(cx).chats);
        let home = at_home(sidebar, chats);
        let mut lines: Vec<Line> = Vec::new();
        if home {
            let rows = sidebar.needs_you(cx);
            // What you put off is not on Home.
            let rows = rows.iter().filter(|(_, state)| *state != RowState::Later);
            lines.extend(rows.map(|(r, state)| Line::of(r, *state, &chats.builds)));
        }
        let (running, rest): (Vec<_>, Vec<_>) = lines.into_iter().partition(|l| l.state == RowState::Running);
        let (finished, calls): (Vec<_>, Vec<_>) = rest.into_iter().partition(|l| l.state == RowState::Finished);
        let shown = self.shows();
        if home != self.home {
            self.home = home;
            self.calls = List::default();
            self.finished = List::default();
            self.running = List::default();
        }
        let changed = self.calls.take(calls) | self.finished.take(finished) | self.running.take(running);
        if changed || shown != self.shows() {
            cx.notify();
        }
    }

    fn open(&self, row: &str, cx: &mut App) {
        self.sidebar.update(cx, |s, cx| s.open_saved(row, cx));
    }

    fn open_sessions(&self, window: &mut Window, cx: &mut App) {
        self.sidebar.update(cx, |s, cx| s.show_sessions(cx));
        // After the chat took the focus.
        let list = self.sidebar.read(cx).focus.clone();
        window.defer(cx, move |window, cx| list.focus(window, cx));
    }

    pub fn bridge_state(&self) -> serde_json::Value {
        let rows = |l: &List| {
            let rows = l.rows.iter();
            rows.map(|r| json!([r.row, r.state.name(), r.text, r.progress]))
                .collect::<Vec<_>>()
        };
        json!({
            "calls": rows(&self.calls), "more": self.calls.more,
            "finished": rows(&self.finished), "moreFinished": self.finished.more,
            "running": rows(&self.running), "moreRunning": self.running.more,
        })
    }
}
