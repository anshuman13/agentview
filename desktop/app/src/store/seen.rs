// Tells the server that the open chat is on screen, so its mark clears on every device. Only the server compares times.
use gpui_kit::{AppContext, Context, EventEmitter};

use super::Store;
use crate::shell::wake;

// A row's marks changed on the server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Marked {
    pub row: String,
    pub unseen: bool,
    pub failed: bool,
}

impl EventEmitter<Marked> for Store {}

// The pinned and the muted sessions, after a change on some device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    pub pins: Vec<String>,
    pub mutes: Vec<String>,
}

impl EventEmitter<Kept> for Store {}

impl Store {
    // A chat opened, or its turn ended.
    pub fn look(&mut self, cx: &mut Context<Self>) {
        let session = self.chats.session.session_id.clone().filter(|id| !id.is_empty());
        let Some(id) = session.filter(|_| self.fresh.is_none() && self.chats.settled && wake::watching(cx)) else {
            return;
        };
        self.looked = Some(id.clone());
        let api = self.api.clone();
        cx.background_spawn(async move {
            if let Err(e) = api.mark_seen(&id) {
                log::warn!("seen: {e}");
            }
        })
        .detach();
    }

    // The chat came back on screen: the server hears it once per chat, and again when there is a mark to clear.
    pub(super) fn look_again(&mut self, cx: &mut Context<Self>) {
        let open = self.chats.live.iter().find(|c| c.id == self.chat_id());
        if self.looked != self.chats.session.session_id || open.is_some_and(|c| c.unseen) {
            self.look(cx);
        }
    }
}
