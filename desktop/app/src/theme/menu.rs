// The menu of a row: a button at its end that shows while the row is hovered, and the same items on a right click.
// Also the filter button beside a search field, whose items have a tick while they are on.
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonRounded, ButtonVariants};
use gpui_kit::component::menu::{ContextMenuExt, DropdownMenu, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Selectable, Side, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::{Anchor, AnyElement, App, Div, ElementId, Hsla, Pixels, SharedString, Window, div, px};

use crate::theme::{icons, kit, tokens};

type Act = Rc<dyn Fn(&mut Window, &mut App)>;

// What stands before a label in its own colour, also while the item is chosen.
#[derive(Clone, Copy)]
enum Lead {
    Dot(Hsla),
    Mark(&'static str, Hsla),
}

#[derive(Clone)]
pub struct Entry {
    pub label: SharedString,
    icon: &'static str,
    danger: bool,
    // Starts a new part of the menu, with a line above.
    apart: bool,
    on: bool,
    lead: Option<Lead>,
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
            apart: false,
            on: false,
            lead: None,
            act: Rc::new(act),
        }
    }

    // An item of a filter menu.
    pub fn toggle(label: impl Into<SharedString>, on: bool, act: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        Self {
            on,
            ..Self::new(label, "", act)
        }
    }

    pub fn dot(mut self, color: Hsla) -> Self {
        self.lead = Some(Lead::Dot(color));
        self
    }

    pub fn mark(mut self, icon: &'static str, color: Hsla) -> Self {
        self.lead = Some(Lead::Mark(icon, color));
        self
    }

    pub fn danger(mut self) -> Self {
        self.danger = true;
        self
    }

    pub fn apart(mut self) -> Self {
        self.apart = true;
        self
    }
}

fn icon(name: &str) -> Icon {
    Icon::empty().path(icons::path(name))
}

fn fill(menu: PopupMenu, entries: &[Entry]) -> PopupMenu {
    entries.iter().enumerate().fold(menu, |m, (i, e)| {
        let m = if i > 0 && (e.apart || e.danger && !entries[i - 1].danger) {
            m.separator()
        } else {
            m
        };
        let act = e.act.clone();
        let item = match e.lead {
            Some(lead) => {
                let label = e.label.clone();
                PopupMenuItem::element(move |_, _| led(label.clone(), Some(lead))).accessibility_label(e.label.clone())
            }
            None => PopupMenuItem::new(e.label.clone()),
        };
        let item = item.checked(e.on);
        let item = if e.icon.is_empty() {
            item
        } else {
            item.icon(icon(e.icon))
        };
        let item = if e.danger { item.danger() } else { item };
        m.item(item.on_click(move |_, window, cx| act(window, cx)))
    })
}

fn led(label: SharedString, lead: Option<Lead>) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_w_0()
        .children(lead.map(|lead| match lead {
            Lead::Dot(color) => kit::dot(color).into_any_element(),
            Lead::Mark(name, color) => kit::icon(name, px(16.), color).into_any_element(),
        }))
        .child(div().min_w_0().truncate().child(label))
}

// The last child of a `kit::row`.
pub fn button(key: &str, entries: Rc<Vec<Entry>>) -> impl IntoElement {
    button_on(key, false, entries)
}

// The same, which also shows while its row is `on`: the one the keys act on.
pub fn button_on(key: &str, on: bool, entries: Rc<Vec<Entry>>) -> impl IntoElement {
    div()
        .id(SharedString::from(format!("menu-of-{key}")))
        .flex_none()
        .when(!on, |d| d.opacity(0.).group_hover(kit::ROW_GROUP, |s| s.opacity(1.)))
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

// A capsule in a page's header that says what the page is narrowed to and opens the choices, of which one has the tick.
pub fn narrow(id: &'static str, entries: Vec<Entry>, muted: Hsla) -> impl IntoElement {
    let chosen = entries.iter().find(|e| e.on);
    let label = chosen.map(|e| led(e.label.clone(), e.lead));
    Button::new(id)
        .outline()
        .rounded(ButtonRounded::Size(px(14.)))
        .h(tokens::H_CONTROL)
        .max_w(px(260.))
        .px(tokens::SPACE_12)
        .child(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .min_w_0()
                .text_size(tokens::TEXT_SMALL)
                // Without a dot everything shows, which is no choice to point out.
                .when(chosen.is_none_or(|e| e.lead.is_none()), |d| d.text_color(muted))
                .children(label)
                .child(kit::icon("chevron-down", px(14.), muted)),
        )
        .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| {
            fill(m.max_h(px(520.)).scrollable(true), &entries)
        })
}

// The value of a field across its column, which opens the choices. `none` stands there while none is chosen.
pub fn value(id: &'static str, w: Pixels, entries: Vec<Entry>, none: &'static str, muted: Hsla) -> impl IntoElement {
    let label = match entries.iter().find(|e| e.on) {
        Some(e) => led(e.label.clone(), e.lead),
        None => led(none.into(), Some(Lead::Mark("add", muted))).text_color(muted),
    };
    Button::new(id)
        .ghost()
        .w(w)
        .h(px(32.))
        .px(tokens::SPACE_8)
        .rounded(ButtonRounded::Size(tokens::R_CONTROL))
        .child(label.w(w - tokens::SPACE_16))
        .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| {
            fill(ticked(m, w).max_h(px(520.)).scrollable(true), &entries)
        })
}

// The chosen one of a few, as muted text with an arrow.
pub fn pick(id: impl Into<ElementId>, entries: Vec<Entry>, muted: Hsla) -> impl IntoElement {
    let label = entries.iter().find(|e| e.on).map(|e| e.label.clone());
    Button::new(id)
        .ghost()
        .small()
        .px(tokens::SPACE_6)
        .child(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(muted)
                .children(label)
                .child(kit::icon("chevron-down", px(14.), muted)),
        )
        .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| fill(ticked(m, px(160.)), &entries))
}

// The tick of the chosen item stands at its end.
fn ticked(menu: PopupMenu, w: Pixels) -> PopupMenu {
    menu.min_w(w).check_side(Side::Right)
}

// Muted text in a page's header that opens what it counts, such as the names behind "3 people".
pub fn count(id: &'static str, label: String, tip: String, entries: Vec<Entry>, color: Hsla) -> impl IntoElement {
    Button::new(id)
        .label(label)
        .ghost()
        .small()
        .px(tokens::SPACE_4)
        .text_color(color)
        .tooltip(tip)
        .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| {
            fill(m.max_h(px(420.)).scrollable(true), &entries)
        })
}

// The rest of a page's actions, in its header.
pub fn more(id: impl Into<ElementId>, entries: Vec<Entry>) -> impl IntoElement {
    Button::new(id)
        .icon(icon("ellipsis"))
        .ghost()
        .tooltip("More")
        .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| fill(m, &entries))
}

// The filters of a page, at the right of its search field. It stays lit while one is on.
pub fn filter(id: &'static str, entries: Vec<Entry>) -> impl IntoElement {
    let on = entries.iter().any(|e| e.on);
    filter_on(id, on, entries)
}

// The same for choices of which one always has the tick: `on` says whether they narrow or change what shows.
pub fn filter_on(id: &'static str, on: bool, entries: Vec<Entry>) -> impl IntoElement {
    Button::new(id)
        .icon(icon("list-filter"))
        .ghost()
        .selected(on)
        .tooltip("Filter")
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
