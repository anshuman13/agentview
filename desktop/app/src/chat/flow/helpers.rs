// "Helpers: N" of a build. Clicks change the number shown at once; a second after the last one it goes to the chat as
// one `/build helpers N`.
use std::time::Duration;

use gpui_kit::*;

use super::Flow;
use crate::chat::message;

// As BUILD_HELPERS and MAX_SET_HELPERS in shared/build/build.ts.
const UNSET: u32 = 1;
pub const MOST: u32 = 5;
const SETTLE: Duration = Duration::from_secs(1);

pub struct Ask {
    n: u32,
    // The number last sent, which the server may not have taken yet.
    sent: Option<u32>,
    // The server's number when it was sent: once that changes, the server's holds again.
    from: u32,
    settle: Option<Task<()>>,
}

impl Flow {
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
        let Some(set) = self.set(&chat, cx) else { return };
        let of = chat.clone();
        let settle = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SETTLE).await;
            let _ = this.update(cx, |f, cx| f.send_helpers(of, cx));
        });
        let ask = self.asks.entry(chat).or_insert(Ask {
            n,
            sent: None,
            from: set,
            settle: None,
        });
        ask.n = n;
        ask.settle = Some(settle);
        cx.notify();
    }

    fn send_helpers(&mut self, chat: String, cx: &mut Context<Self>) {
        let set = self.set(&chat, cx);
        let (Some(set), Some(ask)) = (set, self.asks.get_mut(&chat)) else {
            self.asks.remove(&chat);
            return;
        };
        ask.settle = None;
        ask.from = set;
        let n = ask.n;
        if n == ask.sent.unwrap_or(set) {
            if n == set {
                self.asks.remove(&chat);
            }
            return;
        }
        ask.sent = Some(n);
        let live = &self.store.read(cx).chats.live;
        let running = live.iter().any(|l| l.id == chat && l.running);
        let id = uuid::Uuid::new_v4().to_string();
        let Some(msg) = message(&format!("/build helpers {n}"), running, false, id) else {
            return;
        };
        let sent = self.store.update(cx, |s, cx| s.post_in(chat.clone(), msg, cx));
        cx.spawn(async move |this, cx| {
            if sent.await {
                return;
            }
            let _ = this.update(cx, |f, cx| {
                f.asks.remove(&chat);
                cx.notify();
            });
        })
        .detach();
    }

    // The runs changed: a number the server took, or one set elsewhere, replaces the picked one.
    pub(super) fn heard(&mut self, cx: &mut Context<Self>) {
        let mut asks = std::mem::take(&mut self.asks);
        asks.retain(|chat, a| a.settle.is_some() || self.set(chat, cx) == Some(a.from));
        self.asks = asks;
        if self.helpers(cx) != self.drawn {
            cx.notify();
        }
    }
}
