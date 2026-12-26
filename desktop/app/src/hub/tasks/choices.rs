// A short list of choices over the page, for Move, how long a task takes and how it repeats. Up and Down go through them,
// Enter takes the one with the mark, Escape or a click beside them closes the list, and the keys return to where they
// were.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::menu::Entry;
use crate::theme::{Theme, kit, tokens};

actions!(task_choices, [Next, Previous, Take, Leave]);

const CONTEXT: &str = "TaskChoices";

pub(super) fn bindings() -> [KeyBinding; 5] {
    [
        KeyBinding::new("down", Next, Some(CONTEXT)),
        KeyBinding::new("up", Previous, Some(CONTEXT)),
        KeyBinding::new("enter", Take, Some(CONTEXT)),
        KeyBinding::new("space", Take, Some(CONTEXT)),
        KeyBinding::new("escape", Leave, Some(CONTEXT)),
    ]
}

pub struct Choices {
    pub focus: FocusHandle,
    back: Option<FocusHandle>,
    entries: Vec<Entry>,
    // The one Enter takes.
    at: usize,
    // Over the bar of a selection, which is at the foot.
    foot: bool,
}

impl EventEmitter<DismissEvent> for Choices {}

impl Choices {
    pub fn new(entries: Vec<Entry>, at: usize, foot: bool, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let (back, focus) = (window.focused(cx), cx.focus_handle());
        focus.focus(window, cx);
        Self {
            focus,
            back,
            at: at.min(entries.len().saturating_sub(1)),
            entries,
            foot,
        }
    }

    pub fn labels(&self) -> Vec<String> {
        self.entries.iter().map(|e| e.label.to_string()).collect()
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let n = self.entries.len() as isize;
        self.at = (self.at as isize + by).rem_euclid(n.max(1)) as usize;
        cx.notify();
    }

    fn leave(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(back) = &self.back {
            back.focus(window, cx);
        }
        cx.emit(DismissEvent);
    }

    // The list is gone before the choice acts, as that may open the calendar.
    fn take(&mut self, i: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.leave(window, cx);
        if let Some(entry) = self.entries.get(i).cloned() {
            window.defer(cx, move |window, cx| entry.run(window, cx));
        }
    }
}

impl Render for Choices {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows = self.entries.iter().enumerate().flat_map(|(i, e)| {
            let line = (e.apart && i > 0).then(|| div().my(tokens::SPACE_4).h(px(1.)).bg(c.border).into_any_element());
            let row = div()
                .id(i)
                .debug_selector(|| format!("choice-{}", e.label))
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .h(px(28.))
                .px(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .when(i == self.at, |d| d.bg(c.card_hover))
                .on_mouse_move(cx.listener(move |t, _, _, cx| {
                    if t.at != i {
                        t.at = i;
                        cx.notify();
                    }
                }))
                .on_click(cx.listener(move |t, _, window, cx| t.take(i, window, cx)))
                .child(div().flex_1().child(e.label.clone()))
                .when(e.on, |d| d.child(kit::icon("check", px(14.), c.fg_muted)))
                .when(!e.note.is_empty(), |d| {
                    d.child(div().text_color(c.fg_muted).child(e.note.clone()))
                });
            line.into_iter().chain([row.into_any_element()])
        });
        let card = div()
            .id("choices-card")
            .occlude()
            .absolute()
            .map(|d| {
                if self.foot {
                    d.bottom(px(68.)).left(px(32.))
                } else {
                    d.top(px(46.)).right(tokens::SPACE_16)
                }
            })
            .w(px(240.))
            .p(tokens::SPACE_4)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_lg()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_strong)
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .children(rows);
        div()
            .id("choices")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .occlude()
            .absolute()
            .inset_0()
            .on_mouse_down(MouseButton::Left, cx.listener(|t, _, window, cx| t.leave(window, cx)))
            .on_mouse_down_out(cx.listener(|_, _, _, cx| cx.emit(DismissEvent)))
            .on_action(cx.listener(|t, _: &Next, _, cx| t.step(1, cx)))
            .on_action(cx.listener(|t, _: &Previous, _, cx| t.step(-1, cx)))
            .on_action(cx.listener(|t, _: &Take, window, cx| t.take(t.at, window, cx)))
            .on_action(cx.listener(|t, _: &Leave, window, cx| t.leave(window, cx)))
            .child(card)
    }
}
