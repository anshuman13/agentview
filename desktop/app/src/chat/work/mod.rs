// All work: every agent, command and side chat of the chat as a row, in the place of the conversation, which stands at
// the right. A row opens its own page there.
mod piece;
pub(super) mod rules;
mod view;

pub use view::{column, failed as not_read, way_in};

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use piece::Piece;

use crate::chat::running::rules::command;
use crate::net::NetResult;
use crate::protocol::{ClientMessage, WorkKind, WorkRow};
use crate::shell::wake::{self, Ticking};
use crate::store::{Changed, Store};
use crate::time::now_ms;

// Several steps can end at once.
const SOON: Duration = Duration::from_millis(300);
// How long "Output copied" shows.
const COPIED_FOR: Duration = Duration::from_secs(3);

pub struct AllWork {
    store: Entity<Store>,
    chat: String,
    open: bool,
    // The rows of each chat as they were last read, so its page opens at once.
    rows: HashMap<String, Vec<WorkRow>>,
    failed: bool,
    // What the rows were read for.
    key: Value,
    read: Option<Task<()>>,
    // Something changed while they were read.
    stale: bool,
    field: Entity<InputState>,
    only_failed: bool,
    // The rows you stopped, until they have.
    stopping: HashSet<String>,
    not_stopped: Option<String>,
    // Stop all asks about these.
    asks: Option<Vec<WorkRow>>,
    // Stop all was pressed before the rows were read.
    stop_soon: bool,
    // Says that the output was copied, until it ends.
    copied: Option<Task<()>>,
    // The open row's page, over those it was opened from.
    pieces: Vec<Piece>,
    scroll: UniformListScrollHandle,
    // The times last drawn, and the clock that says when one changes.
    times: Vec<String>,
    tick: Option<Ticking>,
    _subs: [Subscription; 2],
}

impl AllWork {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field = cx.new(|cx| InputState::new(window, cx).placeholder("Search in the work"));
        let subs = [
            cx.subscribe(&store, |w: &mut Self, _, changed: &Changed, cx| {
                if changed.chat() || changed.live || changed.link || !changed.events.is_empty() {
                    w.follow(changed.link, cx);
                }
            }),
            cx.subscribe(&field, |_, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    cx.notify();
                }
            }),
        ];
        Self {
            store,
            chat: String::new(),
            open: false,
            rows: HashMap::new(),
            failed: false,
            key: Value::Null,
            read: None,
            stale: false,
            field,
            only_failed: false,
            stopping: HashSet::new(),
            not_stopped: None,
            asks: None,
            stop_soon: false,
            copied: None,
            pieces: Vec::new(),
            scroll: UniformListScrollHandle::new(),
            times: Vec::new(),
            tick: None,
            _subs: subs,
        }
    }

    pub fn is_open(&self) -> bool {
        self.open
    }

    pub fn show(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.field.update(cx, |f, cx| f.set_value("", window, cx));
        self.only_failed = false;
        self.pieces.clear();
        self.open = true;
        self.key = Value::Null;
        self.follow(false, cx);
        cx.notify();
    }

    pub fn close(&mut self, cx: &mut Context<Self>) {
        self.open = false;
        self.pieces.clear();
        (self.read, self.tick, self.not_stopped) = (None, None, None);
        (self.asks, self.copied, self.stop_soon) = (None, None, false);
        cx.notify();
    }

    fn follow(&mut self, linked: bool, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        if !chats.settled {
            return;
        }
        if self.chat != chats.session.id {
            self.chat.clone_from(&chats.session.id);
            self.failed = false;
            self.stopping.clear();
            if self.open {
                self.close(cx);
            }
        }
        if !self.open {
            return;
        }
        let key = rules::key(&self.store.read(cx).chats);
        if key != self.key || linked && self.failed {
            let wait = if self.key.is_null() { Duration::ZERO } else { SOON };
            self.key = key;
            self.load(wait, cx);
        }
    }

    fn load(&mut self, wait: Duration, cx: &mut Context<Self>) {
        if self.read.is_some() {
            self.stale = true;
            return;
        }
        let (api, chat) = (self.store.read(cx).api(), self.chat.clone());
        self.read = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(wait).await;
            let got = cx.background_spawn(async move { api.work(&chat) }).await;
            let _ = this.update(cx, |w, cx| w.took(got, cx));
        }));
    }

    fn took(&mut self, got: NetResult<Vec<WorkRow>>, cx: &mut Context<Self>) {
        self.read = None;
        self.failed = got.is_err();
        if let Ok(rows) = got {
            self.stopping.retain(|id| rows.iter().any(|r| r.stop && r.id == *id));
            self.rows.insert(self.chat.clone(), rows);
        }
        if std::mem::take(&mut self.stop_soon) && !self.failed {
            self.stop_all(cx);
        }
        if std::mem::take(&mut self.stale) {
            self.load(SOON, cx);
        }
        self.follow_clock(cx);
        cx.notify();
    }

    fn retry(&mut self, cx: &mut Context<Self>) {
        self.failed = false;
        self.load(Duration::ZERO, cx);
        cx.notify();
    }

    // None until they are read.
    fn held(&self) -> Option<&[WorkRow]> {
        self.rows.get(&self.chat).map(Vec::as_slice)
    }

    fn shown(&self, cx: &App) -> Vec<&WorkRow> {
        let query = self.field.read(cx).value();
        rules::picked(self.held().unwrap_or_default(), &query, self.only_failed)
    }

    fn follow_clock(&mut self, cx: &mut Context<Self>) {
        let runs = self.held().is_some_and(|rows| rows.iter().any(rules::live)) || self.pieces.iter().any(Piece::live);
        if runs != self.tick.is_some() {
            self.tick = runs.then(|| {
                wake::ticking(cx, |w, cx| {
                    if w.times != w.clocks(cx) {
                        cx.notify();
                    }
                })
            });
        }
    }

    fn clocks(&self, cx: &App) -> Vec<String> {
        let now = now_ms();
        match self.pieces.last() {
            Some(p) => vec![p.says(now)],
            None => self.shown(cx).iter().map(|r| rules::row_time(r, now)).collect(),
        }
    }

    // A row opens its page, a side chat or build itself.
    fn pick(&mut self, id: &str, cx: &mut Context<Self>) {
        let Some(row) = self.held().and_then(|rows| rows.iter().find(|r| r.id == id)).cloned() else {
            return;
        };
        if matches!(row.kind, WorkKind::Side | WorkKind::Build) {
            return self.store.update(cx, |s, cx| match &row.chat {
                Some(chat) => s.open(chat, cx),
                None => s.open_saved(&row.id, cx),
            });
        }
        self.open_piece(Piece::of(row), cx);
    }

    fn can_stop(&self, r: &WorkRow) -> bool {
        r.stop && !self.stopping.contains(&r.id)
    }

    fn stop(&mut self, r: &WorkRow, cx: &mut Context<Self>) {
        if !self.can_stop(r) {
            return;
        }
        let (chat, msg) = match (r.kind, &r.chat) {
            (WorkKind::Side, Some(chat)) => (chat.clone(), ClientMessage::Interrupt),
            _ => (
                self.chat.clone(),
                ClientMessage::StopTask {
                    tool_use_id: r.id.clone(),
                },
            ),
        };
        self.not_stopped = None;
        self.stopping.insert(r.id.clone());
        let reply = self.store.update(cx, |s, cx| s.tell_chat(chat, msg, cx));
        let id = r.id.clone();
        cx.spawn(async move |this, cx| {
            let Err(why) = reply.await else { return };
            let _ = this.update(cx, |w, cx| {
                w.stopping.remove(&id);
                w.not_stopped = Some(why);
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    // The rows are on their way, and the chat works.
    fn works_unread(&self, cx: &App) -> bool {
        let session = &self.store.read(cx).chats.session;
        self.held().is_none() && !self.failed && (session.running == Some(true) || command(session).is_some())
    }

    fn stop_all(&mut self, cx: &mut Context<Self>) {
        if self.held().is_none() {
            self.stop_soon = true;
            return;
        }
        let rows = rules::picked(self.held().unwrap_or_default(), "", false);
        let rows: Vec<WorkRow> = rows.into_iter().filter(|r| self.can_stop(r)).cloned().collect();
        match &rows[..] {
            [one] => self.stop(one, cx),
            _ => self.asks = (!rows.is_empty()).then_some(rows),
        }
        cx.notify();
    }

    // Stops what the question named and still runs.
    fn answer(&mut self, yes: bool, cx: &mut Context<Self>) {
        let asked = self.asks.take().filter(|_| yes).unwrap_or_default();
        let runs = |r: &WorkRow| asked.iter().any(|a| a.id == r.id);
        let rows = self.held().unwrap_or_default().iter().filter(|r| runs(r));
        for r in rows.cloned().collect::<Vec<_>>() {
            self.stop(&r, cx);
        }
        cx.notify();
    }

    fn copy(&mut self, cx: &mut Context<Self>) {
        let Some(text) = self.pieces.last().and_then(Piece::printed) else {
            return;
        };
        cx.write_to_clipboard(ClipboardItem::new_string(text.to_owned()));
        self.copied = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(COPIED_FOR).await;
            let _ = this.update(cx, |w, cx| {
                w.copied = None;
                cx.notify();
            });
        }));
        cx.notify();
    }

    fn stop_text(&self) -> Option<String> {
        let titles: Vec<&str> = self.asks.as_ref()?.iter().map(|r| r.title.as_str()).collect();
        Some(rules::stop_text(&titles))
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let now = now_ms();
        let row = |r: &&WorkRow| json!([r.title, format!("{:?}", r.state), rules::row_time(r, now)]);
        json!({
            "open": self.open,
            "read": self.held().is_some(),
            "failed": self.failed,
            "rows": self.shown(cx).iter().map(row).collect::<Vec<_>>(),
            "pages": self.pieces.iter().map(Piece::bridge_state).collect::<Vec<_>>(),
            "notStopped": self.not_stopped,
            "asks": self.stop_text(),
            "copied": self.copied.is_some(),
        })
    }
}

#[cfg(test)]
pub(super) mod tests;
