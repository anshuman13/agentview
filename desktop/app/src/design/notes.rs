// The notes pinned on a design and not sent yet, as rows with their numbers, and the field for the one being written.
// The design beside a chat and a task's sketch show them.
use std::rc::Rc;

use gpui_kit::component::input::{Input, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::protocol::DesignNote;
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, kit, tokens};

// The rows scroll past this height.
pub const NOTES_H: Pixels = px(132.);

type Act<E> = Rc<dyn Fn(&E, &mut Window, &mut App)>;

// What a click does. `edit` and `remove` get the place of the note.
pub struct Acts {
    pub edit: Act<usize>,
    pub remove: Act<usize>,
    pub keep: Act<ClickEvent>,
    pub cancel: Act<ClickEvent>,
}

pub struct Notes<'a> {
    pub all: &'a [DesignNote],
    // The state of the design on show; a note on another one says which.
    pub state: &'a str,
    // The one being written: its place, none for a new one.
    pub writes: Option<Option<usize>>,
    pub field: &'a Entity<InputState>,
}

// The number of a note or a difference.
pub fn number(n: usize, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(tokens::H_PILL)
        .rounded_full()
        .bg(c.accent)
        .text_color(c.surf_bg)
        .text_size(tokens::TEXT_META)
        .font_weight(FontWeight::SEMIBOLD)
        .child(n.to_string())
}

pub fn state_name(state: &str) -> &'static str {
    match state {
        "empty" => "Empty",
        "loading" => "Loading",
        "failed" => "Failed",
        _ => "Filled",
    }
}

impl Notes<'_> {
    // None without a note.
    pub fn el(&self, id: impl Into<ElementId>, acts: &Acts, c: &Colors) -> Option<Stateful<Div>> {
        if self.all.is_empty() && self.writes.is_none() {
            return None;
        }
        let rows: Vec<AnyElement> = self
            .all
            .iter()
            .enumerate()
            .map(|(i, note)| {
                if self.writes == Some(Some(i)) {
                    self.field_el(i + 1, acts, c).into_any_element()
                } else {
                    self.row_el(i, note, acts, c).into_any_element()
                }
            })
            .collect();
        let new = (self.writes == Some(None)).then(|| self.field_el(self.all.len() + 1, acts, c));
        Some(
            div()
                .id(id)
                .flex()
                .flex_col()
                .flex_none()
                .max_h(NOTES_H)
                .overflow_y_scroll()
                .gap(tokens::SPACE_4)
                // The new one first, so it is in view.
                .children(new)
                .children(rows),
        )
    }

    fn row_el(&self, i: usize, note: &DesignNote, acts: &Acts, c: &Colors) -> Stateful<Div> {
        let other = (note.state != self.state).then(|| state_name(&note.state));
        let hover = c.card_hover;
        let (edit, remove) = (acts.edit.clone(), acts.remove.clone());
        div()
            .id(("design-note", i))
            .debug_selector(move || format!("design-note-{i}"))
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(tokens::H_LIST)
            .rounded(tokens::R_CONTROL)
            .text_size(tokens::TEXT_SMALL)
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .child(number(i + 1, c))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(c.fg)
                    .child(note.text.clone()),
            )
            .children(other.map(|name| div().flex_none().text_color(c.fg_muted).child(name)))
            .child(
                kit::icon_button(("design-note-remove", i), "Remove this note", "close", c)
                    .tip("Remove this note")
                    .on_click(move |_, window, cx| {
                        cx.stop_propagation();
                        remove(&i, window, cx);
                    }),
            )
            .on_click(move |_, window, cx| edit(&i, window, cx))
    }

    fn field_el(&self, n: usize, acts: &Acts, c: &Colors) -> Div {
        let (keep, cancel) = (acts.keep.clone(), acts.cancel.clone());
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .debug_selector(|| "design-note-field".into())
            .child(number(n, c))
            .child(
                kit::field(c)
                    .flex_1()
                    .h(tokens::H_LIST)
                    .child(div().flex_1().child(Input::new(self.field).appearance(false))),
            )
            .child(
                kit::action("design-note-keep", "Pin note", "check", c)
                    .on_click(move |ev, window, cx| keep(ev, window, cx)),
            )
            .child(
                kit::action("design-note-cancel", "Cancel", "close", c)
                    .on_click(move |ev, window, cx| cancel(ev, window, cx)),
            )
    }
}
