// How the Memory page draws its one question, and the bar over all of its pages.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::ask::{Ask, From, from, keep_both, keep_one, retired, still_true};
use super::{Filter, Memory, OpenSession, Place, groups};
use crate::hub::long::TEXT_W;
use crate::hub::rows::key;
use crate::hub::wiki::claims::state;
use crate::theme::press::{Look, press};
use crate::theme::tokens::Colors;
use crate::theme::{keys, kit, tokens};
use crate::time::{now_ms, stamp};

const ALL: &str = "All memories";

pub(super) fn name_of(place: &Place) -> &'static str {
    match place {
        Place::Ask => "ask",
        Place::Words(_) => "words",
        Place::Again(..) => "again",
        Place::New => "new",
        Place::All => "all",
        Place::One(_) => "one",
        Place::Edit(_) => "edit",
        Place::Folder(_) => "folder",
    }
}

// One that waits or is retired has no other words before it is approved or restored.
pub(super) fn is_closed(f: &Row) -> bool {
    matches!(state(f), Some("proposed" | "retired" | "rejected"))
}

// The muted line over a memory or a field.
pub(super) fn lead(t: impl Into<SharedString>, c: &Colors) -> Div {
    div().mb(px(10.)).text_color(c.fg_muted).child(t.into())
}

pub(super) fn memory_text(f: &Row, (size, line): (f32, f32), c: &Colors) -> Div {
    div()
        .text_size(px(size))
        .line_height(px(line))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(c.fg_strong)
        .child(text(f, "text").to_owned())
}

pub(super) fn block(head: AnyElement, lines: Vec<String>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(px(3.))
        .mb(tokens::SPACE_16)
        .child(div().text_color(c.fg_muted).child(head))
        .children(lines.into_iter().map(|t| div().text_color(c.fg).child(t)))
}

pub(super) fn from_block(head: &'static str, words: Option<&str>, c: &Colors) -> Div {
    block(
        head.into_any_element(),
        words.map(str::to_owned).into_iter().collect(),
        c,
    )
}

pub(super) fn old_block(head: &'static str, old: &[&Row], c: &Colors) -> Div {
    let lines = old.iter().map(|o| text(o, "text").to_owned()).collect();
    block(head.into_any_element(), lines, c)
}

pub(super) fn buttons(all: impl IntoIterator<Item = AnyElement>) -> Div {
    div().flex().flex_wrap().gap(tokens::SPACE_8).children(all)
}

impl Memory {
    fn title_of(&self, place: &Place, cx: &App) -> String {
        match place {
            Place::Ask => "Memory".into(),
            Place::Words(_) | Place::Edit(_) => "Change the words".into(),
            Place::Again(..) => "Write it again".into(),
            Place::New => "New".into(),
            Place::All => ALL.into(),
            Place::One(k) => match self.fact(k, cx).as_ref().and_then(state) {
                Some("proposed") => "Suggested".into(),
                Some("retired") => "Retired".into(),
                _ => "One memory".into(),
            },
            Place::Folder(path) => groups::name_of(path).to_owned(),
        }
    }

    pub(super) fn bar_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let over: Vec<Place> = match &self.place {
            Place::Ask => vec![],
            Place::New if self.from_list => vec![Place::Ask, Place::All],
            Place::One(_) | Place::Edit(_) => vec![Place::Ask, Place::All],
            Place::Folder(path) if self.folder.read(cx).file_name().is_some() => {
                vec![Place::Ask, Place::Folder(path.clone())]
            }
            Place::Folder(_) => vec![Place::Ask, Place::All],
            _ => vec![Place::Ask],
        };
        let over: Vec<_> = over
            .into_iter()
            .map(|to| {
                let id = SharedString::from(format!("memory-crumb-{}", name_of(&to)));
                let name = id.to_string();
                let title = match (&to, &self.place) {
                    (Place::All, Place::Folder(_)) => Filter::Folders.name().to_owned(),
                    _ => self.title_of(&to, cx),
                };
                kit::crumb(id, title, c).debug_selector(|| name).on_click(cx.listener(
                    move |m, _, window, cx| match &to {
                        Place::All => m.back_to_all(window, cx),
                        Place::Folder(_) => m.folder.update(cx, |f, cx| f.leave_file(window, cx)),
                        to => m.go(to.clone(), window, cx),
                    },
                ))
            })
            .collect();
        let hub = self.hub.read(cx);
        let ready = hub.unsynced.is_none() && !hub.reading();
        let adds = match self.place {
            Place::Ask => ready && *self.ask(cx) != Ask::First,
            Place::All => ready && matches!(self.filter, Filter::All | Filter::Work | Filter::Personal),
            _ => false,
        };
        let add = adds.then(|| {
            kit::icon_button("memory-add", "add", c)
                .debug_selector(|| "memory-add".into())
                .role(Role::Button)
                .aria_label("New memory")
                .on_click(cx.listener(|m, _, window, cx| m.go(Place::New, window, cx)))
        });
        let here = self.folder.read(cx).file_name();
        let here = here.unwrap_or_else(|| self.title_of(&self.place, cx));
        kit::bar(c)
            .child(kit::crumbs(over, here, c))
            .children(add)
            .children(self.more_el(cx))
    }

    // The question with its answers, or a page with a field.
    pub(super) fn page_el(&self, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let column = kit::column().max_w(TEXT_W).pt(px(32.)).gap(px(0.));
        let (reading, away) = {
            let hub = self.hub.read(cx);
            (hub.reading(), hub.unsynced.is_some())
        };
        let ready = !reading;
        let column = if reading {
            column.child(kit::loading_text("memory-loading", &kit::BARS))
        } else if let Place::One(k) = &self.place {
            let notice = away.then(|| self.away_el(c, cx));
            column.children(notice).child(self.one_el(&k.clone(), away, c, cx))
        } else if self.place != Place::Ask {
            column.child(self.words_el(c, cx))
        } else {
            let notice = away.then(|| self.away_el(c, cx));
            let ask = self.ask(cx);
            let asked = self.ask_el(&ask, away, c, cx);
            // Before anything is remembered there is nothing to list.
            let all = (*ask != Ask::First || !self.folders.list.is_empty()).then(|| self.all_el(c, cx));
            column.children(notice).child(asked).children(all)
        };
        let name = name_of(&self.place);
        let scroll = self.scroll.show(name, ready);
        kit::page(name, column).track_scroll(scroll).into_any_element()
    }

    pub(super) fn away_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let at = self.hub.read(cx).synced_at;
        let as_of = at.map_or_else(String::new, |at| format!(" As it was at {}.", stamp(at, now_ms())));
        let line = format!("{} does not answer.{as_of}", self.home.read(cx).mac());
        let retry = press("memory-retry", "Retry", Look::Outlined, false, c, cx, |m, _, cx| {
            m.hub.update(cx, |h, cx| h.sync(cx));
            m.load(cx);
        });
        kit::notice(c)
            .mb(px(10.))
            .child(div().flex_1().min_w(px(200.)).text_color(c.fg).child(line))
            .child(retry)
    }

    fn all_el(&self, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let row = keys::stop(kit::row("memory-all", c), c, cx)
            .debug_selector(|| "memory-all".into())
            .mx(-kit::ROW_PAD)
            .child(div().flex_1().min_w_0().text_color(c.fg_strong).child(ALL))
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
            .on_click(cx.listener(|m, _, window, cx| {
                m.filter = Filter::All;
                m.go(Place::All, window, cx);
            }));
        div()
            .mt(tokens::SPACE_16)
            .border_t_1()
            .border_b_1()
            .border_color(c.border)
            .child(row)
            .into_any_element()
    }

    // Where a memory came from, which opens its chat.
    pub(super) fn source_el(&self, id: &'static str, f: &Row, now: i64, c: &Colors, cx: &mut Context<Self>) -> Div {
        let From { head, words, chat } = from(f, now);
        let head = match chat {
            Some(chat) => div()
                .id(id)
                .max_w_full()
                .tab_index(0)
                .key_context(keys::CONTROL)
                .focus_visible(|d| d.underline())
                .cursor_pointer()
                .hover(|d| d.underline())
                .child(head)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenSession(chat.clone()))))
                .into_any_element(),
            None => head.into_any_element(),
        };
        // The row keeps the link as wide as its words.
        block(
            div().flex().child(head).into_any_element(),
            words.into_iter().collect(),
            c,
        )
    }

    fn ask_el(&self, ask: &Ask, away: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let now = now_ms();
        let rests = self.rest.of(&ask.id(), cx);
        let el = div().flex().flex_col();
        let main = |f: &Row| memory_text(f, (19., 27.), c).mt(tokens::SPACE_4).mb(px(18.));
        match ask {
            // Without an answer from the hub, an empty copy says nothing.
            Ask::First if away => el,
            Ask::First => el
                .child(kit::title("Nothing is remembered yet", c).mb(tokens::SPACE_8))
                .child(lead(
                    "Write what every new chat should know, such as how you want prices shown. Chats suggest more as you \
                     work.",
                    c,
                ))
                .child(self.words_el(c, cx)),
            Ask::Nothing => el.child(
                kit::field(c)
                    .id("memory-find")
                    .debug_selector(|| "memory-find".into())
                    .role(Role::Button)
                    .tab_index(0)
                    .key_context(keys::CONTROL)
                    .gap(tokens::SPACE_8)
                    // The drawing gives it the faint edge of a card, as it only leads to the list.
                    .border_color(c.border_card)
                    .cursor_pointer()
                    .text_color(c.fg_muted)
                    .child(kit::icon("search", px(14.), c.fg_muted))
                    .child("Search what chats remember")
                    .on_click(cx.listener(|m, _, window, cx| m.find(window, cx))),
            ),
            Ask::Suggested { fact, old } => {
                let from = self.source_el("memory-from", fact, now, c, cx);
                let old = old.as_ref().map(|o| old_block("In place of", &[o], c));
                let (yes, edit, no) = (fact.clone(), key(fact), fact.clone());
                let answers = (!away).then(|| {
                    buttons([
                        press("memory-approve", "Approve", Look::Filled, rests, c, cx, move |m, _, cx| {
                            m.decide(&yes, true, cx);
                        }),
                        press("memory-edit", "Edit", Look::Outlined, rests, c, cx, move |m, window, cx| {
                            m.go(Place::Words(edit.clone()), window, cx);
                        }),
                        press("memory-reject", "Reject", Look::Outlined, rests, c, cx, move |m, _, cx| {
                            m.decide(&no, false, cx);
                        }),
                    ])
                });
                el.when(!away, |d| d.child(lead("May every new chat remember this?", c)))
                    .child(main(fact))
                    .child(from)
                    .children(old)
                    .children(answers)
            }
            Ask::Disagree { new, old } => {
                let card = |ids: [&'static str; 2], f: &Row, other: &Row, cx: &mut Context<Self>| {
                    let (kept, gone) = (f.clone(), other.clone());
                    let keep = press(ids[1], "Keep this one", Look::Outlined, rests, c, cx, move |m, _, cx| {
                        m.answer(keep_one(&kept, &gone, now_ms()), "Saved", cx);
                    });
                    div()
                        .flex()
                        .flex_col()
                        .mb(tokens::SPACE_12)
                        .px(tokens::SPACE_16)
                        .py(px(14.))
                        .rounded(tokens::R_CONTROL)
                        .border_1()
                        .border_color(c.border)
                        .child(memory_text(f, (16., 23.), c).mb(tokens::SPACE_8))
                        .child(self.source_el(ids[0], f, now, c, cx).mb(px(0.)))
                        .children((!away).then(|| buttons([keep]).mt(tokens::SPACE_12)))
                };
                let first = card(["memory-from", "memory-keep"], new, old, cx);
                let second = card(["memory-from-old", "memory-keep-old"], old, new, cx);
                let (keys, both) = ((key(new), key(old)), (new.clone(), old.clone()));
                let answers = (!away).then(|| {
                    buttons([
                        press(
                            "memory-again",
                            "Write it again",
                            Look::Outlined,
                            rests,
                            c,
                            cx,
                            move |m, window, cx| {
                                let (new, old) = keys.clone();
                                m.go(Place::Again(new, old), window, cx);
                            },
                        ),
                        press("memory-both", "Keep both", Look::Outlined, rests, c, cx, move |m, _, cx| {
                            m.answer(vec![keep_both(&both.0, &both.1)], "Saved", cx);
                        }),
                    ])
                });
                el.child(kit::title("These two disagree", c).mb(tokens::SPACE_8))
                    .child(lead("New chats are told both.", c))
                    .child(first)
                    .child(second)
                    .children(answers)
            }
            Ask::Old { fact, why } => {
                let (yes, edit, no) = (fact.clone(), key(fact), fact.clone());
                let answers = (!away).then(|| {
                    buttons([
                        press("memory-true", "Still true", Look::Filled, rests, c, cx, move |m, _, cx| {
                            m.answer(vec![still_true(&yes, now_ms())], "Saved", cx);
                        }),
                        press("memory-edit", "Edit", Look::Outlined, rests, c, cx, move |m, window, cx| {
                            m.go(Place::Words(edit.clone()), window, cx);
                        }),
                        press("memory-retire", "Retire", Look::Outlined, rests, c, cx, move |m, _, cx| {
                            m.answer(
                                vec![retired(&no, now_ms())],
                                "Retired. New chats are not told it.",
                                cx,
                            );
                        }),
                    ])
                });
                el.when(!away, |d| d.child(lead("Is this still true?", c)))
                    .child(main(fact))
                    .child(from_block("Why you are asked", Some(why), c))
                    .children(answers)
            }
        }
    }

    // The search field stands on the list.
    pub fn find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.place != Place::All {
            self.filter = Filter::All;
            self.go(Place::All, window, cx);
        }
        self.search.update(cx, |i, cx| i.focus(window, cx));
    }
}
