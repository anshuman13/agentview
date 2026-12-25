// A build of the old loop in its chat (page/ is one on the engine): the spec's tasks as a list beside the transcript, a task's helper at work in the same panel, and
// one line above the box. It reads the flow again only when the run, its agents or its open questions change.
mod helpers;
mod line;
mod page;
mod panel;
mod rules;
mod task;

use std::collections::{HashMap, HashSet};

use gpui_kit::*;
use serde_json::{Value, json};

use super::Transcript;
use super::running::rules::{LiveAgent, agents, time};
use crate::design::step::DesignStep;
use crate::protocol::{AgentEvent, BuildFlow, BuildRun, ChatEvent, ClientMessage, FlowState, FlowTask};
use crate::shell::wake::{self, Ticking};
use crate::store::{Changed, Chats, Store};
use crate::time::now_ms;
use helpers::Ask;
pub use line::BuildLine;
pub use page::{BuildPage, Layout, lines, plan_slug};
use rules::{Act, Work};
pub use rules::{PANEL_W, Room, Stand, fit, names_task, plain_name};

// What the flow is read from: it is read again when any of it changes.
#[derive(Debug, Clone, PartialEq)]
struct Key {
    chat: String,
    run: String,
    state: String,
    why: String,
    phase: Option<String>,
    progress: Option<String>,
    spec_at: Option<f64>,
    agents: Vec<(String, String)>,
    pending: usize,
}

impl Key {
    fn of(run: &BuildRun, chats: &Chats) -> Self {
        Self {
            chat: run.chat_id.clone(),
            run: run.id.clone(),
            state: run.state.clone(),
            why: run.why.clone(),
            phase: run.phase.clone(),
            progress: run.progress.clone(),
            spec_at: run.spec_at,
            agents: agents(chats).into_iter().map(|a| (a.id, a.description)).collect(),
            pending: chats.pending.len(),
        }
    }
}

// The task shown in place of the list.
struct Shown {
    n: u32,
    // Its helper's tool call, also once that has ended.
    helper: Option<String>,
    work: Vec<Work>,
    // The most rows drawn, the newest.
    most: usize,
    open: HashSet<String>,
    scroll: ScrollHandle,
}

pub struct Build {
    store: Entity<Store>,
    // It holds the cards of the open questions, which show in the list while that is open.
    host: WeakEntity<Transcript>,
    // The chats whose list is open.
    open: HashSet<String>,
    // The list takes the chat's fit, so its header leads back.
    pub instead: bool,
    key: Option<Key>,
    run: Option<BuildRun>,
    flow: Option<BuildFlow>,
    // Why the last read failed, and the last command.
    failed: Option<String>,
    refused: Option<String>,
    task: Option<Shown>,
    // The sections and lanes whose fold was clicked.
    folds: HashMap<String, bool>,
    // Resume was clicked and the run has not moved on yet.
    acting: bool,
    // The helper that is being stopped.
    stopping: Option<String>,
    // The helper counts picked and not yet the server's, by chat.
    asks: HashMap<String, Ask>,
    // The times and latest actions last drawn, and the clock that says when a time changes.
    moving: Vec<String>,
    tick: Option<Ticking>,
    read: Option<Task<()>>,
    scroll: ScrollHandle,
    _sub: Subscription,
}

impl Build {
    pub fn new(store: Entity<Store>, host: WeakEntity<Transcript>, cx: &mut Context<Self>) -> Self {
        let sub = cx.subscribe(&store, |b: &mut Self, _, changed: &Changed, cx| {
            if changed.runs {
                b.heard(cx);
            }
            if changed.chat() || changed.runs || changed.live || changed.pending {
                b.follow(cx);
            }
            if changed.link && b.failed.is_some() && b.store.read(cx).linked {
                b.load(cx);
            }
            b.follow_work(changed, cx);
            b.moved(cx);
        });
        Self {
            store,
            host,
            open: HashSet::new(),
            instead: false,
            key: None,
            run: None,
            flow: None,
            failed: None,
            refused: None,
            task: None,
            folds: HashMap::new(),
            acting: false,
            stopping: None,
            asks: HashMap::new(),
            moving: Vec::new(),
            tick: None,
            read: None,
            scroll: ScrollHandle::new(),
            _sub: sub,
        }
    }

    // The chat has a build with a spec.
    pub fn shows(&self) -> bool {
        self.failed.is_some() || self.flow.as_ref().is_some_and(|f| f.total > 0)
    }

    pub fn is_open(&self) -> bool {
        self.shows() && self.key.as_ref().is_some_and(|k| self.open.contains(&k.chat))
    }

    pub fn toggle(&mut self, cx: &mut Context<Self>) {
        let Some(chat) = self.key.as_ref().map(|k| k.chat.clone()) else {
            return;
        };
        if !self.open.remove(&chat) {
            self.open.insert(chat);
        }
        self.task = None;
        self.follow_clock(cx);
        cx.notify();
    }

    // Its helpers, which the line of running work leaves out. While the flow is read again a new one goes by its name.
    pub fn helper_ids(&self, cx: &App) -> HashSet<String> {
        if !self.shows() {
            return HashSet::new();
        }
        let tasks = self.flow.iter().flat_map(|f| &f.lanes).flat_map(|l| &l.tasks);
        let mut ids: HashSet<String> = tasks.filter_map(|t| t.agent_id.clone()).collect();
        if self.read.is_some() {
            let live = agents(&self.store.read(cx).chats).into_iter();
            ids.extend(live.filter(|a| rules::names_task(&a.description, None)).map(|a| a.id));
        }
        ids
    }

    fn asking(&self) -> bool {
        self.key.as_ref().is_some_and(|k| k.pending > 0)
    }

    // The state of the open chat's build.
    pub fn stand(&self) -> Option<Stand> {
        let (run, flow) = self.run.as_ref().zip(self.flow.as_ref()).filter(|_| self.shows())?;
        Some(rules::state(run, flow, self.asking()))
    }

    fn running(&self) -> bool {
        self.run.as_ref().is_some_and(|r| r.state == "running")
    }

    fn task_of(&self, n: u32) -> Option<&FlowTask> {
        let mut tasks = self.flow.iter().flat_map(|f| &f.lanes).flat_map(|l| &l.tasks);
        tasks.find(|t| t.n == n)
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        if !chats.settled {
            return;
        }
        let run = chats.build(&chats.session.id).filter(|r| !r.engine).cloned();
        let key = run.as_ref().map(|r| Key::of(r, chats));
        if run != self.run {
            self.run = run;
            cx.notify();
        }
        if key == self.key {
            return;
        }
        let was = std::mem::replace(&mut self.key, key);
        let same = matches!((&was, &self.key), (Some(a), Some(b)) if a.run == b.run);
        self.acting = false;
        self.refused = None;
        if !same {
            self.read = None;
            self.flow = None;
            self.failed = None;
            self.task = None;
            self.folds.clear();
        }
        let live = self.key.iter().flat_map(|k| &k.agents);
        if !live.into_iter().any(|a| Some(&a.0) == self.stopping.as_ref()) {
            self.stopping = None;
        }
        self.follow_clock(cx);
        cx.notify();
        self.load(cx);
    }

    // The shared clock is held only while a time in the open list can change.
    fn follow_clock(&mut self, cx: &mut Context<Self>) {
        let live = self.running() || self.key.as_ref().is_some_and(|k| !k.agents.is_empty());
        let on = live && self.is_open();
        if on != self.tick.is_some() {
            self.tick = on.then(|| wake::ticking(cx, |b, cx| b.moved(cx)));
        }
    }

    // Draws the list again when a time or an agent's latest action in it reads differently.
    fn moved(&mut self, cx: &mut Context<Self>) {
        if self.is_open() && self.moving(cx) != self.moving {
            cx.notify();
        }
    }

    fn moving(&self, cx: &App) -> Vec<String> {
        let mut all = vec![self.took_time()];
        let tasks = self.flow.iter().flat_map(|f| &f.lanes).flat_map(|l| &l.tasks);
        for t in tasks.filter(|t| t.state == FlowState::Working) {
            all.extend([self.latest(t, cx).unwrap_or_default(), self.worked(t, cx)]);
        }
        all
    }

    // How long the build has run.
    fn took_time(&self) -> String {
        let Some(run) = &self.run else { return String::new() };
        time(run.ended_at.unwrap_or_else(now_ms) - run.started_at)
    }

    fn agent(&self, id: &str, cx: &App) -> Option<LiveAgent> {
        agents(&self.store.read(cx).chats).into_iter().find(|a| a.id == id)
    }

    // What the task's agent does now: a helper's own progress, the main agent's status since its turn began.
    fn latest(&self, t: &FlowTask, cx: &App) -> Option<String> {
        let chats = &self.store.read(cx).chats;
        if let Some(id) = &t.agent_id {
            // A helper that started before the first held event has only its own steps here.
            return agent_event(chats, |a| a.tool_use_id == *id)
                .and_then(|a| a.progress.clone())
                .or_else(|| rules::last_step(&chats.events, id, chats.session.cwd.as_deref().unwrap_or_default()));
        }
        let live = chats.live.iter().find(|c| c.id == chats.session.id)?;
        let now = live.rest.get("now")?;
        let (began, _) = super::head::turn(&chats.session)?;
        let fresh = now.get("at")?.as_i64()? >= began;
        fresh.then(|| now.get("text")?.as_str().map(str::to_owned)).flatten()
    }

    // How long the task's agent has worked, the main agent since its turn began.
    fn worked(&self, t: &FlowTask, cx: &App) -> String {
        let from = match &t.agent_id {
            Some(id) => self.agent(id, cx).map(|a| a.started_at),
            None => super::head::turn(&self.store.read(cx).chats.session).map(|(at, _)| at),
        };
        from.map_or_else(String::new, |at| time(now_ms() - at))
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let Some(chat) = self.key.as_ref().map(|k| k.chat.clone()) else {
            return;
        };
        let api = self.store.read(cx).api();
        self.read = Some(cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.build_flow(&chat).map_err(|e| e.to_string()) })
                .await;
            let _ = this.update(cx, |b, cx| b.took(got, cx));
        }));
    }

    pub fn took(&mut self, got: Result<Option<BuildFlow>, String>, cx: &mut Context<Self>) {
        let reading = self.read.take().is_some();
        let got = got.map(|flow| flow.map(rules::plain_names));
        match got {
            Ok(flow) if self.failed.is_none() && flow == self.flow => {
                // The agents left out by name meanwhile are known now.
                if reading {
                    cx.emit(Read);
                }
                return;
            }
            Ok(flow) => (self.flow, self.failed) = (flow, None),
            Err(e) => self.failed = Some(format!("Build not loaded: {e}")),
        }
        if self.task.as_ref().is_some_and(|s| self.task_of(s.n).is_none()) {
            self.task = None;
        }
        if let Some(n) = self.task.as_ref().map(|s| s.n) {
            let helper = self.helper_of(n, cx);
            if let Some(s) = self.task.as_mut().filter(|s| s.helper != helper) {
                s.helper = helper;
                self.read_work(cx);
            }
        }
        self.follow_clock(cx);
        cx.notify();
    }

    // Sends a command for the build's chat. Why it failed shows in the list, or in the line while that is closed.
    fn tell(
        &mut self,
        chat: String,
        msg: ClientMessage,
        cx: &mut Context<Self>,
        undo: impl FnOnce(&mut Self) + 'static,
    ) {
        self.refused = None;
        let reply = self.store.update(cx, |s, cx| s.tell_chat(chat, msg, cx));
        cx.spawn(async move |this, cx| {
            if let Err(e) = reply.await {
                let _ = this.update(cx, |b, cx| {
                    b.refused = Some(e);
                    undo(b);
                    cx.notify();
                });
            }
        })
        .detach();
        cx.notify();
    }

    fn act(&mut self, act: Act, cx: &mut Context<Self>) {
        match act {
            Act::Resume(_) => self.control("resume", cx),
            Act::Send(_) => self.command(|run| ClientMessage::Comments { run, send: true }, cx),
            Act::Design => self.show_design(cx),
            Act::Review => {
                let base = self.run.as_ref().and_then(|r| r.base.clone());
                if let Some(base) = base {
                    self.store.update(cx, |s, cx| s.show_range(base, "HEAD".into(), cx));
                }
            }
        }
    }

    fn show_design(&self, cx: &mut Context<Self>) {
        if let Some(design) = self.design(cx) {
            design.update(cx, |d, cx| d.open(true, cx));
        }
    }

    fn design(&self, cx: &App) -> Option<Entity<DesignStep>> {
        self.host.upgrade().map(|chat| chat.read(cx).design.clone())
    }

    // Its screens are designed first, in place of building the spec as it is.
    fn start_design(&mut self, cx: &mut Context<Self>) {
        let Some(design) = self.design(cx) else { return };
        let started = design.update(cx, |d, cx| d.start("design", cx));
        (self.acting, self.refused) = (true, None);
        cx.spawn(async move |this, cx| {
            if let Err(e) = started.await {
                let _ = this.update(cx, |b, cx| {
                    (b.acting, b.refused) = (false, Some(e));
                    cx.notify();
                });
            }
        })
        .detach();
        cx.notify();
    }

    fn control(&mut self, op: &'static str, cx: &mut Context<Self>) {
        self.command(|run| ClientMessage::Run { run, op }, cx);
    }

    // One at a time, until the build changes.
    fn command(&mut self, of: impl FnOnce(String) -> ClientMessage, cx: &mut Context<Self>) {
        let Some((run, chat)) = self.run.as_ref().map(|r| (r.id.clone(), r.chat_id.clone())) else {
            return;
        };
        if !std::mem::replace(&mut self.acting, true) {
            self.tell(chat, of(run), cx, |b| b.acting = false);
        }
    }

    fn open_spec(&self, cx: &mut Context<Self>) {
        let Some(run) = &self.run else { return };
        let Some(spec) = &run.spec else { return };
        let path = std::path::Path::new(&run.cwd).join(spec);
        let path = path.to_string_lossy().into_owned();
        self.store.update(cx, |s, cx| s.show_file(path, cx));
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        if !self.shows() {
            return Value::Null;
        }
        let running = self.running();
        let row = |t: &FlowTask| {
            let latest = self.latest(t, cx);
            json!({ "n": t.n, "text": t.text, "line": rules::line(t, latest.as_deref(), running) })
        };
        let rows = |ts: &[&FlowTask]| ts.iter().map(|t| row(t)).collect::<Vec<_>>();
        let lists = self.flow.as_ref().map(rules::lists).unwrap_or_default();
        let next = lists.next.iter();
        let next: Vec<Value> = next
            .map(|(lane, ts)| json!({ "lane": lane, "rows": rows(ts) }))
            .collect();
        let both = self.run.as_ref().zip(self.flow.as_ref());
        let notice = both.and_then(|(r, f)| rules::notice(r, f, self.asking()));
        let task = self.task.as_ref().map(|s| {
            json!({
                "n": s.n,
                "helper": s.helper,
                "work": s.work.iter().map(|w| match w {
                    Work::Steps { words, .. } => words.clone(),
                    Work::Text { text, .. } => text.clone(),
                }).collect::<Vec<_>>(),
                "stops": self.stops(cx).is_some(),
            })
        });
        json!({
            "open": self.is_open(),
            "instead": self.instead,
            "asks": self.asking(),
            "state": self.stand().map(Stand::words),
            "notice": notice.map(|n| json!([n.title, n.sub])),
            "needs": rows(&lists.needs),
            "working": rules::working(&lists),
            "active": rows(&lists.active),
            "next": next,
            "aside": rows(&lists.aside),
            "done": lists.done.len(),
            "time": self.took_time(),
            "task": task,
            "helpers": self.helpers(cx),
            "failed": self.failed,
            "refused": self.refused,
        })
    }
}

// The flow was read again and says the same.
pub struct Read;

impl EventEmitter<Read> for Build {}

// The newest event of an agent that `is` picks.
fn agent_event(chats: &Chats, is: impl Fn(&AgentEvent) -> bool) -> Option<&AgentEvent> {
    chats.events.iter().rev().find_map(|e| match e {
        ChatEvent::Agent(a) if is(a) => Some(a.as_ref()),
        _ => None,
    })
}
