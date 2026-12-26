// One picture of a plan, large, with a choice of screen and state, and a field for what should change on it.
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::large::Choice;
use super::super::pictures::Shot;
use super::figure::{Drawn, drawn};
use super::rules::{At, Opened, version_of};
use super::small;
use crate::protocol::{BuildPlan, DesignNote, PlanAct, PlanPart, PlanScreen};
use crate::theme::kit::Tip;
use crate::theme::{Colors, Theme, kit, tokens};

impl BuildPage {
    // The state you chose, else the first it is drawn in.
    fn drawn_state(&self, states: &[String]) -> Option<String> {
        let chosen = self.plan_state.state.as_ref().filter(|s| states.contains(s));
        chosen.or(states.first()).cloned()
    }

    // The screens there is a picture of, and the id of the open one.
    pub(in super::super) fn plan_choices(&self, plan: &BuildPlan) -> (Vec<Choice>, String) {
        let open = match self.at_in(plan) {
            At::Picture(_, screen) => screen.id.clone(),
            _ => String::new(),
        };
        let choice = |d: Drawn| Choice {
            id: d.screen.id.clone(),
            name: d.screen.name.clone(),
            phone: d.shot.phone,
        };
        (drawn(plan, &plan.parts).into_iter().map(choice).collect(), open)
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
        let own = all.iter().find(|d| d.screen.id == screen.id);
        let states = own.map(Drawn::states).unwrap_or_default();
        let on = self.drawn_state(states);
        let (screens, _) = self.plan_choices(plan);
        let set = |p: &mut Self, state: String, cx: &mut Context<Self>| {
            p.plan_state.state = Some(state);
            cx.notify();
        };
        let acts = (Self::swap_picture as _, set as _);
        Self::large_menus((screens, &screen.id), (states, on.as_deref()), acts, c, cx)
    }

    // The large picture in the state you chose.
    pub(in super::super) fn plan_large(&self, plan: &BuildPlan) -> Option<Shot> {
        let At::Picture(_, screen) = self.at_in(plan) else {
            return None;
        };
        let all = drawn(plan, &plan.parts);
        let own = all.into_iter().find(|d| d.screen.id == screen.id)?;
        let state = self.drawn_state(own.states());
        let mut shot = own.shot;
        if let Some(state) = state {
            shot.state = state;
        }
        Some(shot)
    }

    // One that is an image. A drawing takes the place of the page (`large.rs`).
    pub(super) fn plan_picture(&self, plan: &BuildPlan, screen: &PlanScreen, c: &Colors, cx: &Context<Self>) -> Div {
        let Some(shot) = self.plan_large(plan) else {
            return small("This screen has no picture", c.fg_muted);
        };
        let picture = if self.picture_failed(&shot, cx) {
            let again = shot.clone();
            let retry = kit::button("build-picture-retry", "Retry", c)
                .on_click(cx.listener(move |p, _, _, cx| p.read_again_picture(&again, cx)));
            kit::failed("Could not load the picture", Some(retry), c)
        } else {
            self.still(&shot, c, cx)
        };
        let today = version_of(screen).is_none().then(|| {
            div()
                .flex()
                .flex_col()
                .child(small("The screen as it is today", c.fg_muted))
                .children((!screen.why.is_empty()).then(|| small(screen.why.clone(), c.fg)))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(picture)
            .children(today)
            .children(self.picture_foot(plan, c, cx))
    }

    // Under the large picture: the notes that are not sent and the field for what should change. A plan that is being
    // built has neither.
    pub(in super::super) fn picture_foot(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let At::Picture(part, screen) = self.at_in(plan) else {
            return None;
        };
        if plan.started {
            return None;
        }
        let notes = screen.version.and_then(|version| {
            let own = screen.notes.iter().find(|n| n.version == version)?;
            (!own.notes.is_empty()).then(|| self.notes(part, screen, version, &own.notes, c, cx))
        });
        let foot = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .children(notes)
            .child(self.change_field(c));
        Some(foot)
    }

    // Enter sends it to the chat, which draws the screen again.
    fn change_field(&self, c: &Colors) -> Div {
        kit::field(c)
            .debug_selector(|| "build-picture-field".into())
            .w_full()
            .when(self.busy, |d| d.opacity(tokens::OFF))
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
            let drop = kit::icon_button(format!("build-note-{screen}-{i}"), "Remove note", "close", c)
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
            .when(self.busy, |b| b.opacity(tokens::OFF))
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

    pub(in super::super) fn swap_picture(&mut self, id: String, cx: &mut Context<Self>) {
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
