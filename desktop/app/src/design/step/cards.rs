// A version's card in the chat: a click shows that version beside it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::DesignStep;
use super::rules::{self, Card};
use crate::theme::{Colors, tokens};

impl DesignStep {
    // The cards under the chat's rows, by row; see `rules::cards`.
    pub fn cards(&self, rows: &[i64], whole: bool) -> Vec<(usize, Card)> {
        let design = self.design.as_ref();
        design.map_or_else(Vec::new, |d| rules::cards(d, &self.pick, rows, whole))
    }
}

pub fn card(design: &Entity<DesignStep>, card: &Card, c: &Colors) -> Div {
    let (design, at, hover) = (design.clone(), card.at.clone(), c.card_hover);
    let id = format!("design-card-{}-{}", at.screen, at.version);
    div().px(tokens::SPACE_16).py(tokens::SPACE_4).child(
        div()
            .id(SharedString::from(id.clone()))
            .debug_selector(|| id)
            .flex()
            .flex_col()
            .gap(tokens::SPACE_2)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(if card.shown { c.accent } else { c.border_card })
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .child(card.title.clone()),
                    )
                    .child(
                        div()
                            .flex_none()
                            .text_size(tokens::TEXT_META)
                            .text_color(c.fg_muted)
                            .child(card.right),
                    ),
            )
            .child(
                div()
                    .truncate()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(card.summary.clone()),
            )
            .on_click(move |_, _, cx| {
                design.update(cx, |d, cx| {
                    d.open(true, cx);
                    d.show(at.screen.clone(), at.version, cx);
                });
            }),
    )
}
