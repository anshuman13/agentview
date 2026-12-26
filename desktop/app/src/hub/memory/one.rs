// The page of one memory: its words, where it came from and which chats are told it, with Edit and Retire. A suggestion
// has Approve and Reject there, and a retired one Restore.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::{Value, json};

use super::ask::{from, restored, retired};
use super::page::{block, buttons, is_closed, lead, memory_text, old_block};
use super::rules::{retired_line, told_to};
use super::{Memory, OpenSession, Place};
use crate::hub::undo::Change;
use crate::hub::wiki::claims::{chat_of, state};
use crate::hub::wiki::rules::{contest_of, replaced_claim};
use crate::theme::menu::{self, Entry};
use crate::theme::press::{Look, press};
use crate::theme::tokens;
use crate::theme::tokens::Colors;
use crate::time::now_ms;

impl Memory {
    pub(super) fn waits(&self, k: &str, cx: &App) -> bool {
        self.hub.read(cx).unsynced.is_none() && self.fact(k, cx).is_some_and(|f| state(&f) == Some("proposed"))
    }

    pub(super) fn decide_one(&mut self, k: &str, approve: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.rest.now(cx) {
            return;
        }
        if let Some(f) = self.fact(k, cx) {
            self.show_list(window, cx);
            self.decide(&f, approve, cx);
        }
    }

    fn pin(&mut self, f: &Row, cx: &mut Context<Self>) {
        let (to, said) = if num(f, "pinned") > 0 {
            (Value::Null, "Unpinned")
        } else {
            (json!(now_ms()), "Pinned. It stands first in the list.")
        };
        self.answer(vec![Change::new("facts", f, json!({ "pinned": to }))], said, cx);
    }

    // Pin, its chat and Copy, in the bar.
    pub(super) fn more_el(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let Place::One(k) = &self.place else {
            return self.folder.update(cx, super::folder::FolderPage::more_el);
        };
        let f = self.fact(k, cx).filter(|f| !is_closed(f))?;
        let me = cx.entity();
        let pinned = if num(&f, "pinned") > 0 { "Unpin" } else { "Pin" };
        let (page, row) = (me.clone(), f.clone());
        let pin = Entry::new(pinned, "pinned", move |_, cx| page.update(cx, |m, cx| m.pin(&row, cx)));
        let pin = self.hub.read(cx).unsynced.is_none().then_some(pin);
        let chat = chat_of(&f).map(str::to_owned).map(|chat| {
            let page = me.clone();
            Entry::new("Open the chat it came from", "comment-discussion", move |_, cx| {
                page.update(cx, |_, cx| cx.emit(OpenSession(chat.clone())));
            })
        });
        let words = text(&f, "text").to_owned();
        let copy = Entry::new("Copy", "copy", move |_, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(words.clone()));
            me.update(cx, |m, cx| m.answer(Vec::new(), "Copied", cx));
        });
        let all = pin.into_iter().chain(chat).chain([copy]).collect();
        Some(menu::more("memory-more", all).into_any_element())
    }

    pub(super) fn one_el(&self, k: &str, away: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let Some(f) = self.fact(k, cx) else {
            return lead("This memory is gone.", c);
        };
        let now = now_ms();
        let main = memory_text(&f, (19., 27.), c).mt(tokens::SPACE_4).mb(px(18.));
        let source = self.source_el("memory-from", &f, now, c, cx);
        let el = div().flex().flex_col();
        let rests = self.rest.now(cx);
        let at = k.to_owned();
        match state(&f) {
            Some("proposed") => {
                let old = replaced_claim(&f, self.facts(cx)).map(|o| old_block("In place of", &[o], c));
                let no = at.clone();
                let answers = (!away).then(|| {
                    buttons([
                        press(
                            "memory-approve",
                            "Approve",
                            Look::Filled,
                            rests,
                            c,
                            cx,
                            move |m, window, cx| {
                                m.decide_one(&at, true, window, cx);
                            },
                        ),
                        press(
                            "memory-reject",
                            "Reject",
                            Look::Outlined,
                            rests,
                            c,
                            cx,
                            move |m, window, cx| {
                                m.decide_one(&no, false, window, cx);
                            },
                        ),
                    ])
                });
                el.child(lead("May every new chat remember this?", c))
                    .child(main)
                    .child(source)
                    .children(old)
                    .children(answers)
            }
            Some("retired") => {
                let line = retired_line(&f, now);
                let back = (!away).then(|| {
                    buttons([press(
                        "memory-restore",
                        "Restore",
                        Look::Outlined,
                        rests,
                        c,
                        cx,
                        move |m, window, cx| {
                            m.done(vec![restored(&f, now_ms())], "Restored", window, cx);
                        },
                    )])
                });
                el.child(lead(line, c)).child(main).child(source).children(back)
            }
            _ => {
                let told = told_to(&f, self.facts(cx));
                let told = block("Told to".into_any_element(), vec![told], c);
                let edit = press(
                    "memory-edit",
                    "Edit",
                    Look::Outlined,
                    rests,
                    c,
                    cx,
                    move |m, window, cx| {
                        m.go(Place::Edit(at.clone()), window, cx);
                    },
                );
                let contested = contest_of(&f).is_some();
                let gone = f.clone();
                let retire = press(
                    "memory-retire",
                    "Retire",
                    Look::Outlined,
                    rests,
                    c,
                    cx,
                    move |m, window, cx| {
                        m.done(
                            vec![retired(&gone, now_ms())],
                            "Retired. New chats are not told it.",
                            window,
                            cx,
                        );
                    },
                );
                let resolve = contested.then(|| {
                    press(
                        "memory-resolve",
                        "It is right",
                        Look::Outlined,
                        rests,
                        c,
                        cx,
                        move |m, _, cx| {
                            let changes = vec![Change::new("facts", &f, json!({ "contested": null }))];
                            m.answer(changes, "Saved. New chats know it from now on.", cx);
                        },
                    )
                });
                // What is typed waits for the Mac, so Edit works without it.
                let rest = [retire].into_iter().chain(resolve).filter(|_| !away);
                el.child(main)
                    .child(source)
                    .child(told)
                    .child(buttons([edit].into_iter().chain(rest)))
            }
        }
    }

    pub(super) fn one_state(&self, cx: &App) -> Value {
        let Place::One(k) = &self.place else {
            return Value::Null;
        };
        self.fact(k, cx).map_or(Value::Null, |f| {
            let source = from(&f, now_ms());
            json!({
                "text": text(&f, "text"),
                "state": state(&f),
                "from": source.head,
                "words": source.words,
                "told": told_to(&f, self.facts(cx)),
            })
        })
    }
}
