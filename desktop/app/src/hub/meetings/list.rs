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
use crate::theme::{Theme, kit, tokens};
use crate::workspace::files::char_ranges;

pub fn header(label: impl Into<String>, c: &Colors) -> Div {
    kit::section(label.into(), c)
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
        .gap(tokens::SPACE_12)
        .min_h(px(36.))
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .rounded(tokens::R_DIALOG)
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
        .children(meta.filter(|m| !m.is_empty()).map(|m| kit::meta(m, c.fg_muted)))
}

pub fn muted(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(s.into())
}

pub fn back_bar(label: &'static str, cx: &mut Context<Meetings>) -> Div {
    let c = Theme::of(cx).c;
    div().flex().child(
        kit::action("meetings-back", label, "arrow-left", &c)
            .ml(-tokens::SPACE_8)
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
        let kept = has_recording(m) || !text(m, "notes").trim().is_empty();
        kit::row(SharedString::from(format!("meeting-{k}")), &c)
            .when(self.cursor.as_deref() == Some(k.as_str()), |d| {
                self.reveal.mark(d.bg(c.list_focus_selected))
            })
            .child(
                div().flex().flex_none().w(px(14.)).justify_center().child(
                    div()
                        .flex_none()
                        .w(px(3.))
                        .h(px(22.))
                        .rounded_full()
                        .bg(if is_live_now(m, now) {
                            c.ok
                        } else if past {
                            c.border_strong
                        } else {
                            c.accent
                        }),
                ),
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
            .when(kept, |d| d.child(kit::icon("edit", px(13.), c.fg_muted)))
            .child(kit::meta(meeting_meta(m, now, no_day), c.fg_muted))
            .when(is_live_now(m, now), |d| d.child(kit::pill("Live", c.ok)))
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
        kit::row(SharedString::from(cursor.clone()), &c)
            .child(kit::icon(
                if open { "chevron-down" } else { "chevron-right" },
                px(14.),
                c.fg_muted,
            ))
            .child(div().flex_1().text_color(c.fg).child(fold_label(rows.len())))
            .child(kit::meta(when, c.fg_muted))
            .when(self.cursor.as_deref() == Some(cursor.as_str()), |d| {
                self.reveal.mark(d.bg(c.list_focus_selected))
            })
            .on_click(cx.listener(move |p, _, _, cx| p.toggle_fold(fold_key.clone(), cx)))
    }

    fn chips_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let chips = MEETING_CHIPS.iter().map(|chip| {
            let on = self.chips.contains(chip);
            kit::chip(SharedString::from(format!("chip-{chip}")), *chip, on, &c)
                .on_click(cx.listener(move |p, _, _, cx| p.toggle_chip(chip, cx)))
        });
        div().flex().flex_wrap().gap(tokens::SPACE_6).children(chips)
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
            let items: Vec<AnyElement> = rows
                .iter()
                .map(|r| match r {
                    ListRow::One(m) => self.meeting_row(m, !plain || today, cx).into_any_element(),
                    ListRow::Fold(k, rs) => self.fold_row(k, rs, today, cx).into_any_element(),
                })
                .collect();
            let body = if items.is_empty() {
                (today && plain).then(|| kit::empty("No meetings today", &c))
            } else {
                Some(kit::list(items, px(40.), &c))
            };
            els.push(
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_8)
                    .child(head)
                    .children(body)
                    .into_any_element(),
            );
        }
        if !plain && sections.is_empty() {
            let hint = if self.query(cx).is_empty() {
                "Try fewer filters"
            } else {
                "Search covers titles, people, notes, summaries and decisions"
            };
            els.push(kit::empty(format!("No meetings match. {hint}"), &c).into_any_element());
        }
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_12)
                    .child(kit::title_bar("Meetings", None, &c))
                    .child(
                        kit::field(&c)
                            .child(kit::icon("search", px(14.), c.fg_muted))
                            .child(div().flex_1().child(Input::new(&self.search).appearance(false))),
                    )
                    .child(self.chips_el(cx)),
            )
            .children(els)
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
                    .child(back_bar(self.back_label(), cx))
                    .child(muted("This meeting is gone", &c)),
            },
            View::Series { profile, title } => self.series_el(&profile, &title, cx),
            View::Person(name) => self.person_el(&name, cx),
        };
        let paged = !matches!(self.view, View::List);
        let column = kit::column()
            .gap(tokens::SPACE_12)
            .children(status.filter(|s| !s.is_empty()).map(|s| muted(s, &c)))
            .children(self.note.clone().map(|n| {
                muted(n, &c).id("meetings-note").on_click(cx.listener(|p, _, _, cx| {
                    p.note = None;
                    cx.notify();
                }))
            }))
            .child(body);
        let scroll = div()
            .id(if paged { "meeting-page" } else { "meeting-list" })
            .track_focus(&self.focus)
            .size_full()
            .overflow_y_scroll()
            .on_action(cx.listener(Self::back_key))
            .when(paged, |d| {
                d.key_context(super::PAGE_CONTEXT).track_scroll(&self.page_scroll)
            })
            .when(!paged, |d| {
                d.key_context(super::CONTEXT)
                    .track_scroll(&self.reveal.scroll)
                    .on_action(cx.listener(Self::next_row))
                    .on_action(cx.listener(Self::prev_row))
                    .on_action(cx.listener(Self::open_row))
                    .on_action(cx.listener(Self::search_key))
            })
            .child(column);
        div()
            .id("meetings")
            .size_full()
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.back(window, cx)))
            .child(scroll)
    }
}
