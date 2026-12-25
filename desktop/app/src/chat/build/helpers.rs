// "Helpers: N" of a build, in the list's menu. A pick shows at once and goes to the chat as `/build helpers N`.
use gpui_kit::*;

use super::Build;
use crate::chat::message;

// As BUILD_HELPERS in shared/build/build.ts.
const UNSET: u32 = 1;

// The last number a menu offers. Any number is allowed, so there is always one more than now.
pub fn most(now: u32) -> u32 {
    5.max(now + 1)
}

pub struct Ask {
    n: u32,
    // The server's number when it was picked: once that changes, the server's holds again.
    from: u32,
}

impl Build {
    // The chat's number on the server, none once its build is done.
    fn set(&self, chat: &str, cx: &App) -> Option<u32> {
        let run = self.store.read(cx).chats.build(chat)?;
        (run.state != "done").then(|| run.set_helpers.unwrap_or(UNSET))
    }

    // The number to show, none for a build that is done.
    pub(super) fn helpers(&self, cx: &App) -> Option<u32> {
        let chat = &self.key.as_ref()?.chat;
        let set = self.set(chat, cx)?;
        Some(self.asks.get(chat).map_or(set, |a| a.n))
    }

    pub(super) fn pick_helpers(&mut self, n: u32, cx: &mut Context<Self>) {
        let Some(chat) = self.key.as_ref().map(|k| k.chat.clone()) else {
            return;
        };
        let Some(from) = self.set(&chat, cx) else { return };
        if self.helpers(cx) == Some(n) {
            return;
        }
        let live = &self.store.read(cx).chats.live;
        let running = live.iter().any(|l| l.id == chat && l.running);
        let id = uuid::Uuid::new_v4().to_string();
        let Some(msg) = message(&format!("/build helpers {n}"), running, false, id) else {
            return;
        };
        self.asks.insert(chat.clone(), Ask { n, from });
        self.tell(chat.clone(), msg, cx, move |b| {
            b.asks.remove(&chat);
        });
    }

    // The runs changed: a number the server took, or one set elsewhere, replaces the picked one.
    pub(super) fn heard(&mut self, cx: &App) {
        let mut asks = std::mem::take(&mut self.asks);
        asks.retain(|chat, a| self.set(chat, cx) == Some(a.from));
        self.asks = asks;
    }
}
