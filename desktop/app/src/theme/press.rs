// The buttons under a question that a page asks, which rest while the question came up just now.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::tokens::Colors;
use super::{keys, kit, rest};

#[derive(Clone, Copy)]
pub enum Look {
    Plain,
    Outlined,
    Filled,
    Danger,
}

pub fn press<T: 'static>(
    id: impl Into<SharedString>,
    label: impl Into<SharedString>,
    look: Look,
    rests: bool,
    c: &Colors,
    cx: &Context<T>,
    on: impl Fn(&mut T, &mut Window, &mut Context<T>) + 'static,
) -> AnyElement {
    let id: SharedString = id.into();
    let name = id.to_string();
    let button = match look {
        Look::Plain => kit::quiet_button(id, label, c),
        Look::Outlined => kit::button(id, label, c),
        Look::Filled => kit::primary(id, label, "", c),
        Look::Danger => kit::button(id, label, c).text_color(c.err),
    };
    let ring = c.focus;
    let button = button
        .debug_selector(|| name)
        .tab_index(0)
        .key_context(keys::CONTROL)
        .focus_visible(move |d| d.border_1().border_color(ring));
    rest::unless(rests, button, |b| {
        b.on_click(cx.listener(move |t, _, window, cx| on(t, window, cx)))
    })
    .into_any_element()
}
