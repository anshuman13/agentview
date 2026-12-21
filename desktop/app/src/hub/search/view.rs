// How the hub Search page draws: the field, filter or scope chips, the start lists or the hit groups.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, Input};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{Hit, SCOPES, filter_chips_shown, hit_meta};
use super::{CONTEXT, HubSearch, Pick, ScopeGroup};
use crate::hub::meetings::list::{header, muted};
use crate::hub::tasks::search::{TASK_CHIPS, has_token, toggle_token};
use crate::hub::wiki::index::small;
use crate::theme::{Theme, tokens};
use crate::workspace::files::char_ranges;

impl HubSearch {
    fn row_el(&self, i: usize, p: Pick, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let (title, hits, meta, past) = match &p {
            Pick::Query(q) => (q.clone(), Vec::new(), String::new(), false),
            Pick::Hit(_, h) | Pick::Opened(_, h) => {
                let h: &Hit = h;
                (h.title.clone(), h.title_hits.clone(), hit_meta(h, true), h.done)
            }
        };
        let on = self.cursor == Some(i);
        div()
            .id(("hit", i))
            .flex()
            .flex_col()
            .min_h(tokens::H_NAV)
            .justify_center()
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_2)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .when(on, |d| d.bg(c.list_selected))
            .when(past, |d| d.opacity(0.6))
            .child(
                div()
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .text_color(c.fg_strong)
                    .child(StyledText::new(title.clone()).with_highlights(char_ranges(&title, &hits, c.accent))),
            )
            .when(!meta.is_empty(), |d| {
                d.child(
                    div()
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(meta),
                )
            })
            .on_click(cx.listener(move |s, _, window, cx| s.pick(p.clone(), window, cx)))
    }

    fn task_chips(&self, cx: &mut Context<Self>) -> Div {
        let q = self.query(cx);
        let chips = TASK_CHIPS.iter().enumerate().map(|(i, (token, label))| {
            let next = toggle_token(&q, token);
            let b = Button::new(("sr-chip", i)).label(*label).xsmall();
            if has_token(&q, token) { b.primary() } else { b.ghost() }
                .on_click(cx.listener(move |s, _, window, cx| s.set_query(next.clone(), window, cx)))
        });
        div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .children(chips)
    }

    fn scope_chips(&self, groups: &[ScopeGroup], cx: &mut Context<Self>) -> Div {
        let total = |k: &str| -> usize {
            groups
                .iter()
                .filter(|g| k == "all" || g.key == k)
                .map(|g| g.group.total)
                .sum()
        };
        let chips = SCOPES
            .iter()
            .filter(|(k, _)| *k == "all" || total(k) > 0)
            .map(|&(k, label)| {
                let b = Button::new(SharedString::from(format!("sr-scope-{k}")))
                    .label(format!("{label} {}", total(k)))
                    .xsmall();
                if self.scope == k { b.primary() } else { b.ghost() }
                    .on_click(cx.listener(move |s, _, _, cx| s.set_scope(k, cx)))
            });
        div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .children(chips)
    }

    fn start_el(&self, picks: Vec<Pick>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let mut els = vec![self.task_chips(cx).into_any_element()];
        let queries = picks.iter().filter(|p| matches!(p, Pick::Query(_))).count();
        let mut rows = picks
            .into_iter()
            .enumerate()
            .map(|(i, p)| self.row_el(i, p, cx))
            .collect::<Vec<_>>();
        let opened = rows.split_off(queries);
        for (label, list, queries) in [("Recent searches", rows, true), ("Recently opened", opened, false)] {
            if list.is_empty() {
                continue;
            }
            let clear = small(SharedString::from(format!("sr-clear-{label}")), "Clear")
                .on_click(cx.listener(move |s, _, _, cx| s.clear_recent(queries, cx)));
            els.push(header(label, &c).child(clear).into_any_element());
            els.extend(list.into_iter().map(IntoElement::into_any_element));
        }
        els
    }

    fn results_el(&self, groups: Vec<ScopeGroup>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let all: usize = groups.iter().map(|g| g.group.total).sum();
        let mut els = vec![self.scope_chips(&groups, cx).into_any_element()];
        if filter_chips_shown(self.scope) || all == 0 {
            els.push(self.task_chips(cx).into_any_element());
        }
        let mut i = 0;
        for g in groups
            .into_iter()
            .filter(|g| self.scope == "all" || g.key == self.scope)
        {
            if g.group.total == 0 {
                continue;
            }
            els.push(header(format!("{} {}", g.label, g.group.total), &c).into_any_element());
            let left = g.group.total - g.group.hits.len();
            for h in g.group.hits {
                els.push(self.row_el(i, Pick::Hit(g.key, h), cx).into_any_element());
                i += 1;
            }
            if left > 0 {
                let key = g.key;
                let (label, scoped) = if self.scope == "all" {
                    (format!("Show all {}", g.group.total), false)
                } else {
                    (format!("Show {} more", left.min(super::rules::SCOPE_PAGE)), true)
                };
                let more = small(SharedString::from(format!("sr-more-{key}")), label).on_click(cx.listener(
                    move |s, _, _, cx| {
                        if scoped {
                            s.more(cx);
                        } else {
                            s.set_scope(key, cx);
                        }
                    },
                ));
                els.push(div().px(tokens::SPACE_4).child(more).into_any_element());
            }
        }
        if all == 0 {
            els.push(muted("No matches", &c).into_any_element());
        }
        els
    }
}

impl Render for HubSearch {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let blank = self.query(cx).trim().is_empty();
        let els = if blank {
            let picks = self.picks(cx);
            self.start_el(picks, cx)
        } else {
            let groups = self.groups(cx);
            self.results_el(groups, cx)
        };
        div()
            .id("hub-search")
            .flex()
            .size_full()
            .justify_center()
            .on_action(cx.listener(|s, _: &Escape, window, cx| {
                if !s.query(cx).is_empty() {
                    s.set_query(String::new(), window, cx);
                }
            }))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .w_full()
                    .max_w(px(820.))
                    .h_full()
                    .pt(tokens::SPACE_16)
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(tokens::SPACE_8)
                            .px(tokens::SPACE_8)
                            .child(div().text_color(c.fg_strong).child("Search"))
                            .child(div().flex_1().child(Input::new(&self.field).small())),
                    )
                    .child(
                        div()
                            .id("hub-search-list")
                            .key_context(CONTEXT)
                            .track_focus(&self.focus)
                            .flex()
                            .flex_col()
                            .gap(tokens::SPACE_2)
                            .flex_1()
                            .min_h_0()
                            .overflow_y_scroll()
                            .on_action(cx.listener(Self::next_key))
                            .on_action(cx.listener(Self::prev_key))
                            .on_action(cx.listener(Self::open_key))
                            .on_action(cx.listener(Self::field_key))
                            .children(els),
                    ),
            )
    }
}
