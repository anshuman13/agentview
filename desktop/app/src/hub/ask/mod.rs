// The Ask bar under the hub pages: "Add a task or ask anything". A question (or the Ask Claude mode) opens a new
// chat with the open items and meeting context; anything else is saved as an undated task. Empty, it offers one
// recipe chip (prep, plan, next, wrap up or weekly update) on Home and Tasks.
pub mod rules;
#[cfg(test)]
mod tests;

use crate::theme::kit::Tip as _;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::new_capture;
use serde_json::{Value, json};

use super::Hub;
use super::wiki::AskChat;
use crate::sidebar::Page;
use crate::store::{ASK, Drafts};
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;
use rules::{ask_text, guess_profile, is_question, recipe};

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Task,
    Ask,
}

pub struct AskBar {
    hub: Entity<Hub>,
    drafts: Entity<Drafts>,
    input: Entity<InputState>,
    mode: Option<Mode>,
    profile: Option<String>,
    note: Option<String>,
    // The page under it is about the day, which the recipes are too.
    day: bool,
    // The question on its way: its draft id, unless a recipe wrote it, and its profile.
    asking: Option<(Option<String>, String)>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<AskChat> for AskBar {}

impl AskBar {
    pub fn new(hub: Entity<Hub>, drafts: Entity<Drafts>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Add a task or ask anything"));
        let text = drafts.read(cx).get(ASK).to_owned();
        input.update(cx, |i, cx| i.set_value(text, window, cx));
        let subs = vec![
            cx.observe(&hub, |_, _, cx| cx.notify()),
            cx.subscribe_in(&input, window, |a, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => a.submit(None, window, cx),
                InputEvent::Change => {
                    // A question put back in the box is no edit: its note and mode stay.
                    if !a.keep(cx) {
                        return;
                    }
                    if a.typed(cx).is_empty() {
                        a.mode = None;
                        a.profile = None;
                    } else {
                        // Clearing the box after a send also counts as a change, and the note must outlive it.
                        a.note = None;
                    }
                    cx.notify();
                }
                _ => {}
            }),
        ];
        Self {
            hub,
            drafts,
            input,
            mode: None,
            profile: None,
            note: None,
            day: false,
            asking: None,
            _subs: subs,
        }
    }

    pub fn on_page(&mut self, page: Page, cx: &mut Context<Self>) {
        let day = matches!(page, Page::Home | Page::Tasks);
        if self.day != day || self.note.is_some() {
            self.day = day;
            // It told what was done on the page before.
            self.note = None;
            cx.notify();
        }
    }

    // Keeps the box's text as the draft; false when it already is.
    fn keep(&self, cx: &mut Context<Self>) -> bool {
        let text = self.input.read(cx).value().to_string();
        self.drafts.update(cx, |d, cx| {
            let changed = d.set(ASK, &text);
            if changed {
                d.save_soon(cx);
            }
            changed
        })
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
        let typed = recipe.is_none();
        let (q, profile, mode) = match recipe {
            Some((q, p)) => (q, p, Mode::Ask),
            None => (self.typed(cx), self.profile(cx), self.mode(cx)),
        };
        if q.is_empty() || (mode == Mode::Ask && self.asking.is_some()) {
            return;
        }
        let hub = self.hub.read(cx);
        if mode == Mode::Ask {
            let text = ask_text(&q, &profile, hub.rows("items"), hub.rows("meetings"), now_ms());
            let id = typed.then(|| {
                self.drafts.update(cx, |d, cx| {
                    let id = d.id_for(ASK, &q);
                    d.send(ASK, &id, &q);
                    d.save_soon(cx);
                    id
                })
            });
            self.asking = Some((id.clone(), profile.clone()));
            cx.emit(AskChat { text, profile, id });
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

    // A question that did not reach the server goes back in the box, with the profile it had.
    pub fn asked(&mut self, sent: Result<(), String>, window: &mut Window, cx: &mut Context<Self>) {
        let Some((id, profile)) = self.asking.take() else {
            return;
        };
        self.keep(cx);
        let back = self.drafts.update(cx, |d, cx| {
            d.save_soon(cx);
            let id = id?;
            if sent.is_ok() {
                d.landed(&id);
                return None;
            }
            d.failed(&id)
        });
        if let Some((_, text)) = back {
            self.input.update(cx, |i, cx| i.set_value(text, window, cx));
            self.mode = Some(Mode::Ask);
            self.profile = Some(profile);
        }
        self.note = sent.err();
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let typed = self.typed(cx);
        json!({
            "text": typed,
            "mode": (!typed.is_empty()).then(|| if self.mode(cx) == Mode::Ask { "ask" } else { "task" }),
            "profile": (!typed.is_empty()).then(|| self.profile(cx)),
            "recipe": self.day.then(|| recipe(self.hub.read(cx).rows("meetings"), now_ms()).label),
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
        let mut chips: Vec<AnyElement> = Vec::new();
        if typed {
            let label = if mode == Mode::Ask { "Ask the agent" } else { "Task" };
            let flip = if mode == Mode::Ask { Mode::Task } else { Mode::Ask };
            let other = if profile == "work" { "personal" } else { "work" };
            chips.push(
                kit::chip("ask-mode", label, false, &c)
                    .tip("A task or a question for the agent")
                    .on_click(cx.listener(move |a, _, _, cx| {
                        a.mode = Some(flip);
                        cx.notify();
                    }))
                    .into_any_element(),
            );
            chips.push(
                kit::chip(
                    "ask-profile",
                    if profile == "work" { "Work" } else { "Personal" },
                    false,
                    &c,
                )
                .tip("Work or personal")
                .on_click(cx.listener(move |a, _, _, cx| {
                    a.profile = Some(other.into());
                    cx.notify();
                }))
                .into_any_element(),
            );
        } else if self.day {
            let r = recipe(self.hub.read(cx).rows("meetings"), now_ms());
            let p = r.profile.unwrap_or(profile);
            chips.push(
                kit::chip("ask-recipe", r.label, false, &c)
                    .on_click(cx.listener(move |a, _, window, cx| {
                        a.submit(Some((r.text.clone(), p.clone())), window, cx);
                    }))
                    .into_any_element(),
            );
        }
        let send = div()
            .id("ask-send")
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .size(px(28.))
            .rounded_full()
            .when(typed, |d| d.bg(c.primary).cursor_pointer())
            .when(!typed, |d| d.bg(c.border))
            .child(kit::icon(
                "arrow-up",
                px(15.),
                if typed { c.on_primary } else { c.fg_muted },
            ))
            .on_click(cx.listener(|a, _, window, cx| a.submit(None, window, cx)));
        // In the bar's own bottom margin, so nothing on the page moves when it comes or goes.
        let status = self.hub.read(cx).status().map(|s| {
            div()
                .absolute()
                .bottom(px(2.))
                .left_0()
                .right_0()
                .flex()
                .justify_center()
                .px(px(44.))
                .text_size(tokens::TEXT_META)
                .line_height(px(16.))
                .text_color(c.fg_muted)
                .child(div().min_w_0().truncate().child(s))
        });
        let note = self.note.clone().map(|n| {
            div()
                .px(tokens::SPACE_12)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(n)
        });
        div()
            .relative()
            .flex()
            .justify_center()
            .px(px(32.))
            .pt(tokens::SPACE_8)
            .pb(px(20.))
            .children(status)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .w_full()
                    .max_w(kit::COLUMN_W - px(64.))
                    .gap(tokens::SPACE_4)
                    .children(note)
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(tokens::SPACE_8)
                            .pl(tokens::SPACE_12)
                            .pr(tokens::SPACE_8)
                            .py(tokens::SPACE_8)
                            .rounded(tokens::R_COMPOSER)
                            .border_1()
                            .border_color(c.border_card)
                            .bg(c.surf_bg)
                            .shadow_sm()
                            .child(
                                div()
                                    .flex_1()
                                    .text_size(tokens::TEXT_READING)
                                    .child(Input::new(&self.input).appearance(false)),
                            )
                            .children(chips)
                            .child(send),
                    ),
            )
    }
}
