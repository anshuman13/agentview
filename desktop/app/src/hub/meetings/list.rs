// How the Meetings page draws: the list with its search field and chips, and the shared header, row and section
// pieces the meeting, series and person views use.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::rules::{MEETING_CHIPS, fold_label, has_recording, is_live_now, meeting_meta, starts};
use super::{ListRow, Meetings, View};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::search::{match_hits, parse_query};
use crate::hub::time::clock;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};
use crate::workspace::files::char_ranges;

pub fn header(label: impl Into<String>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_HEADER)
        .px(tokens::SPACE_8)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .child(div().flex_1().child(label.into().to_uppercase()))
}

pub fn line(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    meta: Option<String>,
    c: &Colors,
) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(tokens::H_NAV)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_color(c.fg_strong)
                .child(label.into()),
        )
        .children(meta.filter(|m| !m.is_empty()).map(|m| {
            div()
                .flex_none()
                .max_w(px(260.))
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(m)
        }))
}

pub fn muted(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(s.into())
}

pub fn back_bar(label: &str, cx: &mut Context<Meetings>) -> Div {
    div()
        .flex()
        .items_center()
        .px(tokens::SPACE_4)
        .pb(tokens::SPACE_8)
        .child(
            Button::new("meetings-back")
                .label(format!("← {label}"))
                .ghost()
                .xsmall()
                .on_click(cx.listener(|p, _, window, cx| p.back(window, cx))),
        )
}

impl Meetings {
    // A meeting row: the kept dot, the title with search hits, the time and a Live badge.
    pub fn meeting_row(&self, m: &Row, no_day: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let k = key(m);
        let title = meeting_title(m);
        let words = parse_query(&self.query(cx)).words.join(" ");
        let hits = if words.is_empty() {
            Vec::new()
        } else {
            match_hits(&title, &words)
        };
        let past = starts(m).is_some_and(|s| super::rules::ends(m).unwrap_or(s) <= now);
        let open = m.clone();
        div()
            .id(SharedString::from(format!("meeting-{k}")))
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(tokens::H_NAV)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .when(self.cursor.as_deref() == Some(k.as_str()), |d| {
                d.bg(c.list_focus_selected)
            })
            .hover(|d| d.bg(c.list_hover))
            .child(
                div()
                    .flex_none()
                    .size(px(6.))
                    .rounded_full()
                    .when(has_recording(m) || !text(m, "notes").trim().is_empty(), |d| {
                        d.bg(c.accent)
                    }),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .text_color(if past { c.fg } else { c.fg_strong })
                    .child(StyledText::new(title.clone()).with_highlights(char_ranges(&title, &hits, c.accent))),
            )
            .child(
                div()
                    .flex_none()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(meeting_meta(m, now, no_day)),
            )
            .when(is_live_now(m, now), |d| {
                d.child(
                    div()
                        .flex_none()
                        .px(tokens::SPACE_6)
                        .rounded(tokens::R_CONTROL)
                        .border_1()
                        .border_color(c.accent)
                        .text_size(tokens::TEXT_META)
                        .text_color(c.accent)
                        .child("Live"),
                )
            })
            .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&open, window, cx)))
    }

    fn fold_row(&self, k: &str, rows: &[Row], no_day: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let at = starts(&rows[0]).unwrap_or(0);
        let when = if no_day {
            clock(at)
        } else {
            format!("{}, {}", super::rules::day_label(at), clock(at))
        };
        let open = self.folds.contains(k);
        let fold_key = k.to_string();
        let cursor = format!("fold:{k}");
        line(
            SharedString::from(cursor.clone()),
            format!("{} {}", if open { "▾" } else { "▸" }, fold_label(rows.len())),
            Some(when),
            &c,
        )
        .cursor_pointer()
        .when(self.cursor.as_deref() == Some(cursor.as_str()), |d| {
            d.bg(c.list_focus_selected)
        })
        .hover(|d| d.bg(c.list_hover))
        .on_click(cx.listener(move |p, _, _, cx| p.toggle_fold(fold_key.clone(), cx)))
    }

    fn chips_el(&self, cx: &mut Context<Self>) -> Div {
        let chips = MEETING_CHIPS.iter().map(|chip| {
            let on = self.chips.contains(chip);
            let b = Button::new(SharedString::from(format!("chip-{chip}")))
                .label(*chip)
                .xsmall()
                .on_click(cx.listener(move |p, _, _, cx| p.toggle_chip(chip, cx)));
            if on { b.primary() } else { b.ghost() }
        });
        div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_8)
            .children(chips)
    }

    pub fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let plain = self.query(cx).is_empty() && self.chips.is_empty();
        let sections = self.rows(cx);
        let mut els: Vec<AnyElement> = Vec::new();
        for (label, rows) in &sections {
            let today = label == "Today";
            let earlier = label.starts_with("Earlier");
            let mut head = header(label.clone(), &c);
            if earlier {
                head = head.child(
                    Button::new("earlier-toggle")
                        .label(if self.earlier_open { "Hide" } else { "Show" })
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|p, _, _, cx| {
                            p.earlier_open = !p.earlier_open;
                            cx.notify();
                        })),
                );
            }
            els.push(head.into_any_element());
            if today && plain && rows.is_empty() {
                els.push(muted("No meetings today", &c).into_any_element());
            }
            for r in rows {
                let el = match r {
                    ListRow::One(m) => self.meeting_row(m, !plain || today, cx),
                    ListRow::Fold(k, rs) => self.fold_row(k, rs, today, cx),
                };
                els.push(el.into_any_element());
            }
        }
        if !plain && sections.is_empty() {
            let hint = if self.query(cx).is_empty() {
                "Try fewer filters"
            } else {
                "Search covers titles, people, notes, summaries and decisions"
            };
            els.push(muted(format!("No meetings match. {hint}"), &c).into_any_element());
        }
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .child(div().text_color(c.fg_strong).child("Meetings"))
                    .child(div().flex_1().child(Input::new(&self.search).small())),
            )
            .child(self.chips_el(cx))
            .child(
                div()
                    .id("meeting-list")
                    .key_context(super::CONTEXT)
                    .track_focus(&self.focus)
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .on_action(cx.listener(Self::next_row))
                    .on_action(cx.listener(Self::prev_row))
                    .on_action(cx.listener(Self::open_row))
                    .on_action(cx.listener(Self::search_key))
                    .on_action(cx.listener(Self::back_key))
                    .children(els),
            )
    }
}

impl Render for Meetings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let status = (!hub.ready || !hub.message.is_empty()).then(|| hub.message.clone());
        let body = match self.view.clone() {
            View::List => self.list_el(cx),
            View::Meeting(k) => match self.find(&k, cx) {
                Some(m) => self.page_el(&m, cx),
                None => div()
                    .child(back_bar("Meetings", cx))
                    .child(muted("This meeting is gone", &c)),
            },
            View::Series { profile, title } => self.series_el(&profile, &title, cx),
            View::Person(name) => self.person_el(&name, cx),
        };
        let paged = !matches!(self.view, View::List);
        div()
            .id("meetings")
            .flex()
            .size_full()
            .justify_center()
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.back(window, cx)))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .w_full()
                    .max_w(px(820.))
                    .h_full()
                    .pt(tokens::SPACE_16)
                    .children(status.filter(|s| !s.is_empty()).map(|s| muted(s, &c)))
                    .children(self.note.clone().map(|n| {
                        muted(n, &c).id("meetings-note").on_click(cx.listener(|p, _, _, cx| {
                            p.note = None;
                            cx.notify();
                        }))
                    }))
                    .child(if paged {
                        div()
                            .id("meeting-page")
                            .key_context(super::PAGE_CONTEXT)
                            .track_focus(&self.focus)
                            .on_action(cx.listener(Self::back_key))
                            .flex_1()
                            .min_h_0()
                            .overflow_y_scroll()
                            .child(body)
                            .into_any_element()
                    } else {
                        div().flex_1().min_h_0().child(body).into_any_element()
                    }),
            )
    }
}
