// What you answered, in the place of its card. Undo brings the card back. The phone has the same in HeldLine.kt.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::store::{Held, Stage};
use crate::theme::rest::unless;
use crate::theme::{Colors, kit, tokens};

pub fn held_line(
    id: &str,
    held: &Held,
    rests: bool,
    c: &Colors,
    undo: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Div {
    let button = (held.stage == Stage::Waits).then(|| {
        let id = ElementId::Name(format!("undo-{id}").into());
        let button = kit::button(id, "Undo", c).debug_selector(|| "answer-undo".into());
        unless(rests, button, |b| b.on_click(undo))
    });
    div()
        .debug_selector(|| "answer-held".into())
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .w_full()
        .min_h(tokens::H_CONTROL)
        .text_size(tokens::TEXT_BODY)
        .text_color(c.fg_muted)
        .child(div().flex_1().min_w_0().truncate().child(held.line.clone()))
        .children(button)
}
