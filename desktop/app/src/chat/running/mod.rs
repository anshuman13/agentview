// The line above the box for what runs in this chat: agents, builds, side chats and commands. One thing shows as its row;
// several are counted and open as a list, what needs you first. A child's request is answered in its row.
pub(super) mod now;
pub(super) mod rules;
mod view;

use std::collections::HashSet;

use gpui_kit::*;
use serde_json::{Value, json};

use rules::{Act, Item};

use super::composer::ask::Asks;
use crate::protocol::{ClientMessage, SpawnedBuild};
use crate::shell::wake::{self, Ticking};
use crate::store::{Changed, Drafts, Store};
use crate::time::now_ms;

type Key = (String, usize, Vec<Value>);

pub struct Running {
    store: Entity<Store>,
    chat: String,
    // What the builds were read for.
    key: Option<Key>,
    builds: Vec<SpawnedBuild>,
    // The last read of the builds failed.
    unread: bool,
    read: Option<Task<()>>,
    work: Vec<Item>,
    // The agents the build's line stands for.
    taken: HashSet<String>,
    open: bool,
    // The chat asks something itself: its card says so, and this is one muted line.
    quiet: bool,
    // The commands whose output shows.
    details: HashSet<String>,
    // The rows whose button was used, by `Item::state`.
    used: HashSet<String>,
    failed: Option<String>,
    asks: Asks,
    // The times last drawn, and the clock that says when one changes.
    times: Vec<String>,
    tick: Option<Ticking>,
    _sub: Subscription,
}

impl Running {
    pub fn new(store: Entity<Store>, drafts: Entity<Drafts>, cx: &mut Context<Self>) -> Self {
        let sub = cx.subscribe(&store, |r: &mut Self, _, changed: &Changed, cx| {
            let asks = changed.pending;
            if changed.chat() || changed.live || asks || changed.runs || changed.link || !changed.events.is_empty() {
                // What failed to load is read again once the server is back.
                if changed.link && r.unread {
                    r.key = None;
                }
                r.follow(cx);
            }
        });
        Self {
            store,
            chat: String::new(),
            key: None,
            builds: Vec::new(),
            unread: false,
            read: None,
            work: Vec::new(),
            taken: HashSet::new(),
            open: false,
            quiet: false,
            details: HashSet::new(),
            used: HashSet::new(),
            failed: None,
            asks: Asks::new(drafts),
            times: Vec::new(),
            tick: None,
            _sub: sub,
        }
    }

    pub fn shows(&self) -> bool {
        !self.work.is_empty()
    }

    // One thing shows its row, several show it once the list is open.
    fn listed(&self) -> bool {
        self.work.len() == 1 || self.open
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        if !chats.settled {
            return;
        }
        let key = rules::builds_key(chats);
        let quiet = !chats.pending.is_empty();
        if self.chat != chats.session.id {
            self.chat.clone_from(&chats.session.id);
            self.builds.clear();
            self.read = None;
            self.key = None;
            self.open = false;
            self.failed = None;
            self.details.clear();
            self.used.clear();
        }
        if self.quiet != quiet {
            self.quiet = quiet;
            cx.notify();
        }
        if self.key.as_ref() != Some(&key) {
            self.key = Some(key);
            self.load(cx);
        }
        self.gather(cx);
    }

    pub fn leave_out(&mut self, taken: HashSet<String>, cx: &mut Context<Self>) {
        if self.taken != taken {
            self.taken = taken;
            self.gather(cx);
        }
    }

    fn gather(&mut self, cx: &mut Context<Self>) {
        let mut work = rules::work(&self.store.read(cx).chats, &self.builds);
        work.retain(|i| !self.taken.contains(&i.id));
        if work == self.work {
            return;
        }
        self.work = work;
        self.open &= self.work.len() > 1;
        self.used.retain(|u| self.work.iter().any(|i| i.state() == *u));
        let timed = self.work.iter().any(|i| i.started.is_some());
        if timed != self.tick.is_some() {
            self.tick = timed.then(|| wake::ticking(cx, |r, cx| r.ticked(cx)));
        }
        cx.notify();
    }

    fn ticked(&self, cx: &mut Context<Self>) {
        if self.listed() && self.clocks() != self.times {
            cx.notify();
        }
    }

    fn clocks(&self) -> Vec<String> {
        let now = now_ms();
        let time = |i: &Item| i.started.map_or_else(String::new, |at| rules::time(now - at));
        self.work.iter().map(time).collect()
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let session = self.key.as_ref().map(|k| k.0.clone()).unwrap_or_default();
        if session.is_empty() {
            return;
        }
        self.unread = false;
        let api = self.store.read(cx).api();
        self.read = Some(cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.spawned_builds(&session) }).await;
            let _ = this.update(cx, |r, cx| match got {
                Ok(builds) => r.took(builds, cx),
                Err(_) => r.unread = true,
            });
        }));
    }

    fn took(&mut self, builds: Vec<SpawnedBuild>, cx: &mut Context<Self>) {
        self.builds = builds;
        self.gather(cx);
    }

    fn act(&mut self, i: usize, act: &Act, cx: &mut Context<Self>) {
        let Some(item) = self.work.get(i) else { return };
        let child = item.chat.clone().unwrap_or_else(|| self.chat.clone());
        let msg = match act {
            Act::StopTask => ClientMessage::StopTask {
                tool_use_id: item.id.clone(),
            },
            Act::StopTurn => ClientMessage::Interrupt,
            Act::Run { run, op, .. } => ClientMessage::Run { run: run.clone(), op },
            Act::OpenSpec(path) => {
                return self.store.update(cx, |s, cx| s.show_file(path.clone(), cx));
            }
        };
        let used = item.state();
        self.used.insert(used.clone());
        self.failed = None;
        let reply = self.store.update(cx, |s, cx| s.tell_chat(child, msg, cx));
        cx.spawn(async move |this, cx| {
            if let Err(e) = reply.await {
                let _ = this.update(cx, |r, cx| {
                    r.used.remove(&used);
                    r.failed = Some(e);
                    cx.notify();
                });
            }
        })
        .detach();
        cx.notify();
    }

    // A click on a row: a command shows its output, a build or side chat opens.
    fn pick(&mut self, i: usize, cx: &mut Context<Self>) {
        let Some(item) = self.work.get(i) else { return };
        if item.detail.is_some() {
            if !self.details.remove(&item.id) {
                self.details.insert(item.id.clone());
            }
            return cx.notify();
        }
        let (chat, session) = (item.chat.clone(), item.id.clone());
        self.store.update(cx, |s, cx| match chat {
            Some(chat) => s.open(&chat, cx),
            None => s.open_saved(&session, cx),
        });
    }

    #[cfg(test)]
    pub fn cards(&self) -> Vec<gpui_kit::Entity<super::composer::ask::AskCard>> {
        self.asks.cards().collect()
    }

    pub fn bridge_state(&self) -> Value {
        let rows = self.work.iter().map(|i| {
            json!({
                "kind": format!("{:?}", i.kind),
                "title": i.title,
                "line": i.line,
                "needs": i.needs,
                "asks": i.ask.is_some(),
            })
        });
        json!({
            "line": rules::counts(&self.work),
            "open": self.listed(),
            "rows": rows.collect::<Vec<_>>(),
            "failed": self.failed,
        })
    }
}

#[cfg(test)]
mod tests;
