// How the Board draws: the head with the view choices, the hidden-columns row, columns (or lanes by repo, or the
// list) of cards, the hidden-cards line and the card sheet beside them.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::rules::{
    COLUMNS, Card, ORDERS, PERIODS, column_label, hidden_text, lanes, repo_name, token_chip, token_total, wip,
};
use super::{Board, CONTEXT};
use crate::hub::meetings::list::{header, muted};
use crate::hub::wiki::index::small;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

const COLUMN_W: f32 = 260.;

fn next_of<'a>(all: &[&'a str], now: &str) -> &'a str {
    let i = all.iter().position(|x| *x == now).map_or(0, |i| (i + 1) % all.len());
    all[i]
}

fn title_case(s: &str) -> String {
    let mut c = s.chars();
    c.next().map_or(String::new(), |f| f.to_uppercase().chain(c).collect())
}

impl Board {
    fn head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
        let mut repos: Vec<String> = self.cards(cx).into_iter().filter_map(|c| c.repo).collect();
        repos.sort();
        repos.dedup();
        let repo_label = v.repo.as_deref().map_or("All repos".to_string(), repo_name);
        let choice = |id: &'static str, label: String| small(id, label);
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_8)
            .child(div().flex_1().text_color(c.fg_strong).child("Board"))
            .child(
                choice("board-layout", title_case(&v.layout)).on_click(cx.listener(|b, _, _, cx| {
                    b.save_view(
                        |v| {
                            v.layout = if v.layout == "board" {
                                "list".into()
                            } else {
                                "board".into()
                            }
                        },
                        cx,
                    )
                })),
            )
            .child(
                choice(
                    "board-rows",
                    if v.rows == "repo" { "Lanes by repo" } else { "No lanes" }.into(),
                )
                .on_click(cx.listener(|b, _, _, cx| {
                    b.save_view(
                        |v| v.rows = if v.rows == "repo" { "none".into() } else { "repo".into() },
                        cx,
                    )
                })),
            )
            .child(
                choice("board-order", format!("Order: {}", title_case(&v.order))).on_click(
                    cx.listener(|b, _, _, cx| b.save_view(|v| v.order = next_of(&ORDERS, &v.order).into(), cx)),
                ),
            )
            .child(
                choice("board-period", format!("Done: {}", title_case(&v.period))).on_click(
                    cx.listener(|b, _, _, cx| b.save_view(|v| v.period = next_of(&PERIODS, &v.period).into(), cx)),
                ),
            )
            .when(!repos.is_empty(), |d| {
                d.child(
                    choice("board-repo", repo_label).on_click(cx.listener(move |b, _, _, cx| {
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
            })
    }

    fn rail(&self, cx: &mut Context<Self>) -> Option<Div> {
        let v = self.view(cx);
        if v.hidden.is_empty() {
            return None;
        }
        let cards = self.cards(cx);
        let buttons = v.hidden.iter().map(|col| {
            let n = cards.iter().filter(|c| c.column == col.as_str()).count();
            let col = col.clone();
            small(
                SharedString::from(format!("board-show-{col}")),
                format!("Show {} ({n})", column_label(&col)),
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
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_8)
                .children(buttons),
        )
    }

    fn card_el(&self, card: &Card, lanes: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
        let info = self.info.get(&card.id);
        let has = |f: &str| v.fields.iter().any(|x| x == f);
        let mut meta: Vec<String> = Vec::new();
        if has("repo")
            && !lanes
            && let Some(r) = &card.repo
        {
            meta.push(repo_name(r));
        }
        if has("priority")
            && let Some(p) = card.priority.filter(|p| *p > 0.0)
        {
            meta.push(format!("P{p}"));
        }
        if has("spec") {
            match info.and_then(|i| i.get("spec")) {
                Some(s) if s.get("missing").is_some() => meta.push("Spec missing".into()),
                Some(s) => meta.push(format!(
                    "{} of {} tasks",
                    s.get("done").and_then(Value::as_i64).unwrap_or(0),
                    s.get("total").and_then(Value::as_i64).unwrap_or(0)
                )),
                None => {}
            }
        }
        let chip = has("tokens")
            .then(|| token_chip(Some(token_total(info.and_then(|i| i.get("tokens")))), card.est))
            .flatten();
        let picked = self.cursor.as_deref() == Some(card.id.as_str());
        let id = card.id.clone();
        div()
            .id(SharedString::from(format!("card-{}", card.id)))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_2)
            .p(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .border_1()
            .border_color(if picked { c.focus } else { c.border })
            .bg(c.surf_panel)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .child(div().text_color(c.fg_strong).child(if card.title.is_empty() {
                "Untitled".to_string()
            } else {
                card.title.clone()
            }))
            .when(!meta.is_empty() || chip.is_some(), |d| {
                d.child(
                    div()
                        .flex()
                        .gap(tokens::SPACE_8)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .overflow_hidden()
                                .text_ellipsis()
                                .child(meta.join(" · ")),
                        )
                        .children(chip.map(|ch| {
                            div()
                                .flex_none()
                                .text_color(if ch.over { c.err } else { c.fg_muted })
                                .child(ch.text)
                        })),
                )
            })
            .on_click(cx.listener(move |b, _, window, cx| b.open(&id, window, cx)))
    }

    fn column_el(&self, col: &'static str, cards: &[Card], lanes: bool, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
        let count = wip(cards.len(), v.limit(col));
        let mut head = header(column_label(col), &c);
        head = head
            .child(match count {
                Some(w) => div().text_color(if w.over { c.err } else { c.fg_muted }).child(w.text),
                None => div().child(cards.len().to_string()),
            })
            .child(
                small(SharedString::from(format!("board-add-{col}")), "+")
                    .on_click(cx.listener(move |b, _, window, cx| b.start_add(col, window, cx))),
            )
            .when(!lanes, |d| {
                d.child(
                    small(SharedString::from(format!("board-hide-{col}")), "Hide")
                        .on_click(cx.listener(move |b, _, _, cx| b.save_view(|v| v.hidden.push(col.to_string()), cx))),
                )
            });
        let adding = (self.adding == Some(col)).then(|| Input::new(&self.add).small());
        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(px(COLUMN_W))
            .gap(tokens::SPACE_6)
            .child(head)
            .children(adding)
            .children(cards.iter().map(|card| self.card_el(card, lanes, cx)))
    }

    fn columns_el(&self, cols: &[(&'static str, Vec<Card>)], cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let v = self.view(cx);
        if v.layout == "list" {
            let mut els: Vec<AnyElement> = Vec::new();
            for (col, cards) in cols {
                els.push(self.column_el(col, cards, false, cx).w_full().into_any_element());
            }
            return div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_12)
                .px(tokens::SPACE_8)
                .children(els)
                .into_any_element();
        }
        if v.rows != "repo" {
            let els: Vec<Div> = cols
                .iter()
                .map(|(col, cards)| self.column_el(col, cards, false, cx))
                .collect();
            return div()
                .flex()
                .gap(tokens::SPACE_12)
                .px(tokens::SPACE_8)
                .children(els)
                .into_any_element();
        }
        let all: Vec<Card> = cols.iter().flat_map(|(_, cs)| cs.iter().cloned()).collect();
        let mut els: Vec<AnyElement> = Vec::new();
        for lane in lanes(&all) {
            let name = lane.as_deref().map_or("No repo".to_string(), repo_name);
            els.push(
                div()
                    .px(tokens::SPACE_8)
                    .text_color(c.fg_strong)
                    .child(name)
                    .into_any_element(),
            );
            let row: Vec<Div> = cols
                .iter()
                .map(|(col, cards)| {
                    let mine: Vec<Card> = cards.iter().filter(|x| x.repo == lane).cloned().collect();
                    self.column_el(col, &mine, true, cx)
                })
                .collect();
            els.push(
                div()
                    .flex()
                    .gap(tokens::SPACE_12)
                    .px(tokens::SPACE_8)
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
            let b = Button::new(SharedString::from(format!("sheet-col-{col}")))
                .label(column_label(col))
                .xsmall();
            let card = card.clone();
            if *col == card.column { b.primary() } else { b.ghost() }
                .on_click(cx.listener(move |b, _, _, cx| b.move_card(&card, col, usize::MAX, cx)))
        });
        let prio = (0..=3).map(|p| {
            let on = card.priority.unwrap_or(0.0) as i64 == p;
            let b = Button::new(SharedString::from(format!("sheet-p-{p}")))
                .label(if p == 0 { "None".to_string() } else { format!("P{p}") })
                .xsmall();
            let card = card.clone();
            if on { b.primary() } else { b.ghost() }
                .on_click(cx.listener(move |b, _, _, cx| b.set_priority(&card, p, cx)))
        });
        let info = self.info.get(&card.id);
        let tokens_line = token_chip(Some(token_total(info.and_then(|i| i.get("tokens")))), card.est)
            .map(|ch| format!("Tokens {}", ch.text));
        let (drop, remove) = (card.clone(), card.clone());
        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(px(320.))
            .h_full()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_12)
            .border_l_1()
            .border_color(c.border)
            .bg(c.surf_panel)
            .child(
                div()
                    .flex()
                    .items_center()
                    .child(div().flex_1().text_color(c.fg_muted).child("Card"))
                    .child(
                        small("sheet-close", "Close")
                            .on_click(cx.listener(|b, _, window, cx| b.close_sheet(window, cx))),
                    ),
            )
            .child(Input::new(&self.title).small())
            .child(header("Column", &c))
            .child(div().flex().flex_wrap().gap(tokens::SPACE_4).children(moves))
            .child(header("Priority", &c))
            .child(div().flex().gap(tokens::SPACE_4).children(prio))
            .children(
                card.repo
                    .as_deref()
                    .map(|r| muted(format!("Repo {}", repo_name(r)), &c)),
            )
            .children(card.spec.as_deref().map(|s| muted(format!("Spec {s}"), &c)))
            .children(tokens_line.map(|t| muted(t, &c)))
            .when(!card.chats.is_empty(), |d| {
                d.child(muted(
                    format!(
                        "{} linked chat{}",
                        card.chats.len(),
                        if card.chats.len() == 1 { "" } else { "s" }
                    ),
                    &c,
                ))
            })
            .child(
                div()
                    .flex()
                    .gap(tokens::SPACE_4)
                    .pt(tokens::SPACE_8)
                    .child(small("sheet-drop", "Drop").on_click(cx.listener(move |b, _, _, cx| b.drop_card(&drop, cx))))
                    .child(
                        small("sheet-delete", "Delete").on_click(cx.listener(move |b, _, _, cx| b.remove(&remove, cx))),
                    ),
            )
    }

    fn note_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let n = self.note.clone()?;
        Some(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(n)
                .when(self.undo.is_some(), |d| {
                    d.child(small("board-undo", "Undo").on_click(cx.listener(|b, _, _, cx| b.undo_last(cx))))
                })
                .child(small("board-note-close", "×").on_click(cx.listener(|b, _, _, cx| {
                    b.note = None;
                    b.undo = None;
                    cx.notify();
                }))),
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
                .pt(tokens::SPACE_24)
                .child(div().text_color(c.fg_strong).child("No cards yet"))
                .child(muted("Cards are the work you plan, from an idea to done", &c))
                .child(
                    Button::new("board-first")
                        .label("Add a card")
                        .small()
                        .on_click(cx.listener(|b, _, window, cx| b.start_add("ideas", window, cx))),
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
                .px(tokens::SPACE_8)
                .py(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(hidden_text(hidden))
                .child(small("board-show-all", "Show all").on_click(cx.listener(|b, _, _, cx| {
                    b.save_view(
                        |v| {
                            v.period = "all".into();
                            v.repo = None;
                        },
                        cx,
                    )
                })))
        });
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
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .pt(tokens::SPACE_16)
                    .children(status.filter(|s| !s.is_empty()).map(|s| muted(s, &c)))
                    .child(self.head(cx))
                    .children(rail)
                    .children(note)
                    .child(
                        div()
                            .id("board-scroll")
                            .flex_1()
                            .min_h_0()
                            .overflow_scroll()
                            .pb(tokens::SPACE_16)
                            .child(body),
                    )
                    .children(hidden_line),
            )
            .children(sheet)
    }
}
