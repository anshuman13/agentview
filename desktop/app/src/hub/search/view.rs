// How the hub Search page draws: the field with the scope tabs, then the recent searches or the hit groups.
use gpui_kit::component::input::Escape;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{SCOPES, hit_meta, names_profile};
use super::{CONTEXT, HubSearch, Pick, ScopeGroup};
use crate::hub::tasks::search::{TASK_CHIPS, has_token, toggle_token};
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, kit, tokens};
use crate::workspace::files::char_ranges;

impl HubSearch {
    // `named`: the row says which profile it is of.
    fn row_el(&self, i: usize, p: Pick, named: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let (title, hits, meta, past) = match &p {
            Pick::Query(q) => (q.clone(), Vec::new(), String::new(), false),
            Pick::Hit(_, h) => (h.title.clone(), h.title_hits.clone(), hit_meta(h, named), h.done),
        };
        let on = self.cursor == Some(i);
        kit::row(("hit", i), &c)
            .when(on, |d| self.reveal.mark(kit::at(d, Some(&self.focus), &c)))
            .when(past, |d| d.opacity(tokens::OFF))
            .child(kit::lines(
                StyledText::new(title.clone()).with_highlights(char_ranges(&title, &hits, c.accent)),
                Some(meta),
                &c,
            ))
            .on_click(cx.listener(move |s, _, window, cx| s.pick(p.clone(), window, cx)))
    }

    // What narrows the tasks, on their tab, and wherever such a filter is on.
    fn filter_el(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let q = self.query(cx);
        let on = TASK_CHIPS.iter().any(|(token, _)| has_token(&q, token));
        if !on && (self.scope != "tasks" || q.trim().is_empty()) {
            return None;
        }
        let me = cx.entity();
        let entries = TASK_CHIPS.iter().map(|&(token, label)| {
            let me = me.clone();
            Entry::toggle(label, has_token(&q, token), move |window, cx| {
                me.update(cx, |s, cx| {
                    let next = toggle_token(&s.query(cx), token);
                    s.set_query(next, window, cx);
                });
            })
        });
        Some(menu::filter("sr-filter", entries.collect()).into_any_element())
    }

    fn scope_chips(&self, groups: &[ScopeGroup], scope: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let total = |k: &str| -> usize {
            groups
                .iter()
                .filter(|g| k == "all" || g.key == k)
                .map(|g| if k == "all" { g.group.on_all() } else { g.group.total })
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

    fn start_el(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let picks = self.picks(cx).into_iter().enumerate();
        let rows: Vec<AnyElement> = picks
            .map(|(i, p)| self.row_el(i, p, false, cx).into_any_element())
            .collect();
        if rows.is_empty() {
            return Vec::new();
        }
        let clear =
            kit::action("sr-clear", "Clear", "close", &c).on_click(cx.listener(|s, _, _, cx| s.clear_recent(cx)));
        let head = kit::section("Recent searches", &c).child(clear);
        vec![kit::group(head, kit::list(rows, kit::ROW_PAD, &c)).into_any_element()]
    }

    fn results_el(&self, groups: Vec<ScopeGroup>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let all: usize = groups.iter().map(|g| g.group.total).sum();
        let scope = self.shown_scope(&groups);
        let named = names_profile(groups.iter().flat_map(|g| &g.group.hits));
        let mut els = Vec::new();
        let mut i = 0;
        for g in groups.into_iter().filter(|g| scope == "all" || g.key == scope) {
            let here = if scope == "all" {
                g.group.on_all()
            } else {
                g.group.total
            };
            if here == 0 {
                continue;
            }
            let head = kit::section(g.label, &c);
            let left = here - g.group.hits.len();
            let mut rows = Vec::new();
            for h in g.group.hits {
                rows.push(
                    self.row_el(i, Pick::Hit(g.key, Box::new(h)), named, cx)
                        .into_any_element(),
                );
                i += 1;
            }
            if left > 0 {
                let key = g.key;
                let (label, scoped) = if scope == "all" {
                    (format!("Show all {}", g.group.total), false)
                } else {
                    (format!("Show {} more", left.min(super::rules::SCOPE_PAGE)), true)
                };
                let more = kit::more_row(SharedString::from(format!("sr-more-{key}")), label, &c)
                    .pl(kit::ROW_PAD)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        if scoped {
                            s.more(cx);
                        } else {
                            s.set_scope(key, cx);
                        }
                    }));
                rows.push(more.into_any_element());
            }
            els.push(kit::group(head, kit::list(rows, kit::ROW_PAD, &c)).into_any_element());
        }
        if all == 0 && !self.hub.read(cx).unread() {
            els.push(kit::empty("No matches", &c).into_any_element());
        }
        els
    }
}

impl Render for HubSearch {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let blank = self.query(cx).trim().is_empty();
        let (tabs, els) = if blank {
            (None, self.start_el(cx))
        } else {
            let groups = self.groups(cx);
            let any = groups.iter().any(|g| g.group.total > 0);
            let tabs = any.then(|| self.scope_chips(&groups, self.shown_scope(&groups), cx));
            (tabs, self.results_el(groups, cx))
        };
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(kit::title_bar("Search", None, &c))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(kit::search(&self.field, &c))
                    .children(self.filter_el(cx)),
            )
            .children(tabs);
        let failed = self.heard.read(cx).failed.clone().filter(|_| !blank).map(|e| {
            let retry = kit::button("sr-retry", "Retry", &c).on_click(cx.listener(|s, _, _, cx| s.ask_again(cx)));
            kit::failed(format!("Could not search the transcripts: {e}"), Some(retry), &c)
        });
        let body = kit::body().gap(tokens::SPACE_16).children(failed).children(els);
        div()
            .id("hub-search")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .size_full()
            .on_action(cx.listener(|s, _: &Escape, window, cx| {
                if !s.query(cx).is_empty() {
                    s.set_query(String::new(), window, cx);
                }
            }))
            .on_action(cx.listener(Self::next_key))
            .on_action(cx.listener(Self::prev_key))
            .on_action(cx.listener(Self::open_key))
            .on_action(cx.listener(Self::field_key))
            .child(kit::held(
                head,
                kit::page("hub-search-list", body).track_scroll(&self.reveal.scroll),
            ))
    }
}
