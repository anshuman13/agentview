// The 35px title bar over the transparent native one: the chat's folder centred, room for the traffic lights, and
// the window moves by it (a double click zooms as the system setting says).
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::frames;
use crate::store::{Changed, Store};
use crate::theme::{Theme, tokens};

pub const H: Pixels = tokens::H_HEADER;
// Where the traffic lights sit, centred in the bar.
pub const LIGHTS: Point<Pixels> = Point { x: px(13.), y: px(10.) };

pub struct TitleBar {
    title: String,
    _sub: Subscription,
}

impl TitleBar {
    pub fn new(store: &Entity<Store>, cx: &mut Context<Self>) -> Self {
        let sub = cx.subscribe(store, |t: &mut Self, store, changed: &Changed, cx| {
            if !changed.chat() {
                return;
            }
            let cwd = store.read(cx).box_session().cwd.as_deref().unwrap_or_default();
            let title = cwd.trim_end_matches('/').rsplit('/').next().unwrap_or_default();
            if t.title != title {
                t.title = title.to_owned();
                cx.notify();
            }
        });
        Self {
            title: String::new(),
            _sub: sub,
        }
    }
}

impl Render for TitleBar {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("titlebar", cx);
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
            .child(div().truncate().child(self.title.clone()))
            .on_mouse_down(MouseButton::Left, |e, window, _| {
                if e.click_count >= 2 {
                    window.titlebar_double_click();
                } else {
                    window.start_window_move();
                }
            })
    }
}
