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
use crate::hub::long::{card_row, in_column};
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
        .child(div().flex_1().min_w_0().text_color(c.fg_strong).child(label.into()))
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

#[derive(Clone, Copy)]
enum Item {
    Head,
    Label(usize),
    Row(usize, usize),
    NoneToday,
    NoMatch,
}

// Row `i` of the `n` rows in a card, 8 px under the card's label.
fn row_in_card(row: Stateful<Div>, i: usize, n: usize, c: &Colors) -> Div {
    let above = if i == 0 { tokens::SPACE_8 } else { px(0.) };
    in_column(
        card_row(row.into_any_element(), i == 0, i + 1 == n, Some(px(40.)), c),
        above,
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
                d.bg(c.list_focus_selected)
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
                d.bg(c.list_focus_selected)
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

    fn list_head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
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
            .child(self.chips_el(cx))
    }

    fn label_el(&self, label: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        header(label, &c).when(label.starts_with("Earlier"), |d| {
            d.child(
                Button::new("earlier-toggle")
                    .label(if self.earlier_open { "Hide" } else { "Show" })
                    .ghost()
                    .xsmall()
                    .on_click(cx.listener(|p, _, _, cx| {
                        p.earlier_open = !p.earlier_open;
                        cx.notify();
                    })),
            )
        })
    }

    fn list_el(&self, cx: &mut Context<Self>) -> List {
        let plain = self.query(cx).is_empty() && self.chips.is_empty();
        let sections = self.rows(cx);
        let mut items = vec![(Item::Head, "head".to_string(), Some(self.search.focus_handle(cx)))];
        let mut cursor = None;
        for (i, (label, rows)) in sections.iter().enumerate() {
            // The label without its count, which changes with the rows.
            let name = label.split(" (").next().unwrap_or(label);
            items.push((Item::Label(i), format!("label:{name}"), None));
            for (j, r) in rows.iter().enumerate() {
                let k = r.key();
                if self.cursor.as_ref() == Some(&k) {
                    cursor = Some(items.len());
                }
                items.push((Item::Row(i, j), k, None));
            }
            if rows.is_empty() && plain && label == "Today" {
                items.push((Item::NoneToday, "none-today".into(), None));
            }
        }
        if !plain && sections.is_empty() {
            items.push((Item::NoMatch, "no-match".into(), None));
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, cursor);
        self.list.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let gap = px(28.);
            let el = match items[i] {
                Item::Head => in_column(p.list_head(cx), px(36.)),
                Item::Label(i) => in_column(p.label_el(&sections[i].0, cx), gap),
                Item::Row(i, j) => {
                    let (label, rows) = &sections[i];
                    let today = label == "Today";
                    let row = match &rows[j] {
                        ListRow::One(m) => p.meeting_row(m, !plain || today, cx),
                        ListRow::Fold(k, rs) => p.fold_row(k, rs, today, cx),
                    };
                    row_in_card(row, j, rows.len(), &c)
                }
                Item::NoneToday => in_column(kit::empty("No meetings today", &c), tokens::SPACE_8),
                Item::NoMatch => {
                    let hint = if p.query(cx).is_empty() {
                        "Try fewer filters"
                    } else {
                        "Search covers titles, people, notes, summaries and decisions"
                    };
                    in_column(kit::empty(format!("No meetings match. {hint}"), &c), gap)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }))
    }
}

impl Render for Meetings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let body = match self.view.clone() {
            View::List => self.list_el(cx).into_any_element(),
            View::Meeting(k) => match self.find(&k, cx) {
                Some(m) => self.page_list(m, cx).into_any_element(),
                None => {
                    let gone = div()
                        .child(back_bar(self.back_label(), cx))
                        .child(muted("This meeting is gone", &c));
                    kit::page("meeting-gone", kit::column().child(gone)).into_any_element()
                }
            },
            View::Series { profile, title } => self.series_list(profile, title, cx).into_any_element(),
            View::Person(name) => self.person_list(name, cx).into_any_element(),
        };
        let note = self.note.clone().map(|n| {
            let close = kit::icon_button("meetings-note-close", "close", &c).on_click(cx.listener(|p, _, _, cx| {
                p.note = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        let paged = !matches!(self.view, View::List);
        let scroll = div()
            .id(if paged { "meeting-page" } else { "meeting-list" })
            .track_focus(&self.focus)
            .size_full()
            .on_action(cx.listener(Self::back_key))
            .when(paged, |d| d.key_context(super::PAGE_CONTEXT))
            .when(!paged, |d| {
                d.key_context(super::CONTEXT)
                    .on_action(cx.listener(Self::next_row))
                    .on_action(cx.listener(Self::prev_row))
                    .on_action(cx.listener(Self::open_row))
                    .on_action(cx.listener(Self::search_key))
            })
            .child(body);
        div()
            .id("meetings")
            .size_full()
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.back(window, cx)))
            .child(scroll)
            .children(note)
    }
}
