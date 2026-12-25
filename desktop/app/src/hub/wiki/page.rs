// How a wiki page draws: the head (Propose, and Ask and Archive in its menu), the draft and ask fields, the summary,
// Approve all and Reject all, then the claims by heading as running text, and Older.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::component::Disableable;
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::acts::{entries, entry};
use super::claims::state;
use super::index::small;
use super::rules::{self, Claim, Group, Mention, Mentions, page_of, page_title};
use super::{GAP, Wiki};
use crate::format::plural;
use crate::hub::long::in_column;
use crate::hub::meetings::list::muted;
use crate::hub::rows::key;
use crate::theme::menu;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{day, now_ms};

const MENTIONS_SHOWN: usize = 3;

// What a page shows of all claims, computed once per change of the rows.
pub struct PageData {
    groups: Vec<Group>,
    // By group, the source all its claims have.
    shared: Vec<Option<String>>,
    older: Vec<Claim>,
    stale: HashSet<String>,
    pending: Vec<Row>,
    mentions: Mentions,
}

#[derive(Clone, Copy)]
enum Item {
    Draft,
    Ask,
    Summary,
    Pending,
    Heading(usize),
    Claim(usize, usize),
    Source(usize),
    OlderHead,
    Older(usize),
    Empty,
}

// The heading of a group of claims.
fn heading(label: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .text_size(tokens::TEXT_HEADLINE)
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(label.into())
}

impl Wiki {
    // Where the claim comes from and its date, on one line. `shared`: its source stands under the group.
    fn claim_meta(f: &Row, shared: bool, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let mut said = if shared { String::new() } else { rules::source_labels(f) };
        let at = num(f, "at");
        if at > 0 {
            let sep = if said.is_empty() { "" } else { " · " };
            said = format!("{said}{sep}{}", day(at, now_ms()));
        }
        let contest = rules::contest_of(f).map(|by| match by.note.as_str() {
            "" => format!("Contested by {}", by.by),
            note => format!("Contested by {}: {note}", by.by),
        });
        let mut parts: Vec<AnyElement> = Vec::new();
        if state(f) == Some("proposed") {
            parts.push(div().text_color(c.accent).child("Proposed").into_any_element());
        }
        if !said.is_empty() {
            parts.push(said.into_any_element());
        }
        parts.extend(contest.map(|t| div().min_w_0().text_color(c.warn).child(t).into_any_element()));
        Self::dotted(parts, cx)
    }

    // The tasks and meetings that mention the page and what the claim says.
    fn mentions_el(found: &[&Mention], c: &Colors) -> Option<Div> {
        let mut shown: Vec<String> = found
            .iter()
            .take(MENTIONS_SHOWN)
            .map(|m| format!("{}: {}", if m.kind == "task" { "Task" } else { "Meeting" }, m.title))
            .collect();
        // Meetings of one series have one title.
        shown.dedup();
        if found.len() > MENTIONS_SHOWN {
            shown.push(format!("{} more", found.len() - MENTIONS_SHOWN));
        }
        (!shown.is_empty()).then(|| {
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(shown.join(" · "))
        })
    }

    // A claim as a line of text. Its acts show on hover and while the keys act on it.
    fn claim_el(
        &self,
        claim: &Claim,
        title: &str,
        data: &PageData,
        shared: bool,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let c = Theme::of(cx).c;
        let f = &claim.fact;
        let k = key(f);
        let on = self.cursor.as_ref() == Some(&k);
        let open = self.desk.editing.as_ref() == Some(&k) || self.desk.contesting.as_ref() == Some(&k);
        let settle = cx.listener(|w, pick, window, cx| w.act(cx, |d, cx| d.settle(*pick, window, cx)));
        let old: Vec<&Row> = claim.old.iter().collect();
        let mut under = self.desk.under(f, &old, settle, &c, cx);
        if on && state(f) != Some("proposed") {
            under.extend(Self::mentions_el(&data.mentions.of(f), &c));
        }
        let acts = self.claim_acts(f, title, data.stale.contains(&k), cx);
        let menu = entries(&acts, cx);
        let pick = k.clone();
        let row = div()
            .id(SharedString::from(format!("claim-{k}")))
            .group(kit::ROW_GROUP)
            .flex()
            .items_start()
            .gap(tokens::SPACE_12)
            // The text stands in line with the page's title, and the fill a little outside it.
            .mx(-tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_4)
            .rounded(tokens::R_ROW)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(tokens::SPACE_2)
                    .child(
                        div()
                            .text_size(tokens::TEXT_BODY)
                            .line_height(px(21.))
                            .child(self.desk.text_el(f, &c)),
                    )
                    .child(Self::claim_meta(f, shared, cx))
                    .children(under.into_iter().map(|d| d.px(px(0.)))),
            );
        if open {
            return row.into_any_element();
        }
        let row = row
            .when(on, |d| kit::at(d, Some(&self.focus), &c))
            .hover(|d| d.bg(c.card_hover))
            .on_click(cx.listener(move |w, _, _, cx| {
                w.cursor = Some(pick.clone()).filter(|k| w.cursor.as_ref() != Some(k));
                cx.notify();
            }))
            .child(self.acts_el(&k, &acts, menu.clone(), on, cx));
        menu::on_right_click(&k, row, menu)
    }

    // The keys of the claims the arrows go over, from the top.
    pub fn page_order(&self, id: &str, cx: &App) -> Vec<String> {
        let Some(page) = self.page(id, cx) else {
            return Vec::new();
        };
        let data = self.page_data(id, &page, cx);
        let older = data.older.iter().filter(|_| self.older_open);
        let claims = data.groups.iter().flat_map(|g| &g.claims).chain(older);
        claims.map(|c| key(&c.fact)).collect()
    }

    fn page_data(&self, id: &str, page: &Row, cx: &App) -> Rc<PageData> {
        self.page_data.get((self.hub.read(cx).stamp(), id.to_string()), || {
            let (now, facts) = (now_ms(), self.rows("facts", cx));
            let pid = Some(id);
            let claim = |fact| Claim { fact, old: Vec::new() };
            let groups = rules::page_claims(facts, pid, now);
            PageData {
                shared: groups.iter().map(|g| rules::shared_source(&g.claims)).collect(),
                groups,
                older: rules::older_claims(facts, pid, now).into_iter().map(claim).collect(),
                stale: rules::stale_claims(facts, pid, now),
                pending: rules::proposals(facts)
                    .into_iter()
                    .filter(|f| page_of(f) == pid)
                    .cloned()
                    .collect(),
                mentions: Mentions::new(self.rows("items", cx), self.rows("meetings", cx), text(page, "title")),
            }
        })
    }

    fn page_head(&self, page: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let archived = state(page) == Some("retired");
        let lib = self.library(cx);
        let changed = lib.lines.get(&key(page)).map(|l| l.changed).filter(|at| *at > 0);
        let sub = if archived {
            Some("Archived".to_string())
        } else {
            changed.map(|at| format!("Changed {}", day(at, now_ms())))
        };
        let mut more = vec![entry("Ask", "sparkle", cx, |w, window, cx| w.start_ask(window, cx))];
        if !archived {
            let row = page.clone();
            more.push(entry("Archive", "archive", cx, move |w, window, cx| {
                w.archive(&row, window, cx)
            }));
        }
        kit::title_bar(page_title(page), sub, &c)
            .child(
                kit::button("wiki-propose", "Propose", &c)
                    .on_click(cx.listener(|w, _, window, cx| w.start_draft(window, cx))),
            )
            .child(menu::more("wiki-more", more))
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
        let rests = self.rest.now(cx);
        kit::section(format!("{} proposed", plural(pending.len(), "claim")), &c)
            .px(px(0.))
            .child(
                small("wiki-reject-all", "Reject all")
                    .disabled(rests)
                    .on_click(cx.listener(move |w, _, _, cx| w.decide(&r, false, None, cx))),
            )
            .child(
                small("wiki-approve-all", "Approve all")
                    .primary()
                    .disabled(rests)
                    .on_click(cx.listener(move |w, _, _, cx| w.decide(&a, true, None, cx))),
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
            let gone = kit::body().child(muted("This page is gone", &c));
            return kit::held(back(cx), gone).into_any_element();
        };
        let data = self.page_data(id, &page, cx);
        let summary = text(&page, "summary").to_string();
        let mut items: Vec<(Item, String, Option<FocusHandle>)> = vec![];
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
            let open = self.desk.editing.as_ref() == Some(k) || self.desk.contesting.as_ref() == Some(k);
            open.then(|| self.desk.edit.input.focus_handle(cx))
        };
        for (g, group) in data.groups.iter().enumerate() {
            items.push((Item::Heading(g), format!("heading:{}", group.heading), None));
            for (i, claim) in group.claims.iter().enumerate() {
                let k = key(&claim.fact);
                let focus = field(&k);
                items.push((Item::Claim(g, i), format!("claim:{k}"), focus));
            }
            if data.shared[g].is_some() {
                items.push((Item::Source(g), format!("source:{}", group.heading), None));
            }
        }
        if !data.older.is_empty() {
            items.push((Item::OlderHead, "older".into(), None));
            for (i, claim) in data.older.iter().enumerate().filter(|_| self.older_open) {
                let k = key(&claim.fact);
                let focus = field(&k);
                items.push((Item::Older(i), format!("claim:{k}"), focus));
            }
        }
        if data.groups.is_empty() && data.older.is_empty() && !self.drafting {
            items.push((Item::Empty, "empty".into(), None));
        }
        let at = self.cursor.as_ref().map(|k| format!("claim:{k}"));
        let cursor = at.and_then(|k| items.iter().position(|i| i.1 == k));
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, cursor);
        let title = page_title(&page);
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(back(cx))
            .child(self.page_head(&page, cx));
        let row = move |w: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let gap = if i == 0 { tokens::SPACE_4 } else { GAP };
            let above = |i: usize| if i == 0 { tokens::SPACE_4 } else { px(0.) };
            let el = match items[i] {
                Item::Draft => {
                    let icon = kit::icon("add", px(14.), c.fg_muted);
                    in_column(w.field_el(icon, &w.draft.input, &c), gap)
                }
                Item::Ask => {
                    let icon = kit::icon("sparkle", px(14.), c.accent);
                    in_column(w.field_el(icon, &w.ask.input, &c), gap)
                }
                Item::Summary => in_column(
                    div()
                        .text_size(tokens::TEXT_READING)
                        .line_height(px(23.))
                        .text_color(c.fg_muted)
                        .child(summary.clone()),
                    gap,
                ),
                Item::Pending => in_column(w.pending_el(&data.pending, cx), gap),
                Item::Heading(g) => in_column(heading(data.groups[g].heading.clone(), &c), gap),
                Item::Claim(g, i) => {
                    let shared = data.shared[g].is_some();
                    let el = w.claim_el(&data.groups[g].claims[i], &title, &data, shared, cx);
                    in_column(el, above(i))
                }
                Item::Source(g) => in_column(
                    div()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .children(data.shared[g].as_ref().map(|s| format!("From {s}"))),
                    tokens::SPACE_4,
                ),
                Item::OlderHead => in_column(
                    heading("Older", &c).child(
                        small("wiki-older", if w.older_open { "Hide" } else { "Show" }).on_click(cx.listener(
                            |w, _, _, cx| {
                                w.older_open = !w.older_open;
                                cx.notify();
                            },
                        )),
                    ),
                    gap,
                ),
                Item::Older(i) => in_column(w.claim_el(&data.older[i], &title, &data, false, cx), above(i)),
                Item::Empty => {
                    let text = "Press Propose to write the first one. It waits in Review until you approve it.";
                    in_column(kit::empty_state("book", "No claims yet", text, &c), gap)
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        let list = self.list.view(cx.processor(row));
        kit::held(head, list).into_any_element()
    }
}
