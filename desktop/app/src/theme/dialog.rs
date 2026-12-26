// A question over the whole window: what is asked, one sentence, Cancel and one filled button named for the act. What nothing brings back has Cancel filled. Enter
// answers it unless it deletes something or reaches other people, Escape or a click beside it cancels, Tab goes between the two buttons, and the
// focus returns to where it was. With a field it asks for a text in place of the sentence. A view draws it with `children` for as long as it asks.
use std::rc::Rc;

use gpui_kit::component::input::{Escape, Input, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::tokens::Colors;
use super::{Theme, kit, tokens};

actions!(dialog, [Answer, Dismiss, NextButton]);

// Tilework's own dialog is "Question", with other keys.
pub const CONTEXT: &str = "Ask";
const WIDTH: Pixels = px(400.);
const FILE_H: Pixels = px(30.);
// Eight and a half files, so that more of them show that they scroll.
const FILES_H: Pixels = px(255.);

type Act = Box<dyn Fn(&ClickEvent, &mut Window, &mut App)>;
type Run = Rc<dyn Fn(&mut Window, &mut App)>;

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("enter", Answer, Some(CONTEXT)),
        // Tilework's buttons keep Enter for themselves.
        KeyBinding::new("enter", Answer, Some("Ask > Control")),
        KeyBinding::new("escape", Dismiss, Some(CONTEXT)),
        KeyBinding::new("tab", NextButton, Some(CONTEXT)),
        KeyBinding::new("shift-tab", NextButton, Some(CONTEXT)),
    ]);
}

#[derive(IntoElement)]
pub struct Dialog {
    id: SharedString,
    title: SharedString,
    text: SharedString,
    act: SharedString,
    deletes: bool,
    // Cancel is the filled button.
    for_good: bool,
    // Enter presses the filled button without the focus on it.
    enter: bool,
    field: Option<Entity<InputState>>,
    // Files the act changes, and what is said under them.
    files: Vec<String>,
    note: Option<String>,
    // A button that can't be pressed now, before the act.
    off: Option<SharedString>,
    yes: Act,
    no: Act,
}

impl Dialog {
    // Deletes or drops what cannot be had back at once: the button is red and Enter alone does not press it.
    pub fn deletes(mut self) -> Self {
        self.deletes = true;
        self.without_enter()
    }

    // The Enter that opened the question, held or pressed twice, does not answer it.
    pub fn without_enter(mut self) -> Self {
        self.enter = false;
        self
    }

    // Nothing brings it back: Cancel is the filled button, which Enter presses, and the act has red words.
    pub fn for_good(mut self) -> Self {
        self.for_good = true;
        self.deletes()
    }

    pub fn files(mut self, files: Vec<String>, note: Option<String>) -> Self {
        self.files = files;
        self.note = note;
        self
    }

    // Without an act beside it there is only Cancel to press.
    pub fn off(mut self, label: impl Into<SharedString>) -> Self {
        self.off = Some(label.into());
        self
    }

    // Asks for a text, which has the keys. The view hears its Enter.
    pub fn field(mut self, input: Entity<InputState>) -> Self {
        self.field = Some(input);
        self
    }
}

pub fn dialog(
    id: impl Into<SharedString>,
    title: impl Into<SharedString>,
    text: impl Into<SharedString>,
    act: impl Into<SharedString>,
    yes: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    no: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Dialog {
    Dialog {
        id: id.into(),
        title: title.into(),
        text: text.into(),
        act: act.into(),
        deletes: false,
        for_good: false,
        enter: true,
        field: None,
        files: vec![],
        note: None,
        off: None,
        yes: Box::new(yes),
        no: Box::new(no),
    }
}

struct Held {
    dialog: FocusHandle,
    cancel: FocusHandle,
    act: FocusHandle,
    // What had the focus when the question came.
    back: Option<FocusHandle>,
}

// The button that stands out.
fn filled(id: &'static str, label: SharedString, (fill, ink): (Hsla, Hsla)) -> Stateful<Div> {
    div()
        .id(id)
        .debug_selector(|| id.into())
        .flex()
        .flex_none()
        .items_center()
        .h(tokens::H_CONTROL)
        .px(tokens::SPACE_12)
        .rounded(tokens::R_CONTROL)
        .border_1()
        .border_color(fill)
        .bg(fill)
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::MEDIUM)
        .text_color(ink)
        .whitespace_nowrap()
        .cursor_pointer()
        .hover(|d| d.opacity(0.9))
        .child(label)
}

pub fn card(c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .p(tokens::SPACE_16)
        .rounded(tokens::R_DIALOG)
        .border_1()
        .border_color(c.border_strong)
        .bg(c.surf_overlay)
        .shadow_lg()
}

// Puts a card in the middle of the window over everything else. `layer` hears its keys.
pub fn over(layer: Stateful<Div>, card: impl IntoElement, window: &Window, c: &Colors) -> Deferred {
    let size = window.viewport_size();
    let layer = layer
        .occlude()
        .flex()
        .items_center()
        .justify_center()
        .w(size.width)
        .h(size.height)
        .font_weight(FontWeight::NORMAL)
        .whitespace_normal()
        .bg(c.scrim)
        .child(card);
    deferred(anchored().position(point(px(0.), px(0.))).child(layer)).with_priority(2)
}

impl RenderOnce for Dialog {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let field = self.field.clone();
        let held = window.use_keyed_state(self.id.clone(), cx, |window, cx| {
            let back = window.focused(cx);
            let dialog = cx.focus_handle();
            match &field {
                Some(field) => field.update(cx, |f, cx| f.focus(window, cx)),
                None => dialog.focus(window, cx),
            }
            Held {
                dialog,
                cancel: cx.focus_handle(),
                act: cx.focus_handle(),
                back,
            }
        });
        let held = held.read(cx);
        let (dialog, cancel, act) = (held.dialog.clone(), held.cancel.clone(), held.act.clone());
        // The focus goes back first, so an answer may move it on.
        let then = |act: Act| -> Run {
            let back = held.back.clone();
            Rc::new(move |window: &mut Window, cx: &mut App| {
                if let Some(back) = &back {
                    back.focus(window, cx);
                }
                act(&ClickEvent::default(), window, cx);
            })
        };
        let (yes, no) = (then(self.yes), then(self.no));
        let (deletes, for_good, enter) = (self.deletes, self.for_good, self.enter);
        let focus = c.focus;
        let acts = !self.act.is_empty();
        let (cancel_el, act_el) = if for_good {
            let act = kit::button("dialog-act", self.act, &c)
                .text_color(c.err)
                .debug_selector(|| "dialog-act".into());
            (filled("dialog-cancel", "Cancel".into(), (c.primary, c.on_primary)), act)
        } else {
            let fill = if deletes {
                (c.err_fill, c.on_err_fill)
            } else {
                (c.primary, c.on_primary)
            };
            let cancel = kit::button("dialog-cancel", "Cancel", &c).debug_selector(|| "dialog-cancel".into());
            (cancel, filled("dialog-act", self.act, fill))
        };
        let buttons = div()
            .flex()
            .justify_end()
            .gap(tokens::SPACE_8)
            .pt(tokens::SPACE_12)
            .child(
                cancel_el
                    .track_focus(&cancel)
                    .focus_visible(move |d| d.border_color(focus))
                    .on_click({
                        let no = no.clone();
                        move |_, window, cx| no(window, cx)
                    }),
            )
            .children(self.off.map(|label| {
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .h(tokens::H_CONTROL)
                    .px(tokens::SPACE_12)
                    .rounded(tokens::R_CONTROL)
                    .bg(c.field)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .whitespace_nowrap()
                    .child(label)
            }))
            .children(acts.then(|| {
                act_el
                    .track_focus(&act)
                    .focus_visible(move |d| d.border_color(focus))
                    .on_click({
                        let yes = yes.clone();
                        move |_, window, cx| yes(window, cx)
                    })
            }));
        let card = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_6)
            .w(WIDTH)
            .on_mouse_down_out({
                let no = no.clone();
                move |_, window, cx| no(window, cx)
            })
            .child(
                div()
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(self.title),
            )
            .child(match self.field {
                Some(field) => {
                    let escape = no.clone();
                    kit::field(&c)
                        .mt(tokens::SPACE_6)
                        .h(px(32.))
                        .rounded(tokens::R_CONTROL)
                        .capture_action(move |_: &Escape, window, cx| escape(window, cx))
                        .child(div().flex_1().min_w_0().child(Input::new(&field).appearance(false)))
                }
                None => div()
                    .text_size(tokens::TEXT_BODY)
                    .text_color(c.fg_muted)
                    .child(self.text),
            })
            .when(!self.files.is_empty(), |d| d.child(files(self.files, &c)))
            .children(
                self.note
                    .map(|n| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(n)),
            )
            .child(buttons);
        let (on_cancel, on_act) = (cancel.clone(), act.clone());
        let escape = no.clone();
        let layer = div()
            .id(self.id)
            .key_context(CONTEXT)
            .track_focus(&dialog)
            .on_action(move |_: &Answer, window, cx| {
                if on_cancel.is_focused(window) || (for_good && !on_act.is_focused(window)) {
                    no(window, cx);
                } else if acts && (enter || on_act.is_focused(window)) {
                    yes(window, cx);
                }
            })
            .on_action(move |_: &Dismiss, window, cx| escape(window, cx))
            .on_action(move |_: &NextButton, window, cx| {
                let next = if acts && cancel.is_focused(window) {
                    &act
                } else {
                    &cancel
                };
                next.focus(window, cx);
            });
        over(layer, card, window, &c)
    }
}

fn files(files: Vec<String>, c: &Colors) -> impl IntoElement {
    let row = |f: String| {
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(FILE_H)
            .text_size(tokens::TEXT_BODY)
            .text_color(c.fg)
            .child(kit::icon("file-code", px(16.), c.fg_muted))
            .child(kit::cut(f))
    };
    div()
        .id("dialog-files")
        .flex()
        .flex_col()
        .max_h(FILES_H)
        .overflow_y_scroll()
        .children(files.into_iter().map(row))
}

#[cfg(test)]
mod tests {
    use gpui_kit::prelude::*;
    use gpui_kit::{Context, FocusHandle, IntoElement, Render, TestAppContext, Window, WindowAppearance, div};

    use super::{dialog, init};
    use crate::theme::Theme;

    struct Page {
        field: FocusHandle,
        deletes: bool,
        for_good: bool,
        asks: bool,
        said: Vec<&'static str>,
    }

    impl Page {
        fn say(&mut self, word: &'static str, cx: &mut Context<Self>) {
            self.said.push(word);
            self.asks = false;
            cx.notify();
        }
    }

    impl Render for Page {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            let ask = self.asks.then(|| {
                let yes = cx.listener(|p: &mut Self, _, _, cx| p.say("yes", cx));
                let no = cx.listener(|p: &mut Self, _, _, cx| p.say("no", cx));
                let d = dialog("ask", "Delete it?", "It is gone after this.", "Delete", yes, no);
                match (self.for_good, self.deletes) {
                    (true, _) => d.for_good(),
                    (_, true) => d.deletes(),
                    _ => d,
                }
            });
            div()
                .size_full()
                .child(div().track_focus(&self.field).child("Field"))
                .children(ask)
        }
    }

    #[gpui_kit::test]
    fn enter_answers_unless_it_deletes(cx: &mut TestAppContext) {
        cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
            init(cx);
        });
        let cases: [(bool, bool, &str, &[&str]); 9] = [
            (false, false, "enter", &["yes"]),
            (false, false, "escape", &["no"]),
            (true, false, "enter", &[]),
            (true, false, "enter escape", &["no"]),
            // Cancel is the first button Tab goes to.
            (true, false, "tab enter", &["no"]),
            (true, false, "tab tab enter", &["yes"]),
            // Cancel is the main button.
            (true, true, "enter", &["no"]),
            (true, true, "tab enter", &["no"]),
            (true, true, "tab tab enter", &["yes"]),
        ];
        for (deletes, for_good, keys, said) in cases {
            let (page, cx) = cx.add_window_view(|window, cx| {
                let field = cx.focus_handle();
                field.focus(window, cx);
                Page {
                    field,
                    deletes,
                    for_good,
                    asks: true,
                    said: vec![],
                }
            });
            cx.run_until_parked();
            cx.simulate_keystrokes(keys);
            cx.run_until_parked();
            page.read_with(cx, |p, _| assert_eq!(p.said, said, "{keys}"));
            let back = cx.update(|window, cx| page.read(cx).field.is_focused(window));
            assert_eq!(back, !said.is_empty(), "{keys}");
        }
    }
}
