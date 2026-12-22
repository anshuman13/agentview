// How a wiki page or Memory draws: the head (Propose or Remember, Ask, Archive), the draft and ask fields, the summary,
// pending proposals with Approve all and Reject all, claims by heading, and Older. Clicking a claim shows its actions.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::claims::state;
use super::index::{plural, small};
use super::rules::{self, Claim, Group, Mentions, page_of, page_title};
use super::{GAP, MEMORY, TOP, Wiki};
use crate::hub::long::{card_row, in_column};
use crate::hub::meetings::list::{header, muted};
use crate::hub::now_ms;
use crate::hub::rows::key;
use crate::hub::time::when;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const MENTIONS_SHOWN: usize = 3;

// What a page shows of all claims, computed once per change of the rows.
pub struct PageData {
    groups: Vec<Group>,
    older: Vec<Claim>,
    stale: HashSet<String>,
    pending: Vec<Row>,
    // Empty on Memory.
    mentions: Mentions,
}

#[derive(Clone, Copy)]
enum Item {
    Head,
    Draft,
    Ask,
    Summary,
    Pending,
    Heading(usize),
    Claim(usize, usize),
    OlderHead,
    Older(usize),
    Empty,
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

    fn actions_el(&self, f: &Row, title: &str, data: &PageData, cx: &mut Context<Self>) -> Div {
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
                    btn("approve", "Approve").on_click(cx.listener(move |w, _, _, cx| w.approve(vec![f2.clone()], cx))),
                );
            if let Some(old) = self.similar(cx).get(&k).cloned() {
                row = row.child(
                    btn("replace", "Replace it").on_click(cx.listener(move |w, _, _, cx| w.replace(&f3, &old, cx))),
                );
            }
            return row;
        }
        if data.stale.contains(&k) {
            row = row.child(btn("confirm", "Confirm").on_click(cx.listener(move |w, _, _, cx| w.confirm(&f1, cx))));
        }
        let page = title.to_string();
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

    fn claim_el(
        &self,
        claim: &Claim,
        title: &str,
        data: &PageData,
        (first, last): (bool, bool),
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        let f = &claim.fact;
        let k = key(f);
        let on = self.cursor.as_deref() == Some(k.as_str());
        let editing = self.editing.as_deref() == Some(k.as_str());
        let contesting = self.contesting.as_deref() == Some(k.as_str());
        let pick = k.clone();
        let mut under: Vec<Div> = Vec::new();
        if contesting {
            under.push(div().px(px(14.)).child(Input::new(&self.edit.input).small()));
        }
        if (editing || contesting)
            && let Some((_, row)) = self.edited(cx)
        {
            let settle = cx.listener(|w, mine, window, cx| w.settle_edit(*mine, window, cx));
            let line = self.edit.line("claim-line", &row, settle, &c, cx);
            under.extend(line.map(|l| l.px(px(14.))));
        }
        for old in &claim.old {
            under.push(struck(text(old, "text"), "Replaces", &c));
        }
        if let Some(s) = self.similar(cx).get(&k) {
            under.push(struck(text(s, "text"), "Similar to", &c));
        }
        if state(f) != Some("proposed") {
            let found = data.mentions.of(f);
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
            under.push(self.actions_el(f, title, data, cx));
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
                        div().child(Input::new(&self.edit.input).small()).into_any_element()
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

    fn page_data(&self, id: &str, page: &Row, cx: &App) -> Rc<PageData> {
        self.page_data.get((self.hub.read(cx).stamp(), id.to_string()), || {
            let (now, facts) = (now_ms(), self.rows("facts", cx));
            let pid = (id != MEMORY).then_some(id);
            let claim = |fact| Claim { fact, old: Vec::new() };
            PageData {
                groups: rules::page_claims(facts, pid, now),
                older: rules::older_claims(facts, pid, now).into_iter().map(claim).collect(),
                stale: rules::stale_claims(facts, pid, now),
                pending: rules::proposals(facts)
                    .into_iter()
                    .filter(|f| page_of(f) == pid)
                    .cloned()
                    .collect(),
                mentions: match pid {
                    Some(_) => Mentions::new(self.rows("items", cx), self.rows("meetings", cx), text(page, "title")),
                    None => Mentions::default(),
                },
            }
        })
    }

    fn page_head(&self, id: &str, page: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let of_page = id != MEMORY;
        let row = page.clone();
        kit::title_bar(page_title(page), None, &c)
            .child(
                kit::action("wiki-propose", if of_page { "Propose" } else { "Remember" }, "add", &c)
                    .on_click(cx.listener(|w, _, window, cx| w.start_draft(window, cx))),
            )
            .child(
                kit::action("wiki-ask", "Ask", "sparkle", &c)
                    .on_click(cx.listener(|w, _, window, cx| w.start_ask(window, cx))),
            )
            .when(of_page, |d| {
                d.child(
                    kit::action("wiki-archive", "Archive", "archive", &c)
                        .on_click(cx.listener(move |w, _, window, cx| w.archive(&row, window, cx))),
                )
            })
    }

    pub fn field_el(&self, icon: Svg, input: &Entity<InputState>, c: &Colors) -> Div {
        kit::field(c)
            .child(icon)
            .child(div().flex_1().child(Input::new(input).appearance(false)))
    }

    // Approve all and Reject all over the page's proposals.
    fn pending_el(&self, pending: &[Row], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (a, r) = (pending.to_vec(), pending.to_vec());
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
    }

    pub fn page_el(&self, id: &str, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let label = if self.from_review { "Review" } else { "Library" };
        let back = move |cx: &mut Context<Self>| {
            div().flex().child(
                kit::action("wiki-back", label, "arrow-left", &c)
                    .ml(-tokens::SPACE_8)
                    .on_click(cx.listener(|w, _, window, cx| w.back(window, cx))),
            )
        };
        let Some(page) = self.page(id, cx) else {
            let gone = div()
                .child(div().px(tokens::SPACE_4).child(back(cx)))
                .child(muted("This page is gone", &c));
            return in_column(gone, TOP).into_any_element();
        };
        let data = self.page_data(id, &page, cx);
        let summary = text(&page, "summary").to_string();
        let mut items = vec![(Item::Head, "head".to_string(), None)];
        if self.drafting {
            items.push((Item::Draft, "draft".into(), Some(self.draft.input.focus_handle(cx))));
        }
        if self.asking {
            items.push((Item::Ask, "ask".into(), Some(self.ask.input.focus_handle(cx))));
        }
        if !summary.is_empty() {
            items.push((Item::Summary, "summary".into(), None));
        }
        if data.pending.len() > 1 {
            items.push((Item::Pending, "pending".into(), None));
        }
        // The claim with the open edit field is drawn while that has the focus.
        let field = |k: &String| {
            let open = self.editing.as_ref() == Some(k) || self.contesting.as_ref() == Some(k);
            open.then(|| self.edit.input.focus_handle(cx))
        };
        for (g, group) in data.groups.iter().enumerate() {
            items.push((Item::Heading(g), format!("heading:{}", group.heading), None));
            for (i, claim) in group.claims.iter().enumerate() {
                let k = key(&claim.fact);
                let focus = field(&k);
                items.push((Item::Claim(g, i), k, focus));
            }
        }
        if !data.older.is_empty() {
            items.push((Item::OlderHead, "older".into(), None));
            for (i, claim) in data.older.iter().enumerate().filter(|_| self.older_open) {
                let k = key(&claim.fact);
                let focus = field(&k);
                items.push((Item::Older(i), format!("older:{k}"), focus));
            }
        }
        if data.groups.is_empty() && data.older.is_empty() {
            items.push((Item::Empty, "empty".into(), None));
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, None);
        let (id, title) = (id.to_string(), page_title(&page));
        let row = move |w: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let claim_row = |claims: &[Claim], i: usize, cx: &mut Context<Self>| {
                let (first, last) = (i == 0, i + 1 == claims.len());
                let el = w.claim_el(&claims[i], &title, &data, (first, last), cx);
                let above = if first { tokens::SPACE_8 } else { px(0.) };
                in_column(card_row(el.into_any_element(), first, last, Some(px(14.)), &c), above)
            };
            let el = match items[i] {
                Item::Head => {
                    let head = div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_8)
                        .child(back(cx))
                        .child(w.page_head(&id, &page, cx));
                    in_column(head, TOP)
                }
                Item::Draft => {
                    let icon = kit::icon("add", px(14.), c.fg_muted);
                    in_column(w.field_el(icon, &w.draft.input, &c), GAP)
                }
                Item::Ask => {
                    let icon = kit::icon("sparkle", px(14.), c.accent);
                    in_column(w.field_el(icon, &w.ask.input, &c), GAP)
                }
                Item::Summary => in_column(
                    div()
                        .px(tokens::SPACE_4)
                        .text_size(tokens::TEXT_READING)
                        .line_height(px(23.))
                        .text_color(c.fg_muted)
                        .child(summary.clone()),
                    GAP,
                ),
                Item::Pending => in_column(w.pending_el(&data.pending, cx), GAP),
                Item::Heading(g) => {
                    let g = &data.groups[g];
                    let n = kit::pill(g.claims.len().to_string(), c.fg_muted);
                    in_column(kit::section(g.heading.clone(), &c).child(n), GAP)
                }
                Item::Claim(g, i) => claim_row(&data.groups[g].claims, i, cx),
                Item::OlderHead => in_column(
                    header(format!("Older ({})", data.older.len()), &c).child(
                        small("wiki-older", if w.older_open { "Hide" } else { "Show" }).on_click(cx.listener(
                            |w, _, _, cx| {
                                w.older_open = !w.older_open;
                                cx.notify();
                            },
                        )),
                    ),
                    GAP,
                ),
                Item::Older(i) => claim_row(&data.older, i, cx),
                Item::Empty => {
                    let empty = if id == MEMORY {
                        "Nothing remembered yet. Use Remember to add one"
                    } else {
                        "No claims yet"
                    };
                    in_column(kit::empty(empty, &c), GAP)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        self.list.view(cx.processor(row)).into_any_element()
    }
}
