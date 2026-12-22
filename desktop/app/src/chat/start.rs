// What an empty chat shows above the box: the setup rows that are not ok. It goes with the first message.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::hub::setup::Setup;
use crate::theme::tokens;

pub fn start(setup: &Entity<Setup>, window: &Window, cx: &App) -> Option<Stateful<Div>> {
    setup.read(cx).shows().then(|| {
        div()
            .id("chat-start")
            .flex_none()
            .max_h(window.viewport_size().height / 2.)
            .overflow_y_scroll()
            .px(tokens::SPACE_16)
            .child(setup.clone())
    })
}
