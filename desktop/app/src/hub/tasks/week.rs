// How the Tasks page draws the week: a column per day, its meetings over its tasks. A task is dragged to another day. The
// arrows move between the cards, and with alt they move the card.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::groups::day_label;
use super::parts::task_title;
use super::rules::{BoardColumn, late_days};
use super::view::{dragged, due_text};
use super::{TaskDrag, Tasks};
use crate::hub::menu;
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title};
use crate::hub::time::{at_time, clock};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// A narrower page scrolls sideways from Today.
const DAY_MIN: Pixels = px(150.);

// The time and the name run on over two lines, so that a long name still says what it is.
fn meeting_el(m: &Row, c: &Colors) -> Div {
    let time = clock(at_time(m.get("starts_at")).unwrap_or(0));
    let muted = HighlightStyle {
        color: Some(c.fg_muted),
        ..Default::default()
    };
    let text = StyledText::new(format!("{time} {}", meeting_title(m))).with_highlights([(0..time.len(), muted)]);
    div()
        .pl(tokens::SPACE_6)
        .border_l_2()
        .border_color(c.accent.opacity(0.6))
        .text_size(tokens::TEXT_SMALL)
        .child(div().line_clamp(2).text_ellipsis().child(text))
}

fn column_label(i: usize, day: i64, now: i64) -> String {
    if i == 0 { "Today".into() } else { day_label(day, now) }
}

impl Tasks {
    // The column of the card the keys act on, and its place there.
    fn card_at(&self, cx: &App) -> Option<(usize, usize)> {
        let k = self.cursor.as_ref()?;
        let week = self.days(cx);
        let place = |c: &BoardColumn| c.tasks.iter().position(|t| t == k);
        let mut columns = week.board.columns.iter().enumerate();
        columns.find_map(|(i, c)| Some((i, place(c)?)))
    }

    // Scrolls the week to that card, also when an open sheet takes or gives back room.
    pub(super) fn keep_card(&self) {
        if self.week_shown() {
            self.week.ask();
            self.list.ask_part();
        }
    }

    // The week opens at the picked day, else at the card the list was on.
    pub(super) fn week_opened(&mut self, cx: &App) {
        let at = self.card_at(cx).map(|(i, _)| self.days(cx).board.columns[i].day);
        let day = self.day_shown();
        if day.is_some() && at != day {
            self.cursor = None;
        }
        if day.or(at).is_some() {
            self.keep_card();
        }
    }

    // One card up or down in its day, or over to the next day that has tasks. The first key goes to the picked day.
    pub(super) fn week_step(&mut self, days: isize, cards: isize, cx: &mut Context<Self>) {
        if !self.week_shown() {
            return cx.propagate();
        }
        let week = self.days(cx);
        let columns = &week.board.columns;
        let next = if let Some((i, j)) = self.card_at(cx) {
            let mut to = i;
            loop {
                to = match to.checked_add_signed(days) {
                    Some(t) if t < columns.len() => t,
                    _ => return,
                };
                if !columns[to].tasks.is_empty() {
                    break;
                }
            }
            let last = columns[to].tasks.len() - 1;
            columns[to].tasks.get(j.saturating_add_signed(cards).min(last))
        } else {
            let picked = columns.iter().filter(|c| self.day == Some(c.day));
            picked.chain(columns).find_map(|c| c.tasks.first())
        };
        if let Some(k) = next {
            self.cursor = Some(k.clone());
            self.keep_card();
            cx.notify();
        }
    }

    // The card that takes the place of `k` in its day.
    pub(super) fn day_beside(&self, k: &String, cx: &App) -> Option<String> {
        let week = self.days(cx);
        let day = week.board.columns.iter().find(|c| c.tasks.contains(k))?;
        let i = day.tasks.iter().position(|t| t == k)?;
        let before = i.checked_sub(1).and_then(|j| day.tasks.get(j));
        day.tasks.get(i + 1).or(before).cloned()
    }

    // Moves the card's task a day, as a drag does.
    pub(super) fn week_move(&mut self, days: isize, cx: &mut Context<Self>) {
        if !self.week_shown() {
            return cx.propagate();
        }
        let Some(row) = self.cursor_row(cx) else { return };
        let to = self.card_at(cx).and_then(|(i, _)| i.checked_add_signed(days));
        let day = to.and_then(|i| Some((i, self.days(cx).board.columns.get(i)?.day)));
        if let Some((i, day)) = day {
            self.drop_on_day(&row, day, &column_label(i, day, now_ms()), cx);
            self.keep_card();
        }
    }

    pub(super) fn board_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let week = self.days(cx);
        let (b, items, meetings) = (&week.board, &week.items, &week.meetings);
        let at = self.card_at(cx);
        let columns = b.columns.iter().enumerate().map(|(i, col)| {
            let label = column_label(i, col.day, now);
            let ms = col
                .meetings
                .iter()
                .filter_map(|k| meetings.get(k))
                .map(|m| meeting_el(m, &c));
            let ts = col.tasks.iter().filter_map(|k| items.get(k)).map(|r| {
                let open = r.clone();
                let on = at.is_some() && self.cursor.as_deref() == Some(key(r).as_str());
                let late = at_time(r.get("at")).is_some_and(|a| late_days(a, now) > 0);
                let late = late.then(|| due_text(r, now, true)).flatten();
                let card = div()
                    .id(SharedString::from(format!("board-{}", key(r))))
                    .px(tokens::SPACE_8)
                    .py(tokens::SPACE_6)
                    .rounded(tokens::R_DIALOG)
                    .border_1()
                    .border_color(c.border)
                    .bg(c.surf_bg)
                    .text_size(tokens::TEXT_SMALL)
                    .cursor_pointer()
                    .when(!on, |d| d.hover(|d| d.bg(c.card_hover)))
                    .when(on, |d| {
                        self.list.mark(self.week.mark(kit::at(d, Some(&self.focus), &c)))
                    })
                    .child(div().line_clamp(4).text_ellipsis().child(task_title(r)))
                    .children(late.map(|l| div().text_size(tokens::TEXT_META).text_color(c.err).child(l)))
                    .on_click(cx.listener(move |t, _, window, cx| t.open(&open, window, cx)));
                menu::on_right_click(&key(r), dragged(card, r), self.menu(r, cx))
            });
            let picked = self.day == Some(col.day);
            let (day, name, over) = (col.day, label.clone(), c.accent);
            let card = kit::card(&c)
                .drag_over::<TaskDrag>(move |d, _, _, _| d.border_color(over))
                .on_drop(cx.listener(move |t, d: &TaskDrag, _, cx| t.drop_on_day(&d.0, day, &name, cx)))
                .when(picked, |d| d.border_color(c.accent))
                .gap(tokens::SPACE_6)
                .flex_1()
                .min_w(DAY_MIN)
                .flex_shrink_0()
                .min_h(px(160.))
                .p(tokens::SPACE_8)
                .child(
                    div()
                        .pb(tokens::SPACE_4)
                        .text_size(tokens::TEXT_SMALL)
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(if i == 0 { c.accent } else { c.fg_muted })
                        .child(label),
                )
                .children(ms)
                .children(ts);
            if picked && at.is_none() {
                self.week.mark(card)
            } else {
                card
            }
        });
        let rest = [("later", "Later", b.later), ("nodate", "No date", b.nodate)]
            .into_iter()
            .filter(|r| r.2 > 0)
            .map(|(id, label, n)| {
                kit::chip(id, format!("{label} · {n}"), false, &c).on_click(cx.listener(|t, _, _, cx| {
                    t.board = false;
                    cx.notify();
                }))
            });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(
                kit::sideways(div().id("task-week"), &self.week.scroll)
                    .flex()
                    .gap(tokens::SPACE_6)
                    .overflow_x_scroll()
                    .restrict_scroll_to_axis()
                    .children(columns),
            )
            .child(div().flex().gap(tokens::SPACE_8).children(rest))
    }
}
