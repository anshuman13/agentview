// A text you write to the build, with Cancel and its button.
use std::collections::HashMap;

use gpui_kit::component::input::{InputEvent, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use crate::theme::{Colors, kit, tokens};

// It stands under what it is about. Another one keeps what you typed here.
pub(super) struct Note {
    words: Words,
    field: Entity<TextareaState>,
    // What it is written for.
    on: Option<String>,
    kept: HashMap<String, String>,
    _sub: Subscription,
}

#[derive(Clone, Copy)]
pub(super) struct Words {
    pub id: &'static str,
    pub hint: &'static str,
    pub label: &'static str,
    pub icon: &'static str,
    pub send: fn(&mut BuildPage, &mut Context<BuildPage>),
    // Where the page keeps this note.
    pub own: fn(&mut BuildPage) -> &mut Note,
}

impl Note {
    pub fn new(words: Words, window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let field = cx.new(|cx| {
            TextareaState::new(window, cx)
                .submit_on_enter(true)
                .auto_grow(1, 6)
                .placeholder(words.hint)
        });
        let sub = cx.subscribe(&field, move |p: &mut BuildPage, _, ev: &InputEvent, cx| match ev {
            InputEvent::PressEnter { shift: false, .. } => (words.send)(p, cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        });
        Self {
            words,
            field,
            on: None,
            kept: HashMap::new(),
            _sub: sub,
        }
    }

    pub fn clear(&mut self) {
        self.on = None;
        self.kept.clear();
    }

    pub fn is_on(&self, key: &str) -> bool {
        self.on.as_deref() == Some(key)
    }

    pub fn on(&self) -> Option<String> {
        self.on.clone()
    }

    pub fn text(&self, cx: &App) -> String {
        self.field.read(cx).value().trim().to_owned()
    }

    pub fn open(&mut self, key: String, window: &mut Window, cx: &mut Context<BuildPage>) {
        if !self.is_on(&key) {
            let typed = self.field.read(cx).value().to_string();
            let text = self.kept.remove(&key).unwrap_or_default();
            if let Some(old) = self.on.replace(key) {
                self.kept.insert(old, typed);
            }
            self.field.update(cx, |i, cx| i.set_value(text, window, cx));
        }
        self.field.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    // It was sent. You may write another one meanwhile.
    pub fn sent(&mut self, key: &str) {
        self.kept.remove(key);
        if self.is_on(key) {
            self.on = None;
        }
    }

    // can: there is something to send.
    pub fn draw(&self, can: bool, c: &Colors, cx: &Context<BuildPage>) -> Div {
        let Words {
            id,
            label,
            icon,
            send,
            own,
            ..
        } = self.words;
        let name = |what: &str| SharedString::from(format!("{id}-{what}"));
        let cancel = kit::button(name("cancel"), "Cancel", c).on_click(cx.listener(move |p, _, _, cx| {
            own(p).on = None;
            cx.notify();
        }));
        let go = if can {
            kit::primary(name("send"), label, icon, c).on_click(cx.listener(move |p, _, _, cx| send(p, cx)))
        } else {
            kit::primary_off(name("send"), label, icon, c)
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .debug_selector(move || format!("{id}-field"))
                    .child(Textarea::new(&self.field)),
            )
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(tokens::SPACE_8)
                    .child(cancel)
                    .child(go.debug_selector(move || format!("{id}-send"))),
            )
    }
}

pub(super) fn small(text: impl Into<SharedString>, tone: Hsla) -> Div {
    div()
        .min_w_0()
        .text_size(tokens::TEXT_SMALL)
        .text_color(tone)
        .child(text.into())
}
