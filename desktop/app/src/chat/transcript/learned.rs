// The card under the newest finished turn with one memory of the chat: it waits for Approve or Reject, or is saved with
// Undo. It comes from the hub copy by the chat's session id and goes when the next turn starts.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::text;
use serde_json::{Value, json};

use crate::hub::Hub;
use crate::hub::memory::ask::{approved, more_wait};
use crate::hub::memory::rules::{Learned, learned, undone};
use crate::hub::rows::key;
use crate::hub::undo::{Change, Note};
use crate::hub::wiki::OpenMemory;
use crate::hub::wiki::rules::{page_of, proposals, reject_changes, replaced_claim};
use crate::protocol::ChatEvent;
use crate::store::{Changed, Chats, Store};
use crate::theme::press::{Look, press};
use crate::theme::rest::Rest;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};
use crate::time::now_ms;

// The chat's session id, when your message that began its newest turn was sent, and whether that turn runs.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Turn {
    chat: String,
    at: i64,
    running: bool,
}

impl Turn {
    pub fn of(chats: &Chats) -> Self {
        let s = &chats.session;
        let sent = chats.events.iter().rev().find_map(|e| match e {
            ChatEvent::User { at, queued: false, .. } => Some(*at),
            _ => None,
        });
        // A turn longer than the held page began before its first event.
        let at = sent.or_else(|| chats.events.first().map(ChatEvent::at));
        Self {
            chat: s
                .session_id
                .clone()
                .filter(|id| !id.is_empty())
                .unwrap_or_else(|| s.id.clone()),
            at: at.unwrap_or(0),
            running: s.running == Some(true),
        }
    }
}

// What you did with the memory on the card.
struct Answered {
    fact: String,
    // Its words, for one that is remembered.
    kept: Option<String>,
    replaced: bool,
    note: Note,
}

pub struct LearnedLine {
    hub: Entity<Hub>,
    turn: Turn,
    // The hub copy the card was read from.
    rev: u64,
    learned: Option<Learned>,
    // The memory it takes the place of.
    old: Option<String>,
    // How many others wait in Memory.
    more: usize,
    answered: Option<Answered>,
    // The one that Undo brought back.
    first: Option<String>,
    // Another memory came up just now, so its buttons can be under the pointer.
    rest: Rest,
    _subs: [Subscription; 2],
}

impl EventEmitter<OpenMemory> for LearnedLine {}

impl LearnedLine {
    pub fn new(store: &Entity<Store>, hub: Entity<Hub>, cx: &mut Context<Self>) -> Self {
        let subs = [
            cx.subscribe(store, |l: &mut Self, store, changed: &Changed, cx| {
                let chats = &store.read(cx).chats;
                if !chats.settled || !(changed.chat() || !changed.events.is_empty()) {
                    return;
                }
                let turn = Turn::of(chats);
                if turn != l.turn {
                    l.turn = turn;
                    l.answered = None;
                    l.first = None;
                    l.read(cx);
                }
            }),
            cx.observe(&hub, |l: &mut Self, hub, cx| {
                if hub.read(cx).rev != l.rev {
                    l.read(cx);
                }
            }),
        ];
        Self {
            hub,
            turn: Turn::default(),
            rev: 0,
            learned: None,
            old: None,
            more: 0,
            answered: None,
            first: None,
            rest: Rest::default(),
            _subs: subs,
        }
    }

    pub fn shows(&self) -> bool {
        !self.turn.running && (self.learned.is_some() || self.answered.is_some())
    }

    // One that asks goes before one that is saved, and the newest saved one before the others.
    fn read(&mut self, cx: &mut Context<Self>) {
        let hub = self.hub.read(cx);
        self.rev = hub.rev;
        let facts = hub.rows("facts");
        let mut all = learned(facts, &self.turn.chat, self.turn.at, self.turn.running);
        let at = all
            .iter()
            .position(|l| Some(key(&l.fact)) == self.first)
            .or_else(|| all.iter().position(|l| l.asks))
            .or(all.len().checked_sub(1));
        let next = at.map(|i| all.swap_remove(i));
        let id = |l: &Option<Learned>| l.as_ref().map(|l| (key(&l.fact), l.asks));
        let on = self.answered.as_ref().map(|a| a.fact.clone());
        let on = on.or_else(|| next.as_ref().map(|l| key(&l.fact)));
        let waits = proposals(facts).into_iter().filter(|f| page_of(f).is_none());
        let more = waits.filter(|f| Some(key(f)) != on).count();
        let old = next.as_ref().and_then(|l| replaced_claim(&l.fact, facts));
        let old = old.map(|f| text(f, "text").to_owned());
        let had = self.shows();
        if id(&next) != id(&self.learned) {
            self.rest.start(cx);
        }
        (self.learned, self.old, self.more) = (next, old, more);
        if had || self.shows() {
            cx.notify();
        }
    }

    // Approves or keeps out the one that asks, or takes back the one that is saved.
    fn answer(&mut self, yes: bool, cx: &mut Context<Self>) {
        if self.rest.now(cx) {
            return;
        }
        let Some(Learned { fact, asks }) = &self.learned else {
            return;
        };
        let (fact, now) = (fact.clone(), now_ms());
        let facts = self.hub.read(cx).rows("facts");
        let changes: Vec<Change> = match (asks, yes) {
            (true, true) => approved(&fact, None, facts, now),
            (true, false) => reject_changes(std::slice::from_ref(&fact), &[], facts, None, now),
            (false, _) => vec![undone(&fact, now)],
        };
        let mut note = Note::default();
        note.say("", changes.clone());
        self.answered = Some(Answered {
            fact: key(&fact),
            kept: yes.then(|| text(&fact, "text").to_owned()),
            replaced: yes && self.old.is_some(),
            note,
        });
        self.hub.update(cx, |h, cx| h.apply(&changes, cx));
        cx.notify();
    }

    // Undo of the answer, also for ⌘Z.
    pub fn take_back(&mut self, cx: &mut Context<Self>) {
        if !self.shows() {
            return;
        }
        if let Some(mut a) = self.answered.take() {
            self.first = Some(a.fact);
            a.note.close(true, &self.hub, cx);
            cx.notify();
        }
    }

    // What the card says over the memory.
    fn head(&self) -> &'static str {
        match (&self.answered, &self.learned) {
            (Some(a), _) if a.kept.is_none() => "Not remembered.",
            (Some(a), _) if a.replaced => "Remembered. It replaces an older one.",
            (Some(_), _) => "Remembered.",
            (None, Some(l)) => l.head(),
            (None, None) => "",
        }
    }

    fn words(&self) -> Option<&str> {
        match &self.answered {
            Some(a) => a.kept.as_deref(),
            None => self.learned.as_ref().map(|l| text(&l.fact, "text")),
        }
    }

    // The words it takes the place of, while it asks.
    fn asks_over(&self) -> Option<&str> {
        let asks = self.answered.is_none() && self.learned.as_ref().is_some_and(|l| l.asks);
        self.old.as_deref().filter(|_| asks)
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "head": self.head(),
            "text": self.words(),
            "old": self.asks_over(),
            "more": more_wait(self.more),
            "shown": self.shows(),
        })
    }

    fn buttons_el(&self, c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let rests = self.rest.now(cx);
        if self.answered.is_none()
            && let Some(l) = self.learned.as_ref().filter(|l| l.asks)
        {
            let k = key(&l.fact);
            return vec![
                press(
                    "learned-approve",
                    "Approve",
                    Look::Outlined,
                    rests,
                    c,
                    cx,
                    |l, _, cx| {
                        l.answer(true, cx);
                    },
                ),
                press("learned-reject", "Reject", Look::Outlined, rests, c, cx, |l, _, cx| {
                    l.answer(false, cx);
                }),
                press("learned-open", "Open", Look::Plain, rests, c, cx, move |_, _, cx| {
                    cx.emit(OpenMemory(k.clone()));
                }),
            ];
        }
        let done = self.answered.is_some();
        let undo = press("learned-undo", "Undo", Look::Outlined, rests, c, cx, move |l, _, cx| {
            if done {
                l.take_back(cx);
            } else {
                l.answer(false, cx);
            }
        });
        let more = more_wait(self.more).map(|t| {
            press("learned-more", t, Look::Plain, false, c, cx, |_, _, cx| {
                cx.emit(OpenMemory(String::new()));
            })
        });
        [undo].into_iter().chain(more).collect()
    }
}

impl Render for LearnedLine {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let buttons = self.buttons_el(&c, cx);
        let old = self.asks_over().map(|t| {
            div()
                .mb(px(10.))
                .child(div().text_color(c.fg_muted).child("In place of"))
                .child(div().text_color(c.fg).child(t.to_owned()))
        });
        let card = div()
            .flex()
            .flex_col()
            .pt(px(14.))
            .border_t_1()
            .border_color(c.border)
            .child(div().text_color(c.fg_muted).child(self.head()))
            .children(self.words().map(|t| {
                div()
                    .mt(tokens::SPACE_2)
                    .mb(px(10.))
                    .text_size(px(15.))
                    .line_height(px(22.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(t.to_owned())
            }))
            .children(old)
            .when(self.words().is_none(), |d| d.gap(tokens::SPACE_4))
            .child(div().flex().flex_wrap().gap(tokens::SPACE_8).children(buttons));
        // Drawn from the cache, a root without a width would shrink to its text and its buttons would move.
        div()
            .w_full()
            .px(tokens::SPACE_16)
            // With the space under its row, 18 px to the answer.
            .pt(px(14.))
            .pb(tokens::SPACE_16)
            .text_size(tokens::TEXT_SMALL)
            .child(card)
    }
}
