// The Ask bar under the hub pages: "Add a task or ask anything". A question (or the Ask Claude mode) opens a new
// chat with the open items and meeting context; anything else is saved as an undated task. Empty, it offers one
// recipe chip (prep, plan, next, wrap up or weekly update).
pub mod rules;
#[cfg(test)]
mod tests;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::new_capture;
use serde_json::{Value, json};

use super::wiki::AskChat;
use super::{Hub, now_ms};
use crate::theme::{Theme, tokens};
use rules::{ask_text, guess_profile, is_question, recipe};

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Task,
    Ask,
}

pub struct AskBar {
    hub: Entity<Hub>,
    input: Entity<InputState>,
    mode: Option<Mode>,
    profile: Option<String>,
    note: Option<String>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<AskChat> for AskBar {}

impl AskBar {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Add a task or ask anything"));
        let subs = vec![
            cx.subscribe_in(&input, window, |a, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => a.submit(None, window, cx),
                InputEvent::Change => {
                    if a.typed(cx).is_empty() {
                        a.mode = None;
                        a.profile = None;
                    }
                    a.note = None;
                    cx.notify();
                }
                _ => {}
            }),
        ];
        Self {
            hub,
            input,
            mode: None,
            profile: None,
            note: None,
            _subs: subs,
        }
    }

    fn typed(&self, cx: &App) -> String {
        self.input.read(cx).value().trim().to_string()
    }

    fn mode(&self, cx: &App) -> Mode {
        self.mode.unwrap_or_else(|| {
            if is_question(&self.typed(cx)) {
                Mode::Ask
            } else {
                Mode::Task
            }
        })
    }

    fn profile(&self, cx: &App) -> String {
        if let Some(p) = &self.profile {
            return p.clone();
        }
        match self.mode(cx) {
            Mode::Ask => guess_profile(&self.typed(cx), self.hub.read(cx).rows("meetings"), "work", now_ms()),
            Mode::Task => "work".into(),
        }
    }

    // Sends the typed text, or a recipe's question in its own profile.
    fn submit(&mut self, recipe: Option<(String, String)>, window: &mut Window, cx: &mut Context<Self>) {
        let (q, profile, mode) = match recipe {
            Some((q, p)) => (q, p, Mode::Ask),
            None => (self.typed(cx), self.profile(cx), self.mode(cx)),
        };
        if q.is_empty() {
            return;
        }
        let hub = self.hub.read(cx);
        if mode == Mode::Ask {
            let text = ask_text(&q, &profile, hub.rows("items"), hub.rows("meetings"), now_ms());
            cx.emit(AskChat { text, profile });
            self.note = None;
        } else {
            let row = new_capture(
                uuid::Uuid::new_v4().to_string(),
                &q,
                "task",
                &profile,
                now_ms(),
                None,
                None,
            );
            self.hub.update(cx, |h, cx| h.capture(row, cx));
            self.note = Some("Added to Tasks".into());
        }
        self.mode = None;
        self.profile = None;
        self.input.update(cx, |i, cx| i.set_value("", window, cx));
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let typed = self.typed(cx);
        json!({
            "text": typed,
            "mode": (!typed.is_empty()).then(|| if self.mode(cx) == Mode::Ask { "ask" } else { "task" }),
            "profile": (!typed.is_empty()).then(|| self.profile(cx)),
            "recipe": recipe(self.hub.read(cx).rows("meetings"), now_ms()).label,
            "note": self.note,
        })
    }
}

impl Render for AskBar {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let typed = !self.typed(cx).is_empty();
        let mode = self.mode(cx);
        let profile = self.profile(cx);
        let chips: Vec<Button> = if typed {
            let label = if mode == Mode::Ask { "Ask Claude" } else { "Task" };
            let flip = if mode == Mode::Ask { Mode::Task } else { Mode::Ask };
            let other = if profile == "work" { "personal" } else { "work" };
            vec![
                Button::new("ask-mode")
                    .label(label)
                    .xsmall()
                    .ghost()
                    .tooltip("A task or a question for Claude")
                    .on_click(cx.listener(move |a, _, _, cx| {
                        a.mode = Some(flip);
                        cx.notify();
                    })),
                Button::new("ask-profile")
                    .label(if profile == "work" { "Work" } else { "Personal" })
                    .xsmall()
                    .ghost()
                    .tooltip("Work or personal")
                    .on_click(cx.listener(move |a, _, _, cx| {
                        a.profile = Some(other.into());
                        cx.notify();
                    })),
            ]
        } else {
            let r = recipe(self.hub.read(cx).rows("meetings"), now_ms());
            let p = r.profile.unwrap_or(profile);
            vec![
                Button::new("ask-recipe")
                    .label(r.label)
                    .xsmall()
                    .ghost()
                    .on_click(cx.listener(move |a, _, window, cx| {
                        a.submit(Some((r.text.clone(), p.clone())), window, cx);
                    })),
            ]
        };
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_16)
            .py(tokens::SPACE_8)
            .border_t_1()
            .border_color(c.border)
            .child(div().flex_1().child(Input::new(&self.input).small()))
            .children(chips)
            .children(
                self.note
                    .clone()
                    .map(|n| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(n)),
            )
    }
}
