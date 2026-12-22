// What an empty chat shows above the box: what needs you, then the setup rows that are not ok. It goes with the first
// message.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::hub::setup::Setup;
use crate::needs::Needs;
use crate::theme::tokens;

pub fn start(needs: &Entity<Needs>, setup: &Entity<Setup>, window: &Window, cx: &App) -> Option<Stateful<Div>> {
    let needs = needs.read(cx).shows().then(|| needs.clone());
    let setup = setup.read(cx).shows().then(|| setup.clone());
    if needs.is_none() && setup.is_none() {
        return None;
    }
    let rows = div().flex().flex_col().gap(tokens::SPACE_16);
    Some(
        div()
            .id("chat-start")
            .flex_none()
            .max_h(window.viewport_size().height / 2.)
            .overflow_y_scroll()
            .px(tokens::SPACE_16)
            .child(rows.children(needs).children(setup)),
    )
}
