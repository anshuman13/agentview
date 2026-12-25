// Build overnight: what could stop the night, one question at a time, then when it stops and what happens once all is
// built. The answers go through question.rs, as those of a running build do.
use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::question::{AskCard, Reach, ask_card, card_title, night_key};
use super::rules::{Opened, asked_by};
use super::small;
use crate::chat::markdown;
use crate::protocol::{BuildPlan, NightQuestion, PlanAct, PlanNight};
use crate::theme::kit::Tip;
use crate::theme::rest::unless;
use crate::theme::{Colors, keys, kit, tokens};
use crate::time::clock_text;

const MORNING: &str = "07:00";
const TIME_W: Pixels = px(72.);
const ALWAYS: &str = "\
- It starts looking when your own features are built or wait for you.
- It tries the built app, and reads what the reviews found and the open tasks on the Board.
- It adds one thing at a time, as its own feature, and says why.
- A bug or a small change is built and reviewed like your own features.
- A new feature or a new layout is drawn and planned first, then built too.
- It goes on until the stop time.";

pub(super) struct State {
    // Build overnight was pressed.
    on: bool,
    // The slug of the plan it is set for.
    plan: String,
    time: Entity<InputState>,
    // Finds more work once all is built.
    looks: bool,
    // What to look for.
    words: Entity<TextareaState>,
    // What it always does is unfolded.
    always: bool,
    _subs: [Subscription; 2],
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let time = cx.new(|cx| InputState::new(window, cx).placeholder(MORNING));
        let words = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(3, 10)
                .placeholder("Write what to try and look for")
        });
        // Start depends on both.
        let changed = |ev: &InputEvent, cx: &mut Context<BuildPage>| {
            if matches!(ev, InputEvent::Change) {
                cx.notify();
            }
        };
        let subs = [
            cx.subscribe(&time, move |_, _, ev: &InputEvent, cx| changed(ev, cx)),
            cx.subscribe(&words, move |_, _, ev: &InputEvent, cx| changed(ev, cx)),
        ];
        Self {
            on: false,
            plan: String::new(),
            time,
            looks: false,
            words,
            always: false,
            _subs: subs,
        }
    }

    // For another chat.
    pub fn clear(&mut self) {
        (self.on, self.looks, self.always) = (false, false, false);
        self.plan.clear();
    }
}

pub(in super::super) fn settle(q: &NightQuestion, answer: String) -> Reach {
    Reach::Plan(PlanAct::Settle {
        question: q.id.clone(),
        answer,
    })
}

// A command says itself what Allow does, so it has two buttons.
fn two(q: &NightQuestion) -> Option<[(SharedString, Reach); 2]> {
    match q.needs.answers.as_slice() {
        [yes, no] if q.kind == "command" => Some([no, yes].map(|a| (a.text.clone().into(), settle(q, a.text.clone())))),
        _ => None,
    }
}

fn setting(label: &'static str, control: impl IntoElement) -> Div {
    div()
        .flex()
        .flex_wrap()
        .items_center()
        .justify_between()
        .gap(tokens::SPACE_8)
        .child(label)
        .child(control)
}

impl BuildPage {
    pub(in super::super) fn evening_on(&self, plan: &BuildPlan) -> bool {
        let state = &self.plan_state.evening;
        state.on && state.plan == plan.slug && !plan.started && !plan.approved
    }

    // What Build overnight asks now.
    pub(in super::super) fn evening_question<'a>(&self, plan: &'a BuildPlan, cx: &App) -> Option<&'a NightQuestion> {
        self.evening_open(plan, cx).next().filter(|_| self.evening_on(plan))
    }

    // Those you have not just answered.
    fn evening_open<'a>(&self, plan: &'a BuildPlan, cx: &App) -> impl Iterator<Item = &'a NightQuestion> {
        let store = self.store.read(cx);
        plan.before
            .iter()
            .filter(move |q| store.held(&night_key(plan, q)).is_none())
    }

    // The quiet button beside Build all.
    pub(in super::super) fn overnight_button(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let id = "build-page-overnight";
        let button = kit::button(id, "Build overnight", c).debug_selector(move || id.into());
        if let Some(why) = &plan.waits {
            return button.opacity(0.4).cursor_default().tip(why.clone());
        }
        button.on_click(cx.listener(|p, _, window, cx| p.open_evening(window, cx)))
    }

    fn open_evening(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some((slug, more)) = self.plan_on().map(|p| (p.slug.clone(), p.more.clone())) else {
            return;
        };
        // The card stands on the first page.
        self.plan_state.leave();
        let state = &mut self.plan_state.evening;
        state.on = true;
        if state.plan != slug {
            state.plan = slug;
            state.time.update(cx, |f, cx| f.set_value(MORNING, window, cx));
            state.words.update(cx, |f, cx| f.set_value(more, window, cx));
        }
        self.scroll = ScrollHandle::new();
        cx.notify();
    }

    pub(super) fn evening_panel(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        if !self.evening_on(plan) {
            return None;
        }
        let next = match self.evening_question(plan, cx) {
            Some(q) => self.evening_asks(plan, q, c, cx),
            None => self.evening_set(plan, c, cx),
        };
        let ids = plan.before.iter().map(|q| night_key(plan, q)).collect();
        self.under_given(ids, Some(next), c, cx)
    }

    fn evening_asks(&self, plan: &BuildPlan, q: &NightQuestion, c: &Colors, cx: &Context<Self>) -> Div {
        let key = night_key(plan, q);
        self.rest.of(&key, cx);
        let name = asked_by(plan, q);
        let from = (!name.is_empty()).then(|| {
            let Some(n) = q.task else {
                return small(name.to_owned(), c.fg_muted).into_any_element();
            };
            let link = kit::more_link("build-evening-of", name.to_owned(), c)
                .debug_selector(|| "build-evening-of".into())
                .px_0()
                .on_click(cx.listener(move |p, _, _, cx| p.open_in_plan(Opened::Task(n), cx)));
            div().flex().child(link).into_any_element()
        });
        let two = two(q);
        let answers = two
            .is_none()
            .then(|| self.answers(&q.needs, q.kind == "question", c, cx));
        let buttons = match two {
            Some(two) => self.two_buttons(two, c, cx),
            None => vec![self.answer_button(c, cx)],
        };
        let more = self.evening_open(plan, cx).count() - 1;
        let after = if more > 0 {
            format!("{more} more before the night")
        } else {
            String::new()
        };
        let card = AskCard {
            from,
            after,
            answers,
            buttons,
        };
        ask_card(&q.needs, card, c).children(self.not_sent(&key, c, cx))
    }

    // When the night ends, and what happens once all is built.
    fn evening_set(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Div {
        let state = &self.plan_state.evening;
        let time = div()
            .debug_selector(|| "build-evening-time".into())
            .w(TIME_W)
            .child(Input::new(&state.time).small());
        let quiet = |text: &'static str| small(text, c.fg_muted);
        let stop = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .child(setting("Stop at", time))
            .child(quiet(
                "Nothing new starts after this. What it is building then is finished first.",
            ))
            .children(
                plan.battery
                    .then(|| quiet("Your Mac runs on its battery now. If that runs out, the build stops.")),
            );
        let tab = |id: &'static str, label: &'static str, to: bool| {
            kit::seg_item(id, label, state.looks == to, c)
                .debug_selector(move || id.into())
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.plan_state.evening.looks = to;
                    cx.notify();
                }))
        };
        let tabs = kit::segmented(
            [
                tab("build-evening-stop", "Stop", false),
                tab("build-evening-more", "Find more work", true),
            ],
            c,
        );
        kit::card(c)
            .debug_selector(|| "build-evening".into())
            .flex_none()
            .p(tokens::SPACE_16)
            .gap(tokens::SPACE_12)
            .child(card_title("Build overnight", c))
            .child(stop)
            .child(setting("When all is built", tabs))
            .children(state.looks.then(|| self.evening_words(c, cx)))
            .child(self.evening_foot(plan, c, cx))
    }

    // What to look for, and what a search does besides.
    fn evening_words(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let state = &self.plan_state.evening;
        let (focus, strong) = (c.focus, c.fg_strong);
        let sign = if state.always { "chevron-down" } else { "chevron-right" };
        let fold = div()
            .id("build-evening-always")
            .debug_selector(|| "build-evening-always".into())
            .flex()
            .self_start()
            .items_center()
            .gap(tokens::SPACE_4)
            .rounded(tokens::R_CONTROL)
            .tab_index(0)
            .key_context(keys::CONTROL)
            .focus_visible(move |d| d.bg(focus.opacity(0.1)))
            .text_color(c.fg_muted)
            .cursor_pointer()
            .hover(move |d| d.text_color(strong))
            .child("What it always does")
            .child(kit::icon(sign, px(12.), c.fg_muted))
            .on_click(cx.listener(|p, _, _, cx| {
                let state = &mut p.plan_state.evening;
                state.always = !state.always;
                cx.notify();
            }));
        let field = div()
            .debug_selector(|| "build-evening-words".into())
            .child(Textarea::new(&state.words));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child("What should it look for?")
            .child(field)
            .child(fold)
            .children(state.always.then(|| markdown("build-evening-does", ALWAYS)))
    }

    fn evening_foot(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Div {
        let state = &self.plan_state.evening;
        // It comes up where the last question was answered.
        let rests = self.rest.now(cx);
        let cancel = kit::button("build-evening-cancel", "Cancel", c).debug_selector(|| "build-evening-cancel".into());
        let cancel = unless(rests, cancel, |b| {
            b.on_click(cx.listener(|p, _, _, cx| {
                p.plan_state.evening.on = false;
                cx.notify();
            }))
        });
        let id = "build-evening-start";
        let until = clock_text(&state.time.read(cx).value());
        let words = state.words.read(cx).value().trim().to_owned();
        let more = state.looks.then_some(words);
        let start = if until.is_none() {
            kit::primary_off(id, "Start", "", c).tip("Write the time as HH:MM")
        } else if let Some(why) = &plan.waits {
            kit::primary_off(id, "Start", "", c).tip(why.clone())
        } else if rests || self.busy || more.as_ref().is_some_and(String::is_empty) {
            kit::primary_off(id, "Start", "", c)
        } else {
            let night = until.map(|until| PlanNight { until, more });
            let act = PlanAct::Approve {
                rev: plan.rev.clone(),
                night,
            };
            kit::primary(id, "Start", "", c).on_click(cx.listener(move |p, _, _, cx| {
                p.plan_act(act.clone(), cx, |p, ok, _| {
                    if ok {
                        p.plan_state.evening.on = false;
                    }
                });
            }))
        };
        div()
            .flex()
            .justify_end()
            .gap(tokens::SPACE_8)
            .pt(tokens::SPACE_4)
            .child(cancel)
            .child(start.debug_selector(move || id.into()))
    }
}
