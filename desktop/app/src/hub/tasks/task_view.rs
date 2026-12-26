// How the page of one task draws: its bar with Move and Done, the title, what a person asked with the answer to it or why
// Mordin closed it, the note, the steps and one row for each fact. The page of how it moved is here too.
use std::cell::Cell;
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::input::{IndentInline, Input, OutdentInline, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::actions::{self, other_profile, profile_label};
use super::from::{asked_line, chat_of, from_label, read_note};
use super::moves::{date, first_due, trail, when_words};
use super::old;
use super::pages::{closed, late};
use super::parts::{length_words, note_of, plain_title, task_title};
use super::repeat::{is_repeat, repeat_words};
use super::rules::{Check, Proof, check_items, closed_on, is_link, kept_open, maybe_done, toggle_check};
use super::task::{TaskEvent, TaskPage};
use super::{NextField, PrevField, TASK};
use crate::hub::home::{draft_of, lined};
use crate::hub::rows::{asked, status_time, title_of, written};
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{at_time, now_ms};

const COLUMN: Pixels = px(664.);
const STEP_H: Pixels = px(38.);
// A field's own room at its left, so that its text starts where the page does.
const FIELD_PAD: Pixels = px(-10.);

fn boxed(c: &Colors) -> Div {
    div()
        .p(tokens::SPACE_12)
        .rounded(tokens::R_ROW)
        .border_1()
        .border_color(c.border)
}

fn muted(line: impl Into<SharedString>, c: &Colors) -> Div {
    div().text_color(c.fg_muted).child(line.into())
}

// One fact: its name and what it is. A click opens or changes it.
fn fact(id: &'static str, value: impl Into<SharedString>, tone: Hsla, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .debug_selector(|| format!("fact-{id}"))
        .flex()
        .items_center()
        .min_h(px(42.))
        .mx(-tokens::SPACE_8)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .child(div().flex_none().w(px(96.)).text_color(c.fg_muted).child(id))
        .child(div().flex_1().min_w_0().truncate().text_color(tone).child(value.into()))
}

fn pressed(el: Stateful<Div>, c: &Colors) -> Stateful<Div> {
    let hover = c.card_hover;
    el.cursor_pointer().hover(move |d| d.bg(hover))
}

impl TaskPage {
    fn bar(&self, here: String, end: Vec<AnyElement>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut backs: Vec<Stateful<Div>> = self
            .over
            .iter()
            .enumerate()
            .map(|(i, (label, view))| {
                let view = *view;
                kit::crumb_button(("task-crumb", i), label.clone(), &c)
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(TaskEvent::To(view))))
            })
            .collect();
        if self.moved {
            let title = self.row(cx).as_ref().map(task_title).unwrap_or_default();
            let back = kit::crumb_button("task-crumb-self", crate::format::clip(&title, 40), &c)
                .on_click(cx.listener(|t, _, _, cx| t.show_moves(false, cx)));
            backs.push(back);
        }
        kit::bar(&c)
            .gap(tokens::SPACE_8)
            .child(kit::crumbs(backs, here, &c))
            .children(end)
    }

    // What the menu does, in the order the phone has it.
    fn entries(&self, row: &Row, cx: &Context<Self>) -> Vec<Entry> {
        let me = cx.weak_entity();
        // The menu gives the keys back first, then a field or a list of choices takes them.
        let entry = |label: String, act: fn(&mut Self, &mut Window, &mut Context<Self>)| {
            let me = me.clone();
            Entry::new(label, "", move |window, cx| {
                let me = me.clone();
                window.defer(cx, move |window, cx| {
                    let _ = me.update(cx, |t, cx| act(t, window, cx));
                });
            })
        };
        let status = text(row, "status");
        let mut out = Vec::new();
        if self.answers_it(row) {
            out.push(entry("Done".into(), |t, _, cx| {
                t.finish(|r, all| actions::done(r, all, now_ms()), cx);
            }));
        }
        if matches!(status, "suggested" | "unassigned") && !old::waits(row) && self.answers_it(row) {
            out.push(entry("Not mine".into(), |t, _, cx| {
                t.finish(|r, _| actions::dismiss(r), cx)
            }));
        }
        out.push(entry("Add a step".into(), |t, window, cx| t.start_step(window, cx)));
        out.push(entry("Say how long it takes".into(), |_, _, cx| {
            cx.emit(TaskEvent::Length)
        }));
        out.push(entry("Repeat".into(), |_, _, cx| cx.emit(TaskEvent::Repeat)));
        out.push(entry("Give it to Mordin".into(), |t, _, cx| t.give(cx)));
        let other = profile_label(other_profile(text(row, "profile"))).to_lowercase();
        out.push(entry(format!("Make it {other}"), |t, _, cx| t.become_other(cx)).apart());
        out.push(entry("Delete".into(), |t, _, cx| t.remove(cx)).danger());
        out
    }

    // The menu, Move and the one filled button. A closed task only has the way back.
    fn buttons(&self, row: &Row, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        if self.answers.read(cx).of(&self.key).is_some() {
            return Vec::new();
        }
        if closed(row) {
            let back = kit::button("task-reopen", "Not done", &c)
                .on_click(cx.listener(|t, _, _, cx| t.act(actions::reopen, cx)));
            return vec![back.into_any_element()];
        }
        let more = menu::more("task-more", self.entries(row, cx)).into_any_element();
        let shift = kit::button("task-move", "Move", &c)
            .debug_selector(|| "task-move".into())
            .on_click(cx.listener(|_, _, _, cx| cx.emit(TaskEvent::Move)))
            .into_any_element();
        if self.answers_it(row) {
            let empty = self.answer.text(cx).trim().is_empty();
            let send = if empty {
                kit::primary_off("task-send", "Send", "", &c)
            } else {
                kit::primary("task-send", "Send", "", &c).on_click(cx.listener(|t, _, _, cx| t.send(cx)))
            };
            return vec![more, shift, send.into_any_element()];
        }
        match text(row, "status") {
            "suggested" | "unassigned" if !old::waits(row) => {
                let no = kit::button("task-not-mine", "Not mine", &c)
                    .on_click(cx.listener(|t, _, _, cx| t.finish(|r, _| actions::dismiss(r), cx)));
                let yes = kit::primary("task-accept", "Add", "", &c)
                    .on_click(cx.listener(|t, _, _, cx| t.act(actions::accept, cx)));
                vec![more, no.into_any_element(), yes.into_any_element()]
            }
            "note" => {
                let make = kit::primary("task-make", "Make it a task", "", &c)
                    .on_click(cx.listener(|t, _, _, cx| t.act(actions::to_task, cx)));
                vec![more, make.into_any_element()]
            }
            _ => {
                let done = kit::primary("task-done", "Done", "", &c)
                    .debug_selector(|| "task-done".into())
                    .on_click(cx.listener(|t, _, _, cx| {
                        t.finish(|r, all| actions::done(r, all, now_ms()), cx);
                    }));
                vec![more, shift, done.into_any_element()]
            }
        }
    }

    fn title_el(&self, row: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let line = self.title.line(
            "task-title-line",
            &plain_title(text(row, "title")),
            &written(row, "title", now_ms()),
            cx.listener(|s, pick, window, cx| s.settle(false, *pick, window, cx)),
            &c,
            cx,
        );
        let field = Textarea::new(&self.title.input)
            .appearance(false)
            .text_size(px(24.))
            .line_height(px(32.))
            .font_weight(FontWeight::MEDIUM);
        div()
            .child(div().mx(FIELD_PAD).text_color(c.fg_strong).child(field))
            .children(line)
    }

    // The words a verdict stands on, with the way to where they were said.
    fn proof_el(proof: Proof, c: &Colors) -> Option<AnyElement> {
        let url = proof.url.filter(|u| is_link(u));
        if proof.reason.is_empty() && url.is_none() {
            return None;
        }
        let reason = Some(proof.reason).filter(|r| !r.is_empty());
        let el = boxed(c)
            .id("task-proof")
            .child(reason.unwrap_or_else(|| "Open where it was said".into()));
        Some(match url {
            Some(url) => pressed(el, c)
                .on_click(move |_, _, cx| cx.open_url(&url))
                .into_any_element(),
            None => el.into_any_element(),
        })
    }

    // Who closed it and why, or that Mordin thinks it is done, or that it now leaves the task alone.
    fn verdict(&self, row: &Row, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let (c, now) = (Theme::of(cx).c, now_ms());
        let (tags, notes) = (text(row, "tags"), text(row, "text"));
        if closed(row) {
            let on = date(status_time(row), now);
            let proof = closed_on(tags, notes);
            let says = match (&proof, text(row, "status")) {
                (Some(_), _) => format!("Closed by Mordin on {on}"),
                (None, "done") => format!("Done on {on}"),
                _ => format!("Not taken on {on}"),
            };
            let line = muted(says, &c).into_any_element();
            let proof = proof.and_then(|p| Self::proof_el(p, &c));
            return std::iter::once(line).chain(proof).collect();
        }
        if let Some(proof) = maybe_done(tags, notes) {
            let not = kit::button("task-not-done", "Not done", &c)
                .on_click(cx.listener(|t, _, _, cx| t.act(actions::not_done, cx)));
            let line = div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .child(muted("This may be done already", &c).flex_1())
                .child(not);
            let proof = Self::proof_el(proof, &c);
            return std::iter::once(line.into_any_element()).chain(proof).collect();
        }
        let kept = kept_open(tags).then(|| muted("Mordin will not close it by itself again.", &c).into_any_element());
        kept.into_iter().collect()
    }

    // The answer to who asked, to change before it goes.
    fn answer_el(&self, row: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let head = |label: &str| {
            div()
                .pb(tokens::SPACE_6)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(label.to_owned())
        };
        if let Some(out) = self.answers.read(cx).of(&self.key) {
            return Some(
                div()
                    .child(head("Your answer"))
                    .child(boxed(&c).child(out.text.clone())),
            );
        }
        if !self.answers_it(row) {
            return None;
        }
        let label = draft_of(row).map_or("Your answer", |_| "The answer Mordin wrote");
        Some(div().child(head(label)).child(Textarea::new(&self.answer.input)))
    }

    // The note as it is read. A click on a link opens it, anywhere else the note is written.
    fn note_el(&self, row: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let line = self.notes.line(
            "task-notes-line",
            &note_of(text(row, "text")),
            &written(row, "text", now_ms()),
            cx.listener(|s, pick, window, cx| s.settle(true, *pick, window, cx)),
            &c,
            cx,
        );
        if self.notes_open || line.is_some() {
            let field = div().mx(px(-11.)).child(Textarea::new(&self.notes.input));
            return div().child(field).children(line);
        }
        let note = self.notes.text(cx);
        let note = note.trim();
        if closed(row) && note.is_empty() {
            return div();
        }
        let el = div().id("task-note").cursor_text();
        if note.is_empty() {
            let write = cx.listener(|t: &mut Self, _: &ClickEvent, window, cx| t.write_note(window, cx));
            return div().child(el.text_color(c.fg_muted).child("Add a note").on_click(write));
        }
        let (shown, links) = read_note(note);
        // What a person wrote stands as they said it.
        let quote = if asked(row) { "“" } else { "" };
        let shown = format!("{quote}{shown}{}", if quote.is_empty() { "" } else { "”" });
        let (ranges, urls): (Vec<_>, Vec<_>) = links
            .into_iter()
            .map(|(r, url)| (r.start + quote.len()..r.end + quote.len(), url))
            .unzip();
        let look = HighlightStyle {
            underline: Some(UnderlineStyle {
                thickness: px(1.),
                color: Some(c.fg_muted),
                wavy: false,
            }),
            ..Default::default()
        };
        let styled = StyledText::new(shown).with_highlights(ranges.iter().map(|r| (r.clone(), look)));
        let followed = Rc::new(Cell::new(false));
        let on_link = followed.clone();
        let read = InteractiveText::new("task-note-text", styled).on_click(ranges, move |i, _, cx| {
            on_link.set(true);
            cx.open_url(&urls[i]);
        });
        let write = cx.listener(move |t, _: &ClickEvent, window, cx| {
            if !followed.take() {
                t.write_note(window, cx);
            }
        });
        div().child(el.child(read).on_click(write))
    }

    fn step_el(i: usize, step: Check, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let row = div()
            .id(("task-step", i))
            .flex()
            .items_center()
            .gap(px(10.))
            .min_h(STEP_H)
            .mx(-tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .child(kit::done_check(step.done, c))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .when(step.done, |d| d.text_color(c.fg_muted))
                    .child(step.label),
            );
        let row = pressed(row, c).on_click(cx.listener(move |t, _, window, cx| {
            t.edit_text(|text| toggle_check(text, i), window, cx);
        }));
        lined(row, c)
    }

    fn steps(&self, notes: &str, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let steps = check_items(notes);
        let adding = self.check_open || !self.check.text(cx).trim().is_empty();
        if steps.is_empty() && !adding {
            return None;
        }
        let rows: Vec<_> = steps
            .into_iter()
            .enumerate()
            .map(|(i, s)| Self::step_el(i, s, &c, cx))
            .collect();
        let new = adding.then(|| {
            let field = Input::new(&self.check.input).appearance(false).small();
            let row = div()
                .flex()
                .items_center()
                .gap(px(10.))
                .min_h(STEP_H)
                .child(kit::check(false, &c))
                // The field has 8 of the gap itself.
                .child(div().flex_1().min_w_0().ml(-tokens::SPACE_8).child(field));
            lined(row, &c)
        });
        Some(div().flex().flex_col().children(rows).children(new))
    }

    fn source_el(&self, row: &Row, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let meeting = Some(text(row, "meeting_id")).filter(|m| !m.is_empty());
        let meeting = meeting.map(|m| format!("{}:{m}", text(row, "profile")));
        let title = meeting
            .as_deref()
            .and_then(|k| title_of(self.hub.read(cx).rows("meetings"), k));
        let there = title.is_some();
        let el = fact("From", from_label(row, title)?, c.fg_strong, &c);
        if let Some(k) = meeting.filter(|_| there) {
            let open = cx.listener(move |_, _: &ClickEvent, _, cx| cx.emit(TaskEvent::Meeting(k.clone())));
            return Some(pressed(el, &c).on_click(open).into_any_element());
        }
        if let Some(chat) = chat_of(row) {
            let open = cx.listener(move |_, _: &ClickEvent, _, cx| cx.emit(TaskEvent::Chat(chat.clone())));
            return Some(pressed(el, &c).on_click(open).into_any_element());
        }
        let url = text(row, "source_url").to_owned();
        Some(if is_link(&url) {
            pressed(el, &c)
                .on_click(move |_, _, cx| cx.open_url(&url))
                .into_any_element()
        } else {
            el.into_any_element()
        })
    }

    fn facts(&self, row: &Row, notes: &str, cx: &mut Context<Self>) -> Div {
        let (c, now) = (Theme::of(cx).c, now_ms());
        let from = self.source_el(row, cx);
        let over = |el: AnyElement| div().border_t_1().border_color(c.border).child(el);
        let out = div().flex().flex_col();
        if closed(row) {
            return out.children(from.map(over));
        }
        let at = at_time(row.get("at"));
        let tone = match at {
            _ if late(row, now).is_some() => c.err,
            Some(_) => c.fg_strong,
            None => c.fg_muted,
        };
        let when = pressed(fact("When", when_words(at, now), tone, &c), &c)
            .on_click(cx.listener(|_, _, _, cx| cx.emit(TaskEvent::Move)));
        let first = first_due(row).map(|at| {
            pressed(fact("First due", date(at, now), c.fg_strong, &c), &c)
                .on_click(cx.listener(|t, _, _, cx| t.show_moves(true, cx)))
        });
        let takes = self.minutes(cx).map(|m| {
            pressed(fact("Takes", length_words(m), c.fg_strong, &c), &c)
                .on_click(cx.listener(|_, _, _, cx| cx.emit(TaskEvent::Length)))
        });
        let repeats = is_repeat(notes).then(|| {
            pressed(fact("Repeats", repeat_words(notes), c.fg_strong, &c), &c)
                .on_click(cx.listener(|_, _, _, cx| cx.emit(TaskEvent::Repeat)))
        });
        let all = [Some(when), first, takes, repeats].into_iter().flatten();
        out.children(all.map(IntoElement::into_any_element).chain(from).map(over))
    }

    fn task_body(&self, row: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let notes = self.texts.now(text(row, "text"));
        let who = asked_line(row, now_ms())
            .filter(|_| !closed(row))
            .map(|line| muted(line, &c));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(self.title_el(row, cx))
            .children(self.verdict(row, cx))
            .children(who)
            .child(self.note_el(row, cx))
            .children(self.answer_el(row, cx))
            .children(self.steps(&notes, cx))
            .child(self.facts(row, &notes, cx).pt(px(10.)))
    }

    // How the task came to the day it is on.
    fn moves_body(&self, row: &Row, cx: &Context<Self>) -> Option<(String, Div)> {
        let c = Theme::of(cx).c;
        let trail = trail(row, &task_title(row), now_ms())?;
        let rows = trail.rows.into_iter().map(|(day, what)| {
            div()
                .flex()
                .items_start()
                .py(tokens::SPACE_6)
                .child(div().flex_none().w(px(96.)).text_color(c.fg_muted).child(day))
                .child(div().flex_1().min_w_0().child(what))
        });
        let body = div()
            .flex()
            .flex_col()
            .child(kit::title(trail.heading.clone(), &c))
            .child(muted(trail.says, &c).py(tokens::SPACE_8))
            .children(rows);
        Some((trail.heading, body))
    }
}

impl Render for TaskPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let row = self.row(cx);
        let moves = row.as_ref().filter(|_| self.moved).and_then(|r| self.moves_body(r, cx));
        let (bar, body) = match (row, moves) {
            (Some(_), Some((here, body))) => (self.bar(here, Vec::new(), cx), body),
            (Some(row), None) => {
                self.moved = false;
                let end = self.buttons(&row, cx);
                (self.bar(task_title(&row), end, cx), self.task_body(&row, cx))
            }
            // A row that was just made is not in the copy yet.
            (None, _) => (self.bar(String::new(), Vec::new(), cx), div()),
        };
        let column = div()
            .w_full()
            .max_w(COLUMN)
            .mx_auto()
            .px(px(32.))
            .pt(tokens::SPACE_24)
            .pb(px(72.))
            .child(body);
        div()
            .id("task-page")
            .key_context(TASK)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::leave_field))
            .on_action(cx.listener(Self::edit_title))
            // A text field would type the Tab.
            .capture_action(cx.listener(|s, _: &IndentInline, window, cx| s.next_field(true, window, cx)))
            .capture_action(cx.listener(|s, _: &OutdentInline, window, cx| s.next_field(false, window, cx)))
            .on_action(cx.listener(|s, _: &NextField, window, cx| s.next_field(true, window, cx)))
            .on_action(cx.listener(|s, _: &PrevField, window, cx| s.next_field(false, window, cx)))
            .flex()
            .flex_col()
            .size_full()
            .child(bar)
            .child(
                div()
                    .id("task-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(&self.scroll)
                    .child(column),
            )
    }
}
