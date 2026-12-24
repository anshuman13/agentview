// Send back on the page of a finished task: what is wrong with its built screen, and with which one when it has
// several.
use gpui_kit::component::input::{InputEvent, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::question::card_title;
use super::review_rules::returnable;
use crate::protocol::{BuildAct, BuildView};
use crate::theme::{Colors, kit, tokens};

pub struct State {
    // The build and the task it is written for, while you write. It stays when you look at another page.
    on: Option<(String, u32)>,
    // The id of the screen you picked.
    screen: Option<String>,
    field: Entity<TextareaState>,
    _sub: Subscription,
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let field = cx.new(|cx| {
            TextareaState::new(window, cx)
                .submit_on_enter(true)
                .auto_grow(1, 6)
                .placeholder("Write what should change")
        });
        let sub = cx.subscribe(&field, |p: &mut BuildPage, _, ev: &InputEvent, cx| match ev {
            InputEvent::PressEnter { shift: false, .. } => p.send_screen_back(cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        });
        Self {
            on: None,
            screen: None,
            field,
            _sub: sub,
        }
    }

    // For another chat, or it was sent.
    pub fn clear(&mut self) {
        (self.on, self.screen) = (None, None);
    }

    fn is_on(&self, view: &BuildView, n: u32) -> bool {
        self.on
            .as_ref()
            .is_some_and(|(run, at)| *run == view.sum.id && *at == n)
    }

    fn text(&self, cx: &App) -> String {
        self.field.read(cx).value().trim().to_owned()
    }
}

impl BuildPage {
    pub(in super::super) fn back_button(
        &self,
        view: &BuildView,
        n: u32,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Stateful<Div>> {
        if self.back_state.is_on(view, n) || returnable(view, n).is_empty() {
            return None;
        }
        let on = (view.sum.id.clone(), n);
        let button = kit::button("build-page-back-send", "Send back", c)
            .debug_selector(|| "build-page-back-send".into())
            .on_click(cx.listener(move |p, _, window, cx| p.write_back(on.clone(), window, cx)));
        Some(button)
    }

    fn write_back(&mut self, on: (String, u32), window: &mut Window, cx: &mut Context<Self>) {
        self.back_state.clear();
        self.back_state.on = Some(on);
        self.back_state.field.update(cx, |f, cx| {
            f.set_value("", window, cx);
            f.focus(window, cx);
        });
        cx.notify();
    }

    pub(super) fn back_panel(&self, view: &BuildView, n: u32, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let screens = returnable(view, n);
        if screens.is_empty() || !self.back_state.is_on(view, n) {
            return None;
        }
        let picked = self.picked_back(view, n);
        let chips = (screens.len() > 1).then(|| {
            let chips = screens.iter().enumerate().map(|(i, s)| {
                let id = s.id.clone();
                kit::chip(
                    ("build-back-screen", i),
                    s.name.clone(),
                    picked.as_ref() == Some(&s.id),
                    c,
                )
                .debug_selector(move || format!("build-back-screen-{i}"))
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.back_state.screen = Some(id.clone());
                    cx.notify();
                }))
            });
            div().flex().flex_wrap().gap(tokens::SPACE_8).children(chips)
        });
        let cancel = kit::button("build-back-cancel", "Cancel", c).on_click(cx.listener(|p, _, _, cx| {
            p.back_state.clear();
            cx.notify();
        }));
        let id = "build-back-send";
        let send = if self.busy || self.back_state.text(cx).is_empty() {
            kit::primary_off(id, "Send", "", c)
        } else {
            kit::primary(id, "Send", "", c).on_click(cx.listener(|p, _, _, cx| p.send_screen_back(cx)))
        };
        let field = div()
            .debug_selector(|| "build-back-field".into())
            .child(Textarea::new(&self.back_state.field));
        let foot = div()
            .flex()
            .justify_end()
            .gap(tokens::SPACE_8)
            .pt(tokens::SPACE_4)
            .child(cancel)
            .child(send.debug_selector(move || id.into()));
        let panel = kit::card(c)
            .debug_selector(|| "build-back-panel".into())
            .flex_none()
            .p(tokens::SPACE_16)
            .gap(tokens::SPACE_12)
            .child(card_title("What is wrong with it?", c))
            .children(chips)
            .child(field)
            .child(foot);
        Some(panel)
    }

    // The id of the screen that goes back: the one you picked, else the first.
    fn picked_back(&self, view: &BuildView, n: u32) -> Option<String> {
        let screens = returnable(view, n);
        let picked = screens.iter().find(|s| Some(&s.id) == self.back_state.screen.as_ref());
        picked.or(screens.first()).map(|s| s.id.clone())
    }

    // What you typed stays until the server has it.
    fn send_screen_back(&mut self, cx: &mut Context<Self>) {
        let text = self.back_state.text(cx);
        let on = self.back_state.on.clone().filter(|_| !self.busy && !text.is_empty());
        let screen = on.as_ref().and_then(|(run, n)| {
            let view = self.view.as_ref().filter(|v| v.sum.id == *run)?;
            self.picked_back(view, *n)
        });
        let Some(screen) = screen else { return };
        self.act(BuildAct::SendBack { screen, text }, cx, move |p, ok, _| {
            if ok && p.back_state.on == on {
                p.back_state.clear();
            }
        });
    }
}
