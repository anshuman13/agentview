// The message box under the transcript: Enter sends, Shift+Enter adds a line, Escape stops the turn.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, InputEvent, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::protocol::ClientMessage;
use crate::shell::RunInTerminal;
use crate::store::Store;
use crate::theme::{Theme, tokens};
use crate::workspace::terminal::rules::shell_command;

// What sending `text` posts: a new turn when idle, a queued message while a turn runs.
pub fn message(text: &str, running: bool, id: String) -> Option<ClientMessage> {
    let text = text.trim().to_owned();
    if text.is_empty() {
        return None;
    }
    let id = Some(id);
    Some(if running {
        ClientMessage::Queue { text, id }
    } else {
        ClientMessage::Prompt { text, id }
    })
}

pub struct Composer {
    store: Entity<Store>,
    input: Entity<TextareaState>,
    _subs: Vec<Subscription>,
}

impl Composer {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| {
            TextareaState::new(window, cx)
                .submit_on_enter(true)
                .auto_grow(1, 10)
                .placeholder("Message")
        });
        let subs = vec![
            cx.subscribe_in(&input, window, |c, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { shift: false, .. } = ev {
                    c.submit(window, cx);
                }
            }),
            cx.observe(&store, |_, _, cx| cx.notify()),
        ];
        Self {
            store,
            input,
            _subs: subs,
        }
    }

    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |i, cx| i.focus(window, cx));
    }

    pub fn text(&self, cx: &App) -> String {
        self.input.read(cx).value().to_string()
    }

    fn running(&self, cx: &App) -> bool {
        self.store.read(cx).chats.session.running == Some(true)
    }

    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.text(cx);
        if let Some(cmd) = shell_command(&text) {
            window.dispatch_action(Box::new(RunInTerminal { cmd: cmd.to_owned() }), cx);
            self.input.update(cx, |i, cx| i.set_value("", window, cx));
            return;
        }
        let Some(msg) = message(&text, self.running(cx), uuid::Uuid::new_v4().to_string()) else {
            return;
        };
        self.store.update(cx, |s, cx| s.send(msg, cx));
        self.input.update(cx, |i, cx| i.set_value("", window, cx));
    }

    fn stop(&mut self, cx: &mut Context<Self>) {
        if self.running(cx) {
            self.store.update(cx, |s, cx| s.send(ClientMessage::Interrupt, cx));
        }
    }
}

impl Render for Composer {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let running = self.running(cx);
        let this = cx.entity();
        div()
            .flex()
            .items_end()
            .gap(tokens::SPACE_8)
            .mx(tokens::SPACE_24)
            .mb(tokens::SPACE_12)
            .on_action(cx.listener(|c, _: &Escape, _, cx| c.stop(cx)))
            .child(div().flex_1().min_w_0().child(Textarea::new(&self.input)))
            .child(if running {
                Button::new("stop")
                    .label("Stop")
                    .on_click(move |_, _, cx| this.update(cx, |c, cx| c.stop(cx)))
            } else {
                Button::new("send")
                    .label("Send")
                    .primary()
                    .on_click(move |_, window, cx| this.update(cx, |c, cx| c.submit(window, cx)))
            })
            .text_color(c.fg)
    }
}
