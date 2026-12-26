// How the Tasks page draws the week: seven days beside each other, each with its first tasks. A task is dragged to another
// day. The arrows move between the cards, and with alt they move the card.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::pages::{Part, late, row_end};
use super::parts::task_title;
use super::view::dragged;
use super::{TaskDrag, Tasks};
use crate::hub::rows::key;
use crate::theme::menu;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

fn place(p: &Part, k: &str) -> Option<usize> {
    p.rows.iter().position(|r| key(r) == k)
}

impl Tasks {
    // The day of the card the keys act on, and its place there.
    fn card_at(&self, cx: &App) -> Option<(usize, usize)> {
        let k = self.cursor.as_ref()?;
        let page = self.shows(cx);
        let mut days = page.parts.iter().enumerate();
        days.find_map(|(i, p)| Some((i, place(p, k)?)))
    }

    // Scrolls the week to that card, also when an open sheet takes or gives back room.
    pub(super) fn keep_card(&self) {
        if self.columns_shown() {
            self.list.ask_part();
        }
    }

    // The week opens at the card the list was on.
    pub(super) fn week_opened(&mut self, cx: &App) {
        if self.card_at(cx).is_none() {
            self.cursor = None;
        } else {
            self.keep_card();
        }
    }

    // One card up or down in its day, or over to the next day that has tasks. The first key goes to the first card.
    pub(super) fn week_step(&mut self, days: isize, cards: isize, cx: &mut Context<Self>) {
        if !self.columns_shown() {
            return cx.propagate();
        }
        let page = self.shows(cx);
        let parts = &page.parts;
        let next = if let Some((i, j)) = self.card_at(cx) {
            let mut to = i;
            loop {
                to = match to.checked_add_signed(days) {
                    Some(t) if t < parts.len() => t,
                    _ => return,
                };
                if !parts[to].rows.is_empty() {
                    break;
                }
            }
            let last = parts[to].rows.len() - 1;
            parts[to].rows.get(j.saturating_add_signed(cards).min(last))
        } else {
            parts.iter().find_map(|p| p.rows.first())
        };
        if let Some(r) = next {
            self.cursor = Some(key(r));
            self.keep_card();
            cx.notify();
        }
    }

    // The card that takes the place of `k` in its day.
    pub(super) fn day_beside(&self, k: &str, cx: &App) -> Option<String> {
        let page = self.shows(cx);
        let (day, i) = page.parts.iter().find_map(|p| Some((p, place(p, k)?)))?;
        let before = i.checked_sub(1).and_then(|j| day.rows.get(j));
        day.rows.get(i + 1).or(before).map(key)
    }

    // Moves the card's task a day, as a drag does.
    pub(super) fn week_move(&mut self, days: isize, cx: &mut Context<Self>) {
        if !self.columns_shown() {
            return cx.propagate();
        }
        let Some(row) = self.cursor_row(cx) else { return };
        let page = self.shows(cx);
        let to = self.card_at(cx).and_then(|(i, _)| i.checked_add_signed(days));
        if let Some(p) = to.and_then(|i| page.parts.get(i))
            && let Some(day) = p.day
        {
            self.drop_on_day(&row, day, &p.label, cx);
            self.keep_card();
        }
    }

    pub(super) fn week_el(&self, days: &[Part], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let columns = days.iter().enumerate().map(|(i, p)| {
            let cards = p.rows.iter().map(|r| {
                let open = r.clone();
                let on = self.cursor.as_deref() == Some(key(r).as_str());
                let tone = if late(r, now).is_some() { c.err } else { c.fg_muted };
                let end = row_end(r, p.end, now);
                let card = div()
                    .id(SharedString::from(format!("board-{}", key(r))))
                    .px(tokens::SPACE_6)
                    .py(tokens::SPACE_4)
                    .rounded(tokens::R_DIALOG)
                    .border_1()
                    .border_color(c.border)
                    .text_size(tokens::TEXT_SMALL)
                    .cursor_pointer()
                    .when(!on, |d| d.hover(|d| d.bg(c.card_hover)))
                    .when(on, |d| self.list.mark(kit::at(d, Some(&self.focus), &c)))
                    .child(div().line_clamp(3).text_ellipsis().child(task_title(r)))
                    .children(end.map(|text| div().text_size(tokens::TEXT_META).text_color(tone).child(text)))
                    .on_click(cx.listener(move |t, _, window, cx| t.open(&open, window, cx)));
                menu::on_right_click(&key(r), dragged(card, r), self.menu(r, cx))
            });
            let all = p.leads.as_ref().map(|(label, lead)| {
                let (lead, strong) = (*lead, c.fg_strong);
                // A whole weekday would break in a narrow column.
                let label = if i == 0 {
                    label.clone()
                } else {
                    format!("All of {}", short(p))
                };
                div()
                    .id(("week-all", i))
                    .px(tokens::SPACE_6)
                    .py(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .cursor_pointer()
                    .hover(move |d| d.text_color(strong))
                    .child(label)
                    .on_click(cx.listener(move |t, _, window, cx| t.follow(lead, window, cx)))
            });
            // Seven names fit beside each other as "Thu".
            let name = if i == 0 { &p.label } else { &short(p) };
            let head = div()
                .pb(tokens::SPACE_4)
                .border_b_1()
                .border_color(c.border)
                .text_size(tokens::TEXT_SMALL)
                .font_weight(FontWeight::MEDIUM)
                .text_color(if i == 0 { c.fg_strong } else { c.fg_muted })
                .child(name.clone());
            let (day, label, over) = (p.day, p.label.clone(), c.card_hover);
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .min_h(px(160.))
                .gap(tokens::SPACE_6)
                .drag_over::<TaskDrag>(move |d, _, _, _| d.bg(over))
                .on_drop(cx.listener(move |t, d: &TaskDrag, _, cx| {
                    if let Some(day) = day {
                        t.drop_on_day(&d.0, day, &label, cx);
                    }
                }))
                .child(head)
                .children(cards)
                .children(all)
        });
        div().flex().gap(tokens::SPACE_8).children(columns)
    }
}

fn short(p: &Part) -> String {
    p.day
        .map_or_else(String::new, |day| crate::time::local(day).strftime("%a").to_string())
}
