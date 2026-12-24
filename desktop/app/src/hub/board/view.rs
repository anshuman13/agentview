// How the Board draws: the head with the project filter, the columns of cards and the open card over them.
use crate::theme::kit::Tip as _;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{COLUMNS, Card, column_label, project_hue, repo_name, token_chip, token_total};
use super::{Board, CONTEXT};
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// The columns share the page's width down to this, then the board scrolls.
const COLUMN_MIN: f32 = 190.;
const SHEET_W: Pixels = px(480.);

// The least width of a row of columns: without it the row is as wide as the page, which then has nothing to scroll to.
fn row_width(columns: usize) -> Pixels {
    let n = columns as f32;
    px(COLUMN_MIN) * n + tokens::SPACE_12 * (n - 1.).max(0.) + px(64.)
}

fn hue(name: &str, c: &Colors) -> Hsla {
    match project_hue(name) {
        "violet" => c.hue_violet,
        "teal" => c.hue_teal,
        "amber" => c.hue_amber,
        "magenta" => c.hue_magenta,
        "green" => c.hue_green,
        "orange" => c.hue_orange,
        _ => c.hue_blue,
    }
}

impl Board {
    fn filter_el(&self, cx: &Context<Self>) -> impl IntoElement + use<> {
        let shown = self.shown(cx);
        let choice = |label: &str, project: Option<String>| {
            let me = cx.entity().downgrade();
            Entry::toggle(label.to_string(), shown.project == project, move |_, cx| {
                let _ = me.update(cx, |b, cx| b.filter_by(project.as_deref(), cx));
            })
        };
        let mut entries = vec![choice("All projects", None)];
        entries.extend(shown.projects.iter().map(|p| choice(p, Some(p.clone()))));
        menu::filter_on("board-filter", shown.project.is_some(), entries)
    }

    fn head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let bar = kit::title_bar("Board", None, &c).child(self.filter_el(cx)).child(
            kit::primary("board-new", "Add card", "add", &c)
                .on_click(cx.listener(|b, _, window, cx| b.add_first(window, cx))),
        );
        div()
            .w_full()
            .px(px(32.))
            .pt(tokens::SPACE_24)
            .pb(tokens::SPACE_16)
            .child(bar)
    }

    fn card_el(&self, card: &Card, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let picked = self.cursor.as_deref() == Some(card.id.as_str());
        let id = card.id.clone();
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
            .children(card.project.as_ref().map(|p| {
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .child(div().flex_none().size(px(8.)).rounded_full().bg(hue(p, &c)))
                    .child(kit::meta(p.clone(), c.fg_muted).flex_initial().max_w_full())
            }))
            .on_click(cx.listener(move |b, _, window, cx| b.open(&id, window, cx)))
    }

    fn column_el(&self, col: &'static str, cards: &[Card], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let adding = self.adding == Some(col);
        let head = div()
            .id(SharedString::from(format!("board-head-{col}")))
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
            .child(kit::meta(cards.len().to_string(), c.fg_muted))
            .child(div().flex_1())
            .child(
                kit::icon_button(SharedString::from(format!("board-add-{col}")), "add", &c)
                    .size(px(24.))
                    .tip("Add card")
                    .on_click(cx.listener(move |b, _, window, cx| b.start_add(col, window, cx))),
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
            .children(cards.iter().map(|card| self.card_el(card, cx)))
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

    fn columns_el(&self, cols: &[(&'static str, Vec<Card>)], cx: &mut Context<Self>) -> Div {
        let els: Vec<Div> = cols
            .iter()
            .map(|(col, cards)| self.column_el(col, cards, cx).flex_1().min_w(px(COLUMN_MIN)))
            .collect();
        div()
            .flex()
            .items_start()
            .w_full()
            .min_w(row_width(cols.len()))
            .gap(tokens::SPACE_12)
            .px(px(32.))
            .children(els)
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
        let remove = card.clone();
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
            // In a low window the card scrolls, and Delete stays in reach.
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
                div().flex().gap(tokens::SPACE_4).child(div().flex_1()).child(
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
            let text = "Cards are the work you plan, from the first idea to done.";
            self.hub
                .read(cx)
                .empty_state("project", "No cards yet", text, &c)
                .mx(px(32.))
                .into_any_element()
        } else {
            self.columns_el(&shown.columns, cx).into_any_element()
        };
        let sheet = self.sheet_card(cx).map(|card| self.sheet_el(&card, cx));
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
