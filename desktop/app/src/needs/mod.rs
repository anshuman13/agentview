// The chats that wait for you, over every project, as Home asks about them. It listens to the store and the sidebar and
// reads nothing.
mod rules;
#[cfg(test)]
mod tests;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use crate::sidebar::{NeedsRow, Page, RowState, Sidebar};
use crate::store::{Changed, Store};
pub use rules::{Ask, Call};

// What a chat that needs you asks, in one line.
pub fn asks(row: &NeedsRow) -> String {
    row.live.and_then(rules::ask).unwrap_or_else(|| "Needs you".into())
}

pub struct Needs {
    store: Entity<Store>,
    sidebar: Entity<Sidebar>,
    // None away from Home, and until the open and the saved chats are known.
    calls: Option<Vec<Call>>,
    _subs: [Subscription; 2],
}

impl Needs {
    pub fn new(store: Entity<Store>, sidebar: Entity<Sidebar>, cx: &mut Context<Self>) -> Self {
        Self {
            _subs: [
                // It notifies for the page, the live chats and the marks and list of the saved ones.
                cx.observe(&sidebar, |n, _, cx| n.follow(cx)),
                cx.subscribe(&store, |n, _, changed: &Changed, cx| {
                    // An answer that is held or came back.
                    if changed.runs || changed.pending || n.calls.is_none() {
                        n.follow(cx);
                    }
                }),
            ],
            store,
            sidebar,
            calls: None,
        }
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let (sidebar, store) = (self.sidebar.read(cx), self.store.read(cx));
        let here = sidebar.page == Page::Home && sidebar.read && store.chats.listed;
        let calls = here.then(|| {
            let rows = sidebar.needs_you(cx).into_iter();
            let waits = rows.filter(|(_, state)| *state == RowState::Needs);
            let calls = waits.map(|(r, _)| Call::of(&r));
            // One you answered goes on once its Undo is over.
            calls
                .filter(|c| c.ask.id().is_none_or(|id| store.held(id).is_none()))
                .collect()
        });
        if calls != self.calls {
            self.calls = calls;
            cx.notify();
        }
    }

    pub fn calls(&self) -> Option<&[Call]> {
        self.calls.as_deref()
    }

    pub fn open(&self, row: &str, cx: &mut App) {
        self.sidebar.update(cx, |s, cx| s.open_saved(row, cx));
    }

    pub fn bridge_state(&self) -> serde_json::Value {
        let calls = self.calls.iter().flatten();
        json!({ "calls": calls.map(|c| json!([c.row, c.text])).collect::<Vec<_>>() })
    }
}
