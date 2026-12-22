// How Review draws: filter chips, the proposals by page with a pick circle, Approve per claim, the replaced and
// similar claims, and the bar that approves or rejects the picked ones (with a reason).
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::claims::{chat_of, proposal_source};
use super::index::{plural, small};
use super::rules::{self, REJECT_REASONS};
use super::{GAP, TOP, View, Wiki};
use crate::hub::long::{card_row, in_column};
use crate::hub::meetings::list::header;
use crate::hub::rows::key;
use crate::theme::{Theme, kit, tokens};

#[derive(Clone, Copy)]
enum Item {
    Head,
    Filters,
    Empty,
    Section(usize),
    Claim(usize, usize),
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

    fn decide(&mut self, approve: bool, reason: Option<&str>, cx: &mut Context<Self>) {
        let list = self.chosen(cx);
        if approve {
            self.act(cx, |d, cx| d.approve(&list, cx));
        } else {
            self.act(cx, |d, cx| d.reject(&list, reason, cx));
        }
        self.picked.clear();
        self.reasons = false;
        cx.notify();
    }

    fn review_row(&self, f: &Row, similar: Option<&Row>, (first, last): (bool, bool), cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let k = key(f);
        let picked = self.picked.contains(&k);
        let meta = [proposal_source(f).map(str::to_string), Some(text(f, "why").to_string())]
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
        let meta = match chat_of(f) {
            Some(chat) => format!("{meta} · chat {chat}"),
            None => meta,
        };
        let (pick, one, open) = (k.clone(), f.clone(), f.clone());
        let replaced = rules::replaced_claim(f, self.rows("facts", cx));
        let bare = replaced.is_none() && similar.is_none();
        let mut el = div().flex().flex_col().child(
            kit::round_ends(div(), first, last && bare)
                .id(ElementId::Name(format!("review-{k}").into()))
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .px(px(14.))
                .py(tokens::SPACE_8)
                .cursor_pointer()
                .when(picked, |d| d.bg(c.card_hover))
                .hover(|d| d.bg(c.card_hover))
                .on_click(cx.listener(move |w, _, _, cx| w.toggle_pick(pick.clone(), cx)))
                .child(kit::check(picked, &c))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .flex()
                        .flex_col()
                        .gap(px(3.))
                        .child(div().text_color(c.fg_strong).child(text(f, "text").to_string()))
                        .child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(meta)),
                )
                .child(
                    kit::icon_button(format!("open-{k}"), "book", &c)
                        .tooltip(|w, cx| Tooltip::new("Open page").build(w, cx))
                        .on_click(cx.listener(move |w, _, window, cx| {
                            cx.stop_propagation();
                            w.open_claim(&open, window, cx);
                            w.from_review = true;
                        })),
                )
                .child(
                    kit::chip(format!("approve-{k}"), "Approve", false, &c).on_click(cx.listener(
                        move |w, _, _, cx| {
                            cx.stop_propagation();
                            w.act(cx, |d, cx| d.approve(std::slice::from_ref(&one), cx));
                        },
                    )),
                ),
        );
        let label = |l: &str, t: &str| {
            div()
                .flex()
                .gap(tokens::SPACE_6)
                .pl(px(44.))
                .pr(px(14.))
                .pb(tokens::SPACE_6)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(l.to_string())
                .child(div().flex_1().min_w_0().line_through().child(t.to_string()))
        };
        if let Some(old) = replaced {
            el = el.child(label("Replaces", text(old, "text")));
        }
        if let Some(s) = similar {
            let (fact, old) = (f.clone(), s.clone());
            el = el.child(
                label("Similar to", text(s, "text")).child(
                    small(format!("replace-{k}"), "Replace it")
                        .on_click(cx.listener(move |w, _, _, cx| w.act(cx, |d, cx| d.replace(&fact, &old, cx)))),
                ),
            );
        }
        el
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
        header(s.title.clone(), &c)
            .child(kit::pill(s.claims.len().to_string(), c.fg_muted))
            .child(
                small(format!("pick-{}", s.key), "Pick all").on_click(cx.listener(move |w, _, _, cx| {
                    w.picked.extend(list.iter().cloned());
                    cx.notify();
                })),
            )
    }

    pub fn review_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let v = self.review.get((self.hub.read(cx).rev, self.filter.clone()), || {
            rules::review_list(self.rows("pages", cx), self.rows("facts", cx), &self.filter)
        });
        let n = v.filters.first().map_or(0, |f| f.count);
        let mut items = vec![(Item::Head, "head".to_string()), (Item::Filters, "filters".into())];
        if n == 0 {
            items.push((Item::Empty, "empty".into()));
        }
        for (i, s) in v.sections.iter().enumerate() {
            items.push((Item::Section(i), format!("section:{}", s.key)));
            items.extend(s.claims.iter().enumerate().map(|(j, f)| (Item::Claim(i, j), key(f))));
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k)| (i, (k, None))).unzip();
        self.list.set(rows, None);
        let row = move |w: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let c = Theme::of(cx).c;
            let el = match items[i] {
                Item::Head => in_column(w.review_head(n, cx), TOP),
                Item::Filters => in_column(w.filters_el(&v, cx), GAP),
                Item::Empty => in_column(kit::empty("Nothing to review", &c), GAP),
                Item::Section(i) => in_column(w.review_section(&v.sections[i], cx), GAP),
                Item::Claim(i, j) => {
                    let claims = &v.sections[i].claims;
                    let (f, similar) = (&claims[j], w.desk.similar(cx));
                    let (first, last) = (j == 0, j + 1 == claims.len());
                    let el = w.review_row(f, similar.get(&key(f)), (first, last), cx);
                    let above = if first { tokens::SPACE_8 } else { px(0.) };
                    in_column(card_row(el.into_any_element(), first, last, Some(px(44.)), &c), above)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        let list = self.list.view(cx.processor(row));
        let bar = self.bar_el(cx).map(|bar| in_column(bar, px(0.)));
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .child(list)
                    .children(self.note_el(cx)),
            )
            .children(bar)
            .into_any_element()
    }

    // Approves or rejects the picked claims.
    fn bar_el(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let picked = self.chosen(cx).len();
        (picked > 0).then(|| {
            let mut bar = div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(tokens::SPACE_8)
                .mb(tokens::SPACE_12)
                .py(tokens::SPACE_8)
                .px(tokens::SPACE_12)
                .rounded(tokens::R_CARD)
                .border_1()
                .border_color(c.border)
                .bg(c.card)
                .shadow_md()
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
                        .on_click(cx.listener(|w, _, _, cx| w.decide(false, None, cx))),
                );
                for r in REJECT_REASONS {
                    bar = bar.child(
                        small(format!("reason-{r}"), r)
                            .on_click(cx.listener(move |w, _, _, cx| w.decide(false, Some(r), cx))),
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
                    .on_click(cx.listener(|w, _, _, cx| w.decide(true, None, cx))),
            )
        })
    }
}
