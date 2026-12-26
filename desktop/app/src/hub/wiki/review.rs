// How Review draws: the proposals by page, one of them with the focus of the keys, and the bar at the foot that
// decides on it, or on the picked ones (with a reason).
use std::rc::Rc;

use gpui_kit::component::Disableable;
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::acts::entries;
use super::desk::{alike, struck};
use super::index::small;
use super::rules::{self, REJECT_REASONS};
use super::{Approve, GAP, Reject, Skip, View, Wiki};
use crate::format::plural;
use crate::hub::long::{card_row, in_column};
use crate::hub::rows::key;
use crate::theme::menu;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

#[derive(Clone, Copy)]
enum Item {
    Empty,
    Section(usize),
    Claim(usize, usize),
}

// How a claim's row stands in its card.
struct Place {
    // Its page, when no heading above the card says it.
    page: Option<String>,
    focused: bool,
    // There are more, so it can be picked.
    many: bool,
}

// The bar at the foot of the page.
fn foot(c: &Colors) -> Div {
    div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap(tokens::SPACE_8)
        .mb(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .px(tokens::SPACE_12)
        .rounded(tokens::R_CARD)
        .border_1()
        .border_color(c.border_card)
        .bg(c.surf_bg)
        .shadow_md()
}

// The key of a button, after its label.
fn hint(k: &'static str, color: Hsla) -> Div {
    div().text_size(tokens::TEXT_META).text_color(color).child(k)
}

impl Wiki {
    fn toggle_pick(&mut self, k: String, cx: &mut Context<Self>) {
        if !self.picked.remove(&k) {
            self.picked.insert(k);
        }
        cx.notify();
    }

    fn chosen(&self, cx: &App) -> Vec<Row> {
        rules::page_proposals(self.rows("facts", cx))
            .into_iter()
            .filter(|f| self.picked.contains(&key(f)))
            .cloned()
            .collect()
    }

    fn review_list(&self, cx: &App) -> Rc<rules::ReviewList> {
        self.review.get((self.hub.read(cx).rev, self.filter.clone()), || {
            rules::review_list(self.rows("pages", cx), self.rows("facts", cx), &self.filter)
        })
    }

    // The keys of the shown claims, from the top.
    pub fn review_order(&self, cx: &App) -> Vec<String> {
        let list = self.review_list(cx);
        list.sections.iter().flat_map(|s| s.claims.iter().map(key)).collect()
    }

    // The claim the keys act on: the first one until another is chosen, or when that one is gone.
    pub fn review_focus(&self, order: &[String]) -> Option<String> {
        let at = self.review_at.as_ref().filter(|k| order.contains(k));
        at.or(order.first()).cloned()
    }

    // The focus goes on to the claim after those that are decided now.
    fn move_past(&mut self, gone: &[Row], cx: &App) {
        if self.view != View::Review {
            return;
        }
        let order = self.review_order(cx);
        let Some(at) = self.review_focus(&order) else { return };
        let gone: Vec<String> = gone.iter().map(key).collect();
        self.review_at = rules::next_claim(&order, &at, &gone);
        self.decided = gone.into_iter().next();
        self.list.ask();
    }

    // The press before this one just decided on a claim, so this one was not meant for what stands there now.
    fn early(&self, cx: &Context<Self>) -> bool {
        let early = self.rest.now(cx);
        if !early {
            self.rest.start(cx);
        }
        early
    }

    pub fn decide(&mut self, list: &[Row], approve: bool, reason: Option<&str>, cx: &mut Context<Self>) {
        if self.early(cx) {
            return;
        }
        self.move_past(list, cx);
        self.act(cx, |d, cx| {
            if approve {
                d.approve(list, cx);
            } else {
                d.reject(list, reason, cx);
            }
        });
    }

    pub fn replace_similar(&mut self, f: &Row, old: &Row, cx: &mut Context<Self>) {
        if self.early(cx) {
            return;
        }
        self.move_past(std::slice::from_ref(f), cx);
        self.act(cx, |d, cx| d.replace(f, old, cx));
    }

    // Decides on what the bar at the foot stands for: the picked claims, else the one with the focus.
    fn decide_shown(&mut self, approve: bool, reason: Option<&str>, cx: &mut Context<Self>) {
        if self.rest.now(cx) {
            return;
        }
        let mut list = self.chosen(cx);
        if list.is_empty() {
            let at = self.review_focus(&self.review_order(cx));
            list.extend(at.and_then(|k| self.desk.find(&k, cx)));
        }
        if list.is_empty() {
            return;
        }
        self.picked.clear();
        self.reasons = false;
        self.decide(&list, approve, reason, cx);
    }

    pub fn approve_key(&mut self, _: &Approve, _: &mut Window, cx: &mut Context<Self>) {
        self.decide_shown(true, None, cx);
    }

    pub fn reject_key(&mut self, _: &Reject, _: &mut Window, cx: &mut Context<Self>) {
        self.decide_shown(false, None, cx);
    }

    pub fn skip_key(&mut self, _: &Skip, _: &mut Window, cx: &mut Context<Self>) {
        self.skip(cx);
    }

    // Leaves the claim for later and goes on.
    fn skip(&mut self, cx: &mut Context<Self>) {
        let order = self.review_order(cx);
        if let Some(at) = self.review_focus(&order) {
            let next = rules::next_claim(&order, &at, std::slice::from_ref(&at));
            self.review_at = next.or(Some(at));
            self.list.ask();
            cx.notify();
        }
    }

    pub fn open_from_review(&mut self, f: &Row, window: &mut Window, cx: &mut Context<Self>) {
        self.review_at = Some(key(f));
        self.open_claim(f, window, cx);
        self.from_review = true;
    }

    // The claim, its page, where it was said and what it replaces.
    fn review_row(&self, f: &Row, place: Place, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let k = key(f);
        let picked = self.picked.contains(&k);
        let on = place.focused;
        let acts = self.claim_acts(f, "", false, cx);
        let menu = entries(&acts, cx);
        let mut parts: Vec<AnyElement> = Vec::new();
        if let Some(title) = place.page {
            let open = f.clone();
            parts.push(
                div()
                    .id(SharedString::from(format!("review-page-{k}")))
                    .min_w_0()
                    .truncate()
                    .child(title)
                    .cursor_pointer()
                    .hover(|d| d.underline())
                    .on_click(cx.listener(move |w, _, window, cx| {
                        cx.stop_propagation();
                        w.open_from_review(&open, window, cx);
                    }))
                    .into_any_element(),
            );
        }
        parts.extend(self.said_el(f, cx).into_iter().map(IntoElement::into_any_element));
        let replaced = rules::replaced_claim(f, self.rows("facts", cx));
        let replaced = replaced.map(|old| struck(text(old, "text"), "Replaces:", &c).px(px(0.)));
        let similar = self.desk.similar(cx).get(&k).cloned().map(|old| {
            let new = f.clone();
            alike(text(&old, "text"), "Similar to:", &c)
                .px(px(0.))
                .items_center()
                .child(
                    small(format!("replace-{k}"), "Replace it").on_click(cx.listener(move |w, _, _, cx| {
                        cx.stop_propagation();
                        w.replace_similar(&new, &old, cx);
                    })),
                )
        });
        let (at, pick) = (k.clone(), k.clone());
        // The circles show where they are of use: on the row at hand, and on all once one is picked.
        let quiet = !on && self.picked.is_empty();
        div()
            .id(SharedString::from(format!("review-{k}")))
            .group(kit::ROW_GROUP)
            .flex()
            .items_start()
            .gap(tokens::SPACE_12)
            .px(kit::ROW_PAD)
            .py(px(10.))
            .cursor_pointer()
            .when(on, |d| kit::at(d, Some(&self.focus), &c))
            .hover(|d| d.bg(c.card_hover))
            .on_click(cx.listener(move |w, _, _, cx| {
                w.review_at = Some(at.clone());
                cx.notify();
            }))
            .when(place.many, |d| {
                d.child(
                    div()
                        .id(SharedString::from(format!("pick-{k}")))
                        .flex_none()
                        .pt(tokens::SPACE_2)
                        .when(quiet, |d| d.opacity(0.).group_hover(kit::ROW_GROUP, |s| s.opacity(1.)))
                        .on_click(cx.listener(move |w, _, _, cx| {
                            cx.stop_propagation();
                            w.toggle_pick(pick.clone(), cx);
                        }))
                        .child(kit::check(picked, &c)),
                )
            })
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(px(3.))
                    .child(div().text_color(c.fg_strong).child(text(f, "text").to_string()))
                    .when(!parts.is_empty(), |d| d.child(Self::dotted(parts, cx)))
                    .children(replaced)
                    .children(similar),
            )
            // The bar has Approve and Reject, so the row has only its menu.
            .child(self.acts_el(&k, &[], menu, on, cx))
    }

    fn review_head(&self, n: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let back = kit::action("review-back", "Library", "arrow-left", &c)
            .ml(-tokens::SPACE_8)
            .on_click(cx.listener(|w, _, window, cx| w.go(View::Index, window, cx)));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(div().flex().child(back))
            .child(kit::title_bar(
                "Review claims",
                (n > 0).then(|| format!("{n} waiting")),
                &c,
            ))
    }

    fn filters_el(&self, v: &rules::ReviewList, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let chips = v.filters.iter().map(|f| {
            let k = f.key.clone();
            kit::chip(
                ElementId::Name(format!("filter-{}", f.key).into()),
                format!("{} · {}", f.label, f.count),
                f.key == v.filter,
                &c,
            )
            .on_click(cx.listener(move |w, _, _, cx| {
                w.filter = k.clone();
                w.list.top();
                cx.notify();
            }))
        });
        div().flex().flex_wrap().gap(tokens::SPACE_6).children(chips)
    }

    fn review_section(&self, s: &rules::ReviewSection, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let list: Vec<String> = s.claims.iter().map(key).collect();
        kit::section(s.title.clone(), &c).child(small(format!("pick-all-{}", s.key), "Pick all").on_click(cx.listener(
            move |w, _, _, cx| {
                w.picked.extend(list.iter().cloned());
                cx.notify();
            },
        )))
    }

    pub fn review_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let v = self.review_list(cx);
        let n = v.filters.first().map_or(0, |f| f.count);
        let order = self.review_order(cx);
        let focus = self.review_focus(&order);
        let mut items: Vec<(Item, String)> = vec![];
        if n == 0 {
            items.push((Item::Empty, "empty".into()));
        }
        // A page with one claim has no heading: the row says the page, and such rows share a card.
        let alone = |i: usize| v.sections.get(i).is_some_and(|s| s.claims.len() == 1);
        for (i, s) in v.sections.iter().enumerate() {
            if !alone(i) {
                items.push((Item::Section(i), format!("section:{}", s.key)));
            }
            let rows = s.claims.iter().enumerate();
            items.extend(rows.map(|(j, f)| (Item::Claim(i, j), format!("review:{}", key(f)))));
        }
        let at = focus.as_ref().map(|k| format!("review:{k}"));
        let cursor = at.and_then(|k| items.iter().position(|i| i.1 == k));
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k)| (i, (k, None))).unzip();
        self.list.set(rows, cursor);
        // One group needs no filter; a filter that is on can be taken off.
        let filters = v.filters.len() > 2 && (v.sections.len() > 1 || v.filter != "all");
        let head = self.review_head(n, cx);
        let head = if filters {
            head.child(self.filters_el(&v, cx))
        } else {
            head
        };
        let many = order.len() > 1;
        let shown = !order.is_empty();
        let row = move |w: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let c = Theme::of(cx).c;
            let gap = if i == 0 { tokens::SPACE_4 } else { GAP };
            let el = match items[i] {
                Item::Empty => {
                    let text = "What your chats and meetings say about a page waits here for your approval.";
                    in_column(w.hub.read(cx).empty_state("check", "Nothing to review", text, &c), gap)
                }
                Item::Section(i) => in_column(w.review_section(&v.sections[i], cx), gap),
                Item::Claim(s, j) => {
                    let section = &v.sections[s];
                    let one = section.claims.len() == 1;
                    let alone = |s: usize| v.sections.get(s).is_some_and(|s| s.claims.len() == 1);
                    let (first, last) = if one {
                        (s == 0 || !alone(s - 1), !alone(s + 1))
                    } else {
                        (j == 0, j + 1 == section.claims.len())
                    };
                    let above = match (first, one) {
                        (true, true) => gap,
                        (true, false) => tokens::SPACE_8,
                        (false, _) => px(0.),
                    };
                    let f = &section.claims[j];
                    let k = key(f);
                    let place = Place {
                        page: one.then(|| section.title.clone()),
                        focused: focus.as_deref() == Some(k.as_str()),
                        many,
                    };
                    let el = w.review_row(f, place, cx).into_any_element();
                    let inset = if many { kit::LEAD_INSET } else { kit::ROW_PAD };
                    let el = card_row(el, first, last, Some(inset), &c);
                    let acts = entries(&w.claim_acts(f, "", false, cx), cx);
                    in_column(menu::on_right_click(&k, el, acts), above)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        let list = self.list.view(cx.processor(row));
        let bar = shown.then(|| in_column(self.bar_el(cx), px(0.)));
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .child(kit::noted(kit::held(head, list), self.note_el(cx))),
            )
            .children(bar)
            .into_any_element()
    }

    // Decides on the picked claims, or on the one with the focus, with the key of each button.
    fn bar_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let picked = self.chosen(cx).len();
        if picked > 0 {
            return self.picked_bar(picked, cx);
        }
        let rests = self.rest.now(cx);
        foot(&c)
            .justify_center()
            .child(
                kit::button("review-skip", "Skip", &c)
                    .gap(tokens::SPACE_8)
                    .child(hint("S", c.fg_muted))
                    .on_click(cx.listener(|w, _, _, cx| w.skip(cx))),
            )
            .child(
                kit::button("review-reject-one", "Reject", &c)
                    .gap(tokens::SPACE_8)
                    .child(hint("R", c.fg_muted))
                    .when(rests, |b| b.opacity(0.4))
                    .on_click(cx.listener(|w, _, _, cx| w.decide_shown(false, None, cx))),
            )
            .child(
                kit::primary("review-approve-one", "Approve", "check", &c)
                    .gap(tokens::SPACE_8)
                    .child(hint("A", c.on_primary))
                    .when(rests, |b| b.opacity(0.4))
                    .on_click(cx.listener(|w, _, _, cx| w.decide_shown(true, None, cx))),
            )
    }

    fn picked_bar(&self, picked: usize, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let rests = self.rest.now(cx);
        let mut bar = foot(&c)
            .child(
                div()
                    .flex_1()
                    .text_color(c.fg_strong)
                    .child(format!("{} picked", plural(picked, "claim"))),
            )
            .child(small("review-clear", "Clear").on_click(cx.listener(|w, _, _, cx| {
                w.picked.clear();
                w.reasons = false;
                cx.notify();
            })));
        if self.reasons {
            bar = bar.child(
                small("review-reject-plain", "Reject")
                    .disabled(rests)
                    .on_click(cx.listener(|w, _, _, cx| w.decide_shown(false, None, cx))),
            );
            for r in REJECT_REASONS {
                bar = bar.child(
                    small(format!("reason-{r}"), r)
                        .disabled(rests)
                        .on_click(cx.listener(move |w, _, _, cx| w.decide_shown(false, Some(r), cx))),
                );
            }
        } else {
            bar = bar.child(small("review-reject", "Reject…").on_click(cx.listener(|w, _, _, cx| {
                w.reasons = true;
                cx.notify();
            })));
        }
        bar.child(
            small("review-approve", "Approve")
                .primary()
                .disabled(rests)
                .on_click(cx.listener(|w, _, _, cx| w.decide_shown(true, None, cx))),
        )
    }
}
