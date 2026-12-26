// The reply to an ask: written in its card, then sent a few seconds after Send, so Undo can still stop it. The phone has
// the same in SendWait.kt.
use std::time::Duration;

use gpui_kit::{Context, Focusable, Task, Window};
use hubstore::sync::{Row, text};
use serde_json::Value;

use super::ask_first::{AskFirst, to_ask};
use super::{Home, Said};
use crate::hub::rows::key;
use crate::store::UNDO;

const NEEDS_YOU: &str = "needs-you";
const SETTLED: Duration = Duration::from_secs(60);

#[derive(PartialEq, Eq)]
pub enum Stage {
    Waits,
    Goes,
    // One of several that got the same reply, or a question whose reply does not say so yet. A single reply leaves Home.
    Sent,
    Failed(String),
}

pub struct Sending {
    pub row: Row,
    pub text: String,
    edited: bool,
    // The question that goes out in place of the reply, which stays.
    pub asks: Option<AskFirst>,
    pub stage: Stage,
    _wait: Task<()>,
}

// Slack takes a reply to any ask, mail only to one the hub knows the thread of.
pub fn can_reply(r: &Row) -> bool {
    matches!(text(r, "status"), "open" | "suggested")
        && (text(r, "source") == "slack" || (text(r, "source") == "gmail" && text(r, "id").starts_with("gmail:")))
}

// The reply that can be sent as it is: the draft, else the first of the hub's suggestions.
pub fn draft_of(r: &Row) -> Option<String> {
    if !can_reply(r) {
        return None;
    }
    let draft = text(r, "draft");
    if !draft.is_empty() {
        return Some(draft.to_owned());
    }
    let list: Vec<Value> = serde_json::from_str(text(r, "solutions")).ok()?;
    let whole = |v: &Value| v["label"].is_string().then(|| v["draft"].as_str().map(str::to_owned))?;
    list.iter().find_map(whole).filter(|t| !t.is_empty())
}

// The draft assumes an answer only you can give.
pub fn you_decide(r: &Row) -> bool {
    text(r, "tags").split(' ').any(|t| t == NEEDS_YOU)
}

impl Home {
    // The ask whose reply is written or on its way, which keeps its place on top until then.
    pub(super) fn busy_with(&self) -> Option<&Row> {
        self.sending.as_ref().map(|s| &s.row).or(self.writing.as_ref())
    }

    pub(super) fn write(&mut self, r: &Row, window: &mut Window, cx: &mut Context<Self>) {
        // One that was not sent is written on.
        let failed = self.sending.take().filter(|s| key(&s.row) == key(r)).map(|s| s.text);
        let draft = failed.or_else(|| draft_of(r)).unwrap_or_default();
        self.reply.fill(format!("home-reply:{}", key(r)), &draft, window, cx);
        self.reply.input.focus_handle(cx).focus(window, cx);
        self.writing = Some(r.clone());
        cx.notify();
    }

    pub(super) fn stop_writing(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.reply.clear(window, cx);
        self.writing = None;
        self.focus.focus(window, cx);
        cx.notify();
    }

    pub(super) fn send_written(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.reply.text(cx).trim().to_owned();
        let Some(row) = self.writing.clone().filter(|_| !typed.is_empty()) else {
            return;
        };
        self.stop_writing(window, cx);
        self.send(row, typed, cx);
    }

    pub(super) fn send(&mut self, row: Row, body: String, cx: &mut Context<Self>) {
        self.go_out(row, body, None, cx);
    }

    // Like Send it waits for Undo first.
    pub(super) fn ask_first(&mut self, row: Row, body: String, cx: &mut Context<Self>) {
        if let Some(asks) = to_ask(&row, &body) {
            self.go_out(row, body, Some(asks), cx);
        }
    }

    fn go_out(&mut self, row: Row, body: String, asks: Option<AskFirst>, cx: &mut Context<Self>) {
        self.forget_failed(&key(&row));
        let wait = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(UNDO).await;
            let _ = this.update(cx, |h, cx| h.deliver(cx));
        });
        self.sending = Some(Sending {
            edited: draft_of(&row).as_deref() != Some(body.as_str()),
            row,
            text: body,
            asks,
            stage: Stage::Waits,
            _wait: wait,
        });
        cx.notify();
    }

    pub(super) fn take_back(&mut self, cx: &mut Context<Self>) {
        self.sending.take_if(|s| s.stage == Stage::Waits);
        cx.notify();
    }

    fn deliver(&mut self, cx: &mut Context<Self>) {
        let Some(s) = self.sending.as_mut().filter(|s| s.stage == Stage::Waits) else {
            return;
        };
        s.stage = Stage::Goes;
        let (row, body, edited, asks) = (s.row.clone(), s.text.clone(), s.edited, s.asks.is_some());
        let api = self.hub.read(cx).api();
        cx.spawn(async move |this, cx| {
            let ask = row.clone();
            let got = cx.background_executor().spawn(async move {
                if asks {
                    api.hub_ask_first(&ask, &body)
                } else {
                    api.hub_reply(&ask, &body, edited)
                }
            });
            let got = got.await;
            let _ = this.update(cx, |h, cx| h.delivered(&row, got, cx));
        })
        .detach();
        cx.notify();
    }

    // By then the hub has closed the ask; a new question in the same thread opens it again.
    pub(super) fn forget_sent(&self, k: String, cx: &mut Context<Self>) {
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SETTLED).await;
            let _ = this.update(cx, |h, cx| {
                h.sent.retain(|s| *s != k);
                cx.notify();
            });
        })
        .detach();
    }

    fn delivered(&mut self, row: &Row, got: Result<(), String>, cx: &mut Context<Self>) {
        let question = self.sending.as_mut().filter(|s| s.asks.is_some());
        match got {
            Ok(()) if question.is_some() => {
                if let Some(s) = question {
                    s.stage = Stage::Sent;
                }
            }
            Ok(()) => {
                self.sending = None;
                self.sent.push(key(row));
                self.forget_sent(key(row), cx);
                cx.emit(Said {
                    text: format!("Reply sent to {}", super::top::who(row)),
                    back: None,
                });
            }
            Err(why) => {
                if let Some(s) = &mut self.sending {
                    s.stage = Stage::Failed(why);
                }
            }
        }
        self.hub.update(cx, |h, cx| h.sync(cx));
        cx.notify();
    }

    // The question is out. Its card has its buttons again once the reply here says so, or when the hub does not answer.
    pub(super) fn see_asked(&mut self, cx: &mut Context<Self>) {
        let hub = self.hub.read(cx);
        let says_so = |s: &Sending| {
            let row = hub.rows("items").iter().find(|r| key(r) == key(&s.row));
            row.and_then(AskFirst::of).is_none_or(|a| a.is_asked())
        };
        let over = |s: &Sending| s.asks.is_some() && s.stage == Stage::Sent && (hub.unsynced.is_some() || says_so(s));
        if self.sending.as_ref().is_some_and(over) {
            self.sending = None;
        }
    }
}
