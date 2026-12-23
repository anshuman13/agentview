// How the Board draws: the head with the layout and the filter menu, columns (or lanes by repo, or the list) of cards,
// the line for what is hidden and the open card over them.
use crate::theme::kit::Tip as _;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::rules::{
    BoardView, COLUMNS, Card, column_label, hidden_line, lanes, repo_name, token_chip, token_total, wip,
};
use super::{Board, CONTEXT};
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, kit, tokens};

// The columns share the page's width down to this, then the board scrolls.
const COLUMN_MIN: f32 = 190.;
const SHEET_W: Pixels = px(480.);

// The least width of a row of columns: without it the row is as wide as the page, which then has nothing to scroll to.
fn row_width(columns: usize) -> Pixels {
    let n = columns as f32;
    px(COLUMN_MIN) * n + tokens::SPACE_12 * (n - 1.).max(0.) + px(64.)
}

// An entry of the filter menu that changes the saved view.
fn choice(
    label: impl Into<SharedString>,
    on: bool,
    cx: &Context<Board>,
    set: impl Fn(&mut BoardView) + 'static,
) -> Entry {
    let me = cx.entity().downgrade();
    Entry::toggle(label, on, move |_, cx| {
        let _ = me.update(cx, |b, cx| b.save_view(|v| set(v), cx));
    })
}

impl Board {
    // Which cards show and how: the repo, the order, lanes, and since when the done ones.
    fn filter_el(&self, v: &BoardView, cards: &[Card], cx: &Context<Self>) -> impl IntoElement + use<> {
        let mut repos: Vec<&String> = cards.iter().filter_map(|c| c.repo.as_ref()).collect();
        repos.sort();
        repos.dedup();
        let mut entries = Vec::new();
        if !repos.is_empty() {
            entries.push(choice("All repos", v.repo.is_none(), cx, |v| v.repo = None));
        }
        for repo in repos {
            let to = repo.clone();
            entries.push(choice(repo_name(repo), v.repo.as_ref() == Some(repo), cx, move |v| {
                v.repo = Some(to.clone());
            }));
        }
        let orders = [
            ("manual", "Manual order"),
            ("priority", "By priority"),
            ("newest", "Newest first"),
        ];
        for (i, (order, label)) in orders.into_iter().enumerate() {
            let entry = choice(label, v.order == order, cx, move |v| v.order = order.into());
            entries.push(if i == 0 { entry.apart() } else { entry });
        }
        if v.layout != "list" {
            let next = if v.rows == "repo" { "none" } else { "repo" };
            entries.push(choice("Lanes by repo", v.rows == "repo", cx, move |v| v.rows = next.into()).apart());
        }
        let periods = [
            ("week", "Done this week"),
            ("month", "Done this month"),
            ("all", "All that is done"),
        ];
        for (i, (period, label)) in periods.into_iter().enumerate() {
            let entry = choice(label, v.period == period, cx, move |v| v.period = period.into());
            entries.push(if i == 0 { entry.apart() } else { entry });
        }
        let plain = v.repo.is_none() && v.order == "manual" && !v.has_lanes() && v.period == "week";
        menu::filter_on("board-filter", !plain, entries)
    }

    fn head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let v = &shown.view;
        let layout = |id: &'static str, value: &'static str, label: &'static str| {
            kit::seg_item(id, label, (v.layout == "list") == (value == "list"), &c)
                .on_click(cx.listener(move |b, _, _, cx| b.save_view(|v| v.layout = value.into(), cx)))
        };
        let layouts = kit::segmented(
            [
                layout("board-layout-board", "board", "Board"),
                layout("board-layout-list", "list", "List"),
            ],
            &c,
        );
        let bar = kit::title_bar("Board", None, &c)
            .child(layouts)
            .child(self.filter_el(v, &shown.cards, cx))
            .child(
                kit::primary("board-new", "Add card", "add", &c)
                    .on_click(cx.listener(|b, _, window, cx| b.add_idea(window, cx))),
            );
        div()
            .w_full()
            .px(px(32.))
            .pt(tokens::SPACE_24)
            .pb(tokens::SPACE_16)
            // Over the list, which is as wide as any page's.
            .when(v.layout == "list", |d| d.max_w(kit::COLUMN_W).mx_auto())
            .child(bar)
    }

    // What is hidden, with the way to show it.
    fn foot(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let said = hidden_line(&shown.view.hidden, &shown.cards, shown.hidden)?;
        let all = kit::action("board-show-all", "Show all", "eye", &c).on_click(cx.listener(|b, _, _, cx| {
            b.save_view(
                |v| {
                    v.period = "all".into();
                    v.repo = None;
                    v.hidden.clear();
                },
                cx,
            )
        }));
        Some(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(px(32.))
                .py(tokens::SPACE_8)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(said)
                .child(all),
        )
    }

    fn card_el(&self, card: &Card, lanes: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let v = &shown.view;
        let info = self.info.get(&card.id);
        let has = |f: &str| v.fields.iter().any(|x| x == f);
        let repo = (has("repo") && !lanes)
            .then(|| card.repo.as_deref().map(repo_name))
            .flatten();
        let prio = has("priority").then(|| card.priority.filter(|p| *p > 0.0)).flatten();
        let spec = if has("spec") {
            match info.and_then(|i| i.get("spec")) {
                Some(s) if s.get("missing").is_some() => Some(("Spec missing".to_string(), c.err)),
                Some(s) => Some((
                    format!(
                        "{} of {} tasks",
                        s.get("done").and_then(Value::as_i64).unwrap_or(0),
                        s.get("total").and_then(Value::as_i64).unwrap_or(0)
                    ),
                    c.fg_muted,
                )),
                None => None,
            }
        } else {
            None
        };
        // An estimate alone says nothing yet.
        let used = token_total(info.and_then(|i| i.get("tokens")));
        let chip = (has("tokens") && used > 0.0)
            .then(|| token_chip(Some(used), card.est))
            .flatten();
        let picked = self.cursor.as_deref() == Some(card.id.as_str());
        let id = card.id.clone();
        let foot = repo.is_some() || prio.is_some() || spec.is_some() || chip.is_some();
        div()
            .id(SharedString::from(format!("card-{}", card.id)))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_12)
            .py(px(10.))
            .rounded(px(10.))
            .border_1()
            .border_color(if picked { c.accent } else { c.border_card })
            .bg(c.surf_bg)
            .shadow_xs()
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .when(picked && self.adding.is_none(), |d| self.reveal.mark(d))
            .child(
                div()
                    .text_color(c.fg_strong)
                    .line_height(px(19.))
                    .line_clamp(4)
                    .text_ellipsis()
                    .child(if card.title.is_empty() {
                        "Untitled".to_string()
                    } else {
                        card.title.clone()
                    }),
            )
            .when(foot, |d| {
                d.child(
                    div()
                        .flex()
                        .flex_wrap()
                        .items_center()
                        .gap(tokens::SPACE_6)
                        .children(prio.map(|p| kit::pill(format!("P{p}"), if p <= 1.0 { c.err } else { c.warn })))
                        .children(repo.map(|r| {
                            div()
                                .flex()
                                .flex_none()
                                .max_w_full()
                                .items_center()
                                .gap(tokens::SPACE_4)
                                .child(kit::icon("repo", px(12.), c.fg_muted))
                                .child(kit::meta(r, c.fg_muted).flex_initial().max_w_full())
                        }))
                        .children(spec.map(|(t, col)| kit::meta(t, col).max_w_full()))
                        .children(chip.map(|ch| {
                            kit::meta(ch.text, if ch.over { c.err } else { c.fg_muted })
                                .max_w_full()
                                .ml_auto()
                        })),
                )
            })
            .on_click(cx.listener(move |b, _, window, cx| b.open(&id, window, cx)))
    }

    // `lane` is the repo of the lane the column is drawn in, None without lanes.
    fn column_el(
        &self,
        col: &'static str,
        cards: &[Card],
        lane: Option<&Option<String>>,
        cx: &mut Context<Self>,
    ) -> Div {
        let lanes = lane.is_some();
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let v = &shown.view;
        let count = wip(cards.len(), v.limit(col));
        let repo = lane.cloned().unwrap_or_else(|| v.repo.clone());
        let adding = self.adding == Some(col) && lane.is_none_or(|l| *l == self.add_repo);
        let head = div()
            .id(SharedString::from(format!("board-head-{col}")))
            .group(kit::ROW_GROUP)
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .h(px(28.))
            .px(tokens::SPACE_4)
            .when(col == "building", |d| {
                d.child(div().flex_none().size(px(8.)).rounded_full().bg(c.agent))
            })
            .child(
                div()
                    .text_size(tokens::TEXT_SMALL)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(column_label(col)),
            )
            .child(match count {
                Some(w) => kit::meta(w.text, if w.over { c.err } else { c.fg_muted }),
                None => kit::meta(cards.len().to_string(), c.fg_muted),
            })
            .child(div().flex_1())
            .when(!lanes, |d| {
                d.child(
                    kit::hover_button(SharedString::from(format!("board-hide-{col}")), "eye-closed", &c)
                        .size(px(24.))
                        .tip("Hide column")
                        .on_click(cx.listener(move |b, _, _, cx| b.save_view(|v| v.hidden.push(col.to_string()), cx))),
                )
            })
            .child(
                kit::icon_button(SharedString::from(format!("board-add-{col}")), "add", &c)
                    .size(px(24.))
                    .tip("Add card")
                    .on_click(cx.listener(move |b, _, window, cx| b.start_add(col, repo.clone(), window, cx))),
            );
        let field = adding.then(|| {
            self.reveal
                .mark(div())
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_6)
                .rounded(px(10.))
                .border_1()
                .border_color(c.accent)
                .bg(c.card)
                .child(Input::new(&self.add.input).appearance(false))
        });
        div()
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_8)
            .rounded(tokens::R_CARD)
            .bg(c.card.opacity(0.5))
            .border_1()
            .border_color(c.border.opacity(0.6))
            .child(head)
            .children(field)
            .children(cards.iter().map(|card| self.card_el(card, lanes, cx)))
            .when(cards.is_empty() && !adding, |d| {
                d.child(
                    div()
                        .flex()
                        .items_center()
                        .justify_center()
                        .h(px(56.))
                        .rounded(px(10.))
                        .border_1()
                        .border_dashed()
                        .border_color(c.border)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child("No cards"),
                )
            })
    }

    fn columns_el(&self, cols: &[(&'static str, Vec<Card>)], cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let v = &shown.view;
        if v.layout == "list" {
            let mut els: Vec<AnyElement> = Vec::new();
            for (col, cards) in cols {
                els.push(self.column_el(col, cards, None, cx).w_full().into_any_element());
            }
            return div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_16)
                .w_full()
                .max_w(kit::COLUMN_W)
                .mx_auto()
                .px(px(32.))
                .children(els)
                .into_any_element();
        }
        let all: Vec<Card> = cols.iter().flat_map(|(_, cs)| cs.iter().cloned()).collect();
        if !v.has_lanes() || all.is_empty() {
            let els: Vec<Div> = cols
                .iter()
                .map(|(col, cards)| self.column_el(col, cards, None, cx).flex_1().min_w(px(COLUMN_MIN)))
                .collect();
            return div()
                .flex()
                .items_start()
                .w_full()
                .min_w(row_width(cols.len()))
                .gap(tokens::SPACE_12)
                .px(px(32.))
                .children(els)
                .into_any_element();
        }
        let mut els: Vec<AnyElement> = Vec::new();
        for lane in lanes(&all) {
            let name = lane.as_deref().map_or("No repo".to_string(), repo_name);
            els.push(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(px(36.))
                    .text_size(tokens::TEXT_HEADLINE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(kit::icon("repo", px(15.), c.fg_muted))
                    .child(name)
                    .into_any_element(),
            );
            let row: Vec<Div> = cols
                .iter()
                .map(|(col, cards)| {
                    let mine: Vec<Card> = cards.iter().filter(|x| x.repo == lane).cloned().collect();
                    self.column_el(col, &mine, Some(&lane), cx)
                        .flex_1()
                        .min_w(px(COLUMN_MIN))
                })
                .collect();
            els.push(
                div()
                    // The columns repeat in every lane, so the lane keeps their ids apart: a shared id loses clicks.
                    .id(SharedString::from(format!(
                        "lane-{}",
                        lane.as_deref().unwrap_or_default()
                    )))
                    .flex()
                    .items_start()
                    .w_full()
                    .min_w(row_width(cols.len()))
                    .gap(tokens::SPACE_12)
                    .px(px(32.))
                    .children(row)
                    .into_any_element(),
            );
        }
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .children(els)
            .into_any_element()
    }

    // The open card in the middle of the page; a click beside it closes it.
    fn sheet_el(&self, card: &Card, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let moves = COLUMNS.iter().map(|col| {
            let card = card.clone();
            kit::chip(
                SharedString::from(format!("sheet-col-{col}")),
                column_label(col),
                *col == card.column,
                &c,
            )
            .on_click(cx.listener(move |b, _, _, cx| b.move_card(&card, col, usize::MAX, cx)))
        });
        let prio = (0..=3).map(|p| {
            let on = card.priority.unwrap_or(0.0) as i64 == p;
            let card = card.clone();
            kit::seg_item(
                SharedString::from(format!("sheet-p-{p}")),
                if p == 0 { "None".to_string() } else { format!("P{p}") },
                on,
                &c,
            )
            .on_click(cx.listener(move |b, _, _, cx| b.set_priority(&card, p, cx)))
        });
        let info = self.info.get(&card.id);
        let tokens_line = token_chip(Some(token_total(info.and_then(|i| i.get("tokens")))), card.est).map(|ch| ch.text);
        let mut facts: Vec<(&str, &str, String)> = Vec::new();
        if let Some(r) = card.repo.as_deref() {
            facts.push(("repo", "Repo", repo_name(r)));
        }
        if let Some(s) = card.spec.as_deref() {
            facts.push(("file", "Spec", s.to_string()));
        }
        if let Some(t) = tokens_line {
            facts.push(("zap", "Tokens", t));
        }
        if !card.chats.is_empty() {
            facts.push(("comment-discussion", "Chats", card.chats.len().to_string()));
        }
        let fact_rows: Vec<AnyElement> = facts
            .into_iter()
            .map(|(icon, label, value)| {
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .h(px(36.))
                    .px(tokens::SPACE_12)
                    .child(kit::icon(icon, px(14.), c.fg_muted))
                    .child(div().flex_1().text_color(c.fg).child(label))
                    .child(kit::meta(value, c.fg_muted))
                    .into_any_element()
            })
            .collect();
        let (drop, remove) = (card.clone(), card.clone());
        let title_line = self.title.line(
            "card-title-line",
            &card.title,
            cx.listener(|b, mine, window, cx| b.settle_title(*mine, window, cx)),
            &c,
            cx,
        );
        let sheet = div()
            .id("sheet")
            .debug_selector(|| "board-sheet".into())
            .occlude()
            .flex()
            .flex_col()
            .w(SHEET_W)
            .max_w_full()
            .max_h_full()
            .gap(tokens::SPACE_16)
            .p(tokens::SPACE_16)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_lg()
            .child(
                div()
                    .flex()
                    .items_center()
                    .child(
                        div()
                            .flex_1()
                            .text_size(tokens::TEXT_SMALL)
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_muted)
                            .child("Card"),
                    )
                    .child(
                        kit::icon_button("sheet-close", "close", &c)
                            .on_click(cx.listener(|b, _, window, cx| b.close_sheet(window, cx))),
                    ),
            )
            // In a low window the card scrolls, and Drop and Delete stay in reach.
            .child(
                div()
                    .id("sheet-body")
                    .flex_initial()
                    .min_h_0()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(tokens::SPACE_16)
                            .child(
                                div()
                                    .text_size(tokens::TEXT_HEADLINE)
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(Input::new(&self.title.input).appearance(false)),
                            )
                            .children(title_line)
                            .child(kit::group(
                                kit::section("Column", &c),
                                div().flex().flex_wrap().gap(tokens::SPACE_6).children(moves),
                            ))
                            .child(kit::group(
                                kit::section("Priority", &c),
                                div().flex().child(kit::segmented(prio, &c)),
                            ))
                            .when(!fact_rows.is_empty(), |d| {
                                d.child(kit::list(fact_rows, tokens::SPACE_12, &c).bg(c.surf_overlay))
                            }),
                    ),
            )
            .child(
                div()
                    .flex()
                    .gap(tokens::SPACE_4)
                    .when(card.column != "dropped", |d| {
                        d.child(
                            kit::action("sheet-drop", "Drop", "circle-slash", &c)
                                .on_click(cx.listener(move |b, _, _, cx| b.drop_card(&drop, cx))),
                        )
                    })
                    .child(div().flex_1())
                    .child(
                        kit::action("sheet-delete", "Delete", "trash", &c)
                            .text_color(c.err)
                            .on_click(cx.listener(move |b, _, _, cx| b.remove(&remove, cx))),
                    ),
            );
        div()
            .id("sheet-layer")
            .occlude()
            .absolute()
            .inset_0()
            .flex()
            .items_center()
            .justify_center()
            .p(tokens::SPACE_24)
            .bg(c.surf_bg.opacity(0.6))
            .on_click(cx.listener(|b, _, window, cx| b.close_sheet(window, cx)))
            .child(sheet)
    }
}

impl Render for Board {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let shown = self.shown(cx);
        let empty = shown.cards.is_empty() && self.adding.is_none();
        let body = if empty {
            let text = "Cards are the work you plan, from an idea to done.";
            self.hub
                .read(cx)
                .empty_state("project", "No cards yet", text, &c)
                .mx(px(32.))
                .into_any_element()
        } else {
            self.columns_el(&shown.columns, cx)
        };
        let sheet = self.sheet_card(cx).map(|card| self.sheet_el(&card, cx));
        let foot = self.foot(cx);
        let close = cx.listener(|b, undo: &bool, _, cx| b.close_note(*undo, cx));
        let note = self.note.el("board-note", close, &c);
        let page = div()
            .relative()
            .flex()
            .flex_col()
            .size_full()
            .child(self.head(cx))
            .child(
                kit::sideways(div().id("board-scroll"), &self.reveal.scroll)
                    .flex_1()
                    .min_h_0()
                    .overflow_scroll()
                    .pb(tokens::SPACE_16)
                    .child(body),
            )
            .children(foot)
            .children(sheet);
        div()
            .id("board")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|b, _: &super::Up, _, cx| b.step(0, -1, cx)))
            .on_action(cx.listener(|b, _: &super::Down, _, cx| b.step(0, 1, cx)))
            .on_action(cx.listener(|b, _: &super::Left, _, cx| b.step(-1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::Right, _, cx| b.step(1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::MoveUp, _, cx| b.shift(0, -1, cx)))
            .on_action(cx.listener(|b, _: &super::MoveDown, _, cx| b.shift(0, 1, cx)))
            .on_action(cx.listener(|b, _: &super::MoveLeft, _, cx| b.shift(-1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::MoveRight, _, cx| b.shift(1, 0, cx)))
            .on_action(cx.listener(|b, _: &super::Open, window, cx| {
                if let Some(id) = b.cursor.clone() {
                    b.open(&id, window, cx);
                }
            }))
            .on_action(cx.listener(Self::back))
            .size_full()
            .child(kit::noted(page, note))
    }
}
