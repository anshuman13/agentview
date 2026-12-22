// What needs you, over every project: the chats that wait on you, failed or finished since you looked, and on Home the
// ones that run. Home and an empty chat draw this one view. It listens to the store and the sidebar and reads nothing.
mod rules;
#[cfg(test)]
mod tests;
mod view;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use crate::sidebar::{RowState, Sidebar};
use crate::store::{Changed, Store};
use rules::{Line, List, Place, place};

pub struct Needs {
    store: Entity<Store>,
    sidebar: Entity<Sidebar>,
    place: Option<Place>,
    calls: List,
    // Only on Home.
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
                    let moved = || place(n.sidebar.read(cx).page, &store.read(cx).chats) != n.place;
                    if changed.runs || moved() {
                        n.follow(cx);
                    }
                }),
            ],
            store,
            sidebar,
            place: None,
            calls: List::default(),
            running: List::default(),
        }
    }

    pub fn shows(&self) -> bool {
        !self.calls.rows.is_empty() || !self.running.rows.is_empty()
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let (sidebar, chats) = (self.sidebar.read(cx), &self.store.read(cx).chats);
        // The order is taken once, so it waits for both the open and the saved chats.
        let place = place(sidebar.page, chats).filter(|_| sidebar.read && chats.listed);
        let mut lines: Vec<Line> = Vec::new();
        if place.is_some() {
            let rows = sidebar.needs_you(cx);
            lines.extend(rows.iter().map(|(r, state)| Line::of(r, *state, &chats.builds)));
        }
        let (mut running, calls): (Vec<_>, Vec<_>) = lines.into_iter().partition(|l| l.state == RowState::Running);
        if place != Some(Place::Home) {
            running.clear();
        }
        let shown = self.shows();
        if place != self.place {
            self.place = place;
            self.calls = List::default();
            self.running = List::default();
        }
        let changed = self.calls.take(calls) | self.running.take(running);
        if changed || shown != self.shows() {
            cx.notify();
        }
    }

    fn open(&self, row: &str, cx: &mut App) {
        self.sidebar.update(cx, |s, cx| s.open_saved(row, cx));
    }

    fn open_sessions(&self, window: &mut Window, cx: &mut App) {
        self.sidebar.update(cx, |s, cx| {
            s.show_sessions(cx);
            s.focus.focus(window, cx);
        });
    }

    pub fn bridge_state(&self) -> serde_json::Value {
        let rows = |l: &List| {
            let rows = l.rows.iter();
            rows.map(|r| json!([r.row, r.state.name(), r.text, r.progress]))
                .collect::<Vec<_>>()
        };
        json!({
            "calls": rows(&self.calls), "more": self.calls.more,
            "running": rows(&self.running), "moreRunning": self.running.more,
        })
    }
}
