// How the hub Search page draws: the field, filter or scope chips, the start lists or the hit groups.
use gpui_kit::component::input::{Escape, Input};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{Hit, Kind, SCOPES, filter_chips_shown, hit_meta};
use super::{CONTEXT, HubSearch, Pick, ScopeGroup};
use crate::hub::tasks::search::{TASK_CHIPS, has_token, toggle_token};
use crate::theme::{Theme, kit, tokens};
use crate::workspace::files::char_ranges;

fn scope_icon(key: &str) -> &'static str {
    match key {
        "tasks" | "task" => "checklist",
        "meetings" | "meeting" => "calendar",
        "transcripts" => "mic",
        "wiki" => "book",
        "jobs" | "job" => "history",
        _ => "search",
    }
}

impl HubSearch {
    fn row_el(&self, i: usize, p: Pick, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let (title, hits, meta, past, icon) = match &p {
            Pick::Query(q) => (q.clone(), Vec::new(), String::new(), false, "history"),
            Pick::Hit(key, h) => (
                h.title.clone(),
                h.title_hits.clone(),
                hit_meta(h, true),
                h.done,
                scope_icon(key),
            ),
            Pick::Opened(kind, h) => {
                let h: &Hit = h;
                let key = match kind {
                    Kind::Task => "task",
                    Kind::Meeting => "meeting",
                    Kind::Wiki => "wiki",
                    Kind::Job => "job",
                };
                (
                    h.title.clone(),
                    h.title_hits.clone(),
                    hit_meta(h, true),
                    h.done,
                    scope_icon(key),
                )
            }
        };
        let on = self.cursor == Some(i);
        kit::row(("hit", i), &c)
            .when(on, |d| self.reveal.mark(d.bg(c.list_selected)))
            .when(past, |d| d.opacity(0.6))
            .child(
                div()
                    .flex()
                    .justify_center()
                    .w(px(18.))
                    .child(kit::icon(icon, px(15.), c.fg_muted)),
            )
            .child(kit::lines(
                StyledText::new(title.clone()).with_highlights(char_ranges(&title, &hits, c.accent)),
                Some(meta),
                &c,
            ))
            .on_click(cx.listener(move |s, _, window, cx| s.pick(p.clone(), window, cx)))
    }

    fn task_chips(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let q = self.query(cx);
        let chips = TASK_CHIPS.iter().enumerate().map(|(i, (token, label))| {
            let next = toggle_token(&q, token);
            kit::chip(("sr-chip", i), *label, has_token(&q, token), &c)
                .on_click(cx.listener(move |s, _, window, cx| s.set_query(next.clone(), window, cx)))
        });
        div().flex().flex_wrap().gap(tokens::SPACE_6).children(chips)
    }

    fn scope_chips(&self, groups: &[ScopeGroup], scope: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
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
                kit::seg_item(
                    SharedString::from(format!("sr-scope-{k}")),
                    format!("{label} {}", total(k)),
                    scope == k,
                    &c,
                )
                .on_click(cx.listener(move |s, _, _, cx| s.set_scope(k, cx)))
            });
        div().flex().child(kit::segmented(chips, &c).flex_initial().flex_wrap())
    }

    fn start_el(&self, picks: Vec<Pick>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let mut els = vec![self.task_chips(cx).into_any_element()];
        let queries = picks.iter().filter(|p| matches!(p, Pick::Query(_))).count();
        let mut rows = picks
            .into_iter()
            .enumerate()
            .map(|(i, p)| self.row_el(i, p, cx).into_any_element())
            .collect::<Vec<_>>();
        let opened = rows.split_off(queries);
        for (label, list, queries) in [("Recent searches", rows, true), ("Recently opened", opened, false)] {
            if list.is_empty() {
                continue;
            }
            let clear = kit::action(SharedString::from(format!("sr-clear-{label}")), "Clear", "close", &c)
                .on_click(cx.listener(move |s, _, _, cx| s.clear_recent(queries, cx)));
            els.push(
                kit::group(
                    kit::section(label, &c).child(clear),
                    kit::list(list, kit::LEAD_INSET, &c),
                )
                .into_any_element(),
            );
        }
        els
    }

    fn results_el(&self, groups: Vec<ScopeGroup>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let all: usize = groups.iter().map(|g| g.group.total).sum();
        let scope = self.shown_scope(&groups);
        let mut els = vec![self.scope_chips(&groups, scope, cx).into_any_element()];
        if filter_chips_shown(scope) || all == 0 {
            els.push(self.task_chips(cx).into_any_element());
        }
        let mut i = 0;
        for g in groups.into_iter().filter(|g| scope == "all" || g.key == scope) {
            if g.group.total == 0 {
                continue;
            }
            let head = kit::section(g.label, &c).child(kit::meta(g.group.total.to_string(), c.fg_muted));
            let left = g.group.total - g.group.hits.len();
            let mut rows = Vec::new();
            for h in g.group.hits {
                rows.push(self.row_el(i, Pick::Hit(g.key, h), cx).into_any_element());
                i += 1;
            }
            if left > 0 {
                let key = g.key;
                let (label, scoped) = if scope == "all" {
                    (format!("Show all {}", g.group.total), false)
                } else {
                    (format!("Show {} more", left.min(super::rules::SCOPE_PAGE)), true)
                };
                let more = kit::more_row(SharedString::from(format!("sr-more-{key}")), label, &c).on_click(
                    cx.listener(move |s, _, _, cx| {
                        if scoped {
                            s.more(cx);
                        } else {
                            s.set_scope(key, cx);
                        }
                    }),
                );
                rows.push(more.into_any_element());
            }
            els.push(kit::group(head, kit::list(rows, kit::LEAD_INSET, &c)).into_any_element());
        }
        if all == 0 {
            els.push(kit::empty("No matches", &c).into_any_element());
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
                    .id("hub-search-list")
                    .key_context(CONTEXT)
                    .track_focus(&self.focus)
                    .size_full()
                    .overflow_y_scroll()
                    .track_scroll(&self.reveal.scroll)
                    .on_action(cx.listener(Self::next_key))
                    .on_action(cx.listener(Self::prev_key))
                    .on_action(cx.listener(Self::open_key))
                    .on_action(cx.listener(Self::field_key))
                    .child(
                        kit::column()
                            .gap(px(20.))
                            .child(kit::title_bar(
                                "Search",
                                Some("Tasks, meetings, transcripts, Library and routines".into()),
                                &c,
                            ))
                            .child(
                                kit::field(&c)
                                    .h(px(44.))
                                    .rounded(tokens::R_CARD)
                                    .child(kit::icon("search", px(16.), c.fg_muted))
                                    .child(div().flex_1().child(Input::new(&self.field).appearance(false))),
                            )
                            .children(self.heard.read(cx).failed.clone().filter(|_| !blank).map(|e| {
                                let retry = kit::button("sr-retry", "Retry", &c)
                                    .on_click(cx.listener(|s, _, _, cx| s.ask_again(cx)));
                                kit::failed(format!("Transcripts were not searched: {e}"), Some(retry), &c)
                            }))
                            .children(els),
                    ),
            )
    }
}
