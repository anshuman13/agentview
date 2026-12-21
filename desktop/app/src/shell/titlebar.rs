// The 35px title bar over the transparent native one: the chat's folder centred, room for the traffic lights, and
// the window moves by it (a double click zooms as the system setting says).
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::{Theme, tokens};

pub const H: Pixels = px(35.);
// Where the traffic lights sit, centred in the bar.
pub const LIGHTS: Point<Pixels> = Point { x: px(13.), y: px(10.) };

pub fn titlebar(title: String, cx: &App) -> impl IntoElement {
    let c = Theme::of(cx).c;
    div()
        .id("titlebar")
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .w_full()
        .h(H)
        .px(px(80.))
        .bg(c.surf_chrome)
        .border_b_1()
        .border_color(c.border)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(div().truncate().child(title))
        .on_mouse_down(MouseButton::Left, |e, window, _| {
            if e.click_count >= 2 {
                window.titlebar_double_click();
            } else {
                window.start_window_move();
            }
        })
}
