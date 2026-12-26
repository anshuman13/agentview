// The page of a build on the engine, from its plan to its result, with the conversation beside it. This file reads the
// plan and the build and sends what you do. frame.rs draws the frame and its header, pictures.rs reads the pictures,
// large.rs shows one of them over the whole page, lines.rs draws what a build says in the conversation, plan/ has the pages of a plan and feature/ those of a build: its
// features, one of them, a task and a review. agent.rs is the chat of the open task, and each other body has its own
// file: history.rs, question.rs, switch.rs.
// What a body keeps for itself, such as a field or a fold, is the `State` in its file.
mod agent;
mod feature;
mod frame;
mod history;
mod large;
pub mod lines;
mod pictures;
mod plan;
mod question;
mod rules;
mod subtasks;
mod switch;

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use gpui_kit::*;
use serde_json::{Value, json};

use crate::chat::Transcript;
use crate::chat::running::rules::time;
use crate::net::{Api, NetResult};
use crate::page_text::PageText;
use crate::protocol::{
    BuildAct, BuildDecision, BuildPlan, BuildRun, BuildTask, BuildTranscript, BuildTry, BuildView, ChatEvent, PlanAct,
    SessionInfo,
};
use crate::shell::wake::{self, Every, Scope, Ticking};
use crate::sidebar::Page;
use crate::store::{Changed, Chats, Store, merge_tail};
use crate::theme::rest::Rest;
use crate::time::now_ms;
use pictures::Pictures;
use rules::{Entry, Pick};
pub use rules::{Layout, talk_width};

// How often the open chat of an agent is read while it works, and how much of it.
const POLL: Duration = Duration::from_secs(8);
const LOG_PAGE: usize = 100;
// A chat this close to its end stays there when more comes.
const NEAR_END: Pixels = px(24.);

// What the plan and the build are read from: they are read again when it changes.
#[derive(Debug, Clone, Default, PartialEq)]
struct Key {
    chat: String,
    // The plan written last in the chat, and when.
    plan: Option<(String, f64)>,
    // The builds on the engine, the newest last.
    runs: Vec<RunKey>,
    // The ids of what waits for you in the chat.
    pending: Vec<String>,
    // A build of the old loop goes on, which has its own view.
    old: bool,
}

#[derive(Debug, Clone, PartialEq)]
struct RunKey {
    id: String,
    state: String,
    why: String,
    progress: Option<String>,
    spec_at: Option<f64>,
    pausing: bool,
}

// The plan written last in a chat.
pub fn plan_slug(session: &SessionInfo) -> Option<String> {
    Some(session.rest.get("plan")?.get("slug")?.as_str()?.to_owned())
}

impl Key {
    fn of(chats: &Chats) -> Self {
        let chat = &chats.session.id;
        let at = |p: &Value| p.get("at").and_then(Value::as_f64).unwrap_or_default();
        let plan = plan_slug(&chats.session).zip(chats.session.rest.get("plan").map(at));
        let runs = chats.builds.iter().filter(|r| r.engine && r.chat_id == *chat);
        Self {
            chat: chat.clone(),
            plan,
            runs: runs.map(RunKey::of).collect(),
            pending: chats.pending.iter().map(|p| p.id().to_owned()).collect(),
            old: chats.build(chat).is_some_and(|r| !r.engine && r.ended_at.is_none()),
        }
    }

    fn ids(&self) -> Vec<&str> {
        self.runs.iter().map(|r| r.id.as_str()).collect()
    }
}

impl RunKey {
    fn of(r: &BuildRun) -> Self {
        Self {
            id: r.id.clone(),
            state: r.state.clone(),
            why: r.why.clone(),
            progress: r.progress.clone(),
            spec_at: r.spec_at,
            pausing: r.pausing,
        }
    }
}

// What stands in the place of the conversation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Side {
    // The chat of an agent, by the place of its task or, over 1000, its step.
    Task(u32),
    History,
    // How to try what is finished.
    Tried,
}

// What the page shows in the middle.
pub(super) enum Shown<'a> {
    Plan(&'a BuildPlan),
    Build(&'a BuildView),
}

// What the agent did whose chat is open.
#[derive(Default)]
pub(super) struct Log {
    // The agent session on show, the last one when none was chosen.
    pub attempt: Option<u32>,
    pub events: Vec<ChatEvent>,
    // Events before the first held one.
    pub earlier: u64,
    // It has been read once.
    pub read: bool,
    pub failed: Option<String>,
}

// Dropping one stops waiting for its answer.
#[derive(Default)]
struct Reads {
    plan: Option<Task<()>>,
    // The plan of the build on show, when a newer one was written since.
    own_plan: Option<Task<()>>,
    // The plan of the open feature, which the build found by itself.
    found_plan: Option<Task<()>>,
    view: Option<Task<()>>,
    log: Option<Task<()>>,
    history: Option<Task<()>>,
}

pub struct BuildPage {
    store: Entity<Store>,
    // It holds the cards of the open questions, which the frame draws where the conversation is covered.
    host: WeakEntity<Transcript>,
    // The width the chat has for the page and the conversation.
    pub room: Pixels,
    key: Key,
    // By slug: the chat's newest, and the one of the build on show.
    plans: HashMap<String, BuildPlan>,
    // The server has no such plan or build any more.
    plan_gone: bool,
    view_gone: bool,
    plan_failed: Option<String>,
    // The same for the plan of the open feature.
    found_failed: Option<String>,
    view: Option<BuildView>,
    view_failed: Option<String>,
    // Chosen in the switch, until the chat has another build.
    pick: Option<Pick>,
    // The id of the open feature of the build.
    part: Option<String>,
    // The place of the open task or step, over the page of its feature.
    task: Option<u32>,
    // The subtasks whose text is open, each by the place of its task and its own in that task.
    unfolded: HashSet<(u32, usize)>,
    side: Option<Side>,
    log: Log,
    history: Option<Result<Vec<BuildDecision>, String>>,
    // Why the server did not take the last thing you did.
    refused: Option<String>,
    // It is being sent.
    busy: bool,
    // The card that waits for you came up just now.
    rest: Rest,
    // Stop was clicked and asks first.
    stops: bool,
    // A narrow window shows the conversation.
    talk: bool,
    pictures: Pictures,
    large: large::Large,
    // The one whose list of what is wrong is open.
    shown_problem: Option<String>,
    reads: Reads,
    // The times last drawn, and the clock that says when one changes.
    times: Vec<String>,
    tick: Option<Ticking>,
    poll: Option<Entity<Every>>,
    scroll: ScrollHandle,
    side_scroll: ScrollHandle,
    plan_state: plan::State,
    agent_state: agent::State,
    history_state: history::State,
    question_state: question::State,
    back_state: feature::BackState,
    switch_state: switch::State,
    _sub: Subscription,
}

impl BuildPage {
    pub fn new(
        store: Entity<Store>,
        host: WeakEntity<Transcript>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let sub = cx.subscribe(&store, |p: &mut Self, _, changed: &Changed, cx| {
            if changed.chat() || changed.runs || changed.pending {
                p.follow(cx);
            }
            if changed.pending {
                p.answers_out(cx);
            }
            if changed.link && p.store.read(cx).linked {
                p.read_failed(cx);
            }
        });
        Self {
            store,
            host,
            room: px(0.),
            key: Key::default(),
            plans: HashMap::new(),
            plan_gone: false,
            view_gone: false,
            plan_failed: None,
            found_failed: None,
            view: None,
            view_failed: None,
            pick: None,
            part: None,
            task: None,
            unfolded: HashSet::new(),
            side: None,
            log: Log::default(),
            history: None,
            refused: None,
            busy: false,
            rest: Rest::default(),
            stops: false,
            talk: false,
            pictures: Pictures::default(),
            large: large::Large::default(),
            shown_problem: None,
            reads: Reads::default(),
            times: Vec::new(),
            tick: None,
            poll: None,
            scroll: ScrollHandle::new(),
            side_scroll: ScrollHandle::new(),
            plan_state: plan::State::new(window, cx),
            agent_state: agent::State::new(window, cx),
            history_state: history::State::new(window, cx),
            question_state: question::State::new(window, cx),
            back_state: feature::BackState::new(window, cx),
            switch_state: switch::State::new(window, cx),
            _sub: sub,
        }
    }

    // The chat has a plan or a build on the engine, so its page takes the place of the plain chat.
    pub fn shows(&self) -> bool {
        let plan = self.key.plan.is_some() && !self.plan_gone;
        let build = !self.key.runs.is_empty() && !self.view_gone;
        !self.key.old && (plan || build)
    }

    pub fn layout(&self) -> Layout {
        rules::layout(f32::from(self.room), self.side.is_some() || self.enlarged(), self.talk)
    }

    // Brings the conversation back.
    pub fn uncover(&mut self, cx: &mut Context<Self>) {
        let enlarged = self.enlarged();
        if !self.shows() || (self.side.is_none() && !enlarged && self.talk) {
            return;
        }
        // Beside a large picture there is no room for it.
        if enlarged && rules::talk_width(f32::from(self.room)).is_some() {
            self.close_large(cx);
        }
        self.close_side(cx);
        self.talk = true;
        self.hide_live(cx);
        cx.notify();
    }

    pub fn leave_talk(&mut self, cx: &mut Context<Self>) {
        self.talk = false;
        cx.notify();
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        if !chats.settled {
            return;
        }
        let key = Key::of(chats);
        if key == self.key {
            return;
        }
        let was = std::mem::replace(&mut self.key, key);
        let other = was.chat != self.key.chat;
        if other {
            self.hide_live(cx);
            self.clear();
        }
        let slug = |k: &Key| k.plan.as_ref().map(|(slug, _)| slug.clone());
        let builds = was.ids() != self.key.ids();
        if builds || slug(&was) != slug(&self.key) {
            self.pick = None;
            (self.plan_gone, self.view_gone) = (false, false);
        }
        // A build that starts closes its plan to changes.
        if other || builds || was.plan != self.key.plan {
            self.load_plan(cx);
        }
        if other || was.runs != self.key.runs || was.pending != self.key.pending {
            self.load_view(cx);
        }
        cx.notify();
    }

    // For another chat.
    fn clear(&mut self) {
        self.plans.clear();
        (self.plan_gone, self.view_gone) = (false, false);
        (self.plan_failed, self.view_failed, self.found_failed) = (None, None, None);
        self.view = None;
        self.pick = None;
        (self.part, self.task, self.side) = (None, None, None);
        self.unfolded.clear();
        self.log = Log::default();
        self.history = None;
        self.refused = None;
        (self.busy, self.stops, self.talk) = (false, false, false);
        self.pictures.clear();
        self.large.forget();
        self.reads = Reads::default();
        (self.tick, self.poll) = (None, None);
        self.scroll = ScrollHandle::new();
        self.plan_state.clear();
        self.agent_state.clear();
        self.history_state.clear();
        self.question_state.clear();
        self.back_state.clear();
        self.switch_state.clear();
    }

    // Asks the server off the foreground thread, until the task is dropped.
    fn read<T: Send + 'static>(
        &self,
        cx: &mut Context<Self>,
        work: impl FnOnce(&Api) -> NetResult<T> + Send + 'static,
        done: impl FnOnce(&mut Self, Result<T, String>, &mut Context<Self>) + 'static,
    ) -> Task<()> {
        let api = self.store.read(cx).api();
        let got = cx.background_spawn(async move { work(&api).map_err(|e| e.to_string()) });
        cx.spawn(async move |this, cx| {
            let got = got.await;
            let _ = this.update(cx, |p, cx| done(p, got, cx));
        })
    }

    fn load_plan(&mut self, cx: &mut Context<Self>) {
        let Some((slug, _)) = self.key.plan.clone() else {
            self.reads.plan = None;
            return;
        };
        let (chat, name) = (self.key.chat.clone(), slug.clone());
        let read = self.read(
            cx,
            move |api| api.build_plan(&chat, &name),
            move |p, got, cx| p.took_plan(slug, got, cx),
        );
        self.reads.plan = Some(read);
    }

    pub fn took_plan(&mut self, slug: String, got: Result<Option<BuildPlan>, String>, cx: &mut Context<Self>) {
        self.reads.plan = None;
        match got {
            Ok(plan) => {
                self.plan_failed = None;
                self.plan_gone = plan.is_none();
                match plan {
                    Some(plan) => self.plans.insert(slug, plan),
                    None => self.plans.remove(&slug),
                };
            }
            Err(e) => self.plan_failed = Some(format!("Plan not loaded: {e}")),
        }
        cx.notify();
    }

    // The build you chose, else the one that goes on now or the newest.
    fn load_view(&mut self, cx: &mut Context<Self>) {
        if self.key.runs.is_empty() {
            (self.view, self.view_failed) = (None, None);
            self.reads.view = None;
            return self.follow_clock(cx);
        }
        let run = match &self.pick {
            Some(Pick::Build(id)) => id.clone(),
            _ => String::new(),
        };
        let chat = self.key.chat.clone();
        let read = self.read(cx, move |api| api.build_view(&chat, &run), Self::took_view);
        self.reads.view = Some(read);
    }

    pub fn took_view(&mut self, got: Result<Option<BuildView>, String>, cx: &mut Context<Self>) {
        self.reads.view = None;
        let first = self.view.is_none();
        match got {
            Ok(view) => {
                let id = |v: &Option<BuildView>| v.as_ref().map(|v| v.sum.id.clone());
                if !first && id(&view) != id(&self.view) {
                    (self.part, self.task, self.side) = (None, None, None);
                    self.stops = false;
                    self.large.leave();
                }
                self.view_gone = view.is_none();
                self.view = view;
                self.view_failed = None;
            }
            Err(e) => self.view_failed = Some(format!("Build not loaded: {e}")),
        }
        if self.log_task().is_some_and(|n| !self.has_task(n)) {
            self.side = None;
        }
        // The build goes on again.
        if self.side == Some(Side::Tried) && self.tried_on().is_none() {
            self.side = None;
        }
        if self.view.is_some() {
            self.follow_task(first, cx);
        }
        self.load_own_plan(cx);
        self.load_found_plan(cx);
        self.load_side(cx);
        self.follow_clock(cx);
        cx.notify();
    }

    // first: the open task was picked before its build was read.
    fn follow_task(&mut self, first: bool, cx: &mut Context<Self>) {
        self.task = self.task.filter(|n| self.has_task(*n));
        let Some(n) = self.task else { return };
        if first {
            return self.open_task(n, cx);
        }
        // A fix has an agent of its own. What you typed stays, and goes to the one that works on it now.
        let agent = self.agent_of(n).filter(|_| self.log_task().is_some());
        if agent.is_some() && agent != self.log_task() {
            self.side = agent.map(Side::Task);
            self.log = Log::default();
        }
    }

    fn load_own_plan(&mut self, cx: &mut Context<Self>) {
        let own = self.view.as_ref().and_then(|v| v.plan.clone());
        let Some(slug) = own.filter(|s| !self.plans.contains_key(s)) else {
            return;
        };
        if self.key.plan.as_ref().is_some_and(|(s, _)| *s == slug) {
            return;
        }
        let (chat, name) = (self.key.chat.clone(), slug.clone());
        let read = self.read(
            cx,
            move |api| api.build_plan(&chat, &name),
            move |p, got, cx| {
                p.reads.own_plan = None;
                // Without it the features still show, only not what the plan tells of them.
                if let Ok(Some(plan)) = got {
                    p.plans.insert(slug, plan);
                    cx.notify();
                }
            },
        );
        self.reads.own_plan = Some(read);
    }

    // What the build wrote for the open feature, where that is only a plan.
    fn load_found_plan(&mut self, cx: &mut Context<Self>) {
        let part = self.view.as_ref().and_then(|v| self.feature_on(v));
        let slug = part.and_then(|p| p.found.as_ref()?.plan.clone());
        let Some(slug) = slug.filter(|s| !self.plans.contains_key(s)) else {
            return;
        };
        self.found_failed = None;
        let (chat, name) = (self.key.chat.clone(), slug.clone());
        let read = self.read(
            cx,
            move |api| api.build_plan(&chat, &name),
            move |p, got, cx| {
                p.reads.found_plan = None;
                match got {
                    Ok(Some(plan)) => {
                        p.plans.insert(slug, plan);
                    }
                    Ok(None) => p.found_failed = Some("The plan is gone".into()),
                    Err(e) => p.found_failed = Some(format!("Plan not loaded: {e}")),
                }
                cx.notify();
            },
        );
        self.reads.found_plan = Some(read);
        cx.notify();
    }

    // After the connection was lost.
    fn read_failed(&mut self, cx: &mut Context<Self>) {
        if self.plan_failed.is_some() {
            self.load_plan(cx);
        }
        if self.view_failed.is_some() {
            self.load_view(cx);
        }
        if self.found_failed.is_some() {
            self.load_found_plan(cx);
        }
    }

    fn read_again(&mut self, cx: &mut Context<Self>) {
        self.load_plan(cx);
        self.load_view(cx);
    }

    // The plan written last in the chat.
    fn newest_plan(&self) -> Option<&BuildPlan> {
        self.plans.get(&self.key.plan.as_ref()?.0)
    }

    pub(super) fn shown(&self) -> Option<Shown<'_>> {
        let (plan, view) = (self.newest_plan(), self.view.as_ref());
        // Until the build is there it is not known which of them shows.
        if view.is_none() && !self.key.runs.is_empty() && !self.view_gone {
            return None;
        }
        if rules::plan_first(self.pick.as_ref(), plan, view) {
            return plan.map(Shown::Plan);
        }
        view.map(Shown::Build)
    }

    // The plan on show, or the one the build on show was made from.
    pub(super) fn plan_on(&self) -> Option<&BuildPlan> {
        match self.shown()? {
            Shown::Plan(plan) => Some(plan),
            Shown::Build(view) => self.plans.get(view.plan.as_ref()?),
        }
    }

    pub(super) fn open_part(&mut self, id: Option<String>, cx: &mut Context<Self>) {
        self.part = id;
        self.load_found_plan(cx);
        self.leave_task(cx);
    }

    // The open task or step, by its place.
    pub(super) fn task_on(&self) -> Option<u32> {
        self.task.filter(|n| self.has_task(*n))
    }

    // The page of a task or a step, with the chat of its agent in the place of the conversation where both fit.
    pub(super) fn open_task(&mut self, n: u32, cx: &mut Context<Self>) {
        self.leave_task(cx);
        self.talk = false;
        self.task = Some(n);
        // Without its build the rest follows once that is read.
        let Some(view) = &self.view else { return };
        let n = feature::home_of(view, n);
        let feature = feature::feature_of(view, n).filter(|_| view.parts.len() > 1);
        self.part = feature.map(|p| p.id.clone());
        self.task = Some(n);
        let wide = rules::talk_width(f32::from(self.room)).is_some();
        if let Some(agent) = self.agent_of(n).filter(|_| wide) {
            self.open_side(Side::Task(agent), cx);
        }
    }

    // Back to the page under the task, and to the conversation.
    fn leave_task(&mut self, cx: &mut Context<Self>) {
        self.task = None;
        self.large.leave();
        if matches!(self.side, Some(Side::Task(_) | Side::Tried)) {
            self.close_side(cx);
        }
        self.scroll = ScrollHandle::new();
        cx.notify();
    }

    pub(super) fn back_in_build(&mut self, cx: &mut Context<Self>) {
        if self.enlarged() {
            return self.close_large(cx);
        }
        if self.task_on().is_none() {
            self.part = None;
        }
        self.leave_task(cx);
    }

    // The place of the agent that works on a task or did, which can be that of its fix. The check has none.
    pub(super) fn agent_of(&self, n: u32) -> Option<u32> {
        let view = self.view.as_ref()?;
        let check = |n: u32| view.steps.iter().any(|s| s.n == n && s.kind == "check");
        let mut at = [feature::agent_at(view, n), n].into_iter();
        at.find(|n| !check(*n) && !self.tries(*n).is_empty())
    }

    pub(super) fn open_chat(&mut self, agent: u32, cx: &mut Context<Self>) {
        self.open_side(Side::Task(agent), cx);
    }

    pub(super) fn choose(&mut self, pick: Pick, cx: &mut Context<Self>) {
        let on = self.view.as_ref().map(|v| v.sum.id.clone());
        let other = matches!(&pick, Pick::Build(id) if on.as_ref() != Some(id));
        self.pick = Some(pick);
        (self.part, self.task) = (None, None);
        self.unfolded.clear();
        self.plan_state.leave();
        self.large.leave();
        self.close_side(cx);
        self.scroll = ScrollHandle::new();
        if other {
            self.view = None;
            self.load_view(cx);
        }
        cx.notify();
    }

    pub(super) fn entries(&self) -> Vec<Entry> {
        let plan_on = matches!(self.shown(), Some(Shown::Plan(_)));
        rules::entries(self.newest_plan(), self.view.as_ref(), plan_on)
    }

    // A task of the build on show, by its place.
    pub(super) fn task_of(&self, n: u32) -> Option<&BuildTask> {
        self.view.as_ref()?.tasks.iter().find(|t| t.n == n)
    }

    // The agent sessions of a task or a step, the newest last.
    pub(super) fn tries(&self, n: u32) -> &[BuildTry] {
        let step = || self.view.as_ref()?.steps.iter().find(|s| s.n == n);
        let task = self.task_of(n).map(|t| &t.tries);
        let tries = task.or_else(|| step().map(|s| &s.tries));
        tries.map(Vec::as_slice).unwrap_or_default()
    }

    fn has_task(&self, n: u32) -> bool {
        let step = |v: &BuildView| v.steps.iter().any(|s| s.n == n);
        self.task_of(n).is_some() || self.view.as_ref().is_some_and(step)
    }

    // How long the agent of a task works on it, empty while none does.
    pub(super) fn worked(&self, n: u32) -> String {
        let last = self.tries(n).last().filter(|t| t.end.is_none());
        last.map_or_else(String::new, |t| time(now_ms() - t.start))
    }

    // The place of the agent whose chat is open.
    pub(super) fn log_task(&self) -> Option<u32> {
        match self.side {
            Some(Side::Task(n)) => Some(n),
            _ => None,
        }
    }

    pub(super) fn open_history(&mut self, cx: &mut Context<Self>) {
        self.open_side(Side::History, cx);
    }

    fn open_side(&mut self, side: Side, cx: &mut Context<Self>) {
        self.side = Some(side);
        self.large.leave();
        self.talk = false;
        self.log = Log::default();
        self.history = None;
        self.agent_state.clear();
        self.history_state.clear();
        self.side_scroll = ScrollHandle::new();
        self.load_side(cx);
        cx.notify();
    }

    pub(super) fn close_side(&mut self, cx: &mut Context<Self>) {
        self.side = None;
        self.log = Log::default();
        (self.reads.log, self.reads.history) = (None, None);
        cx.notify();
    }

    fn load_side(&mut self, cx: &mut Context<Self>) {
        match self.side {
            Some(Side::Task(_)) => self.load_log(cx),
            Some(Side::History) => self.load_history(cx),
            Some(Side::Tried) | None => {}
        }
    }

    // Shows another session of the agent.
    pub(super) fn show_attempt(&mut self, attempt: Option<u32>, cx: &mut Context<Self>) {
        self.log = Log {
            attempt,
            ..Log::default()
        };
        self.load_log(cx);
        cx.notify();
    }

    // Reads the end of the agent's log, and keeps the older events that are held.
    pub(super) fn load_log(&mut self, cx: &mut Context<Self>) {
        self.read_log(String::new(), cx, |log, got| {
            let held = std::mem::take(&mut log.events);
            (log.events, log.earlier) = merge_tail(&held, log.earlier, got.events, got.earlier);
        });
    }

    // Reads the page before the first event of it.
    pub(super) fn load_older(&mut self, cx: &mut Context<Self>) {
        let first = self.log.events.first().and_then(ChatEvent::id).map(str::to_owned);
        let Some(first) = first.filter(|_| self.log.earlier > 0 && self.reads.log.is_none()) else {
            return;
        };
        self.read_log(first, cx, |log, mut got| {
            got.events.append(&mut log.events);
            (log.events, log.earlier) = (got.events, got.earlier);
        });
    }

    fn read_log(
        &mut self,
        before: String,
        cx: &mut Context<Self>,
        put: impl FnOnce(&mut Log, BuildTranscript) + 'static,
    ) {
        let Some((n, run)) = self.log_task().zip(self.run_id()) else {
            return;
        };
        let (chat, attempt) = (self.key.chat.clone(), self.log.attempt);
        let newest = before.is_empty();
        let read = self.read(
            cx,
            move |api| api.build_transcript(&chat, &run, (n, attempt), &before, LOG_PAGE),
            move |p, got, cx| {
                p.reads.log = None;
                let left = p.side_scroll.max_offset().y + p.side_scroll.offset().y;
                if newest && (!p.log.read || left <= NEAR_END) {
                    p.side_scroll.scroll_to_bottom();
                }
                p.log.read = true;
                match got {
                    Ok(got) => {
                        p.log.failed = None;
                        put(&mut p.log, got);
                    }
                    Err(e) => p.log.failed = Some(format!("Not loaded: {e}")),
                }
                cx.notify();
            },
        );
        self.reads.log = Some(read);
    }

    pub(super) fn load_history(&mut self, cx: &mut Context<Self>) {
        let Some(run) = self.run_id() else { return };
        let chat = self.key.chat.clone();
        let read = self.read(
            cx,
            move |api| api.build_history(&chat, &run),
            |p, got, cx| {
                p.reads.history = None;
                p.history = Some(got.map_err(|e| format!("Not loaded: {e}")));
                cx.notify();
            },
        );
        self.reads.history = Some(read);
    }

    fn run_id(&self) -> Option<String> {
        self.view.as_ref().map(|v| v.sum.id.clone())
    }

    // The clock and the reading of the open chat go on only while the build does.
    fn follow_clock(&mut self, cx: &mut Context<Self>) {
        let on = self.view.as_ref().is_some_and(|v| rules::runs(v.sum.state));
        if on != self.tick.is_some() {
            self.tick = on.then(|| wake::ticking(cx, |p, cx| p.moved(cx)));
            self.poll = on.then(|| wake::every(POLL, Scope::Page(Page::Chat), cx, Self::look));
        } else if let Some(poll) = &self.poll {
            poll.update(cx, Every::due);
        }
    }

    // Draws again when a time reads differently.
    fn moved(&mut self, cx: &mut Context<Self>) {
        if self.shows() && self.times_now() != self.times {
            cx.notify();
        }
    }

    fn times_now(&self) -> Vec<String> {
        let work = self.log_task().map(|n| self.worked(n));
        // It changes at the stop time.
        let night = self.view.as_ref().and_then(|v| feature::night_line(v, now_ms()));
        work.into_iter().chain(night).collect()
    }

    // Reads the end of the chat on show while its agent works.
    fn look(&mut self, cx: &mut Context<Self>) {
        let live = |n: u32| self.tries(n).last().is_some_and(|t| t.end.is_none());
        let idle = self.reads.log.is_none() && self.log.attempt.is_none();
        if self.shows() && idle && self.log_task().is_some_and(live) {
            self.load_log(cx);
        }
    }

    // The folder of the build on show, which its paths are relative to.
    fn cwd(&self, cx: &App) -> String {
        let chats = &self.store.read(cx).chats;
        let id = self.view.as_ref().map(|v| v.sum.id.as_str());
        let run = chats.builds.iter().find(|r| Some(r.id.as_str()) == id);
        let own = run.map(|r| r.cwd.clone()).filter(|cwd| !cwd.is_empty());
        own.or_else(|| chats.session.cwd.clone()).unwrap_or_default()
    }

    // Sends what you did to the build on show. `done` hears whether the server took it.
    pub(super) fn act(
        &mut self,
        act: BuildAct,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, bool, &mut Context<Self>) + 'static,
    ) {
        if let Some(run) = self.run_id() {
            self.send(move |api, chat| api.build_act(chat, &run, &act), cx, done);
        }
    }

    // The same for the plan on show.
    pub(super) fn plan_act(
        &mut self,
        act: PlanAct,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, bool, &mut Context<Self>) + 'static,
    ) {
        if let Some(slug) = self.plan_on().map(|p| p.slug.clone()) {
            self.send(move |api, chat| api.plan_act(chat, &slug, &act), cx, done);
        }
    }

    // One at a time. Why the server did not take it shows over the foot, in the server's words.
    fn send(
        &mut self,
        work: impl FnOnce(&Api, &str) -> Result<(), String> + Send + 'static,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, bool, &mut Context<Self>) + 'static,
    ) {
        let (api, to) = (self.store.read(cx).api(), self.key.chat.clone());
        // An answer that waits for its Undo goes first.
        let first = self.store.update(cx, |s, cx| s.deliver_all(Some(&to), cx));
        let start = |_: &mut Self, cx: &mut Context<Self>| {
            cx.background_spawn(async move {
                for answer in first {
                    answer.await;
                }
                work(&api, &to)
            })
        };
        self.sending(cx, start, done);
    }

    fn sending(
        &mut self,
        cx: &mut Context<Self>,
        start: impl FnOnce(&mut Self, &mut Context<Self>) -> Task<Result<(), String>>,
        done: impl FnOnce(&mut Self, bool, &mut Context<Self>) + 'static,
    ) {
        if std::mem::replace(&mut self.busy, true) {
            return;
        }
        self.refused = None;
        cx.notify();
        let chat = self.key.chat.clone();
        let sent = start(self, cx);
        cx.spawn(async move |this, cx| {
            let got = sent.await;
            let _ = this.update(cx, |p, cx| {
                if p.key.chat != chat {
                    return;
                }
                p.busy = false;
                p.refused = got.as_ref().err().cloned();
                done(p, got.is_ok(), cx);
                p.read_again(cx);
                cx.notify();
            });
        })
        .detach();
    }

    // What a chat reads of it.
    pub fn page_text(&self) -> Option<PageText> {
        let page = PageText::new("Build");
        Some(match self.shown().filter(|_| self.shows())? {
            Shown::Plan(p) => page
                .on(&p.title)
                .fact("Plan", &p.slug)
                .fact("Goal", &p.goal)
                .fact("Spec", &p.spec),
            Shown::Build(v) => {
                let page = page
                    .on(&v.sum.title)
                    .fact("Id", &v.sum.id)
                    .fact("Tasks done", format!("{} of {}", v.sum.done, v.sum.total))
                    .fact("Spec", &v.spec);
                match self.side {
                    Some(Side::Task(n)) => page.fact("Open task", n.to_string()),
                    _ => page,
                }
            }
        })
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        if !self.shows() {
            return Value::Null;
        }
        let shown = self.shown();
        let (body, title) = match &shown {
            Some(Shown::Plan(p)) => ("plan", Some(p.title.clone())),
            Some(Shown::Build(v)) if v.result.is_some() => ("result", Some(v.sum.title.clone())),
            Some(Shown::Build(v)) => ("running", Some(v.sum.title.clone())),
            None => ("loading", None),
        };
        let side = match self.side {
            Some(Side::Task(n)) => json!(n),
            Some(Side::History) => json!("history"),
            Some(Side::Tried) => json!("tried"),
            None => Value::Null,
        };
        let (word, tally) = self.stand();
        let feature = match &shown {
            Some(Shown::Build(v)) => self.feature_on(v),
            _ => None,
        };
        let asks: Vec<String> = match &shown {
            Some(Shown::Build(v)) => self.asks_on(v, cx).iter().map(|q| q.ask.needs.text.clone()).collect(),
            _ => Vec::new(),
        };
        let night = match &shown {
            Some(Shown::Build(v)) => feature::night_line(v, now_ms()),
            _ => None,
        };
        // What Build overnight asks, or "set" once it asks for the stop time.
        let evening = match &shown {
            Some(Shown::Plan(p)) if self.evening_on(p) => {
                Some(self.evening_question(p, cx).map_or("set", |q| q.needs.text.as_str()))
            }
            _ => None,
        };
        json!({
            "asks": asks,
            "night": night,
            "evening": evening,
            "body": body,
            "title": title,
            "stand": [word, tally],
            "layout": match self.layout() {
                Layout::Alone => json!("alone"),
                Layout::Beside(w) => json!(w),
                Layout::Talk => json!("talk"),
            },
            "part": feature.map(|p| &p.name),
            "task": self.task_on(),
            "opened": self.opened_in_plan(),
            "side": side,
            "log": [self.log.events.len() as u64, self.log.earlier],
            "history": self.history.as_ref().and_then(|h| h.as_ref().ok()).map(Vec::len),
            "switch": self.entries().iter().map(|e| json!([e.title, e.word, e.on])).collect::<Vec<_>>(),
            "pictures": self.pictures.counts(),
            "large": self.large_state(cx),
            "cwd": !self.cwd(cx).is_empty(),
            "stops": self.stops,
            "busy": self.busy,
            "failed": [&self.plan_failed, &self.view_failed],
            "refused": self.refused,
        })
    }
}
