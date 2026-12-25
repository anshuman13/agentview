// The line under the newest finished turn that says what the chat taught Memory: saved already, with Undo, or waiting
// for Approve or Reject. It comes from the hub copy by the chat's session id and goes when the next turn starts.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::text;
use serde_json::{Value, json};

use crate::hub::Hub;
use crate::hub::memory::rules::{Learned, learned, undone};
use crate::hub::rows::key;
use crate::hub::undo::{Change, Note};
use crate::hub::wiki::desk::struck;
use crate::hub::wiki::rules::{approve_changes, reject_changes, replaced_claim};
use crate::protocol::ChatEvent;
use crate::store::{Changed, Chats, Store};
use crate::theme::rest::{Rest, unless};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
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

struct Line {
    learned: Learned,
    // The memory it would replace.
    old: Option<String>,
}

#[derive(Clone, Copy)]
enum Act {
    Undo,
    Approve,
    Reject,
}

pub struct LearnedLine {
    hub: Entity<Hub>,
    turn: Turn,
    // The hub copy the lines were read from.
    rev: u64,
    lines: Vec<Line>,
    // What the last button did, with its Undo.
    note: Note,
    // The lines moved just now, so another one can be under the pointer.
    rest: Rest,
    _subs: [Subscription; 2],
}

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
                    l.note.clear();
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
            lines: Vec::new(),
            note: Note::default(),
            rest: Rest::default(),
            _subs: subs,
        }
    }

    pub fn shows(&self) -> bool {
        !self.turn.running && (!self.lines.is_empty() || self.note.text.is_some())
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let hub = self.hub.read(cx);
        self.rev = hub.rev;
        let facts = hub.rows("facts");
        let line = |l: Learned| Line {
            old: replaced_claim(&l.fact, facts)
                .filter(|_| l.asks)
                .map(|f| text(f, "text").to_string()),
            learned: l,
        };
        let lines = learned(facts, &self.turn.chat, self.turn.at, self.turn.running);
        let lines: Vec<Line> = lines.into_iter().map(line).collect();
        let ids = |lines: &[Line]| -> Vec<_> { lines.iter().map(|l| (key(&l.learned.fact), l.learned.asks)).collect() };
        if ids(&lines) != ids(&self.lines) {
            self.rest.start(cx);
        }
        let had = self.shows() || !self.lines.is_empty();
        self.lines = lines;
        if had || self.shows() {
            cx.notify();
        }
    }

    fn act(&mut self, i: usize, act: Act, cx: &mut Context<Self>) {
        if self.rest.now(cx) {
            return;
        }
        let Some(l) = self.lines.get(i) else { return };
        let (fact, now) = (l.learned.fact.clone(), now_ms());
        let hub = self.hub.read(cx);
        let (pages, facts) = (hub.rows("pages"), hub.rows("facts"));
        let what = text(&fact, "text");
        let (changes, done): (Vec<Change>, String) = match act {
            Act::Undo => (vec![undone(&fact, now)], format!("Removed from Memory: {what}")),
            Act::Approve => (approve_changes(&fact, pages, facts, now), format!("Remembered: {what}")),
            Act::Reject => (
                reject_changes(std::slice::from_ref(&fact), pages, facts, None, now),
                format!("Rejected: {what}"),
            ),
        };
        self.note.say(done, changes.clone());
        self.hub.update(cx, |h, cx| h.apply(&changes, cx));
        cx.notify();
    }

    // What the shown Undo of the last button does, also for ⌘Z.
    pub fn take_back(&mut self, cx: &mut Context<Self>) {
        if !self.shows() || !self.note.can_undo() {
            return;
        }
        self.note.close(true, &self.hub, cx);
        cx.notify();
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "lines": self.lines.iter().map(|l| l.learned.line()).collect::<Vec<_>>(),
            "note": self.note.text,
            "shown": self.shows(),
        })
    }

    fn line_el(&self, i: usize, l: &Line, c: &Colors, cx: &mut Context<Self>) -> Div {
        let rests = self.rest.now(cx);
        let button = |label: &'static str, act: Act, cx: &mut Context<Self>| {
            let name = format!("learned-{label}-{i}");
            let button = kit::button(SharedString::from(name.clone()), label, c).debug_selector(|| name);
            unless(rests, button, |b| {
                b.on_click(cx.listener(move |l, _, _, cx| l.act(i, act, cx)))
            })
        };
        let buttons = if l.learned.asks {
            vec![button("Reject", Act::Reject, cx), button("Approve", Act::Approve, cx)]
        } else {
            vec![button("Undo", Act::Undo, cx)]
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_2)
            .child(row(l.learned.line(), buttons, c))
            .children(l.old.as_ref().map(|t| struck(t, "Replaces", c).pl(px(22.))))
    }
}

fn row(said: String, buttons: Vec<Stateful<Div>>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .child(kit::icon("lightbulb", px(14.), c.fg_muted))
        .child(div().flex_1().min_w_0().child(said))
        .child(div().flex().flex_none().gap(tokens::SPACE_6).children(buttons))
}

impl Render for LearnedLine {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let note = self.note.text.clone().map(|t| {
            let undo = self.note.can_undo().then(|| {
                kit::button("learned-back", "Undo", &c)
                    .debug_selector(|| "learned-back".into())
                    .on_click(cx.listener(|l, _, _, cx| l.take_back(cx)))
            });
            row(t, undo.into_iter().collect(), &c)
        });
        let lines: Vec<Div> = (0..self.lines.len())
            .map(|i| self.line_el(i, &self.lines[i], &c, cx))
            .collect();
        // Drawn from the cache, a root without a width would shrink to its text and its buttons would move.
        div()
            .w_full()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_6)
            .px(tokens::SPACE_24)
            .pb(tokens::SPACE_8)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .children(lines)
            .children(note)
    }
}
