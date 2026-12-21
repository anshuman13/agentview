// How Review draws: filter chips, the proposals by page with a pick circle, Approve per claim, the replaced and
// similar claims, and the bar that approves or rejects the picked ones (with a reason).
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::claims::{chat_of, proposal_source};
use super::index::{plural, small};
use super::rules::{self, REJECT_REASONS};
use super::{View, Wiki};
use crate::hub::meetings::list::{header, muted};
use crate::hub::rows::key;
use crate::theme::{Theme, tokens};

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

    fn review_row(&self, f: &Row, facts: &[Row], similar: Option<&Row>, cx: &mut Context<Self>) -> Div {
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
        let mut el =
            div().flex().flex_col().child(
                div()
                    .id(ElementId::Name(format!("review-{k}").into()))
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_8)
                    .py(tokens::SPACE_4)
                    .rounded(tokens::R_CONTROL)
                    .cursor_pointer()
                    .when(picked, |d| d.bg(c.list_selected))
                    .hover(|d| d.bg(c.list_hover))
                    .on_click(cx.listener(move |w, _, _, cx| w.toggle_pick(pick.clone(), cx)))
                    .child(
                        div()
                            .flex_none()
                            .text_color(if picked { c.accent } else { c.fg_muted })
                            .child(if picked { "●" } else { "○" }),
                    )
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .flex()
                            .flex_col()
                            .child(div().text_color(c.fg_strong).child(text(f, "text").to_string()))
                            .child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(meta)),
                    )
                    .child(
                        small(format!("open-{k}"), "Open page").on_click(cx.listener(move |w, _, window, cx| {
                            cx.stop_propagation();
                            w.open(open.as_deref(), window, cx);
                        })),
                    )
                    .child(small(format!("approve-{k}"), "Approve").primary().on_click(cx.listener(
                        move |w, _, _, cx| {
                            cx.stop_propagation();
                            w.approve(vec![one.clone()], cx);
                        },
                    ))),
            );
        let label = |l: &str, t: &str| {
            div()
                .flex()
                .gap(tokens::SPACE_6)
                .pl(px(28.))
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(l.to_string())
                .child(div().flex_1().min_w_0().line_through().child(t.to_string()))
        };
        if let Some(old) = rules::replaced_claim(f, facts) {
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
        let back =
            small("review-back", "← Library").on_click(cx.listener(|w, _, window, cx| w.go(View::Index, window, cx)));
        let head = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_4)
            .pb(tokens::SPACE_8)
            .child(back)
            .child(
                div()
                    .flex_1()
                    .text_size(tokens::TEXT_TITLE)
                    .text_color(c.fg_strong)
                    .child("Review claims"),
            )
            .when(n > 0, |d| d.child(div().text_color(c.fg_muted).child(n.to_string())));
        let chips = v
            .filters
            .iter()
            .map(|f| {
                let k = f.key.clone();
                let b = Button::new(ElementId::Name(format!("filter-{}", f.key).into()))
                    .label(format!("{} {}", f.label, f.count))
                    .xsmall()
                    .on_click(cx.listener(move |w, _, _, cx| {
                        w.filter = k.clone();
                        cx.notify();
                    }));
                if f.key == v.filter { b.primary() } else { b.ghost() }
            })
            .collect::<Vec<_>>();
        let mut body: Vec<AnyElement> = Vec::new();
        if n == 0 {
            body.push(muted("Nothing to review", &c).into_any_element());
        }
        for s in &v.sections {
            let list = s.claims.clone();
            body.push(
                header(format!("{} ({})", s.title, s.claims.len()), &c)
                    .child(
                        small(format!("pick-{}", s.key), "Pick all").on_click(cx.listener(move |w, _, _, cx| {
                            w.picked.extend(list.iter().map(key));
                            cx.notify();
                        })),
                    )
                    .into_any_element(),
            );
            for f in &s.claims {
                body.push(self.review_row(f, &facts, similar.get(&key(f)), cx).into_any_element());
            }
        }
        let picked = self.chosen(cx).len();
        let bar = (picked > 0).then(|| {
            let mut bar = div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(tokens::SPACE_8)
                .p(tokens::SPACE_8)
                .border_t_1()
                .border_color(c.border)
                .child(
                    div()
                        .flex_1()
                        .text_color(c.fg_strong)
                        .child(format!("{} picked", plural(picked, "claim"))),
                )
                .child(small("review-clear", "Clear").on_click(cx.listener(|w, _, _, cx| {
                    w.picked.clear();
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
            .child(head)
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .children(chips),
            )
            .child(
                div()
                    .id("wiki-review")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .children(body),
            )
            .children(bar)
    }
}
