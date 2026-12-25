// Find: a page in the place of the conversation that lists every message of the whole chat with the words you type. A row
// goes to its message, where a small bar steps to the next and the previous one. Go to a day opens a day's first message.
mod bar;
#[cfg(test)]
mod tests;
mod view;

pub(super) use bar::{BAR_H, init};

use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use crate::net::NetResult;
use crate::protocol::{ChatDay, FindHit};
use crate::store::{Changed, Store};

const MIN_QUERY: usize = 2;
// The next letter often comes before this.
const TYPING: Duration = Duration::from_millis(150);

// The message to open. query: what to mark in it.
pub struct GoTo {
    pub id: String,
    pub at: i64,
    pub query: Option<String>,
}

pub struct FindPage {
    store: Entity<Store>,
    chat: String,
    open: bool,
    field: Entity<InputState>,
    // What was found, and for which words. None until the first answer.
    hits: Option<Vec<FindHit>>,
    asked: String,
    failed: bool,
    read: Option<Task<()>>,
    days: Option<Vec<ChatDay>>,
    days_failed: bool,
    days_read: Option<Task<()>>,
    // The hit the chat stands at while its bar shows, and why it could not be opened.
    at: Option<usize>,
    not_opened: bool,
    // The keys of the bar.
    keys: FocusHandle,
    scroll: UniformListScrollHandle,
    _subs: [Subscription; 2],
}

pub enum Find {
    Go(GoTo),
    // You are done with the page or the bar.
    Leave,
}

impl EventEmitter<Find> for FindPage {}

fn searches(query: &str) -> bool {
    query.trim().chars().count() >= MIN_QUERY
}

// The hit after `at`, or before it. It goes on at the other end.
fn stepped(at: usize, count: usize, on: bool) -> usize {
    (if on { at + 1 } else { at + count - 1 }) % count
}

impl FindPage {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field = cx.new(|cx| InputState::new(window, cx).placeholder("Find in this chat"));
        let subs = [
            cx.subscribe(&store, |f: &mut Self, _, changed: &Changed, cx| {
                if changed.chat() {
                    f.follow(cx);
                }
            }),
            cx.subscribe(&field, |f, _, e: &InputEvent, cx| match e {
                InputEvent::Change => f.search(TYPING, cx),
                InputEvent::PressEnter { .. } => f.go(f.at.unwrap_or(0), cx),
                _ => {}
            }),
        ];
        Self {
            store,
            chat: String::new(),
            open: false,
            field,
            hits: None,
            asked: String::new(),
            failed: false,
            read: None,
            days: None,
            days_failed: false,
            days_read: None,
            at: None,
            not_opened: false,
            keys: cx.focus_handle(),
            scroll: UniformListScrollHandle::new(),
            _subs: subs,
        }
    }

    pub fn is_open(&self) -> bool {
        self.open
    }

    // The chat stands at a hit.
    pub fn stands(&self) -> bool {
        self.at.is_some()
    }

    // Opens the page, or takes the keys back to it with its words selected.
    pub fn show(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open = true;
        self.not_opened = false;
        self.field.update(cx, |f, cx| {
            f.focus(window, cx);
            f.select_all(window, cx);
        });
        // The chat may have more messages by now.
        self.asked.clear();
        self.search(Duration::ZERO, cx);
        self.read_days(cx);
        cx.notify();
    }

    // Closes the page and the bar.
    pub fn close(&mut self, cx: &mut Context<Self>) {
        (self.open, self.at) = (false, None);
        cx.notify();
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        if chats.settled && self.chat != chats.session.id {
            self.chat.clone_from(&chats.session.id);
            (self.hits, self.read, self.days, self.days_read) = (None, None, None, None);
            (self.failed, self.days_failed) = (false, false);
            self.asked.clear();
            self.close(cx);
        }
    }

    fn query(&self, cx: &App) -> String {
        self.field.read(cx).value().trim().to_owned()
    }

    fn search(&mut self, wait: Duration, cx: &mut Context<Self>) {
        let query = self.query(cx);
        if query == self.asked {
            return;
        }
        self.asked.clone_from(&query);
        self.failed = false;
        if !searches(&query) {
            (self.hits, self.read, self.at) = (None, None, None);
            return cx.notify();
        }
        let (api, chat) = (self.store.read(cx).api(), self.chat.clone());
        self.read = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(wait).await;
            let got = cx
                .background_spawn(async move { api.find_in_chat(&chat, &query) })
                .await;
            let _ = this.update(cx, |f, cx| f.took(got, cx));
        }));
        cx.notify();
    }

    fn took(&mut self, got: NetResult<Vec<FindHit>>, cx: &mut Context<Self>) {
        self.read = None;
        self.failed = got.is_err();
        let was = self.at.and_then(|at| Some(self.hits.as_ref()?.get(at)?.id.clone()));
        self.hits = got.ok();
        self.at = self.hits().iter().position(|h| Some(&h.id) == was.as_ref());
        cx.notify();
    }

    fn retry(&mut self, cx: &mut Context<Self>) {
        self.asked.clear();
        self.search(Duration::ZERO, cx);
    }

    fn read_days(&mut self, cx: &mut Context<Self>) {
        let (api, chat) = (self.store.read(cx).api(), self.chat.clone());
        self.days_failed = false;
        self.days_read = Some(cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.chat_days(&chat) }).await;
            let _ = this.update(cx, |f, cx| {
                f.days_failed = got.is_err();
                if let Ok(days) = got {
                    f.days = Some(days);
                }
                cx.notify();
            });
        }));
    }

    fn hits(&self) -> &[FindHit] {
        self.hits.as_deref().unwrap_or_default()
    }

    // The page gives its place to the chat at this hit.
    fn go(&mut self, at: usize, cx: &mut Context<Self>) {
        let Some(hit) = self.hits().get(at) else { return };
        let to = GoTo {
            id: hit.id.clone(),
            at: hit.at,
            query: Some(self.asked.clone()),
        };
        (self.at, self.open, self.not_opened) = (Some(at), false, false);
        cx.emit(Find::Go(to));
        cx.notify();
    }

    fn go_to_day(&mut self, day: &ChatDay, cx: &mut Context<Self>) {
        (self.at, self.open, self.not_opened) = (None, false, false);
        cx.emit(Find::Go(GoTo {
            id: day.id.clone(),
            at: day.at,
            query: None,
        }));
        cx.notify();
    }

    fn step(&mut self, on: bool, cx: &mut Context<Self>) {
        if let Some(at) = self.at.filter(|_| !self.hits().is_empty()) {
            self.go(stepped(at, self.hits().len(), on), cx);
        }
    }

    // The part of the chat with the message did not load, so the page is back.
    pub fn missed(&mut self, cx: &mut Context<Self>) {
        (self.open, self.at, self.not_opened) = (true, None, true);
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Option<Value> {
        (self.open || self.stands()).then(|| {
            json!({
                "query": self.query(cx),
                "page": self.open,
                "read": self.hits.is_some(),
                "failed": self.failed,
                "hits": self.hits().iter().map(|h| [&h.id, &h.text]).collect::<Vec<_>>(),
                "days": self.days.as_ref().map(Vec::len),
                "hit": self.at.map(|at| &self.hits()[at].id),
            })
        })
    }
}
