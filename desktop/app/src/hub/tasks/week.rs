// How the Tasks page draws the week: a column per day, its meetings over its tasks. A task is dragged to another day.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::groups::day_label;
use super::parts::task_title;
use super::rules::late_days;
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

impl Tasks {
    pub(super) fn board_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let week = self.days(cx);
        let (b, items, meetings) = (&week.board, &week.items, &week.meetings);
        let columns = b.columns.iter().enumerate().map(|(i, col)| {
            let label = if i == 0 {
                "Today".to_string()
            } else {
                day_label(col.day, now)
            };
            let ms = col
                .meetings
                .iter()
                .filter_map(|k| meetings.get(k))
                .map(|m| meeting_el(m, &c));
            let ts = col.tasks.iter().filter_map(|k| items.get(k)).map(|r| {
                let open = r.clone();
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
                    .hover(|d| d.bg(c.card_hover))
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
            if picked { self.week.mark(card) } else { card }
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
