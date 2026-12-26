// What All meetings, Decisions and the pages of a series are drawn from: the bar with the way back, a month's heading, a
// row with its day, and one with a line under it.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::find::{Month, short_day};
use super::rules::starts;
use super::{Meetings, View};
use crate::hub::long::{in_text, ruled_row};
use crate::hub::rows::{key, meeting_title};
use crate::hub::tasks::search::match_hits;
use crate::shell::history::Top;
use crate::theme::Colors;
use crate::theme::menu;
use crate::theme::press::on;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;
use crate::workspace::files::char_ranges;
use tilework_gpui::Breadcrumbs;

const DAY_W: Pixels = px(56.);

// The words of a search in a text, on the same ground as the drawing has.
pub(super) fn marked(s: &str, query: &str, c: &Colors) -> StyledText {
    let style = HighlightStyle {
        background_color: Some(c.accent_soft),
        ..Default::default()
    };
    let marks = char_ranges(s, &match_hits(s, query), c.accent);
    StyledText::new(s.to_string()).with_highlights(marks.into_iter().map(|(at, _)| (at, style)))
}

pub(super) fn section(label: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .min_h(tokens::H_CONTROL)
        .mb(tokens::SPACE_4)
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(label.into())
}

pub(super) fn under_title(said: impl Into<SharedString>, c: &Colors) -> Div {
    div().text_color(c.fg_muted).child(said.into())
}

// Over the rows of a month.
pub(super) fn month_head(label: &str, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .h(tokens::H_LIST)
        .px(tokens::SPACE_8)
        .border_t_1()
        .border_b_1()
        .border_color(c.border)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(label.to_string())
}

// Two lines with something at the end, and an icon before them when it says how the meeting stands.
pub(super) fn two_lines(
    id: impl Into<SharedString>,
    icon: Option<AnyElement>,
    title: impl IntoElement,
    under: Option<AnyElement>,
    c: &Colors,
) -> Stateful<Div> {
    let id = id.into();
    let name = id.to_string();
    let under = under.map(|u| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(u));
    div()
        .id(id)
        .debug_selector(|| name)
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .mx(-tokens::SPACE_8)
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_8)
        .border_b_1()
        .border_color(c.border)
        .children(icon)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(c.fg_strong)
                        .child(title),
                )
                .children(under),
        )
}

pub(super) fn day_at_end(m: &Row, c: &Colors) -> Div {
    let day = starts(m).map(|s| short_day(s, now_ms())).unwrap_or_default();
    div().flex_none().text_color(c.fg_muted).child(day)
}

// A row of a list by month. Its place in the list is its key.
#[derive(Clone, Copy)]
pub(super) enum Dated {
    Month(usize),
    Row(usize, usize),
    Fold,
}

// The rows of the months that are open, with their keys, then the fold.
pub(super) fn dated<T>(months: &[Month<T>], open: usize, id: impl Fn(&T) -> String) -> Vec<(Dated, String)> {
    let mut out = Vec::new();
    for (i, m) in months.iter().take(open).enumerate() {
        out.push((Dated::Month(i), format!("month:{}", m.label)));
        out.extend(m.rows.iter().enumerate().map(|(j, r)| (Dated::Row(i, j), id(r))));
    }
    if months.len() > open {
        out.push((Dated::Fold, "fold".into()));
    }
    out
}

impl Meetings {
    fn name_of(&self, view: &View, cx: &App) -> String {
        match view {
            View::List => "Meetings".into(),
            View::All => "All meetings".into(),
            View::Decisions => "Decisions".into(),
            View::AllDecisions => "All decisions".into(),
            View::Occurrences { .. } => "Its meetings".into(),
            View::Changed(_, said) => said.clone(),
            View::Said(k) | View::Meeting(k) => self.find(k, cx).as_ref().map(meeting_title).unwrap_or_default(),
            View::Series { profile, title } => self.series_name(profile, title, cx),
            View::Person(name) => name.clone(),
        }
    }

    // The pages over this one.
    fn above(&self) -> Vec<View> {
        match &self.view {
            View::Said(_) => vec![View::List, View::All],
            View::AllDecisions | View::Changed(..) => vec![View::List, View::Decisions],
            View::Occurrences { profile, title } => {
                let (profile, title) = (profile.clone(), title.clone());
                vec![View::List, View::Series { profile, title }]
            }
            _ => vec![View::List],
        }
    }

    // The bar over a page, with its button, then the page.
    pub(super) fn framed(&self, end: Option<AnyElement>, page: impl IntoElement, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let path = Breadcrumbs::new("meetings-path");
        let path = self.above().into_iter().fold(path, |path, to| {
            path.step(
                self.name_of(&to, cx),
                on(cx, move |p, window, cx| p.up_to(&to, window, cx)),
            )
        });
        let bar = kit::page_bar(&c)
            .child(path.here(self.name_of(&self.view, cx)))
            .children(end);
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(bar)
            .child(div().flex_1().min_h_0().child(page))
    }

    // Fields that stay over a list, with an edge once the list goes under them.
    pub(super) fn under_fields(&self, fields: impl IntoElement, list: impl IntoElement, c: &Colors) -> Div {
        let edge = if self.page.at() == Top::default() {
            transparent_black()
        } else {
            c.border_strong
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(in_text(fields, tokens::SPACE_32).flex_none().pb(tokens::SPACE_12))
            .child(div().flex_1().min_h_0().border_t_1().border_color(edge).child(list))
    }

    // A row that opens a meeting, with its day before it.
    pub(super) fn day_row(&self, m: &Row, said: String, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let (id, to) = (format!("held-{}", key(m)), m.clone());
        let day = starts(m).map(|s| short_day(s, now_ms())).unwrap_or_default();
        let row = kit::stop(ruled_row(id.clone(), said.clone(), &c), &c, cx)
            .child(div().flex_none().min_w(DAY_W).text_color(c.fg_muted).child(day))
            .child(kit::cut(said).flex_1().min_w_0().text_color(c.fg_strong))
            .on_click(cx.listener(move |p, _, window, cx| p.open_meeting(&to, window, cx)));
        menu::on_right_click(&id, row, self.meeting_menu(m, cx)).into_any_element()
    }

    // The muted line under a page's rows that goes on.
    pub(super) fn fold_line(
        &self,
        id: &'static str,
        label: impl Into<SharedString>,
        on: impl Fn(&mut Self, &mut Window, &mut Context<Self>) + 'static,
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        let strong = c.fg_strong;
        let line = div()
            .id(id)
            .debug_selector(|| id.into())
            .flex()
            .items_center()
            .gap(tokens::SPACE_6)
            .py(tokens::SPACE_8)
            .pr(tokens::SPACE_8)
            .rounded(tokens::R_ROW)
            .text_color(c.fg_muted)
            .cursor_pointer()
            .hover(move |d| d.text_color(strong))
            .child(kit::icon("chevron-right", tokens::ICON_SMALL, c.fg_muted))
            .child(label.into())
            .on_click(cx.listener(move |p, _, window, cx| on(p, window, cx)));
        div().flex().child(kit::stop(line, &c, cx))
    }
}
