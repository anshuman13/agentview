// The page with a field: other words for a memory, one memory in place of two, or a new one. What is typed
// stays until it is saved, also while Mordin's Mac does not answer.
use gpui_kit::component::input::Textarea;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::ask::{Ask, approved, corrected, written};
use super::page::{from_block, lead, old_block};
use super::{Memory, Place};
use crate::held::Pick;
use crate::hub::rows::{key, written as written_at};
use crate::hub::undo::Change;
use crate::hub::wiki::claims::state;
use crate::hub::wiki::never_store::never_store;
use crate::hub::wiki::rules::restated_claim;
use crate::theme::press::{Look, press};
use crate::theme::tokens::Colors;
use crate::theme::{kit, tokens};
use crate::time::now_ms;

const NEW: &str = "memory:new";
const NEW_PROFILE: &str = "work";

#[derive(Debug, Clone, PartialEq)]
pub enum Failed {
    // The Mac with the hub does not answer.
    Away,
    Why(String),
}

impl Memory {
    // The words the field starts with, and what they are kept under until they are saved.
    fn words_of(&self, cx: &App) -> (String, String) {
        match &self.place {
            Place::Words(k) | Place::Edit(k) => (format!("memory:words:{k}"), self.text_of(k, cx)),
            Place::Again(new, old) => (format!("memory:again:{new}:{old}"), self.text_of(new, cx)),
            _ => (NEW.into(), String::new()),
        }
    }

    fn text_of(&self, k: &str, cx: &App) -> String {
        self.fact(k, cx)
            .map_or_else(String::new, |f| text(&f, "text").to_owned())
    }

    fn has_field(&self, cx: &App) -> bool {
        self.types() || self.place == Place::Ask && *self.ask(cx) == Ask::First
    }

    // A page with a field, which has Cancel.
    pub(super) fn types(&self) -> bool {
        matches!(
            self.place,
            Place::Words(_) | Place::Edit(_) | Place::Again(..) | Place::New
        )
    }

    pub(super) fn fill_words(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (k, row) = self.words_of(cx);
        self.words.fill(k, &row, window, cx);
        if self.types() {
            self.words.input.update(cx, |i, cx| i.focus(window, cx));
        }
    }

    // A field that was not typed in shows what its memory says now.
    pub(super) fn follow_words(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.place, Place::Words(_) | Place::Edit(_) | Place::Again(..)) {
            let (_, row) = self.words_of(cx);
            if !row.is_empty() {
                self.words.follow(&row, window, cx);
            }
        }
    }

    pub(super) fn asks_words(&self, k: &str, cx: &App) -> bool {
        matches!(&*self.ask(cx), Ask::Suggested { fact, .. } | Ask::Old { fact, .. } if key(fact) == k)
    }

    pub(super) fn asks_again(&self, a: &str, b: &str, cx: &App) -> bool {
        matches!(&*self.ask(cx), Ask::Disagree { new, old } if key(new) == a && key(old) == b)
    }

    pub(super) fn cancel_words(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let back = match &self.place {
            Place::Edit(k) => Place::One(k.clone()),
            Place::New if self.from_list => return self.leave_new(window, cx),
            _ => Place::Ask,
        };
        self.words.clear(window, cx);
        self.go(back, window, cx);
    }

    fn leave_new(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.words.clear(window, cx);
        self.back_to_all(window, cx);
    }

    // Which chats a new memory is for: the ones the list showed.
    pub(super) fn side(&self) -> &'static str {
        let listed = self.place == Place::New && self.from_list;
        self.filter.profile().filter(|_| listed).unwrap_or(NEW_PROFILE)
    }

    fn typed(&self, cx: &App) -> String {
        // A memory is one line of what a chat is told.
        let typed = self.words.text(cx);
        typed.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    // The memory that a new one takes the place of.
    fn restated(&self, cx: &App) -> Option<Row> {
        restated_claim(&self.typed(cx), self.facts(cx), self.side()).cloned()
    }

    fn changes(&self, words: &str, cx: &App) -> Vec<Change> {
        let (facts, now) = (self.facts(cx), now_ms());
        let id = || uuid::Uuid::new_v4().to_string();
        match &self.place {
            Place::Words(k) | Place::Edit(k) => match self.fact(k, cx) {
                Some(f) if state(&f) == Some("proposed") => approved(&f, Some(words), facts, now),
                Some(f) if matches!(state(&f), None | Some("live")) => vec![corrected(&f, words, now)],
                _ => Vec::new(),
            },
            Place::Again(new, old) => match (self.fact(new, cx), self.fact(old, cx)) {
                (Some(new), Some(old)) => written(id(), words, text(&new, "profile"), &[&new, &old], now),
                _ => Vec::new(),
            },
            _ => {
                let old = self.restated(cx);
                written(id(), words, self.side(), &old.iter().collect::<Vec<_>>(), now)
            }
        }
    }

    // Asks the hub whether it answers, as the last sync may be a minute old. `save_answered` writes the words then.
    pub(super) fn save_words(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let words = self.typed(cx);
        if self.saving || words.is_empty() || !self.has_field(cx) {
            return;
        }
        cx.notify();
        if self.refuse(&words) {
            return;
        }
        // They stay here whatever comes, also when the app ends.
        self.words.stash(cx);
        let locked = {
            let hub = self.hub.read(cx);
            (!hub.ready).then(|| hub.message.clone())
        };
        if let Some(why) = locked {
            self.failed = Some(Failed::Why(format!("Not saved. {why}")));
            return;
        }
        self.saving = true;
        self.hub.update(cx, |h, cx| h.sync(cx));
    }

    // Words that hold a secret are never saved.
    fn refuse(&mut self, words: &str) -> bool {
        let kind = never_store(words);
        if let Some(kind) = kind {
            self.failed = Some(Failed::Why(format!("Not saved. It contains {kind}.")));
        }
        kind.is_some()
    }

    pub(super) fn save_answered(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.saving || self.hub.read(cx).syncing {
            return;
        }
        self.saving = false;
        cx.notify();
        if self.hub.read(cx).unsynced.is_some() {
            self.failed = Some(Failed::Away);
            return;
        }
        self.failed = None;
        // More may have been typed meanwhile.
        let words = self.typed(cx);
        if words.is_empty() || self.refuse(&words) {
            return;
        }
        let (_, row) = self.words_of(cx);
        // The line under the field asks which of the two texts stays.
        if !row.is_empty() && !self.words.may_save(&row, cx) {
            return;
        }
        const KNOWN: &str = "Saved. New chats know it from now on.";
        // Saved as they were, there is nothing to take back.
        let same = matches!(self.place, Place::Edit(_)) && words == row;
        let changes = if same { Vec::new() } else { self.changes(&words, cx) };
        if changes.is_empty() && !same {
            self.failed = Some(Failed::Why(
                "Not saved. This memory is gone. Your words stay here.".into(),
            ));
            return;
        }
        let place = self.place.clone();
        self.words.clear(window, cx);
        match place {
            Place::Edit(_) if same => self.done(changes, "Saved", window, cx),
            Place::Edit(_) | Place::New => self.done(changes, KNOWN, window, cx),
            _ => {
                let said = if place == Place::Ask { KNOWN } else { "Saved" };
                self.go(Place::Ask, window, cx);
                self.answer(changes, said, cx);
                self.decided = match place {
                    Place::Words(k) => Some(k),
                    _ => None,
                };
            }
        }
    }

    pub(super) fn failed_line(&self, cx: &App) -> Option<String> {
        Some(match self.failed.as_ref()? {
            Failed::Away => format!(
                "Not saved. {} does not answer. Your words stay here.",
                self.home.read(cx).mac()
            ),
            Failed::Why(why) => why.clone(),
        })
    }

    // The field with what it is about under it, and its buttons.
    pub(super) fn words_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let now = now_ms();
        let ask = self.ask(cx);
        let (head, save, about) = match (&self.place, &*ask) {
            (Place::Words(k), Ask::Suggested { fact, old }) if key(fact) == *k => {
                let from = self.source_el("memory-from", fact, now, c, cx);
                let old = old.iter().map(|o| old_block("In place of", &[o], c));
                (
                    "Change the words",
                    "Save and approve",
                    [from].into_iter().chain(old).collect(),
                )
            }
            (Place::Edit(k), _) => {
                let from = self.fact(k, cx).map(|f| self.source_el("memory-from", &f, now, c, cx));
                ("Change the words", "Save", from.into_iter().collect())
            }
            (Place::Words(k), asked) => {
                let why = match asked {
                    Ask::Old { fact, why } if key(fact) == *k => Some(from_block("Why you are asked", Some(why), c)),
                    _ => None,
                };
                let old = self.fact(k, cx).map(|f| old_block("In place of", &[&f], c));
                ("Change the words", "Save", why.into_iter().chain(old).collect())
            }
            (Place::Again(new, old), _) => {
                let both: Vec<Row> = [new, old].iter().filter_map(|k| self.fact(k, cx)).collect();
                let both: Vec<&Row> = both.iter().collect();
                ("Write it again", "Save", vec![old_block("In place of both", &both, c)])
            }
            _ => {
                let old = self.restated(cx);
                let old = old.iter().map(|o| old_block("In place of", &[o], c)).collect();
                let head = match self.side() {
                    NEW_PROFILE => "What should chats remember?",
                    _ => "What should personal chats remember?",
                };
                (head, "Save", old)
            }
        };
        let (_, row) = self.words_of(cx);
        let clash = if let Place::Words(k) | Place::Edit(k) = &self.place
            && let Some(f) = self.fact(k, cx)
        {
            let settle = cx.listener(move |m, pick: &Pick, window, cx| {
                m.words.settle(&row, *pick, window, cx);
                cx.notify();
            });
            let from = written_at(&f, "text", now);
            self.words
                .line("memory-words", text(&f, "text"), &from, settle, c, cx)
                .map(|l| l.mb(tokens::SPACE_16))
        } else {
            None
        };
        let about: Vec<Div> = about;
        let first = self.place == Place::Ask;
        div()
            .flex()
            .flex_col()
            .when(!first, |d| d.child(lead(head, c)))
            .child(div().mb(tokens::SPACE_16).child(Textarea::new(&self.words.input)))
            .children(clash)
            .children(about)
            .children(
                self.failed_line(cx)
                    .map(|t| kit::notice(c).mb(tokens::SPACE_12).text_color(c.fg).child(t)),
            )
            .child(self.save_el(save, first, c, cx))
    }

    fn save_el(&self, save: &'static str, first: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let button = if self.failed == Some(Failed::Away) {
            press(
                "memory-retry-save",
                "Retry",
                Look::Filled,
                self.saving,
                c,
                cx,
                |m, window, cx| {
                    m.save_words(window, cx);
                },
            )
        } else {
            let off = self.saving || self.typed(cx).is_empty();
            press("memory-save", save, Look::Filled, off, c, cx, |m, window, cx| {
                m.save_words(window, cx);
            })
        };
        let cancel = (!first).then(|| {
            press(
                "memory-cancel",
                "Cancel",
                Look::Outlined,
                false,
                c,
                cx,
                |m, window, cx| {
                    m.cancel_words(window, cx);
                },
            )
        });
        super::page::buttons([button].into_iter().chain(cancel))
    }
}
