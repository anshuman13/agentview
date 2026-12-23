// The arrow keys over the rows of a page that keeps no cursor of its own. A page calls `over` on its root and
// `kit::stop` on each row that opens something: ↑ and ↓ move the focus between the rows on screen, Enter clicks the
// focused one, and it scrolls into view.
use std::cell::{Cell, RefCell};
use std::collections::HashMap;

use gpui_kit::component::ElementExt;
use gpui_kit::component::input::InputState;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::tokens::Colors;
use crate::hub::reveal::into_view;

actions!(rows, [NextRow, PrevRow]);

pub const CONTEXT: &str = "Rows";
// A focused control inside a page that has its own Enter or Space: the control gets them.
pub const CONTROL: &str = "Control";
// The rows come after the page's controls in the order of Tab, and tell themselves from them by it.
const ORDER: isize = 1;
// Controls stepped over on the way from the page to its first row.
const MAX_CONTROLS: usize = 200;
const MAX_KEPT: usize = 4000;
const MARK_W: Pixels = px(2.);

#[derive(Default)]
struct Rows {
    // By the row's element id, so a row keeps the focus over a redraw.
    handles: RefCell<HashMap<ElementId, FocusHandle>>,
    // The focused row is to scroll into view at the next frame, in this page.
    due: Cell<bool>,
    scroll: RefCell<Option<ScrollHandle>>,
    // The row the arrows stood on last, by page context.
    left: RefCell<HashMap<&'static str, FocusHandle>>,
}

impl Global for Rows {}

impl Rows {
    fn handle(&self, id: ElementId, cx: &App) -> FocusHandle {
        let mut handles = self.handles.borrow_mut();
        if handles.len() > MAX_KEPT {
            handles.clear();
        }
        let new = || cx.focus_handle().tab_index(ORDER).tab_stop(true);
        handles.entry(id).or_insert_with(new).clone()
    }
}

pub fn init(cx: &mut App) {
    cx.set_global(Rows::default());
    cx.bind_keys([
        KeyBinding::new("down", NextRow, Some(CONTEXT)),
        KeyBinding::new("up", PrevRow, Some(CONTEXT)),
        KeyBinding::new("enter", NoAction {}, Some(CONTROL)),
        KeyBinding::new("space", NoAction {}, Some(CONTROL)),
    ]);
}

fn is_row(handle: &FocusHandle) -> bool {
    handle.tab_index == ORDER && handle.tab_stop
}

// `within` keeps to the rows inside it, on a page with another list beside it.
fn step(
    down: bool,
    context: &'static str,
    scroll: Option<&ScrollHandle>,
    within: Option<&FocusHandle>,
    window: &mut Window,
    cx: &mut App,
) {
    let from = window.focused(cx);
    let on_row = from.as_ref().is_some_and(is_row);
    // Up in the search field or on the page itself leads nowhere.
    if !down && !on_row {
        return cx.propagate();
    }
    for _ in 0..MAX_CONTROLS {
        if down {
            window.focus_next(cx);
        } else {
            window.focus_prev(cx);
        }
        let now = window.focused(cx);
        let inside = |row: &FocusHandle| within.is_none_or(|w| w.contains(row, window));
        if now.as_ref().is_some_and(|row| is_row(row) && inside(row)) {
            if let Some(rows) = cx.try_global::<Rows>() {
                rows.due.set(true);
                rows.scroll.replace(scroll.cloned());
                rows.left.borrow_mut().extend(now.map(|row| (context, row)));
            }
            return;
        }
        // Past the first or last row, or no rows at all.
        if on_row || now == from {
            break;
        }
    }
    if let Some(from) = from {
        from.focus(window, cx);
    }
}

// The page's root: its key context and the arrows. `scroll` is what its rows scroll in; without one they are in a
// `hub/long.rs` list.
pub fn over<E: InteractiveElement>(page: E, context: &'static str, scroll: Option<&ScrollHandle>) -> E {
    arrows(page, context, scroll, None)
}

// `over` for one of two lists that show together: the arrows stay in this one, which has the focus `own`.
pub fn over_own<E: InteractiveElement>(page: E, context: &'static str, scroll: &ScrollHandle, own: &FocusHandle) -> E {
    arrows(page.track_focus(own), context, Some(scroll), Some(own))
}

fn arrows<E: InteractiveElement>(
    page: E,
    context: &'static str,
    scroll: Option<&ScrollHandle>,
    within: Option<&FocusHandle>,
) -> E {
    let mut keys = KeyContext::default();
    keys.add(context);
    keys.add(CONTEXT);
    let (next, prev) = (scroll.cloned(), scroll.cloned());
    let (own, same) = (within.cloned(), within.cloned());
    page.key_context(keys)
        .on_action(move |_: &NextRow, window, cx| step(true, context, next.as_ref(), own.as_ref(), window, cx))
        .on_action(move |_: &PrevRow, window, cx| step(false, context, prev.as_ref(), same.as_ref(), window, cx))
}

// An item opens from a page: Back goes to the row it was opened from, also one that was clicked.
pub fn leave(context: &'static str, window: &Window, cx: &App) {
    let Some(rows) = cx.try_global::<Rows>() else { return };
    let mut left = rows.left.borrow_mut();
    match window.focused(cx).filter(is_row) {
        Some(row) => left.insert(context, row),
        None => left.remove(context),
    };
}

// Back on a page: the keys go to the row they left. When that row is gone the shell gives them to the page.
pub fn again(context: &'static str, window: &mut Window, cx: &mut App) {
    let row = cx
        .try_global::<Rows>()
        .and_then(|r| r.left.borrow().get(context).cloned());
    if let Some(row) = row {
        row.focus(window, cx);
    }
}

// Gives the keys to a row that shows from the next frame on, such as the first one behind Show all.
pub fn go(id: impl Into<ElementId>, scroll: &ScrollHandle, window: &mut Window, cx: &mut App) {
    let Some(rows) = cx.try_global::<Rows>() else { return };
    let row = rows.handle(id.into(), cx);
    rows.due.set(true);
    rows.scroll.replace(Some(scroll.clone()));
    row.focus(window, cx);
}

// Puts the focus in a page's search field, when the page shows it.
pub fn find(input: &Entity<InputState>, window: &mut Window, cx: &mut App) -> bool {
    let shown = input.focus_handle(cx).is_rendered(window);
    if shown {
        input.update(cx, |i, cx| i.focus(window, cx));
    }
    shown
}

// The line at the left edge of the row that has the keys, over its padding. It goes with the first move of the mouse.
fn mark(c: &Colors, has_keys: impl Fn(&Window, &App) -> bool + 'static) -> impl IntoElement {
    let color = c.focus;
    canvas(
        |_, _, _| (),
        move |b, (), window, cx| {
            if window.last_input_was_keyboard() && has_keys(window, cx) {
                // Clear of the corners, which may be round.
                let inset = (b.size.height * 0.2).min(px(12.));
                let line = Bounds::from_corners(point(b.left(), b.top() + inset), point(b.right(), b.bottom() - inset));
                window.paint_quad(fill(line, color).corner_radii(MARK_W / 2.));
            }
        },
    )
    .absolute()
    .top_0()
    .bottom_0()
    .left_0()
    .w(MARK_W)
}

// The row a list's own cursor is on. `focus` is what holds the keys of the list; without one the list has them for as
// long as it shows, as a menu does.
pub fn at<E: Styled + ParentElement>(row: E, focus: Option<&FocusHandle>, c: &Colors) -> E {
    let focus = focus.cloned();
    row.bg(c.list_focus_selected).child(mark(c, move |window, cx| {
        focus.as_ref().is_none_or(|f| f.contains_focused(window, cx))
    }))
}

// The open row of a list that the arrows move through: plain grey while the keys are elsewhere.
pub fn picked<E: Styled + ParentElement>(row: E, keys: bool, c: &Colors) -> E {
    if keys {
        at(row, None, c)
    } else {
        row.bg(c.list_selected)
    }
}

// A row the arrows stop at.
pub fn stop(mut row: Stateful<Div>, c: &Colors, cx: &App) -> Stateful<Div> {
    let Some(id) = row.interactivity().element_id.clone() else {
        return row;
    };
    let Some(rows) = cx.try_global::<Rows>() else {
        return row;
    };
    let focus = rows.handle(id, cx);
    let bg = c.list_focus_selected;
    let here = focus.clone();
    row.track_focus(&focus)
        .focus_visible(move |d| d.bg(bg))
        .child(mark(c, move |window, _| here.is_focused(window)))
        .on_prepaint(move |b, window, cx| {
            if !focus.is_focused(window) {
                return;
            }
            let Some(rows) = cx.try_global::<Rows>().filter(|r| r.due.take()) else {
                return;
            };
            let scroll = rows.scroll.borrow().clone();
            match scroll {
                Some(scroll) => into_view(&scroll, b, window, cx),
                None => window.request_autoscroll(b),
            }
        })
}
