// The build flow over a build chat's transcript: the spec's tasks as cards in lanes that run at the same time, and how
// many helpers a task may use. It reads the flow again only when the run, its agents or its open questions change.
mod helpers;
mod rules;
mod view;

use std::collections::HashMap;

use gpui_kit::*;
use serde_json::{Value, json};

use crate::protocol::{BuildFlow, BuildRun, ClientMessage};
use crate::store::{Changed, Chats, Store};
use helpers::Ask;

// The most of the window's height the lanes take.
pub const SHARE: f32 = 0.28;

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
    agents: Value,
    pending: usize,
}

impl Key {
    fn of(run: &BuildRun, chats: &Chats) -> Self {
        let live = chats.live.iter().find(|l| l.id == run.chat_id);
        Self {
            chat: run.chat_id.clone(),
            run: run.id.clone(),
            state: run.state.clone(),
            why: run.why.clone(),
            phase: run.phase.clone(),
            progress: run.progress.clone(),
            spec_at: run.spec_at,
            agents: live.and_then(|l| l.rest.get("agentList")).cloned().unwrap_or_default(),
            pending: chats.pending.len(),
        }
    }
}

pub struct Flow {
    store: Entity<Store>,
    pub tall: Pixels,
    folded: bool,
    key: Option<Key>,
    flow: Option<BuildFlow>,
    // Why the last read failed.
    failed: Option<String>,
    // One per lane, scrolled to the task the lane is at.
    lanes: Vec<(usize, ScrollHandle)>,
    // The helper counts picked and not yet the server's, by chat.
    asks: HashMap<String, Ask>,
    // The helper count last drawn.
    drawn: Option<u32>,
    read: Option<Task<()>>,
    _sub: Subscription,
}

impl Flow {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        let sub = cx.subscribe(&store, |f: &mut Self, _, changed: &Changed, cx| {
            if changed.runs {
                f.heard(cx);
            }
            if changed.chat() || changed.runs || changed.live || changed.pending {
                f.follow(cx);
            }
            if changed.link && f.failed.is_some() && f.store.read(cx).linked {
                f.load(cx);
            }
        });
        Self {
            store,
            tall: px(0.),
            folded: false,
            key: None,
            flow: None,
            failed: None,
            lanes: Vec::new(),
            asks: HashMap::new(),
            drawn: None,
            read: None,
            _sub: sub,
        }
    }

    pub fn shows(&self) -> bool {
        self.failed.is_some() || self.flow.as_ref().is_some_and(|f| f.total > 0)
    }

    // A blocked card can go on: with an open question the answer in the chat does that.
    fn resumes(&self) -> bool {
        self.key.as_ref().is_some_and(|k| k.pending == 0 && k.state == "paused")
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        if !chats.settled {
            return;
        }
        let key = chats.build(&chats.session.id).map(|r| Key::of(r, chats));
        if key == self.key {
            return;
        }
        let was = (self.resumes(), self.key.take());
        let same = matches!((&was.1, &key), (Some(a), Some(b)) if a.run == b.run);
        self.key = key;
        if !same {
            self.read = None;
            self.flow = None;
            self.failed = None;
            self.lanes.clear();
            cx.notify();
        } else if self.resumes() != was.0 {
            cx.notify();
        }
        self.load(cx);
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
            let _ = this.update(cx, |f, cx| f.took(got, cx));
        }));
    }

    pub fn took(&mut self, got: Result<Option<BuildFlow>, String>, cx: &mut Context<Self>) {
        match got.map(|f| f.map(rules::needs_first)) {
            Ok(flow) if self.failed.is_none() && flow == self.flow => return,
            Ok(flow) => (self.flow, self.failed) = (flow, None),
            Err(e) => self.failed = Some(format!("Build flow not loaded: {e}")),
        }
        let at: Vec<usize> = self.flow.iter().flat_map(|f| &f.lanes).map(rules::current).collect();
        self.lanes.resize_with(at.len(), || (usize::MAX, ScrollHandle::new()));
        for (lane, at) in self.lanes.iter_mut().zip(at) {
            if std::mem::replace(&mut lane.0, at) != at {
                lane.1.scroll_to_item(at);
            }
        }
        cx.notify();
    }

    fn resume(&mut self, cx: &mut Context<Self>) {
        let Some(run) = self.key.as_ref().map(|k| k.run.clone()) else {
            return;
        };
        let msg = ClientMessage::Run { run, op: "resume" };
        self.store.update(cx, |s, cx| s.send(msg, cx));
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        if !self.shows() {
            return Value::Null;
        }
        let flow = self.flow.as_ref();
        let lanes = flow.iter().flat_map(|f| &f.lanes).map(|l| {
            let cards = l.tasks.iter().map(|t| {
                json!({
                    "n": t.n,
                    "text": t.text,
                    "line": rules::line(t),
                    "loop": t.round,
                    "steps": rules::marks(t).map(|m| m.map(|m| format!("{m:?}").to_lowercase())),
                    "resume": t.needs && self.resumes(),
                })
            });
            json!({ "title": l.title, "cards": cards.collect::<Vec<_>>() })
        });
        json!({
            "folded": self.folded,
            "summary": flow.map(rules::summary),
            "testing": flow.and_then(rules::testing),
            "helpers": self.helpers(cx),
            "failed": self.failed,
            "lanes": lanes.collect::<Vec<_>>(),
        })
    }
}
