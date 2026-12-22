// Menus and chart colours the Travel and Finance pages share.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::tokens::Colors;
use crate::theme::{icons, tokens};

// Further than any window reaches from a menu.
const OUTSIDE: Pixels = px(5000.);

fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    svg().path(icons::path(name)).size(size).flex_none().text_color(color)
}

// A menu that drops below its trigger's end; put it as a child of the `relative` wrapper around the trigger. A press
// outside it runs `close` and nothing else.
pub fn menu(
    items: impl IntoIterator<Item = Stateful<Div>>,
    close: impl Fn(&MouseDownEvent, &mut Window, &mut App) + 'static,
    c: &Colors,
) -> impl IntoElement {
    let outside = div()
        .absolute()
        .top(-OUTSIDE)
        .left(-OUTSIDE)
        .size(OUTSIDE * 2.)
        .occlude()
        .on_mouse_down(MouseButton::Left, close);
    let list = div()
        .absolute()
        .top(px(24.))
        .right_0()
        .flex()
        .flex_col()
        .min_w(px(180.))
        .p(tokens::SPACE_4)
        .rounded(tokens::R_MENU)
        .border_1()
        .border_color(c.border)
        .bg(c.surf_overlay)
        .shadow_lg()
        .occlude()
        .children(items);
    deferred(div().absolute().top_0().right_0().child(outside).child(list)).with_priority(1)
}

// An empty `lead` leaves the icon's room, so the labels of one menu line up.
pub fn menu_item(id: impl Into<ElementId>, lead: &str, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let hover = c.list_focus_selected;
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_CONTROL)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .hover(move |d| d.bg(hover))
        .text_color(c.fg)
        .whitespace_nowrap()
        .child(if lead.is_empty() {
            div().flex_none().size(px(16.)).into_any_element()
        } else {
            icon(lead, px(16.), c.fg).into_any_element()
        })
        .child(label.into())
}

pub struct Marks {
    pub grid: Hsla,
    pub one: Hsla,
    pub six: Hsla,
    pub gain: Hsla,
    pub loss: Hsla,
}

pub fn marks(c: &Colors) -> Marks {
    Marks {
        grid: c.chart_grid,
        one: c.chart1,
        six: c.chart6,
        gain: c.gain,
        loss: c.loss,
    }
}
