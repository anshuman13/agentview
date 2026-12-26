// The question about a task that kept sliding, on top of Tasks, and the page where many of them are answered at once.
// What is asked and what an answer does is in old.rs; Home asks the same.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::old::{self, ALL_ANSWERED, Answer, Asks, DAYS};
use super::pages::{View, of_today};
use super::parts::task_title;
use super::{Tasks, actions::Shift};
use crate::hub::rows::key;
use crate::hub::undo::Change;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, rest, tokens};
use crate::time::now_ms;

const INTRO: &str = "These were due while you were away. Tick some and say what should happen.";

// What became of the last answer on the page.
#[derive(Default)]
pub(super) struct Told {
    // The answer that could not be saved, and for which tasks.
    failed: Option<(Answer, HashSet<String>)>,
    over: Option<String>,
    // Do today asks once more.
    again: bool,
}

impl Tasks {
    pub(super) fn is_old(&self) -> bool {
        matches!(self.view, View::Old(_))
    }

    // The tasks that wait for your answer, asked for on Home.
    pub fn show_old(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.show(View::Old(None), window, cx);
    }

    fn waiting(&self, cx: &App) -> Vec<Row> {
        old::waiting(self.hub.read(cx).rows("items"))
    }

    pub(super) fn answer(&mut self, answer: Answer, rows: &[Row], cx: &mut Context<Self>) {
        self.picked = None;
        self.told = Told::default();
        let changes = answer.deed(rows, now_ms()).changes;
        let saved = self.hub.update(cx, |h, cx| h.apply_each(changes, cx));
        cx.spawn(async move |this, cx| {
            let (done, failed) = saved.await;
            let _ = this.update(cx, |t, cx| t.answered(answer, done, &failed, cx));
        })
        .detach();
        cx.notify();
    }

    fn answered(&mut self, answer: Answer, done: Vec<Change>, failed: &[Change], cx: &mut Context<Self>) {
        let now = now_ms();
        self.sending = false;
        if !done.is_empty() {
            self.told.over = Some(answer.over(done.len(), now));
            self.note.say(answer.said(done.len(), now), done);
        }
        if !failed.is_empty() {
            if self.is_old() {
                let keys: HashSet<String> = failed.iter().map(|c| key(&c.row)).collect();
                // They stay ticked, unless others were ticked meanwhile.
                self.picked.get_or_insert_with(|| keys.clone());
                self.told.failed = Some((answer, keys));
            } else {
                let titles: Vec<String> = failed.iter().map(|c| task_title(&c.row)).collect();
                self.note.say(old::failed_words(&titles), Vec::new());
            }
        }
        cx.notify();
    }

    // Only those that could not be saved are ticked. Retry is their answer, so the bar of a selection is not there.
    pub(super) fn only_failed(&self) -> bool {
        let failed = self.told.failed.as_ref().map(|(_, keys)| keys);
        failed.is_some() && self.picked.as_ref() == failed
    }

    // Do today for more than ten asks once more.
    fn answer_picked(&mut self, answer: Answer, cx: &mut Context<Self>) {
        let rows = self.picked_rows(cx);
        if old::asks_again(answer, rows.len()) {
            self.told.again = true;
            cx.notify();
        } else if !rows.is_empty() {
            self.answer(answer, &rows, cx);
        }
    }

    fn tick_all(&mut self, cx: &mut Context<Self>) {
        let all: HashSet<String> = self.waiting(cx).iter().map(key).collect();
        self.picked = (self.picked.as_ref() != Some(&all)).then_some(all);
        cx.notify();
    }

    fn days(rows: &Rc<Vec<Row>>, cx: &Context<Self>) -> Vec<Entry> {
        let entry = |(label, shift): (&'static str, Shift)| {
            let (me, rows) = (cx.weak_entity(), rows.clone());
            Entry::new(label, "", move |_, cx| {
                let _ = me.update(cx, |t, cx| t.answer(Answer::Another(shift), &rows, cx));
            })
        };
        DAYS.into_iter().map(entry).collect()
    }

    pub(super) fn choose_day(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let rows = Rc::new(self.picked_rows(cx));
        if !rows.is_empty() {
            self.choose(Self::days(&rows, cx), 0, window, cx);
        }
    }

    // The card on top of Tasks.
    pub(super) fn asks_el(&self, asks: &Asks, cx: &mut Context<Self>) -> Div {
        let (c, now) = (Theme::of(cx).c, now_ms());
        let card = kit::card(&c).mt(tokens::SPACE_8).px(tokens::SPACE_16).py(px(14.));
        let (row, buttons) = match asks {
            Asks::Many { n, oldest } => {
                let (head, oldest) = old::many_words(*n, *oldest, now);
                let go = kit::button("tasks-through", old::THROUGH, &c)
                    .on_click(cx.listener(|t, _, window, cx| t.show(View::Old(None), window, cx)));
                let line = div().flex().items_center().gap(tokens::SPACE_12);
                return card.child(line.child(kit::lines(head, Some(oldest), &c)).child(go));
            }
            Asks::One(row) => (row, self.ask_buttons(row, &c, cx)),
        };
        card.child(
            div()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(task_title(row)),
        )
        .child(
            div()
                .pt(tokens::SPACE_2)
                .text_color(c.fg)
                .child(old::question(row, now)),
        )
        .child(
            div()
                .flex()
                .flex_wrap()
                .gap(tokens::SPACE_8)
                .pt(px(10.))
                .children(buttons),
        )
    }

    fn ask_buttons(&self, row: &Row, c: &Colors, cx: &mut Context<Self>) -> [AnyElement; 3] {
        // The next question comes up where the last one was answered.
        let rests = self.rest.of(&key(row), cx);
        let rows = Rc::new(vec![row.clone()]);
        let press = |id: &'static str, label: &'static str, answer: Answer| {
            let rows = rows.clone();
            rest::unless(rests, kit::button(id, label, c).debug_selector(|| id.into()), |b| {
                b.on_click(cx.listener(move |t, _, _, cx| t.answer(answer, &rows, cx)))
            })
            .into_any_element()
        };
        let day = if rests {
            kit::button("tasks-ask-day", "Another day", c)
                .opacity(0.4)
                .into_any_element()
        } else {
            menu::choices("tasks-ask-day", "Another day", Self::days(&rows, cx), c).into_any_element()
        };
        [
            press("tasks-ask-drop", "Drop it", Answer::Drop),
            day,
            press("tasks-ask-today", "Do it today", Answer::Today),
        ]
    }

    fn tick_button(&self, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let n = self.waiting(cx).len();
        let all = self.picked.as_ref().is_some_and(|p| p.len() == n);
        let label = if all { "Take off all ticks" } else { "Tick all" };
        kit::button("tasks-tick-all", label, &c)
            .debug_selector(|| "tasks-tick-all".into())
            .on_click(cx.listener(|t, _, _, cx| t.tick_all(cx)))
    }

    // A month of them has Tick all in the bar.
    pub(super) fn tick_in_bar(&self, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        (matches!(self.view, View::Old(Some(_))) && !self.waiting(cx).is_empty()).then(|| self.tick_button(cx))
    }

    // What stands over the rows: what this is, what could not be saved, or that all is answered.
    pub(super) fn old_head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let waiting = self.waiting(cx);
        if waiting.is_empty() {
            let over = self.told.over.clone().unwrap_or_else(|| ALL_ANSWERED.into());
            let go = kit::button("tasks-old-today", "Go to today", &c)
                .on_click(cx.listener(|t, _, window, cx| t.show(View::First, window, cx)));
            return div().child(over).child(div().flex().pt(tokens::SPACE_12).child(go));
        }
        if let Some((answer, keys)) = &self.told.failed {
            let left: Vec<Row> = waiting.into_iter().filter(|r| keys.contains(&key(r))).collect();
            if !left.is_empty() {
                let titles: Vec<String> = left.iter().map(task_title).collect();
                let (answer, words) = (*answer, old::failed_words(&titles));
                let retry = kit::button("tasks-old-retry", "Retry", &c)
                    .on_click(cx.listener(move |t, _, _, cx| t.answer(answer, &left, cx)));
                let words = div().flex_1().min_w(px(200.)).text_color(c.fg).child(words);
                return div().pb(px(18.)).child(kit::notice(&c).child(words).child(retry));
            }
        }
        if self.view != View::Old(None) {
            return div();
        }
        div()
            .child(div().text_color(c.fg_muted).child(INTRO))
            .child(div().flex().py(tokens::SPACE_8).child(self.tick_button(cx)))
    }

    // The answers in the bar of a selection.
    pub(super) fn answers_el(&self, on: bool, cx: &mut Context<Self>) -> [Button; 3] {
        let button = |id: &'static str, label: &'static str| Button::new(id).label(label).small().disabled(!on);
        [
            button("bulk-day", "Another day").on_click(cx.listener(|t, _, window, cx| t.choose_day(window, cx))),
            button("bulk-drop", "Drop").on_click(cx.listener(|t, _, _, cx| t.answer_picked(Answer::Drop, cx))),
            button("bulk-today", "Do today")
                .primary()
                .on_click(cx.listener(|t, _, _, cx| t.answer_picked(Answer::Today, cx))),
        ]
    }

    pub(super) fn again_el(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let n = Some(self.picked_rows(cx).len()).filter(|n| self.told.again && *n > 0)?;
        let today = of_today(self.hub.read(cx).rows("items"), now_ms());
        let ask = kit::dialog(
            "tasks-again",
            format!("Put {n} tasks on today?"),
            old::again_words(today),
            format!("Put {n} on today"),
            cx.listener(|t, _, _, cx| {
                let rows = t.picked_rows(cx);
                t.answer(Answer::Today, &rows, cx);
            }),
            cx.listener(|t, _, _, cx| {
                t.told.again = false;
                cx.notify();
            }),
        );
        Some(ask.into_any_element())
    }
}
