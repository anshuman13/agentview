// What the build needs from you, one question at a time: a blocked task, a permission, the check command, a failed check
// or what a plan asks before the night. The phone has the same in Question.kt and QuestionPanel.kt.
use std::collections::HashMap;

use gpui_kit::component::input::{InputEvent, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::feature::{card_ids, feature_of, feature_steps, home_of, is_night, reviewed_at};
use super::plan::{settle, small};
use super::rules::{self, Layout};
use super::{BuildPage, Shown};
use crate::chat::build::plain_name;
use crate::chat::composer::held::held_line;
use crate::chat::composer::pending::{answered_line, decided_line};
use crate::protocol::{
    BuildAct, BuildAnswer, BuildAsk, BuildNeeds, BuildPart, BuildPlan, BuildView, ClientMessage, NightQuestion,
    PendingRequest, PlanAct,
};
use crate::store::{Go, Stage};
use crate::theme::rest::unless;
use crate::theme::{Colors, keys, kit, tokens};
use crate::time::now_ms;

const RADIO: Pixels = px(16.);
const AGAIN: &str = "Run it again";

// What you picked or typed. One takes the place of the other.
#[derive(Default)]
struct Reply {
    picked: Option<String>,
    typed: String,
}

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    // The question it is written for.
    on: Option<String>,
    picked: Option<String>,
    field: Entity<TextareaState>,
    // For the questions that are not on show now.
    kept: HashMap<String, Reply>,
    _sub: Subscription,
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let field = cx.new(|cx| TextareaState::new(window, cx).submit_on_enter(true).auto_grow(1, 6));
        let sub = cx.subscribe(&field, |p: &mut BuildPage, field, ev: &InputEvent, cx| match ev {
            InputEvent::PressEnter { shift: false, .. } => p.send_answer(cx),
            InputEvent::Change => {
                if !field.read(cx).value().trim().is_empty() {
                    p.question_state.picked = None;
                }
                cx.notify();
            }
            _ => {}
        });
        Self {
            on: None,
            picked: None,
            field,
            kept: HashMap::new(),
            _sub: sub,
        }
    }

    // For another chat.
    pub fn clear(&mut self) {
        self.on = None;
        self.picked = None;
        self.kept.clear();
    }

    fn text(&self, cx: &App) -> String {
        let typed = || self.field.read(cx).value().trim().to_owned();
        self.picked.clone().unwrap_or_else(typed)
    }
}

// Where an answer goes: to the build, to its plan before the night, or to what waits in the chat's `pending`.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Reach {
    Build(BuildAct),
    Plan(PlanAct),
    Chat(ClientMessage),
}

#[derive(Debug, Clone, Copy)]
pub(super) struct Question<'a> {
    pub title: &'a str,
    pub ask: &'a BuildAsk,
}

impl Question<'_> {
    // A task can ask again with other words.
    fn key(&self, view: &BuildView) -> String {
        let BuildAsk {
            task, request, needs, ..
        } = self.ask;
        format!("{} {task:?} {request:?} {}", view.sum.id, needs.text)
    }

    // What its answer is held under: a request is the chat's too.
    fn held_as(&self, view: &BuildView) -> String {
        self.ask.request.clone().unwrap_or_else(|| self.key(view))
    }

    // The first answer about the check command runs the one the spec names.
    fn answer(&self, text: String) -> Reach {
        let needs = &self.ask.needs;
        if let Some(id) = self.ask.request.clone() {
            let answers = [(needs.text.clone(), text)].into();
            return Reach::Chat(ClientMessage::Answer { id, answers });
        }
        Reach::Build(match self.ask.task {
            Some(task) => BuildAct::Answer { task, text },
            None => BuildAct::Check {
                line: self.ask.line.clone(),
                run: needs.answers.first().is_some_and(|a| a.text == text),
            },
        })
    }

    // The two buttons of a permission and of a failed check, which take no words. The last one is filled.
    fn two(&self, pending: &[PendingRequest]) -> Option<[(SharedString, Reach); 2]> {
        if let Some(id) = &self.ask.request {
            let permission = |p: &PendingRequest| matches!(p, PendingRequest::Permission { id: own, .. } if own == id);
            let decide = |allow| {
                Reach::Chat(ClientMessage::Permission {
                    id: id.clone(),
                    allow,
                    always: false,
                    note: None,
                })
            };
            let asked = pending.iter().any(permission);
            return asked.then(|| [("Deny".into(), decide(false)), ("Allow".into(), decide(true))]);
        }
        let task = self.ask.task.filter(|_| self.ask.kind == "step")?;
        let skip = BuildAct::SetAside {
            task: Some(task),
            feature: None,
        };
        let again = BuildAct::Answer {
            task,
            text: AGAIN.into(),
        };
        Some([("Skip".into(), Reach::Build(skip)), (AGAIN.into(), Reach::Build(again))])
    }
}

fn questions(view: &BuildView) -> Vec<Question<'_>> {
    let title = |n: u32| {
        let step = || view.steps.iter().find(|s| s.n == n).map(|s| s.name.as_str());
        let task = view.tasks.iter().find(|t| t.n == n);
        task.map(|t| plain_name(&t.text)).or_else(step)
    };
    let asks = view.questions.iter().map(|ask| Question {
        title: ask.task.and_then(title).unwrap_or("The check command"),
        ask,
    });
    asks.collect()
}

// Several questions at once, or one with several answers, need the chat's own card.
fn fits(p: &PendingRequest) -> bool {
    match p {
        PendingRequest::Permission { .. } => true,
        PendingRequest::Question { questions, .. } => matches!(questions.as_slice(), [one] if !one.multi_select),
    }
}

// A task that failed. It has the card of what was not built.
fn failed(view: &BuildView, ask: &BuildAsk) -> bool {
    let task = view.tasks.iter().find(|t| Some(t.n) == ask.task);
    ask.request.is_none() && ask.needs.answers.is_empty() && task.is_some_and(|t| t.not_built.is_some())
}

// Those with a card on the page. A request is there until the chat has its answer.
fn carded<'a>(view: &'a BuildView, pending: &[PendingRequest]) -> Vec<Question<'a>> {
    let open = |id: &String| pending.iter().any(|p| p.id() == id && fits(p));
    let mut all = questions(view);
    all.retain(|q| q.ask.request.as_ref().is_none_or(open) && !failed(view, q.ask));
    all
}

pub(super) fn night_key(plan: &BuildPlan, q: &NightQuestion) -> String {
    format!("{} {}", plan.slug, q.id)
}

// Those of one of several features. The check command is asked about on the build's own page.
fn of_feature(view: &BuildView, part: &BuildPart, q: &Question<'_>) -> bool {
    let step = |n: u32| feature_steps(view, part).any(|s| s.n == n);
    q.ask.task.is_some_and(|n| part.tasks.contains(&n) || step(n))
}

impl BuildPage {
    // What waits for you on the page that is open, the first one on show. The night goes on around a question, so until
    // it ends that is only on the page of its feature or task.
    pub(super) fn asks_on<'a>(&self, view: &'a BuildView, cx: &App) -> Vec<Question<'a>> {
        let mut open = self.all_on(view, cx);
        open.retain(|q| self.store.read(cx).held(&q.held_as(view)).is_none());
        open
    }

    // The same with those you just answered.
    fn all_on<'a>(&self, view: &'a BuildView, cx: &App) -> Vec<Question<'a>> {
        let mut all = carded(view, &self.store.read(cx).chats.pending);
        if let Some(n) = self.task_on() {
            // The check and the review of a feature have one page.
            let part = reviewed_at(view, n);
            let step = |at: u32| part.is_some_and(|p| feature_steps(view, p).any(|s| s.n == at));
            all.retain(|q| q.ask.task.is_some_and(|at| home_of(view, at) == n || step(at)));
        } else if let Some(part) = self.feature_on(view).filter(|_| view.parts.len() > 1) {
            all.retain(|q| of_feature(view, part, q));
        } else if view.parts.len() > 1 && is_night(view, now_ms()) {
            all.clear();
        }
        all
    }

    // The places of all that waits for you, also on another page.
    pub(super) fn asked_at(&self, view: &BuildView, cx: &App) -> Vec<u32> {
        let all = carded(view, &self.store.read(cx).chats.pending);
        all.iter().filter_map(|q| q.ask.task).collect()
    }

    // The ids of the requests the page shows itself, which the conversation leaves out.
    pub fn carded(&self, cx: &App) -> Vec<String> {
        let covered = self.side.is_some() && rules::talk_width(f32::from(self.room)).is_none();
        if !self.shows() || covered || self.layout() == Layout::Talk {
            return Vec::new();
        }
        let Some(Shown::Build(view)) = self.shown() else {
            return Vec::new();
        };
        let asks = self.all_on(view, cx);
        asks.iter().filter_map(|q| q.ask.request.clone()).collect()
    }

    // The key of the question on show, and whether it has answers to pick from.
    fn asked_first(&self, cx: &App) -> Option<(String, bool)> {
        let picks = |needs: &BuildNeeds| !needs.answers.is_empty();
        match self.shown()? {
            Shown::Build(view) => {
                let q = *self.asks_on(view, cx).first()?;
                Some((q.key(view), picks(&q.ask.needs)))
            }
            Shown::Plan(plan) => {
                let q = self.evening_question(plan, cx)?;
                Some((night_key(plan, q), picks(&q.needs)))
            }
        }
    }

    // Another question came on show, so the field needs its text.
    pub(super) fn question_moved(&self, cx: &App) -> bool {
        self.asked_first(cx)
            .is_some_and(|(key, _)| self.question_state.on.as_ref() != Some(&key))
    }

    pub(super) fn follow_question(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some((key, picks)) = self.asked_first(cx) else {
            return;
        };
        if self.question_state.on.as_ref() == Some(&key) {
            return;
        }
        let hint = if picks {
            "Or write your own answer"
        } else {
            "Write your answer"
        };
        let state = &mut self.question_state;
        let was = Reply {
            picked: state.picked.take(),
            typed: state.field.read(cx).value().to_string(),
        };
        let reply = state.kept.remove(&key).unwrap_or_default();
        if let Some(old) = state.on.replace(key) {
            state.kept.insert(old, was);
        }
        state.picked = reply.picked;
        state.field.update(cx, |f, cx| {
            f.set_placeholder(hint, window, cx);
            f.set_value(reply.typed, window, cx);
        });
        cx.notify();
    }

    pub(super) fn question_panel(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        self.under_given(
            self.asked_ids(view, cx),
            self.question_card(view, false, 0, c, cx),
            c,
            cx,
        )
    }

    // What the questions of the page are held under, answered or not.
    pub(super) fn asked_ids(&self, view: &BuildView, cx: &App) -> Vec<String> {
        self.all_on(view, cx).iter().map(|q| q.held_as(view)).collect()
    }

    // The next card, under the lines of what you just answered. ids: of all that can be answered here.
    pub(super) fn under_given(
        &self,
        ids: Vec<String>,
        next: Option<Div>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Div> {
        let store = self.store.read(cx);
        let rests = self.rest.now(cx);
        let lines = ids.into_iter().filter_map(|id| {
            let own = id.clone();
            let undo = cx.listener(move |p, _, _, cx| {
                p.store.update(cx, |s, cx| s.take_back(&own, cx));
                p.rest.start(cx);
                cx.notify();
            });
            Some(held_line(&id, store.held(&id)?, rests, c, undo))
        });
        let lines: Vec<Div> = lines.collect();
        if lines.is_empty() {
            return next;
        }
        let list = div().flex().flex_col().flex_none().gap(tokens::SPACE_8);
        Some(list.children(lines).children(next))
    }

    // The first of what waits for you, and how many come after it. from: it names its task, which opens. problems: how
    // many cards follow the questions.
    pub(super) fn question_card(
        &self,
        view: &BuildView,
        from: bool,
        problems: usize,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Div> {
        let asks = self.asks_on(view, cx);
        let q = asks.first()?;
        self.rest.of(&q.key(view), cx);
        let needs = &q.ask.needs;
        let from = q.ask.task.filter(|_| from).map(|n| self.asked_by(view, q, n, c, cx));
        let two = q.two(&self.store.read(cx).chats.pending);
        let answers = two.is_none().then(|| self.answers(needs, q.ask.task.is_some(), c, cx));
        let buttons = match two {
            Some(two) => self.two_buttons(two, c, cx),
            None => vec![self.answer_button(c, cx)],
        };
        let card = AskCard {
            from,
            after: more_after(asks.len() - 1 + problems),
            answers,
            buttons,
        };
        Some(ask_card(needs, card, c).children(self.not_sent(&q.held_as(view), c, cx)))
    }

    // Why the answer to `id` did not arrive, on its card.
    pub(super) fn not_sent(&self, id: &str, c: &Colors, cx: &App) -> Option<Div> {
        let why = self.store.read(cx).not_sent(id)?.to_owned();
        Some(kit::error_line(why, c).px_0())
    }

    // A check of no feature has no page.
    fn asked_by(&self, view: &BuildView, q: &Question<'_>, n: u32, c: &Colors, cx: &Context<Self>) -> AnyElement {
        if feature_of(view, n).is_none() && view.steps.iter().any(|s| s.n == n && s.kind == "check") {
            return small(q.title.to_owned(), c.fg_muted).into_any_element();
        }
        let link = kit::more_link("build-question-task", q.title.to_owned(), c)
            .debug_selector(|| "build-question-task".into())
            .px_0()
            .on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx)));
        div().flex().child(link).into_any_element()
    }

    // Nothing is picked in advance. own: it takes words of your own, which the check command does not, as one of two.
    pub(super) fn answers(&self, needs: &BuildNeeds, own: bool, c: &Colors, cx: &Context<Self>) -> Div {
        let rests = self.rest.now(cx);
        let answers = &needs.answers;
        let picked = self.question_state.picked.as_ref();
        let rows = answers.iter().enumerate().map(|(i, a)| {
            let text = a.text.clone();
            unless(rests, answer_row(i, a, picked == Some(&a.text), c), |row| {
                row.on_click(cx.listener(move |p, _, window, cx| p.pick_answer(text.clone(), window, cx)))
            })
        });
        let rows = (!answers.is_empty()).then(|| div().flex().flex_col().mx(-tokens::SPACE_4).children(rows));
        let own = own.then(|| {
            div()
                .debug_selector(|| "build-question-field".into())
                .child(Textarea::new(&self.question_state.field))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .children(rows)
            .children(own)
    }

    pub(super) fn answer_button(&self, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let id = "build-question-answer";
        let button = if self.busy || self.rest.now(cx) || self.question_state.text(cx).is_empty() {
            kit::primary_off(id, "Answer", "", c)
        } else {
            kit::primary(id, "Answer", "", c).on_click(cx.listener(|p, _, _, cx| p.send_answer(cx)))
        };
        button.debug_selector(move || id.into())
    }

    pub(super) fn two_buttons(
        &self,
        two: [(SharedString, Reach); 2],
        c: &Colors,
        cx: &Context<Self>,
    ) -> Vec<Stateful<Div>> {
        let rests = self.rest.now(cx);
        let buttons = two.into_iter().enumerate().map(|(i, (label, reach))| {
            let id = if i == 0 {
                "build-question-no"
            } else {
                "build-question-yes"
            };
            let said = label.clone();
            let button = match i {
                0 => kit::button(id, label, c),
                _ if self.busy => kit::primary_off(id, label, "", c),
                _ => kit::primary(id, label, "", c),
            };
            unless(rests, button.debug_selector(move || id.into()), |b| {
                let said = said.clone();
                b.on_click(cx.listener(move |p, _, _, cx| p.reply(reach.clone(), &said, cx)))
            })
        });
        buttons.collect()
    }

    fn pick_answer(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.question_state
            .field
            .update(cx, |f, cx| f.set_value("", window, cx));
        self.question_state.picked = Some(text);
        cx.notify();
    }

    // What you wrote goes only to the question it was written for.
    fn written(&self, cx: &App) -> Option<Reach> {
        let text = self.question_state.text(cx);
        let own = |key: &String| !text.is_empty() && self.question_state.on.as_ref() == Some(key);
        match self.shown()? {
            Shown::Build(view) => {
                let q = *self.asks_on(view, cx).first()?;
                own(&q.key(view)).then(|| q.answer(text.clone()))
            }
            Shown::Plan(plan) => {
                let q = self.evening_question(plan, cx)?;
                own(&night_key(plan, q)).then(|| settle(q, text.clone()))
            }
        }
    }

    fn send_answer(&mut self, cx: &mut Context<Self>) {
        if self.rest.now(cx) {
            return;
        }
        if let Some(reach) = self.written(cx) {
            let said = self.question_state.text(cx);
            self.reply(reach, &said, cx);
        }
    }

    // What you wrote stays until it has arrived. said: the answer, or the label of its button.
    fn reply(&mut self, reach: Reach, said: &str, cx: &mut Context<Self>) {
        match reach {
            Reach::Build(act) => {
                let line = match act {
                    BuildAct::SetAside { .. } => "Skipped".into(),
                    _ => answered_line([said]),
                };
                if let Some(run) = self.run_id() {
                    self.hold(line, Go::Build { run, act }, cx);
                }
            }
            Reach::Chat(msg) => {
                let line = self.line_of(&msg, said, cx);
                self.hold(line, Go::Chat(msg), cx);
            }
            Reach::Plan(act) => {
                if let Some(slug) = self.plan_on().map(|p| p.slug.clone()) {
                    self.hold(answered_line([said]), Go::Plan { slug, act }, cx);
                }
            }
        }
    }

    fn line_of(&self, msg: &ClientMessage, said: &str, cx: &App) -> String {
        let ClientMessage::Permission { id, allow, always, .. } = msg else {
            return answered_line([said]);
        };
        let asked = self.store.read(cx).chats.pending.iter().find(|p| p.id() == id);
        match asked {
            Some(PendingRequest::Permission { tool_name, title, .. }) => {
                decided_line(tool_name, title, *allow, *always)
            }
            _ => answered_line([said]),
        }
    }

    // The answer to the question on show goes out once its Undo is over.
    fn hold(&mut self, line: String, go: Go, cx: &mut Context<Self>) {
        let id = match self.shown() {
            Some(Shown::Build(view)) => self.asks_on(view, cx).first().map(|q| q.held_as(view)),
            Some(Shown::Plan(plan)) => self.evening_question(plan, cx).map(|q| night_key(plan, q)),
            None => None,
        };
        if let Some(id) = id {
            self.hold_as(&id, line, go, cx);
        }
    }

    // What a button of a card that asks nothing tells the build. said: its label.
    pub(super) fn hold_card(&mut self, id: &str, said: &str, act: BuildAct, cx: &mut Context<Self>) {
        if let Some(run) = self.run_id() {
            self.hold_as(id, answered_line([said]), Go::Build { run, act }, cx);
        }
    }

    fn hold_as(&mut self, id: &str, line: String, go: Go, cx: &mut Context<Self>) {
        let chat = self.key.chat.clone();
        // What comes next is under the pointer.
        self.rest.start(cx);
        self.store.update(cx, |s, cx| s.hold(id, chat, line, go, cx));
        cx.notify();
    }

    // What you wrote goes once its answer arrived, and the page is read again.
    pub(super) fn answers_out(&mut self, cx: &mut Context<Self>) {
        cx.notify();
        let store = self.store.read(cx);
        let out = |id: &String| store.held(id).is_some_and(|h| h.stage == Stage::Sent);
        let gone: Vec<String> = match self.shown() {
            Some(Shown::Build(view)) => {
                let asked = questions(view);
                let asked = asked.iter().filter(|q| out(&q.held_as(view))).map(|q| q.key(view));
                asked.chain(card_ids(view).into_iter().filter(out)).collect()
            }
            Some(Shown::Plan(plan)) => plan.before.iter().map(|q| night_key(plan, q)).filter(out).collect(),
            None => return,
        };
        if gone.is_empty() {
            return;
        }
        let state = &mut self.question_state;
        state.kept.retain(|key, _| !gone.contains(key));
        if state.on.as_ref().is_some_and(|on| gone.contains(on)) {
            // The next draw empties the field.
            (state.on, state.picked) = (None, None);
        }
        self.read_again(cx);
    }
}

// A question with its answers. from: what it is about, which opens. after: how many come after it.
pub(super) struct AskCard {
    pub from: Option<AnyElement>,
    pub after: String,
    pub answers: Option<Div>,
    pub buttons: Vec<Stateful<Div>>,
}

pub(super) fn ask_card(needs: &BuildNeeds, card: AskCard, c: &Colors) -> Div {
    let example = needs.example.clone().filter(|e| !e.is_empty());
    // Whole, however long it is.
    let command = needs.command.clone().filter(|x| !x.is_empty()).map(|command| {
        div()
            .debug_selector(|| "build-question-command".into())
            .w_full()
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .bg(c.card_hover)
            .font_family(tokens::FONT_CODE)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_strong)
            .child(command)
    });
    let head = div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_4)
        .children(card.from)
        .child(card_title(needs.text.clone(), c))
        .children(example.map(|e| div().child(e)));
    let foot = div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .pt(tokens::SPACE_4)
        .child(small(card.after, c.fg_muted).flex_1())
        .children(card.buttons);
    kit::card(c)
        .debug_selector(|| "build-question".into())
        .flex_none()
        .p(tokens::SPACE_16)
        .gap(tokens::SPACE_12)
        .child(head)
        .children(command)
        .children(card.answers)
        .child(foot)
}

// The title of a card that waits for you.
pub(super) fn card_title(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .text_size(tokens::TEXT_TITLE)
        .line_height(px(24.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(text.into())
}

pub(super) fn more_after(more: usize) -> String {
    if more > 0 {
        format!("{more} more after this")
    } else {
        String::new()
    }
}

fn answer_row(i: usize, answer: &BuildAnswer, on: bool, c: &Colors) -> Stateful<Div> {
    let (focus, hover) = (c.focus, c.card_hover);
    let ring = div()
        .flex_none()
        .size(RADIO)
        .mt(px(2.))
        .rounded_full()
        .border(px(if on { 5. } else { 1.5 }))
        .border_color(if on { c.fg_strong } else { c.fg_muted });
    let said = div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .child(
            div()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(answer.text.clone()),
        )
        .children((!answer.result.is_empty()).then(|| small(answer.result.clone(), c.fg_muted)));
    div()
        .id(("build-question-pick", i))
        .debug_selector(move || format!("build-question-pick-{i}"))
        .flex()
        .items_start()
        .gap(tokens::SPACE_12)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .tab_index(0)
        .key_context(keys::CONTROL)
        .border_1()
        .border_color(transparent_black())
        .focus_visible(move |d| d.border_color(focus))
        .cursor_pointer()
        .hover(move |d| d.bg(hover))
        .child(ring)
        .child(said)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::Api;
    use crate::protocol::{BuildProblem, BuildStep, BuildTask, NotBuilt, PendingQuestion};
    use crate::shell::wake;
    use crate::store::Store;
    use crate::theme::Theme;
    use crate::theme::rest::REST;
    use core::prelude::v1::test;

    struct Host(Option<Entity<BuildPage>>);

    impl Render for Host {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            div().id("host").size_full().children(self.0.clone())
        }
    }

    fn ask(kind: &str, task: Option<u32>, request: Option<&str>) -> BuildAsk {
        BuildAsk {
            kind: kind.into(),
            task,
            request: request.map(str::to_owned),
            ..Default::default()
        }
    }

    fn asking() -> BuildView {
        let task = |n, text: &str| BuildTask {
            n,
            text: text.into(),
            ..Default::default()
        };
        let part = |id: &str, n| BuildPart {
            id: id.into(),
            tasks: vec![n],
            ..Default::default()
        };
        BuildView {
            parts: vec![part("a", 1), part("c", 2)],
            tasks: vec![task(1, "One (R1)"), task(2, "Two")],
            steps: vec![BuildStep {
                n: 1001,
                kind: "check".into(),
                name: "The check".into(),
                feature: Some("a".into()),
                ..Default::default()
            }],
            questions: vec![
                ask("check", None, None),
                ask("request", Some(1), Some("p")),
                ask("task", Some(2), None),
                ask("step", Some(1001), None),
            ],
            ..Default::default()
        }
    }

    fn question(count: usize, multi_select: bool) -> PendingRequest {
        let one = PendingQuestion {
            question: "Which?".into(),
            header: String::new(),
            multi_select,
            options: Vec::new(),
        };
        PendingRequest::Question {
            id: "p".into(),
            questions: vec![one; count],
        }
    }

    // A request the chat has an answer to has no card any more, and one that needs the chat's own card has none.
    #[test]
    fn a_request_has_a_card_while_the_chat_waits_for_it() {
        let view = asking();
        let titles =
            |pending: &[PendingRequest]| -> Vec<&str> { carded(&view, pending).iter().map(|q| q.title).collect() };
        let rest = ["The check command", "Two", "The check"];
        assert_eq!(titles(&[]), rest);
        assert_eq!(
            titles(&[question(1, false)]),
            ["The check command", "One", "Two", "The check"]
        );
        assert_eq!(titles(&[question(2, false)]), rest);
        assert_eq!(titles(&[question(1, true)]), rest);
    }

    // What failed has the card of what was not built, which comes after the questions.
    #[test]
    fn a_task_that_failed_asks_nothing() {
        let mut view = asking();
        view.tasks[1].not_built = Some(NotBuilt::default());
        let titles: Vec<&str> = carded(&view, &[]).iter().map(|q| q.title).collect();
        assert_eq!(titles, ["The check command", "The check"]);
    }

    #[test]
    fn a_feature_has_only_its_own_questions() {
        let view = asking();
        let mut own = questions(&view);
        own.retain(|q| of_feature(&view, &view.parts[0], q));
        assert_eq!(
            own.iter().map(|q| q.ask.task).collect::<Vec<_>>(),
            [Some(1), Some(1001)]
        );
    }

    #[test]
    fn only_the_first_answer_runs_the_new_check_command() {
        let answer = |text: &str| BuildAnswer {
            text: text.into(),
            ..Default::default()
        };
        let line = Some("bun test".to_owned());
        let ask = BuildAsk {
            line: line.clone(),
            needs: BuildNeeds {
                answers: vec![answer("Run it"), answer("Keep the old one")],
                ..Default::default()
            },
            ..ask("check", None, None)
        };
        let q = Question { title: "", ask: &ask };
        let run = |run| {
            Reach::Build(BuildAct::Check {
                line: line.clone(),
                run,
            })
        };
        assert_eq!(q.answer("Run it".into()), run(true));
        assert_eq!(q.answer("Keep the old one".into()), run(false));
    }

    #[test]
    fn a_question_of_the_chat_is_answered_there() {
        let mut ask = ask("request", Some(1), Some("p"));
        ask.needs.text = "Which?".into();
        let q = Question { title: "", ask: &ask };
        let answers = [("Which?".to_owned(), "This".to_owned())].into();
        let id = "p".to_owned();
        assert_eq!(
            q.answer("This".into()),
            Reach::Chat(ClientMessage::Answer { id, answers })
        );
        assert!(q.two(&[question(1, false)]).is_none());
    }

    fn page_in(cx: &mut TestAppContext) -> (Entity<Store>, Entity<BuildPage>, &mut VisualTestContext) {
        cx.executor().allow_parking();
        let store = cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
            wake::stand(true, true, cx);
            // A port nothing listens on.
            Store::connect(Api::new("http://127.0.0.1:9"), "", cx)
        });
        let held = store.clone();
        // The page reads the frame before its own, so it comes in the second one.
        let (host, cx) = cx.add_window_view(|_, _| Host(None));
        let page = cx.update(|window, cx| cx.new(|cx| BuildPage::new(held, WeakEntity::new_invalid(), window, cx)));
        host.update(cx, |h, cx| {
            h.0 = Some(page.clone());
            cx.notify();
        });
        (store, page, cx)
    }

    fn show(page: &Entity<BuildPage>, view: BuildView, cx: &mut VisualTestContext) {
        page.update(cx, |p, cx| {
            p.room = px(900.);
            p.busy = false;
            p.view = Some(view);
            cx.notify();
        });
        cx.run_until_parked();
    }

    fn click(on: &'static str, cx: &mut VisualTestContext) {
        let at = cx.debug_bounds(on).expect(on).center();
        cx.simulate_click(at, Modifiers::default());
        cx.run_until_parked();
    }

    fn rested(cx: &mut VisualTestContext) {
        cx.executor().advance_clock(REST);
        cx.run_until_parked();
    }

    #[gpui_kit::test]
    fn the_cards_of_a_build_have_undo_too(cx: &mut TestAppContext) {
        let (store, page, cx) = page_in(cx);
        let lost = NotBuilt {
            acts: vec!["set_aside".into(), "build_rest".into()],
            ..Default::default()
        };
        let mut view = BuildView {
            problems: vec![BuildProblem {
                id: "p".into(),
                ..Default::default()
            }],
            questions: Vec::new(),
            ..asking()
        };
        for part in &mut view.parts {
            part.not_built = Some(lost.clone());
        }
        let ids = card_ids(&view);
        let held = |cx: &mut VisualTestContext| {
            store.read_with(cx, |s, _| ids.iter().filter(|id| s.held(id).is_some()).count())
        };
        show(&page, view, cx);
        rested(cx);
        click("build-missing-out", cx);
        click("build-missing-out", cx);
        assert_eq!(held(cx), 1);
        rested(cx);
        // It takes all that was not built, so what comes next is the problem.
        click("build-missing-again", cx);
        assert!(cx.debug_bounds("build-missing").is_none());
        rested(cx);
        click("build-problem-leave", cx);
        assert_eq!(held(cx), 3);
        assert!(cx.debug_bounds("build-problem").is_none());
        rested(cx);
        click("answer-undo", cx);
        assert_eq!(held(cx), 2);
        assert!(cx.debug_bounds("build-problem").is_some());
    }

    #[gpui_kit::test]
    fn a_second_press_does_not_answer_the_next_question(cx: &mut TestAppContext) {
        let (store, page, cx) = page_in(cx);
        let permission = |id: &str| PendingRequest::Permission {
            id: id.into(),
            tool_name: "Bash".into(),
            title: "Run it?".into(),
            detail: None,
            input: serde_json::Value::Null,
            can_always_allow: false,
            confirm_first: false,
        };
        store.update(cx, |s, _| s.chats.pending = vec![permission("p1"), permission("p2")]);
        let asks = |ids: &[&str]| BuildView {
            questions: ids.iter().map(|id| ask("request", Some(1), Some(id))).collect(),
            ..asking()
        };
        let press = |cx: &mut VisualTestContext| {
            click("build-question-yes", cx);
            store.read_with(cx, |s, _| ["p1", "p2"].iter().filter(|id| s.held(id).is_some()).count())
        };
        show(&page, asks(&["p1", "p2"]), cx);
        rested(cx);
        assert_eq!(press(cx), 1);
        show(&page, asks(&["p2"]), cx);
        assert_eq!(press(cx), 1);
        rested(cx);
        assert_eq!(press(cx), 2);
    }
}
