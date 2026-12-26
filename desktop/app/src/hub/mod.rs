// The local hub copy as a GPUI entity (the web's `LocalStore`): opens `assistant.db` in the app data folder, keeps the
// shown rows of every synced table, and syncs with the hub once a minute in the active window and after each edit. Hub pages observe it.
pub mod ask;
pub mod board;
pub mod heard;
pub mod home;
pub mod jobs;
pub mod long;
pub mod meetings;
pub mod memo;
pub mod memory;
pub mod plan;
pub mod rows;
pub mod search;
pub mod setup;
pub mod summary;
pub mod tasks;
pub mod undo;
pub mod wiki;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use gpui_kit::{App, AppContext, Context, Div, Entity, div};
use hubstore::sync::{Row, TABLES, num, text};
use hubstore::{LocalStore, Synced};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::net::Api;
use crate::shell::wake::{self, Every, Scope};
use crate::theme::{Colors, kit};
use crate::time::now_ms;

const SYNC_EVERY: Duration = Duration::from_secs(60);
// The message until the copy is open.
const LOCKED: &str = "Locked";

// `FullAccounts` in shared/hub/types.ts: every Claude account is at its limit until then, and what runs after it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Full {
    pub until: i64,
    pub accounts: usize,
    pub waits: Vec<FullWait>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FullWait {
    pub what: String,
    pub since: Option<i64>,
    pub due: Option<i64>,
}

pub struct Hub {
    pub ready: bool,
    // Why the copy is locked, or what the last write or sync refused.
    pub message: String,
    // Why the last sync failed, until one succeeds.
    pub unsynced: Option<String>,
    // When a sync last succeeded, also in an earlier run of the app.
    pub synced_at: Option<i64>,
    // One succeeded since the app started.
    pub answered: bool,
    // The rows of a sync that succeeded were read, so what is empty now is empty.
    filled: bool,
    full: Option<Full>,
    // The name an unreadable old copy was kept under when it opened.
    pub kept: Option<String>,
    pub tables: HashMap<&'static str, Vec<Row>>,
    // Counts the reads that changed `tables`: what a page computed from the rows holds while this stays.
    pub rev: u64,
    pub paused: Vec<Value>,
    pub scans: Vec<Value>,
    pub syncing: bool,
    store: Arc<LocalStore>,
    api: Api,
    // A read that finishes after a later read of the same table started is dropped.
    seqs: HashMap<&'static str, u64>,
    again: bool,
    // The app quits: a write is made at once, as nothing runs after it. The next start sends it to the hub.
    pub quitting: bool,
    _timer: Entity<Every>,
}

impl Hub {
    pub fn open(api: Api, dir: PathBuf, cx: &mut App) -> Entity<Self> {
        cx.new(|cx: &mut Context<Self>| {
            let store = Arc::new(LocalStore::new());
            let opening = store.clone();
            cx.spawn(async move |this, cx| {
                let stamp = (now_ms() / 1000).to_string();
                let opened = cx
                    .background_spawn(async move {
                        let kept = opening.open(&dir.join("assistant.db"), &stamp)?;
                        Ok::<_, String>((kept, opening.synced_at()?))
                    })
                    .await;
                let _ = this.update(cx, |hub, cx| {
                    match opened {
                        Ok((kept, synced_at)) => {
                            hub.ready = true;
                            hub.synced_at = synced_at;
                            hub.message.clear();
                            hub.kept = kept;
                            hub.refresh(&TABLES, cx);
                            hub.sync(cx);
                        }
                        Err(e) => hub.message = e,
                    }
                    cx.notify();
                });
            })
            .detach();
            let timer = wake::every(SYNC_EVERY, Scope::Window, cx, |hub, cx| hub.sync(cx));
            Self {
                ready: false,
                message: LOCKED.into(),
                unsynced: None,
                synced_at: None,
                answered: false,
                filled: false,
                full: None,
                kept: None,
                tables: HashMap::new(),
                rev: 0,
                paused: Vec::new(),
                scans: Vec::new(),
                syncing: false,
                store,
                api,
                seqs: HashMap::new(),
                again: false,
                quitting: false,
                _timer: timer,
            }
        })
    }

    // Whether nothing of the hub ever reached this Mac, as the sync fails.
    pub fn unread(&self) -> bool {
        self.unsynced.is_some() && self.tables.values().all(Vec::is_empty)
    }

    // Whether the copy on this Mac was not read yet, or is empty until the first sync has filled it. One that cannot be
    // opened says why in the message.
    pub fn reading(&self) -> bool {
        let empty = !self.filled && self.tables.values().all(Vec::is_empty);
        (self.rev == 0 || empty) && self.unsynced.is_none() && (self.ready || self.message == LOCKED)
    }

    // Whether a row was made here and waits for a hub that cannot be reached.
    pub fn only_here(&self, row: &Row) -> bool {
        self.unsynced.is_some() && num(row, "version") == 0 && num(row, "dirty") == 1
    }

    // Whether an open task that was made here waits like that.
    pub fn holds_new(&self) -> bool {
        let waits = |r: &Row| self.only_here(r) && !rows::deleted(r) && text(r, "status") == "open";
        self.rows("items").iter().any(waits)
    }

    // The limit that holds every account back now.
    pub fn full(&self, now: i64) -> Option<&Full> {
        self.full.as_ref().filter(|f| f.until > now)
    }

    // A page without rows. While the sync fails it may only look empty, and the shell's line above it says so.
    pub fn empty_state(&self, icon: &str, title: &'static str, text: &'static str, c: &Colors) -> Div {
        if self.unsynced.is_some() {
            return div();
        }
        kit::empty_state(icon, title, text, c)
    }

    // What the Ask bar says under every hub page: why the copy is locked or a change was refused.
    pub fn status(&self) -> Option<String> {
        Some(self.message.clone()).filter(|m| !m.is_empty())
    }

    #[cfg(test)]
    pub fn use_api(&mut self, api: Api) {
        self.api = api;
    }

    pub fn api(&self) -> Api {
        self.api.clone()
    }

    // The key of a value computed from the rows and the clock, which the pages show by the minute.
    pub fn stamp(&self) -> (u64, i64) {
        (self.rev, now_ms() / 60_000)
    }

    pub fn rows(&self, table: &str) -> &[Row] {
        self.tables.get(table).map_or(&[], Vec::as_slice)
    }

    // Re-reads the named tables off the UI thread.
    pub fn refresh(&mut self, tables: &[&'static str], cx: &mut Context<Self>) {
        if !self.ready {
            return;
        }
        let seqs: Vec<(&'static str, u64)> = tables
            .iter()
            .map(|t| {
                let n = self.seqs.entry(t).or_insert(0);
                *n += 1;
                (*t, *n)
            })
            .collect();
        let (store, filled) = (self.store.clone(), self.answered);
        cx.spawn(async move |this, cx| {
            let now = now_ms();
            let names: Vec<&'static str> = seqs.iter().map(|s| s.0).collect();
            let read = cx
                .background_spawn(
                    async move { names.iter().map(|t| store.read(t, now)).collect::<Result<Vec<_>, _>>() },
                )
                .await;
            let _ = this.update(cx, |hub, cx| match read {
                Ok(rows) => {
                    for ((t, n), rows) in seqs.into_iter().zip(rows) {
                        if hub.seqs.get(t) == Some(&n) {
                            hub.tables.insert(t, rows);
                            hub.rev += 1;
                        }
                    }
                    hub.filled |= filled;
                    cx.notify();
                }
                Err(e) => log::warn!("hub read failed: {e}"),
            });
        })
        .detach();
    }

    // One sync round; a request while one runs starts another once it ends.
    pub fn sync(&mut self, cx: &mut Context<Self>) {
        if !self.ready {
            return;
        }
        if self.syncing {
            self.again = true;
            return;
        }
        self.syncing = true;
        let (store, api) = (self.store.clone(), self.api.clone());
        cx.spawn(async move |this, cx| {
            let done: Result<(Synced, i64), String> = cx
                .background_spawn(async move {
                    let out = store.sync(|since, changes, full| api.hub_sync(since, changes, full))?;
                    let now = now_ms();
                    if let Err(e) = store.set_synced_at(now) {
                        log::warn!("sync time not kept: {e}");
                    }
                    Ok((out, now))
                })
                .await;
            let _ = this.update(cx, |hub, cx| {
                hub.syncing = false;
                match done {
                    Ok((out, now)) => {
                        hub.unsynced = None;
                        hub.answered = true;
                        hub.synced_at = Some(now);
                        hub.full = out.full.and_then(|f| serde_json::from_value(f).ok());
                        hub.paused = out.paused.unwrap_or(std::mem::take(&mut hub.paused));
                        hub.scans = out.scans.unwrap_or(std::mem::take(&mut hub.scans));
                        hub.message = out.rejected.unwrap_or_default();
                        let touched: Vec<&'static str> =
                            TABLES.iter().copied().filter(|t| out.touched.contains(*t)).collect();
                        hub.filled |= touched.is_empty();
                        hub.refresh(&touched, cx);
                    }
                    Err(e) => hub.unsynced = Some(e),
                }
                if std::mem::take(&mut hub.again) {
                    hub.sync(cx);
                }
                cx.notify();
            });
        })
        .detach();
    }

    // Runs a write off the UI thread, then re-reads `tables` and syncs; a failure shows as the message.
    fn write(
        &mut self,
        tables: Vec<&'static str>,
        f: impl FnOnce(&LocalStore, i64) -> Result<(), String> + Send + 'static,
        cx: &mut Context<Self>,
    ) {
        if !self.ready {
            self.message = "Not saved: Locked".into();
            cx.notify();
            return;
        }
        let store = self.store.clone();
        if self.quitting {
            if let Err(e) = f(&store, now_ms()) {
                log::error!("not saved at quit: {e}");
            }
            return;
        }
        cx.spawn(async move |this, cx| {
            let done = cx.background_spawn(async move { f(&store, now_ms()) }).await;
            let _ = this.update(cx, |hub, cx| {
                if let Err(e) = done {
                    // A sync that works would clear the message at once.
                    hub.message = format!("Not saved: {e}");
                    hub.refresh(&tables, cx);
                    cx.notify();
                    return;
                }
                hub.refresh(&tables, cx);
                hub.sync(cx);
            });
        })
        .detach();
    }

    pub fn edit_row(&mut self, table: &'static str, row: Row, patch: Row, cx: &mut Context<Self>) {
        self.edit_rows(vec![(table, row, patch)], cx);
    }

    // Several edits in one write, so the pages read the rows again once.
    pub fn edit_rows(&mut self, edits: Vec<(&'static str, Row, Row)>, cx: &mut Context<Self>) {
        let mut tables: Vec<&'static str> = edits.iter().map(|e| e.0).collect();
        tables.sort_unstable();
        tables.dedup();
        self.write(
            tables,
            move |s, now| {
                edits
                    .iter()
                    .try_for_each(|(t, row, patch)| s.edit_row(t, row, patch, now))
            },
            cx,
        );
    }

    pub fn update(&mut self, row: Row, patch: Row, cx: &mut Context<Self>) {
        self.write(vec!["items"], move |s, now| s.update(&row, &patch, now), cx);
    }

    // A new item and its first edit in one write, so the edit lands after the insert.
    pub fn capture_with(&mut self, row: Row, patch: Row, cx: &mut Context<Self>) {
        self.write(
            vec!["items"],
            move |s, now| {
                s.capture(&row)?;
                s.update(&row, &patch, now)
            },
            cx,
        );
    }

    pub fn bridge_state(&self) -> Value {
        let rows: serde_json::Map<String, Value> = TABLES
            .iter()
            .map(|t| (t.to_string(), json!(self.rows(t).len())))
            .collect();
        json!({ "ready": self.ready, "message": self.message, "unsynced": self.unsynced, "syncing": self.syncing, "rows": rows })
    }
}

#[cfg(test)]
mod tests {
    use gpui_kit::KeyContext;

    #[test]
    fn typing_in_a_field_is_not_a_list_key() {
        let at = |names: &[&str]| -> Vec<KeyContext> { names.iter().map(|n| KeyContext::parse(n).unwrap()).collect() };
        for (page, bindings) in [
            ("TaskList", super::tasks::bindings()),
            ("MeetingList", super::meetings::bindings()),
            ("HubSearch", super::search::bindings()),
        ] {
            let (list, field) = (at(&[page]), at(&[page, "Input"]));
            for b in bindings {
                let when = b.predicate().unwrap();
                let key = b.keystrokes()[0].inner().key.clone();
                if !when.eval(&list) {
                    continue;
                }
                let kept = matches!(key.as_str(), "up" | "down" | "enter" | "escape");
                assert_eq!(when.depth_of(&field).is_some(), kept, "{key} in a field of {page}");
            }
        }
    }
}
