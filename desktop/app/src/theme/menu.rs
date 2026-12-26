// The menu of a row: a button at its end that shows while the row is hovered, and the same items on a right click.
// Also the filter button beside a search field, whose items have a tick while they are on.
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonRounded, ButtonVariants};
use gpui_kit::component::menu::{ContextMenuExt, DropdownMenu, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Selectable, Side, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::{Anchor, AnyElement, App, Context, Div, ElementId, Entity, Hsla, Pixels, SharedString, Window, div, px};

use crate::theme::tokens::Colors;
use crate::theme::{Theme, icons, kit, tokens};

// What a tick at an item's end takes with its gap.
const TICK: Pixels = px(28.);

type Act = Rc<dyn Fn(&mut Window, &mut App)>;

// The icon before a label in its own colour, also while the item is chosen.
#[derive(Clone, Copy)]
struct Lead(&'static str, Hsla);

#[derive(Clone)]
pub struct Entry {
    pub label: SharedString,
    icon: &'static str,
    danger: bool,
    // Starts a new part of the menu, with a line above.
    pub apart: bool,
    pub on: bool,
    lead: Option<Lead>,
    // Muted text at the end.
    pub note: SharedString,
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
            note: SharedString::default(),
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

    pub fn mark(mut self, icon: &'static str, color: Hsla) -> Self {
        self.lead = Some(Lead(icon, color));
        self
    }

    pub fn note(mut self, note: impl Into<SharedString>) -> Self {
        self.note = note.into();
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

    pub fn run(&self, window: &mut Window, cx: &mut App) {
        (self.act)(window, cx);
    }
}

fn icon(name: &str) -> Icon {
    Icon::empty().path(icons::path(name))
}

// The same items in a menu of another button.
pub fn fill(menu: PopupMenu, entries: &[Entry]) -> PopupMenu {
    entries.iter().enumerate().fold(menu, |m, (i, e)| {
        let m = if i > 0 && (e.apart || e.danger && !entries[i - 1].danger) {
            m.separator()
        } else {
            m
        };
        let act = e.act.clone();
        let item = match e.lead {
            lead if lead.is_some() || !e.note.is_empty() => {
                let (label, note, on) = (e.label.clone(), e.note.clone(), e.on);
                PopupMenuItem::element(move |_, cx| {
                    // The whole width, so that the tick stands at the end.
                    let row = led(label.clone(), lead).flex_1();
                    if note.is_empty() {
                        return row;
                    }
                    let muted = Theme::of(cx).c.fg_muted;
                    // The room of the tick, so that the notes end in one line.
                    row.when(!on, |d| d.pr(TICK))
                        .child(div().flex_1())
                        .child(div().flex_none().text_color(muted).child(note.clone()))
                })
                .accessibility_label(e.label.clone())
            }
            _ => PopupMenuItem::new(e.label.clone()),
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
        .children(lead.map(|Lead(name, color)| kit::icon(name, px(16.), color)))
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

// A button with the edge of `kit::button` that says what is chosen and opens the choices.
pub fn select(
    id: &'static str,
    chosen: impl Into<SharedString>,
    entries: Rc<Vec<Entry>>,
    c: &Colors,
) -> impl IntoElement {
    let chosen: SharedString = chosen.into();
    Button::new(id)
        .label(chosen)
        .outline()
        .border_color(c.border_card)
        .dropdown_caret(true)
        .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| fill(m, &entries))
}

// A button like `kit::button` that opens choices.
pub fn choices(id: &'static str, label: &'static str, entries: Vec<Entry>, c: &Colors) -> impl IntoElement {
    Button::new(id)
        .outline()
        .rounded(ButtonRounded::Size(tokens::R_CONTROL))
        .h(tokens::H_CONTROL)
        .px(tokens::SPACE_12)
        .border_color(c.border_card)
        .bg(c.surf_bg)
        .text_color(c.fg_strong)
        .child(div().text_size(tokens::TEXT_SMALL).child(label))
        .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| fill(m.min_w(px(220.)), &entries))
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
                // Without an icon everything shows, which is no choice to point out.
                .when(chosen.is_none_or(|e| e.lead.is_none()), |d| d.text_color(muted))
                .children(label)
                .child(kit::icon("chevron-down", px(14.), muted)),
        )
        .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| {
            fill(m.max_h(px(520.)).scrollable(true), &entries)
        })
}

// The chosen one of a few at the end of a search field, in a frame as high as the field.
pub fn choice(id: &'static str, entries: Vec<Entry>, cx: &App) -> impl IntoElement {
    let c = Theme::of(cx).c;
    let label = entries.iter().find(|e| e.on).map(|e| e.label.clone());
    Button::new(id)
        .outline()
        .bg(c.surf_bg)
        .border_color(c.border_card)
        .rounded(ButtonRounded::Size(tokens::R_CONTROL))
        .h(px(32.))
        .px(px(10.))
        .child(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_strong)
                .children(label)
                .child(kit::icon("chevron-down", px(14.), c.fg_strong)),
        )
        .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| fill(ticked(m, px(160.)), &entries))
}

// The value of a field across its column, which opens the choices. `none` stands there while none is chosen.
pub fn value(id: &'static str, w: Pixels, entries: Vec<Entry>, none: &'static str, muted: Hsla) -> impl IntoElement {
    let label = match entries.iter().find(|e| e.on) {
        Some(e) => led(e.label.clone(), e.lead),
        None => led(none.into(), Some(Lead("add", muted))).text_color(muted),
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

// An icon of the status bar with a menu above it. `opened` asks for news, and the open menu follows `of`.
pub fn status<T: 'static>(
    id: &'static str,
    icon_name: &'static str,
    (title, tip): (&'static str, String),
    of: Entity<T>,
    entries: impl Fn(&Entity<T>, &App) -> Vec<Entry> + 'static,
    opened: impl Fn(&mut T, &mut Window, &mut Context<T>) + 'static,
    muted: Hsla,
) -> impl IntoElement {
    let asked = of.clone();
    let entries = Rc::new(entries);
    Button::new(id)
        .ghost()
        .xsmall()
        .rounded(ButtonRounded::None)
        .h(px(21.))
        .mx(px(3.))
        .px(px(5.))
        .child(kit::icon(icon_name, px(14.), muted))
        .accessibility_label(tip.clone())
        .tooltip(tip)
        .debug_selector(|| id.into())
        .dropdown_menu_with_anchor(Anchor::BottomRight, move |m, window, cx| {
            let first = entries(&of, cx);
            let mut shown = looks(&first);
            let entries = entries.clone();
            cx.observe_in(&of, window, move |m, of, window, cx| {
                let now = entries(&of, cx);
                // A menu filled again loses the item the keys are on.
                if std::mem::replace(&mut shown, looks(&now)) != shown {
                    m.rebuild(window, cx, |m, _, _| fill(m.label(title), &now));
                }
            })
            .detach();
            fill(ticked(m, px(240.)).label(title), &first)
        })
        .on_open_change(move |open, window, cx| {
            if *open {
                asked.update(cx, |t, cx| opened(t, window, cx));
            }
        })
}

fn looks(entries: &[Entry]) -> Vec<(SharedString, SharedString, bool)> {
    entries
        .iter()
        .map(|e| (e.label.clone(), e.note.clone(), e.on))
        .collect()
}

// The rest of a page's actions, in its header.
pub fn more(id: impl Into<ElementId>, entries: Vec<Entry>) -> impl IntoElement {
    Button::new(id)
        .icon(icon("ellipsis"))
        .ghost()
        .tooltip("More")
        .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| fill(m, &entries))
}

// The same in a line of text.
pub fn small(id: impl Into<ElementId>, entries: Vec<Entry>) -> impl IntoElement {
    Button::new(id)
        .icon(icon("ellipsis"))
        .ghost()
        .xsmall()
        .tooltip("More")
        .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| fill(m, &entries))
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
