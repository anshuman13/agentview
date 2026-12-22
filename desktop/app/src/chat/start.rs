// An empty chat: the project's name over the box and a few texts to start from under it, in the middle of the page.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Composer;
use crate::theme::{Colors, kit, tokens};

static TEXTS: [&str; 3] = [
    "Explain how this project works",
    "What changed in the last week?",
    "Review my uncommitted changes",
];

pub fn name(cwd: Option<&str>, c: &Colors) -> Option<Div> {
    let name = cwd?.trim_end_matches('/').rsplit('/').next()?;
    Some(
        div()
            .px(tokens::SPACE_16)
            .pb(tokens::SPACE_8)
            .text_center()
            .truncate()
            .text_size(tokens::TEXT_TITLE)
            .font_weight(FontWeight::MEDIUM)
            .text_color(c.fg_strong)
            .child(name.to_owned()),
    )
}

// A click puts the text in the box. They keep their room once something is typed, so the box stays where it is.
pub fn texts(composer: &Entity<Composer>, c: &Colors, cx: &App) -> Div {
    let typed = !composer.read(cx).text(cx).is_empty();
    let chips = TEXTS.iter().enumerate().map(|(i, text)| {
        let composer = composer.clone();
        kit::chip(("start", i), *text, false, c)
            .on_click(move |_, window, cx| composer.update(cx, |b, cx| b.take_back(text, window, cx)))
    });
    div()
        .flex()
        .flex_wrap()
        .justify_center()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_16)
        .pt(tokens::SPACE_4)
        .when(typed, |d| d.invisible())
        .children(chips)
}
