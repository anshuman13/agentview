// One picture of a plan, large, with a choice of screen and state, and a field for what should change on it.
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::pictures::Shot;
use super::figure::{DESKTOP_SHAPE, Drawn, PHONE_SHAPE, drawn};
use super::rules::{At, Opened};
use super::small;
use crate::format::capital;
use crate::protocol::{BuildPlan, DesignNote, PlanAct, PlanPart, PlanScreen};
use crate::theme::kit::Tip;
use crate::theme::menu::{self, Entry};
use crate::theme::{Colors, Theme, kit, tokens};

const PHONE_MOST: f32 = 390.;

impl BuildPage {
    // The state you chose, else the first it is drawn in.
    fn drawn_state(&self, states: &[String]) -> Option<String> {
        let chosen = self.plan_state.state.as_ref().filter(|s| states.contains(s));
        chosen.or(states.first()).cloned()
    }

    // The choices beside the way back.
    pub(super) fn picture_menus(
        &self,
        plan: &BuildPlan,
        screen: &PlanScreen,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Vec<AnyElement> {
        let all = drawn(plan, &plan.parts);
        let screens = all.iter().map(|d| {
            let (me, id) = (cx.weak_entity(), d.screen.id.clone());
            let icon = if d.shot.phone { "device-mobile" } else { "vm" };
            Entry::toggle(d.screen.name.clone(), id == screen.id, move |_, cx| {
                let _ = me.update(cx, |p, cx| p.swap_picture(id.clone(), cx));
            })
            .mark(icon, c.fg_muted)
        });
        let screens = (all.len() > 1).then(|| menu::narrow("build-picture-screen", screens.collect(), c.fg_muted));
        let own = all.iter().find(|d| d.screen.id == screen.id);
        let states = own.map(Drawn::states).unwrap_or_default();
        let on = self.drawn_state(states);
        let entries = states.iter().map(|state| {
            let (me, to) = (cx.weak_entity(), state.clone());
            Entry::toggle(capital(state), on.as_ref() == Some(state), move |_, cx| {
                let _ = me.update(cx, |p, cx| {
                    p.plan_state.state = Some(to.clone());
                    cx.notify();
                });
            })
        });
        let states = (states.len() > 1).then(|| menu::narrow("build-picture-state", entries.collect(), c.fg_muted));
        let screens = screens.map(IntoElement::into_any_element);
        screens
            .into_iter()
            .chain(states.map(IntoElement::into_any_element))
            .collect()
    }

    pub(super) fn plan_picture(
        &self,
        plan: &BuildPlan,
        part: &PlanPart,
        screen: &PlanScreen,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let all = drawn(plan, &plan.parts);
        let Some(own) = all.into_iter().find(|d| d.screen.id == screen.id) else {
            return small("This screen has no picture", c.fg_muted);
        };
        let mut shot = own.shot.clone();
        if let Some(state) = self.drawn_state(own.states()) {
            shot.state = state;
        }
        let room = self.body_width();
        let (wide, shape) = if shot.phone {
            (room.min(PHONE_MOST), PHONE_SHAPE)
        } else {
            (room, DESKTOP_SHAPE)
        };
        let frame = div().w(px(wide)).h(px((wide / shape).floor())).mx_auto();
        let picture = if self.picture_failed(&shot, cx) {
            let again = shot.clone();
            let retry = kit::button("build-picture-retry", "Retry", c)
                .on_click(cx.listener(move |p, _, _, cx| p.read_again_picture(&again, cx)));
            kit::failed("Could not load the drawing", Some(retry), c)
        } else {
            frame.child(self.picture(&shot, c, cx))
        };
        let today = own.version.is_none().then(|| {
            div()
                .flex()
                .flex_col()
                .child(small("The screen as it is today", c.fg_muted))
                .children((!screen.why.is_empty()).then(|| small(screen.why.clone(), c.fg)))
        });
        let notes = screen.version.and_then(|version| {
            let own = screen.notes.iter().find(|n| n.version == version)?;
            (!own.notes.is_empty()).then(|| self.notes(part, screen, version, &own.notes, c, cx))
        });
        let open = !plan.started;
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(picture)
            .children(today)
            .children(notes.filter(|_| open))
            .children(open.then(|| self.change_field(c)))
    }

    // Enter sends it to the chat, which draws the screen again.
    fn change_field(&self, c: &Colors) -> Div {
        kit::field(c)
            .debug_selector(|| "build-picture-field".into())
            .w_full()
            .when(self.busy, |d| d.opacity(0.5))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(Input::new(&self.plan_state.field).appearance(false)),
            )
    }

    // What was pinned on the drawing and not sent. It also goes along with what you type.
    fn notes(
        &self,
        part: &PlanPart,
        screen: &PlanScreen,
        version: u32,
        notes: &[DesignNote],
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let rows = notes.iter().enumerate().map(|(i, note)| {
            let mut left = notes.to_vec();
            left.remove(i);
            let screen = screen.id.clone();
            let about = (!note.under.is_empty()).then(|| small(format!("On \"{}\"", note.under), c.fg_muted));
            let drop = kit::icon_button(format!("build-note-{screen}-{i}"), "close", c)
                .tip("Remove note")
                .on_click(cx.listener(move |p, _, _, cx| {
                    let act = PlanAct::Notes {
                        screen: screen.clone(),
                        version,
                        notes: left.clone(),
                    };
                    p.plan_act(act, cx, |_, _, _| {});
                }));
            div()
                .flex()
                .items_start()
                .gap(tokens::SPACE_8)
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(small(note.text.clone(), c.fg))
                        .children(about),
                )
                .child(drop)
        });
        let act = PlanAct::Change {
            part: Some(part.id.clone()),
            screen: Some(screen.id.clone()),
            text: String::new(),
        };
        let send = kit::button("build-notes-send", "Send notes", c)
            .debug_selector(|| "build-notes-send".into())
            .when(self.busy, |b| b.opacity(0.5))
            .on_click(cx.listener(move |p, _, _, cx| p.plan_act(act.clone(), cx, |_, _, _| {})));
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .children(rows)
            .child(div().flex().child(send));
        kit::group(kit::section("Notes not sent yet", c), body)
    }

    // What is typed stays until the server has it.
    pub(super) fn send_change(&mut self, cx: &mut Context<Self>) {
        let text = self.plan_state.field.read(cx).value().trim().to_owned();
        let Some(plan) = self.plan_on().filter(|p| !p.started && !text.is_empty()) else {
            return;
        };
        let At::Picture(part, screen) = self.at_in(plan) else {
            return;
        };
        let act = PlanAct::Change {
            part: Some(part.id.clone()),
            screen: Some(screen.id.clone()),
            text,
        };
        self.plan_act(act, cx, |p, ok, _| p.plan_state.wipe |= ok);
    }

    fn swap_picture(&mut self, id: String, cx: &mut Context<Self>) {
        self.trim_opened();
        self.plan_state.opened.pop();
        self.open_in_plan(Opened::Picture(id), cx);
    }

    fn picture_failed(&self, shot: &Shot, cx: &App) -> bool {
        self.pictures.failed(shot, Theme::of(cx).dark)
    }

    fn read_again_picture(&mut self, shot: &Shot, cx: &mut Context<Self>) {
        let dark = Theme::of(cx).dark;
        self.pictures.forget(shot, dark);
        cx.notify();
    }
}
