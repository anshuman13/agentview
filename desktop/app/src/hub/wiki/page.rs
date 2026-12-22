// How a wiki page or Memory draws: the head (Propose or Remember, Ask, Archive), the draft and ask fields, the summary,
// pending proposals with Approve all and Reject all, claims by heading, and Older. Clicking a claim shows its actions.
use std::collections::{HashMap, HashSet};

use gpui_kit::component::Sizable;
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::claims::state;
use super::index::{plural, small};
use super::rules::{self, Claim, page_of, page_title};
use super::{MEMORY, Wiki};
use crate::hub::meetings::list::{header, muted};
use crate::hub::now_ms;
use crate::hub::rows::key;
use crate::hub::time::when;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const MENTIONS_SHOWN: usize = 3;

pub struct ClaimCtx<'a> {
    pub page: &'a str,
    pub stale: &'a HashSet<String>,
    pub similar: &'a HashMap<String, Row>,
    pub items: &'a [Row],
    pub meetings: &'a [Row],
    // The page title mentions match on; None on Memory.
    pub mention_title: Option<&'a str>,
}

fn struck(t: &str, label: &str, c: &Colors) -> Div {
    div()
        .flex()
        .gap(tokens::SPACE_6)
        .px(px(14.))
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(div().flex_none().child(label.to_string()))
        .child(div().flex_1().min_w_0().line_through().child(t.to_string()))
}

impl Wiki {
    fn claim_meta(f: &Row) -> String {
        let mut parts: Vec<String> = rules::sources_of(f).into_iter().map(|s| s.label).collect();
        let at = num(f, "at");
        if at > 0 {
            parts.push(when(at, now_ms()));
        }
        if let Some(c) = rules::contest_of(f) {
            let note = if c.note.is_empty() {
                String::new()
            } else {
                format!(": {}", c.note)
            };
            parts.push(format!("Contested by {}{note}", c.by));
        }
        if state(f) == Some("proposed") {
            parts.insert(0, "Proposed".into());
        }
        parts.join(" · ")
    }

    fn actions_el(&self, f: &Row, cx_: &ClaimCtx, cx: &mut Context<Self>) -> Div {
        let k = key(f);
        let btn = |name: &str, label: &str| small(format!("{name}-{k}"), label.to_string());
        let mut row = div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .px(px(14.))
            .py(tokens::SPACE_4);
        let (f1, f2, f3, f4, f5) = (f.clone(), f.clone(), f.clone(), f.clone(), f.clone());
        if state(f) == Some("proposed") {
            row = row
                .child(
                    btn("reject", "Reject")
                        .on_click(cx.listener(move |w, _, _, cx| w.reject(vec![f1.clone()], None, cx))),
                )
                .child(
                    btn("approve", "Approve")
                        .primary()
                        .on_click(cx.listener(move |w, _, _, cx| w.approve(vec![f2.clone()], cx))),
                );
            if let Some(old) = cx_.similar.get(&k).cloned() {
                row = row.child(
                    btn("replace", "Replace it").on_click(cx.listener(move |w, _, _, cx| w.replace(&f3, &old, cx))),
                );
            }
            return row;
        }
        if cx_.stale.contains(&k) {
            row = row.child(btn("confirm", "Confirm").on_click(cx.listener(move |w, _, _, cx| w.confirm(&f1, cx))));
        }
        let page = cx_.page.to_string();
        let contested = rules::contest_of(f).is_some();
        let retired = state(f) == Some("retired");
        row.child(
            btn("edit", "Edit").on_click(cx.listener(move |w, _, window, cx| w.start_edit(&f2, false, window, cx))),
        )
        .child(btn("cite", "Cite").on_click(cx.listener(move |w, _, _, cx| w.cite(&f3, &page, cx))))
        .child(if contested {
            btn("resolve", "Resolve").on_click(cx.listener(move |w, _, _, cx| w.resolve(&f4, cx)))
        } else {
            btn("contest", "Contest").on_click(cx.listener(move |w, _, window, cx| w.start_edit(&f4, true, window, cx)))
        })
        .child(
            btn("retire", if retired { "Restore" } else { "Retire" })
                .on_click(cx.listener(move |w, _, _, cx| w.set_state(&f5, !retired, cx))),
        )
    }

    pub fn claim_el(&self, claim: &Claim, ctx: &ClaimCtx, (first, last): (bool, bool), cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let f = &claim.fact;
        let k = key(f);
        let on = self.cursor.as_deref() == Some(k.as_str());
        let editing = self.editing.as_deref() == Some(k.as_str());
        let contesting = self.contesting.as_deref() == Some(k.as_str());
        let pick = k.clone();
        let mut under: Vec<Div> = Vec::new();
        if contesting {
            under.push(div().px(px(14.)).child(Input::new(&self.edit).small()));
        }
        for old in &claim.old {
            under.push(struck(text(old, "text"), "Replaces", &c));
        }
        if let Some(s) = ctx.similar.get(&k) {
            under.push(struck(text(s, "text"), "Similar to", &c));
        }
        if let (Some(title), false) = (ctx.mention_title, state(f) == Some("proposed")) {
            let found = rules::mentions_of(ctx.items, ctx.meetings, f, title);
            if !found.is_empty() {
                let mut shown: Vec<String> = found
                    .iter()
                    .take(MENTIONS_SHOWN)
                    .map(|m| format!("{}: {}", if m.kind == "task" { "Task" } else { "Meeting" }, m.title))
                    .collect();
                if found.len() > MENTIONS_SHOWN {
                    shown.push(format!("{} more", found.len() - MENTIONS_SHOWN));
                }
                under.push(
                    div()
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_6)
                        .px(px(14.))
                        .pb(tokens::SPACE_4)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(kit::icon("comment", px(12.), c.fg_muted))
                        .child(shown.join(" · ")),
                );
            }
        }
        if on && !editing && !contesting {
            under.push(self.actions_el(f, ctx, cx));
        }
        div()
            .flex()
            .flex_col()
            .when(!under.is_empty(), |d| d.pb(tokens::SPACE_4))
            .child(
                kit::round_ends(div(), first, last && under.is_empty())
                    .id(ElementId::Name(format!("claim-{k}").into()))
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .px(px(14.))
                    .py(tokens::SPACE_8)
                    .cursor_pointer()
                    .when(on, |d| d.bg(c.card_hover))
                    .hover(|d| d.bg(c.card_hover))
                    .on_click(cx.listener(move |w, _, _, cx| {
                        w.cursor = if w.cursor.as_deref() == Some(pick.as_str()) {
                            None
                        } else {
                            Some(pick.clone())
                        };
                        cx.notify();
                    }))
                    .child(if editing {
                        div().child(Input::new(&self.edit).small()).into_any_element()
                    } else {
                        div()
                            .text_color(if state(f) == Some("retired") {
                                c.fg_muted
                            } else {
                                c.fg_strong
                            })
                            .child(text(f, "text").to_string())
                            .into_any_element()
                    })
                    .child(
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(if rules::contest_of(f).is_some() {
                                c.warn
                            } else {
                                c.fg_muted
                            })
                            .child(Self::claim_meta(f)),
                    ),
            )
            .children(under)
    }

    pub fn page_el(&self, id: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let label = if self.from_review { "Review" } else { "Library" };
        let back = div().flex().child(
            kit::action("wiki-back", label, "arrow-left", &c)
                .ml(-tokens::SPACE_8)
                .on_click(cx.listener(|w, _, window, cx| w.back(window, cx))),
        );
        let Some(page) = self.page(id, cx) else {
            return div()
                .child(div().px(tokens::SPACE_4).child(back))
                .child(muted("This page is gone", &c));
        };
        let now = now_ms();
        let pid = (id != MEMORY).then_some(id);
        let facts = self.rows("facts", cx).to_vec();
        let items = self.rows("items", cx).to_vec();
        let meetings = self.rows("meetings", cx).to_vec();
        let groups = rules::page_claims(&facts, pid, now);
        let older = rules::older_claims(&facts, pid, now);
        let stale = rules::stale_claims(&facts, pid, now);
        let pending: Vec<Row> = rules::proposals(&facts)
            .into_iter()
            .filter(|f| page_of(f) == pid)
            .cloned()
            .collect();
        let pending_refs: Vec<&Row> = pending.iter().collect();
        let similar = rules::similar_live(&pending_refs, &facts);
        let title = page_title(&page);
        let ctx = ClaimCtx {
            page: &title,
            stale: &stale,
            similar: &similar,
            items: &items,
            meetings: &meetings,
            mention_title: pid.map(|_| text(&page, "title")),
        };
        let row = page.clone();
        let summary = text(&page, "summary").to_string();
        let mut head = kit::title_bar(title.clone(), None, &c)
            .child(
                kit::action(
                    "wiki-propose",
                    if pid.is_some() { "Propose" } else { "Remember" },
                    "add",
                    &c,
                )
                .on_click(cx.listener(|w, _, window, cx| w.start_draft(window, cx))),
            )
            .child(
                kit::action("wiki-ask", "Ask", "sparkle", &c)
                    .on_click(cx.listener(|w, _, window, cx| w.start_ask(window, cx))),
            );
        if pid.is_some() {
            head = head.child(
                kit::action("wiki-archive", "Archive", "archive", &c)
                    .on_click(cx.listener(move |w, _, window, cx| w.archive(&row, window, cx))),
            );
        }
        let mut body: Vec<AnyElement> = Vec::new();
        if self.drafting {
            body.push(
                kit::field(&c)
                    .child(kit::icon("add", px(14.), c.fg_muted))
                    .child(div().flex_1().child(Input::new(&self.draft).appearance(false)))
                    .into_any_element(),
            );
        }
        if self.asking {
            body.push(
                kit::field(&c)
                    .child(kit::icon("sparkle", px(14.), c.accent))
                    .child(div().flex_1().child(Input::new(&self.ask).appearance(false)))
                    .into_any_element(),
            );
        }
        if !summary.is_empty() {
            body.push(
                div()
                    .px(tokens::SPACE_4)
                    .text_size(tokens::TEXT_READING)
                    .line_height(px(23.))
                    .text_color(c.fg_muted)
                    .child(summary)
                    .into_any_element(),
            );
        }
        if pending.len() > 1 {
            let (a, r) = (pending.clone(), pending.clone());
            body.push(
                header(format!("{} proposed", plural(pending.len(), "claim")), &c)
                    .child(
                        small("wiki-reject-all", "Reject all")
                            .on_click(cx.listener(move |w, _, _, cx| w.reject(r.clone(), None, cx))),
                    )
                    .child(
                        small("wiki-approve-all", "Approve all")
                            .primary()
                            .on_click(cx.listener(move |w, _, _, cx| w.approve(a.clone(), cx))),
                    )
                    .into_any_element(),
            );
        }
        for g in &groups {
            let claims: Vec<AnyElement> = g
                .claims
                .iter()
                .enumerate()
                .map(|(i, claim)| {
                    let ends = (i == 0, i + 1 == g.claims.len());
                    self.claim_el(claim, &ctx, ends, cx).into_any_element()
                })
                .collect();
            body.push(
                kit::group(
                    kit::section(g.heading.clone(), &c).child(kit::pill(g.claims.len().to_string(), c.fg_muted)),
                    kit::list(claims, px(14.), &c),
                )
                .into_any_element(),
            );
        }
        if !older.is_empty() {
            body.push(
                header(format!("Older ({})", older.len()), &c)
                    .child(
                        small("wiki-older", if self.older_open { "Hide" } else { "Show" }).on_click(cx.listener(
                            |w, _, _, cx| {
                                w.older_open = !w.older_open;
                                cx.notify();
                            },
                        )),
                    )
                    .into_any_element(),
            );
            if self.older_open {
                let claims: Vec<AnyElement> = older
                    .iter()
                    .enumerate()
                    .map(|(i, f)| {
                        let claim = Claim {
                            fact: f.clone(),
                            old: Vec::new(),
                        };
                        self.claim_el(&claim, &ctx, (i == 0, i + 1 == older.len()), cx)
                            .into_any_element()
                    })
                    .collect();
                body.push(kit::list(claims, px(14.), &c).into_any_element());
            }
        }
        if groups.is_empty() && older.is_empty() {
            let empty = if pid.is_some() {
                "No claims yet"
            } else {
                "Nothing remembered yet. Use Remember to add one"
            };
            body.push(kit::empty(empty, &c).into_any_element());
        }
        div().size_full().child(
            div().id("wiki-page").size_full().overflow_y_scroll().child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(20.))
                    .pb(px(48.))
                    .child(div().flex().flex_col().gap(tokens::SPACE_8).child(back).child(head))
                    .children(body),
            ),
        )
    }
}
