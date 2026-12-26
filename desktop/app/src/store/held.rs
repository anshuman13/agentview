// The answers you gave to an agent. Each goes out after the seconds of its Undo, and until then what asked waits. The
// phone has the same in HeldAnswers.kt.
use std::time::Duration;

use gpui_kit::{AppContext, Context, Task};

use super::{Changed, Store};
use crate::protocol::{BuildAct, ClientMessage, PlanAct};

pub const UNDO: Duration = Duration::from_secs(5);

// How long the line stays once the answer is out, for the server to take the card away.
const SETTLE: Duration = Duration::from_secs(2);

// What goes out: to the chat, to a build of it or to its plan.
#[derive(Debug, Clone)]
pub enum Go {
    Chat(ClientMessage),
    Build { run: String, act: BuildAct },
    Plan { slug: String, act: PlanAct },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stage {
    Waits,
    Goes,
    Sent,
    // It did not arrive, so its card is back.
    Failed(String),
}

pub struct Held {
    pub stage: Stage,
    // What you answered.
    pub line: String,
    // The request or the question of a build it answers.
    id: String,
    chat: String,
    go: Go,
    _wait: Task<()>,
}

impl Store {
    // The answer that stands in for the card of `id`.
    pub fn held(&self, id: &str) -> Option<&Held> {
        self.held
            .iter()
            .find(|h| h.id == id && !matches!(h.stage, Stage::Failed(_)))
    }

    // Why the last answer to `id` did not arrive.
    pub fn not_sent(&self, id: &str) -> Option<&str> {
        self.held.iter().find(|h| h.id == id).and_then(|h| match &h.stage {
            Stage::Failed(why) => Some(why.as_str()),
            _ => None,
        })
    }

    pub fn hold(&mut self, id: &str, chat: String, line: String, go: Go, cx: &mut Context<Self>) {
        if self.held(id).is_some() {
            return;
        }
        self.held.retain(|h| h.id != id);
        let own = id.to_owned();
        let wait = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(UNDO).await;
            let _ = this.update(cx, |s, cx| s.deliver(&own, cx).detach());
        });
        self.held.push(Held {
            stage: Stage::Waits,
            line,
            id: id.to_owned(),
            chat,
            go,
            _wait: wait,
        });
        self.held_changed(cx);
    }

    // Undo. False when the answer is out.
    pub fn take_back(&mut self, id: &str, cx: &mut Context<Self>) -> bool {
        let before = self.held.len();
        self.held.retain(|h| h.id != id || h.stage != Stage::Waits);
        let back = self.held.len() != before;
        if back {
            self.held_changed(cx);
        }
        back
    }

    // The last answer of a chat that can still be taken back.
    pub fn last_held(&self, chat: &str) -> Option<String> {
        let waits = |h: &&Held| h.chat == chat && h.stage == Stage::Waits;
        self.held.iter().rev().find(waits).map(|h| h.id.clone())
    }

    // Sends what waits now, of one chat or of all. What follows in the chat goes after it.
    pub fn deliver_all(&mut self, chat: Option<&str>, cx: &mut Context<Self>) -> Vec<Task<()>> {
        let waits = self.held.iter().filter(|h| h.stage == Stage::Waits);
        let due = waits.filter(|h| chat.is_none_or(|c| h.chat == c));
        let ids: Vec<String> = due.map(|h| h.id.clone()).collect();
        ids.iter().map(|id| self.deliver(id, cx)).collect()
    }

    // For a chat that was stopped.
    pub(super) fn drop_held(&mut self, chat: &str, cx: &mut Context<Self>) {
        while let Some(id) = self.last_held(chat) {
            self.take_back(&id, cx);
        }
    }

    // Done once the server has it or refused it.
    fn deliver(&mut self, id: &str, cx: &mut Context<Self>) -> Task<()> {
        let waits = |h: &&mut Held| h.id == id && h.stage == Stage::Waits;
        let Some(held) = self.held.iter_mut().find(waits) else {
            return Task::ready(());
        };
        held.stage = Stage::Goes;
        let (chat, go) = (held.chat.clone(), held.go.clone());
        let sent = match go {
            Go::Chat(msg) => {
                self.asked = true;
                #[cfg(test)]
                self.sent.push(msg.clone());
                self.note_answer(&chat, &msg);
                self.call_in(chat, msg, cx)
            }
            Go::Build { run, act } => {
                let api = self.api();
                cx.background_spawn(async move { api.build_act(&chat, &run, &act) })
            }
            Go::Plan { slug, act } => {
                let api = self.api();
                cx.background_spawn(async move { api.plan_act(&chat, &slug, &act) })
            }
        };
        self.held_changed(cx);
        let id = id.to_owned();
        let (told, heard) = async_channel::bounded(1);
        // Heard also while the app quits, when nothing on the foreground runs any more.
        let sent = cx.background_spawn(async move {
            let got = sent.await;
            let _ = told.try_send(());
            got
        });
        cx.spawn(async move |this, cx| {
            let got = sent.await;
            let ok = got.is_ok();
            let stage = got.map_or_else(Stage::Failed, |()| Stage::Sent);
            let _ = this.update(cx, |s, cx| s.stands(&id, stage, cx));
            if ok {
                cx.background_executor().timer(SETTLE).await;
                let _ = this.update(cx, |s, cx| {
                    s.held.retain(|h| h.id != id || h.stage != Stage::Sent);
                    s.held_changed(cx);
                });
            }
        })
        .detach();
        cx.background_spawn(async move {
            let _ = heard.recv().await;
        })
    }

    fn stands(&mut self, id: &str, stage: Stage, cx: &mut Context<Self>) {
        if let Some(held) = self.held.iter_mut().find(|h| h.id == id && h.stage == Stage::Goes) {
            held.stage = stage;
        }
        self.held_changed(cx);
    }

    fn held_changed(&mut self, cx: &mut Context<Self>) {
        let changed = Changed {
            pending: true,
            ..Changed::default()
        };
        self.tell(changed, true, cx);
    }
}
