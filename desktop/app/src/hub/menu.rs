// The menu of a hub row: a button at its end that shows while the row is hovered, and the same items on a right click.
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::menu::{ContextMenuExt, DropdownMenu, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::{Anchor, AnyElement, App, Div, SharedString, Window, div};

use crate::theme::{icons, kit};

type Act = Rc<dyn Fn(&mut Window, &mut App)>;

#[derive(Clone)]
pub struct Entry {
    pub label: SharedString,
    icon: &'static str,
    danger: bool,
    act: Act,
}

impl Entry {
    pub fn new(
        label: impl Into<SharedString>,
        icon: &'static str,
        act: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        Self {
            label: label.into(),
            icon,
            danger: false,
            act: Rc::new(act),
        }
    }

    pub fn danger(mut self) -> Self {
        self.danger = true;
        self
    }
}

fn icon(name: &str) -> Icon {
    Icon::empty().path(icons::path(name))
}

fn fill(menu: PopupMenu, entries: &[Entry]) -> PopupMenu {
    entries.iter().fold(menu, |m, e| {
        let act = e.act.clone();
        let item = PopupMenuItem::new(e.label.clone()).icon(icon(e.icon));
        let item = if e.danger { item.danger() } else { item };
        m.item(item.on_click(move |_, window, cx| act(window, cx)))
    })
}

// The last child of a `kit::row`.
pub fn button(key: &str, entries: Rc<Vec<Entry>>) -> impl IntoElement {
    div()
        .id(SharedString::from(format!("menu-of-{key}")))
        .flex_none()
        .opacity(0.)
        .group_hover(kit::ROW_GROUP, |s| s.opacity(1.))
        // A click on the button does not open the row.
        .on_click(|_, _, cx| cx.stop_propagation())
        .child(
            Button::new(SharedString::from(format!("menu-{key}")))
                .icon(icon("ellipsis"))
                .ghost()
                .xsmall()
                .tooltip("More")
                .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| fill(m, &entries)),
        )
}

// A button that says what is chosen and opens the choices.
pub fn select(id: &'static str, chosen: &'static str, entries: Rc<Vec<Entry>>) -> impl IntoElement {
    Button::new(id)
        .label(chosen)
        .outline()
        .dropdown_caret(true)
        .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| fill(m, &entries))
}

// `row` with the menu on a right click.
pub fn on_right_click(key: &str, row: impl IntoElement, entries: Rc<Vec<Entry>>) -> AnyElement {
    let holder: Div = div().child(row);
    holder
        .id(SharedString::from(format!("menu-at-{key}")))
        .context_menu(move |m, _, _| fill(m, &entries))
        .into_any_element()
}
