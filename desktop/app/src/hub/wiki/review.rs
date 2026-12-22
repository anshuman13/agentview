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
use super::{View, Wiki};
use crate::hub::meetings::list::header;
use crate::hub::rows::key;
use crate::theme::{Theme, kit, tokens};

impl Wiki {
    fn toggle_pick(&mut self, k: String, cx: &mut Context<Self>) {
        if !self.picked.remove(&k) {
            self.picked.insert(k);
        }
        cx.notify();
    }

    fn chosen(&self, cx: &App) -> Vec<Row> {
        rules::proposals(self.rows("facts", cx))
            .into_iter()
            .filter(|f| self.picked.contains(&key(f)))
            .cloned()
            .collect()
    }

    fn decide(&mut self, approve: bool, reason: Option<&str>, cx: &mut Context<Self>) {
        let list = self.chosen(cx);
        if approve {
            self.approve(list, cx);
        } else {
            self.reject(list, reason, cx);
        }
        self.picked.clear();
        self.reasons = false;
        cx.notify();
    }

    fn review_row(
        &self,
        f: &Row,
        facts: &[Row],
        similar: Option<&Row>,
        (first, last): (bool, bool),
        cx: &mut Context<Self>,
    ) -> Div {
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
        let (pick, one, open) = (k.clone(), f.clone(), rules::page_of(f).map(str::to_string));
        let replaced = rules::replaced_claim(f, facts);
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
                            w.open(open.as_deref(), window, cx);
                            w.from_review = true;
                        })),
                )
                .child(
                    kit::chip(format!("approve-{k}"), "Approve", false, &c).on_click(cx.listener(
                        move |w, _, _, cx| {
                            cx.stop_propagation();
                            w.approve(vec![one.clone()], cx);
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
                        .on_click(cx.listener(move |w, _, _, cx| w.replace(&fact, &old, cx))),
                ),
            );
        }
        el
    }

    pub fn review_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (pages, facts) = (self.rows("pages", cx).to_vec(), self.rows("facts", cx).to_vec());
        let open = rules::proposals(&facts);
        let n = open.len();
        let similar = rules::similar_live(&open, &facts);
        let v = rules::review_list(&pages, &facts, &self.filter);
        let back = div().flex().child(
            kit::action("review-back", "Library", "arrow-left", &c)
                .ml(-tokens::SPACE_8)
                .on_click(cx.listener(|w, _, window, cx| w.go(View::Index, window, cx))),
        );
        let head = kit::title_bar("Review claims", (n > 0).then(|| format!("{n} waiting")), &c);
        let chips = v
            .filters
            .iter()
            .map(|f| {
                let k = f.key.clone();
                kit::chip(
                    ElementId::Name(format!("filter-{}", f.key).into()),
                    format!("{} · {}", f.label, f.count),
                    f.key == v.filter,
                    &c,
                )
                .on_click(cx.listener(move |w, _, _, cx| {
                    w.filter = k.clone();
                    cx.notify();
                }))
            })
            .collect::<Vec<_>>();
        let mut body: Vec<AnyElement> = Vec::new();
        if n == 0 {
            body.push(kit::empty("Nothing to review", &c).into_any_element());
        }
        for s in &v.sections {
            let list = s.claims.clone();
            let rows: Vec<AnyElement> = s
                .claims
                .iter()
                .enumerate()
                .map(|(i, f)| {
                    let ends = (i == 0, i + 1 == s.claims.len());
                    self.review_row(f, &facts, similar.get(&key(f)), ends, cx)
                        .into_any_element()
                })
                .collect();
            body.push(
                kit::group(
                    header(s.title.clone(), &c)
                        .child(kit::pill(s.claims.len().to_string(), c.fg_muted))
                        .child(small(format!("pick-{}", s.key), "Pick all").on_click(cx.listener(
                            move |w, _, _, cx| {
                                w.picked.extend(list.iter().map(key));
                                cx.notify();
                            },
                        ))),
                    kit::list(rows, px(44.), &c),
                )
                .into_any_element(),
            );
        }
        let picked = self.chosen(cx).len();
        let bar = (picked > 0).then(|| {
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
                .border_color(c.card_border)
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
        });
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div().id("wiki-review").flex_1().min_h_0().overflow_y_scroll().child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(20.))
                        .pb(px(48.))
                        .child(div().flex().flex_col().gap(tokens::SPACE_8).child(back).child(head))
                        .child(div().flex().flex_wrap().gap(tokens::SPACE_6).children(chips))
                        .children(body),
                ),
            )
            .children(bar)
    }
}
