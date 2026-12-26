// Later on a card: its menu of times, and the field of Pick a time.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::menu::DropdownMenu;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{AskCard, field};
use crate::chat::{later, note};
use crate::protocol::ClientMessage;
use crate::theme::menu::{self, Entry};
use crate::theme::{Colors, Theme, tokens};
use crate::time::{clock, now_ms};

// The field of Pick a time, while it is open.
pub(super) struct Picking {
    text: Entity<InputState>,
    // What was typed when it could not be read. Enter also comes as a change that changes nothing.
    refused: Option<String>,
    _sub: Subscription,
}

impl AskCard {
    // The times count from when the menu opens.
    pub(super) fn later_entries(card: &WeakEntity<Self>, deadline: Option<i64>) -> Vec<Entry> {
        let times = later::times(now_ms(), deadline).into_iter().map(|(label, at)| {
            let card = card.clone();
            Entry::new(label, "", move |_, cx| {
                let _ = card.update(cx, |a, cx| a.put_off(at, cx));
            })
            .note(clock(at))
        });
        let mut entries: Vec<Entry> = times.collect();
        let card = card.clone();
        entries.push(Entry::new("Pick a time", "", move |window, cx| {
            let _ = card.update(cx, |a, cx| a.pick_time(window, cx));
        }));
        entries
    }

    // Beside the buttons of a question.
    pub(super) fn later_button(&self, cx: &Context<Self>) -> impl IntoElement + use<> {
        let (card, deadline) = (cx.weak_entity(), self.request.deadline());
        Button::new(ElementId::Name(format!("later-{}", self.key).into()))
            .label("Later")
            .debug_selector(|| "ask-later".into())
            .h(tokens::H_CONTROL)
            .ghost()
            .text_color(Theme::of(cx).c.fg_muted)
            .dropdown_menu_with_anchor(Anchor::BottomLeft, move |m, _, _| {
                menu::fill(m, &Self::later_entries(&card, deadline))
            })
    }

    pub(in crate::chat::composer) fn pick_time(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = cx.new(|cx| InputState::new(window, cx).placeholder("Fri 14:00"));
        let sub = cx.subscribe_in(&text, window, |a: &mut Self, _, e: &InputEvent, _, cx| match e {
            InputEvent::PressEnter { .. } => a.put_off_typed(cx),
            InputEvent::Change => a.typed_on(cx),
            _ => {}
        });
        // After the menu gave the keys back.
        let shown = text.clone();
        window.defer(cx, move |window, cx| shown.update(cx, |t, cx| t.focus(window, cx)));
        self.unset = None;
        self.picking = Some(Picking {
            text,
            refused: None,
            _sub: sub,
        });
        cx.notify();
    }

    // The reason goes once the text is another.
    pub(in crate::chat::composer) fn typed_on(&mut self, cx: &mut Context<Self>) {
        let Some(picking) = &mut self.picking else { return };
        if picking.refused.as_deref() != Some(picking.text.read(cx).value().as_str()) {
            picking.refused = None;
            self.unset = None;
            cx.notify();
        }
    }

    fn put_off_typed(&mut self, cx: &mut Context<Self>) {
        let Some(picking) = &mut self.picking else { return };
        let text = picking.text.read(cx).value().to_string();
        match later::typed(&text, now_ms(), self.request.deadline()) {
            Ok(at) => self.put_off(at, cx),
            Err(why) => {
                picking.refused = Some(text);
                self.unset = Some(why.to_owned());
                cx.notify();
            }
        }
    }

    // The server tells every app, and the card goes. What was filled in stays.
    pub(super) fn put_off(&mut self, until: i64, cx: &mut Context<Self>) {
        if self.given(cx) || std::mem::replace(&mut self.putting_off, true) {
            return;
        }
        self.unset = None;
        let id = self.request.id().to_owned();
        let reply = self.store.update(cx, |s, cx| {
            s.tell_chat(self.chat.clone(), ClientMessage::Later { id, until }, cx)
        });
        cx.spawn(async move |this, cx| {
            let said = reply.await;
            let _ = this.update(cx, |a, cx| {
                a.putting_off = false;
                match said {
                    Ok(()) => {
                        a.picking = None;
                        a.store.update(cx, |s, cx| s.answer_now(None, cx));
                    }
                    Err(e) => a.unset = Some(format!("Not put off: {e}")),
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    // Under the buttons: the field of Pick a time, and why the time was not set.
    pub(super) fn later_foot(&self, c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let button = |name: &str| Button::new(ElementId::Name(format!("time-{name}-{}", self.key).into()));
        let row = self.picking.as_ref().map(|p| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(field(&p.text))
                .child(
                    button("set")
                        .label("Ask me then")
                        .debug_selector(|| "ask-time-set".into())
                        .h(tokens::H_CONTROL)
                        .on_click(cx.listener(|a, _, _, cx| a.put_off_typed(cx))),
                )
                .child(
                    button("cancel")
                        .label("Cancel")
                        .h(tokens::H_CONTROL)
                        .ghost()
                        .text_color(c.fg_muted)
                        .on_click(cx.listener(|a, _, _, cx| {
                            (a.picking, a.unset) = (None, None);
                            cx.notify();
                        })),
                )
                .into_any_element()
        });
        let why = self.unset.clone().map(|w| note(w, c.err));
        row.into_iter().chain(why).collect()
    }
}
