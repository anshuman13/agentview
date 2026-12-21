// How the Board draws: the head with the view choices, the hidden-columns row, columns (or lanes by repo, or the
// list) of cards, the hidden-cards line and the card sheet beside them.
use gpui_kit::component::input::Input;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::rules::{
    COLUMNS, Card, ORDERS, PERIODS, column_label, hidden_text, lanes, repo_name, token_chip, token_total, wip,
};
use super::{Board, CONTEXT};
use crate::hub::meetings::list::muted;
use crate::hub::sheet_alone;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const COLUMN_W: f32 = 260.;
const SHEET_W: Pixels = px(340.);

// The full width of a row of columns: without it the row is as wide as the page, which then has nothing to scroll to.
fn row_width(columns: usize) -> Pixels {
    let n = columns as f32;
    px(COLUMN_W) * n + tokens::SPACE_12 * (n - 1.).max(0.) + px(64.)
}

fn next_of<'a>(all: &[&'a str], now: &str) -> &'a str {
    let i = all.iter().position(|x| *x == now).map_or(0, |i| (i + 1) % all.len());
    all[i]
}

fn title_case(s: &str) -> String {
    let mut c = s.chars();
    c.next().map_or(String::new(), |f| f.to_uppercase().chain(c).collect())
}

fn tone(col: &str, c: &Colors) -> Hsla {
    match col {
        "planned" => c.accent,
        "building" => c.accent,
        "check" => c.warn,
        "done" => c.ok,
        "dropped" => c.border_strong,
        _ => c.fg_muted,
    }
}

fn dot(color: Hsla) -> Div {
    div().flex_none().size(px(8.)).rounded_full().bg(color)
}

impl Board {
    fn head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
        let cards = self.cards(cx);
        let n = cards.len();
        let mut repos: Vec<String> = cards.into_iter().filter_map(|c| c.repo).collect();
        repos.sort();
        repos.dedup();
        let repo_label = v.repo.as_deref().map_or("All repos".to_string(), repo_name);
        let layout = |id: &'static str, value: &'static str, label: &'static str| {
            kit::seg_item(id, label, (v.layout == "list") == (value == "list"), &c)
                .on_click(cx.listener(move |b, _, _, cx| b.save_view(|v| v.layout = value.into(), cx)))
        };
        let bar = div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_4)
            .child(kit::segmented(
                [
                    layout("board-layout-board", "board", "Board"),
                    layout("board-layout-list", "list", "List"),
                ],
                &c,
            ))
            .child(div().w(tokens::SPACE_4))
            .when(v.layout != "list", |d| {
                d.child(
                    kit::action(
                        "board-rows",
                        if v.rows == "repo" { "Lanes by repo" } else { "No lanes" },
                        "split-horizontal",
                        &c,
                    )
                    .on_click(cx.listener(|b, _, _, cx| {
                        b.save_view(
                            |v| v.rows = if v.rows == "repo" { "none".into() } else { "repo".into() },
                            cx,
                        )
                    })),
                )
            })
            .child(
                kit::action(
                    "board-order",
                    format!("Order: {}", title_case(&v.order)),
                    "list-filter",
                    &c,
                )
                .on_click(cx.listener(|b, _, _, cx| b.save_view(|v| v.order = next_of(&ORDERS, &v.order).into(), cx))),
            )
            .child(
                kit::action(
                    "board-period",
                    format!("Done: {}", title_case(&v.period)),
                    "history",
                    &c,
                )
                .on_click(
                    cx.listener(|b, _, _, cx| b.save_view(|v| v.period = next_of(&PERIODS, &v.period).into(), cx)),
                ),
            )
            .when(!repos.is_empty(), |d| {
                d.child(
                    kit::action("board-repo", repo_label, "repo", &c).on_click(cx.listener(move |b, _, _, cx| {
                        let repos = repos.clone();
                        b.save_view(
                            move |v| {
                                let i = v.repo.as_ref().and_then(|r| repos.iter().position(|x| x == r));
                                v.repo = match i {
                                    None => repos.first().cloned(),
                                    Some(i) => repos.get(i + 1).cloned(),
                                };
                            },
                            cx,
                        )
                    })),
                )
            });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .px(px(32.))
            .pt(px(32.))
            .pb(tokens::SPACE_16)
            .child(
                kit::title_bar(
                    "Board",
                    Some(format!("{n} {}", if n == 1 { "card" } else { "cards" })),
                    &c,
                )
                .child(
                    kit::primary("board-new", "Add card", "add", &c)
                        .on_click(cx.listener(|b, _, window, cx| b.add_idea(window, cx))),
                ),
            )
            .child(bar)
    }

    fn rail(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
        if v.hidden.is_empty() {
            return None;
        }
        let cards = self.cards(cx);
        let buttons = v.hidden.iter().map(|col| {
            let n = cards.iter().filter(|c| c.column == col.as_str()).count();
            let col = col.clone();
            kit::action(
                SharedString::from(format!("board-show-{col}")),
                format!("{} {n}", column_label(&col)),
                "eye",
                &c,
            )
            .on_click(cx.listener(move |b, _, _, cx| {
                let col = col.clone();
                b.save_view(move |v| v.hidden.retain(|h| *h != col), cx)
            }))
        });
        Some(
            div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(tokens::SPACE_4)
                .px(px(32.))
                .pb(tokens::SPACE_12)
                .child(
                    div()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child("Hidden"),
                )
                .children(buttons),
        )
    }

    fn card_el(&self, card: &Card, lanes: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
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
        let chip = has("tokens")
            .then(|| token_chip(Some(token_total(info.and_then(|i| i.get("tokens")))), card.est))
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
            .border_color(if picked { c.accent } else { c.card_border })
            .bg(c.card)
            .shadow_xs()
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .when(picked && self.adding.is_none(), |d| self.reveal.mark(d))
            .child(
                div()
                    .text_color(c.fg_strong)
                    .line_height(px(19.))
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
                                .items_center()
                                .gap(tokens::SPACE_4)
                                .child(kit::icon("repo", px(12.), c.fg_muted))
                                .child(kit::meta(r, c.fg_muted))
                        }))
                        .children(spec.map(|(t, col)| kit::meta(t, col)))
                        .child(div().flex_1())
                        .children(chip.map(|ch| kit::meta(ch.text, if ch.over { c.err } else { c.fg_muted }))),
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
        let v = self.view(cx);
        let count = wip(cards.len(), v.limit(col));
        let repo = lane.cloned().unwrap_or_else(|| v.repo.clone());
        let adding = self.adding == Some(col) && lane.is_none_or(|l| *l == self.add_repo);
        let head = div()
            .id(SharedString::from(format!("board-head-{col}")))
            .group(kit::ROW_GROUP)
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(px(28.))
            .px(tokens::SPACE_4)
            .child(dot(tone(col, &c)))
            .child(
                div()
                    .text_size(tokens::TEXT_SMALL)
                    .font_weight(FontWeight::SEMIBOLD)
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
                        .tooltip(|w, cx| Tooltip::new("Hide column").build(w, cx))
                        .on_click(cx.listener(move |b, _, _, cx| b.save_view(|v| v.hidden.push(col.to_string()), cx))),
                )
            })
            .child(
                kit::icon_button(SharedString::from(format!("board-add-{col}")), "add", &c)
                    .size(px(24.))
                    .tooltip(|w, cx| Tooltip::new("Add card").build(w, cx))
                    .on_click(cx.listener(move |b, _, window, cx| b.start_add(col, repo.clone(), window, cx))),
            );
        let field = adding.then(|| {
            self.reveal
                .mark(div())
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_6)
                .rounded(px(10.))
                .border_1()
                .border_color(c.accent_fill)
                .bg(c.card)
                .child(Input::new(&self.add).appearance(false))
        });
        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(px(COLUMN_W))
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_8)
            .rounded(tokens::R_CARD)
            .bg(c.card.opacity(0.5))
            .border_1()
            .border_color(c.card_border.opacity(0.6))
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
                        .border_color(c.card_border)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child("No cards"),
                )
            })
    }

    fn columns_el(&self, cols: &[(&'static str, Vec<Card>)], cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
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
                .map(|(col, cards)| self.column_el(col, cards, None, cx))
                .collect();
            return div()
                .flex()
                .items_start()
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
                    .font_weight(FontWeight::SEMIBOLD)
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

    fn sheet_el(&self, card: &Card, cx: &mut Context<Self>) -> Div {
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
        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(if sheet_alone(self.room, SHEET_W) {
                self.room
            } else {
                SHEET_W
            })
            .h_full()
            .gap(tokens::SPACE_16)
            .p(tokens::SPACE_16)
            .border_l_1()
            .border_color(c.card_border)
            .bg(c.card)
            .child(
                div()
                    .flex()
                    .items_center()
                    .child(
                        div()
                            .flex_1()
                            .text_size(tokens::TEXT_SMALL)
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(c.fg_muted)
                            .child("Card"),
                    )
                    .child(
                        kit::icon_button("sheet-close", "close", &c)
                            .on_click(cx.listener(|b, _, window, cx| b.close_sheet(window, cx))),
                    ),
            )
            .child(
                div()
                    .text_size(tokens::TEXT_HEADLINE)
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(Input::new(&self.title).appearance(false)),
            )
            .child(kit::group(
                kit::section("Column", &c),
                div().flex().flex_wrap().gap(tokens::SPACE_6).children(moves),
            ))
            .child(kit::group(
                kit::section("Priority", &c),
                div().flex().child(kit::segmented(prio, &c)),
            ))
            .when(!fact_rows.is_empty(), |d| {
                d.child(kit::list(fact_rows, tokens::SPACE_12, &c).bg(c.surf_bg))
            })
            .child(div().flex_1())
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
            )
    }

    fn note_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let n = self.note.clone()?;
        Some(
            div().flex().px(px(32.)).pb(tokens::SPACE_12).child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .pl(tokens::SPACE_12)
                    .pr(tokens::SPACE_4)
                    .py(tokens::SPACE_2)
                    .rounded_full()
                    .border_1()
                    .border_color(c.card_border)
                    .bg(c.card)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg)
                    .child(n)
                    .when(self.undo.is_some(), |d| {
                        d.child(
                            kit::action("board-undo", "Undo", "history", c)
                                .on_click(cx.listener(|b, _, _, cx| b.undo_last(cx))),
                        )
                    })
                    .child(
                        kit::icon_button("board-note-close", "close", c)
                            .size(px(24.))
                            .on_click(cx.listener(|b, _, _, cx| {
                                b.note = None;
                                b.undo = None;
                                cx.notify();
                            })),
                    ),
            ),
        )
    }
}

impl Render for Board {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let status = (!hub.ready || !hub.message.is_empty()).then(|| hub.message.clone());
        let (cols, hidden) = self.columns(cx);
        let empty = self.cards(cx).is_empty() && self.adding.is_none();
        let body = if empty {
            div()
                .flex()
                .flex_col()
                .items_center()
                .gap(tokens::SPACE_8)
                .mx(px(32.))
                .mt(tokens::SPACE_24)
                .py(px(40.))
                .rounded(tokens::R_CARD)
                .border_1()
                .border_dashed()
                .border_color(c.card_border)
                .child(kit::tile("project", c.accent))
                .child(
                    div()
                        .text_size(tokens::TEXT_HEADLINE)
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(c.fg_strong)
                        .child("No cards yet"),
                )
                .child(
                    div()
                        .text_color(c.fg_muted)
                        .child("Cards are the work you plan, from an idea to done"),
                )
                .child(
                    kit::action("board-first", "Add a card", "add", &c)
                        .on_click(cx.listener(|b, _, window, cx| b.add_idea(window, cx))),
                )
                .into_any_element()
        } else {
            self.columns_el(&cols, cx)
        };
        let sheet = self.sheet_card(cx).map(|card| self.sheet_el(&card, cx));
        let hidden_line = (hidden > 0).then(|| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(px(32.))
                .py(tokens::SPACE_8)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(hidden_text(hidden))
                .child(
                    kit::action("board-show-all", "Show all", "eye", &c).on_click(cx.listener(|b, _, _, cx| {
                        b.save_view(
                            |v| {
                                v.period = "all".into();
                                v.repo = None;
                            },
                            cx,
                        )
                    })),
                )
        });
        let alone = sheet.is_some() && sheet_alone(self.room, SHEET_W);
        let rail = self.rail(cx);
        let note = self.note_el(&c, cx);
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
            .flex()
            .size_full()
            .when(!alone, |d| {
                d.child(
                    div()
                        .flex()
                        .flex_col()
                        .flex_1()
                        .min_w_0()
                        .h_full()
                        .children(
                            status
                                .filter(|s| !s.is_empty())
                                .map(|s| muted(s, &c).px(px(32.)).pt(tokens::SPACE_12)),
                        )
                        .child(self.head(cx))
                        .children(rail)
                        .children(note)
                        .child(
                            div()
                                .id("board-scroll")
                                .flex_1()
                                .min_h_0()
                                .overflow_scroll()
                                .track_scroll(&self.reveal.scroll)
                                .pb(tokens::SPACE_16)
                                .child(body),
                        )
                        .children(hidden_line),
                )
            })
            .children(sheet)
    }
}
