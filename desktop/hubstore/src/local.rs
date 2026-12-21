// Port of `web/src/hub/data/local.ts` and `runSync` from `hub/tasks/data/engine.ts`: the local hub copy, its schema,
// reads, edits and the sync with the hub. Blocking; callers run it off the UI thread.
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::Db;
use crate::rows::{CAPTURE_SQL, capture_params, done_cutoff, patch_sql, swap_sql};
use crate::sync::{
    Change, PulledChange, Row, TABLES, WIKI_TABLES, edited, fields, merge_incoming, moved, num, row_to_change, text,
};

// Edits to the removed sample meetings and pages were saved on the phone; cleared once (2026-10-26 11:00 UTC), then
// everything is pulled again because the clear also removed hub rows.
const SAMPLE_GONE: i64 = 1_793_012_400_000;
const PARK_AFTER: u32 = 3;
const BATCH_ROWS: usize = 100;
const BATCH_BYTES: usize = 1_000_000;
// Scan health lives outside the synced rows, so an idle poll asks the hub for it once a minute.
const FULL_EVERY: Duration = Duration::from_secs(60);

fn table_sql(name: &str) -> String {
    format!(
        "CREATE TABLE IF NOT EXISTS {name} (
    id TEXT NOT NULL,
    profile TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    field_times TEXT NOT NULL DEFAULT '{{}}',
    {},
    dirty INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile, id)
  );",
        fields(name).join(",\n    ")
    )
}

fn schema() -> String {
    let mut s: Vec<String> = TABLES.iter().map(|t| table_sql(t)).collect();
    s.push("CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value TEXT);".into());
    s.join("\n")
}

#[derive(Debug, Clone, PartialEq)]
pub struct Dirty {
    pub table: String,
    pub row: Row,
}

impl Dirty {
    fn key(&self) -> String {
        let r = &self.row;
        format!(
            "{}|{}|{}|{}|{}",
            self.table,
            text(r, "profile"),
            text(r, "id"),
            num(r, "updated_at"),
            text(r, "field_times")
        )
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Rejected {
    pub table: String,
    pub id: String,
    #[serde(default)]
    pub reason: String,
}

// The hub's answer to `POST /api/assistant/sync`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Reply {
    pub version: Option<i64>,
    pub changes: Option<Vec<Value>>,
    #[serde(rename = "hasMore", default)]
    pub has_more: bool,
    #[serde(default)]
    pub rejected: Option<Vec<Rejected>>,
    pub paused: Option<Value>,
    pub scans: Option<Value>,
}

// What a sync did: tables to re-read, the hub's paused scans and scan health when it sent them, rows parked after
// repeated rejections, and the rejection message the web app shows as the sync error.
#[derive(Debug, Default)]
pub struct Synced {
    pub changed: bool,
    pub touched: BTreeSet<String>,
    pub paused: Option<Vec<Value>>,
    pub scans: Option<Vec<Value>>,
    pub parked: Vec<Dirty>,
    pub rejected: Option<String>,
}

fn list(v: Value) -> Vec<Value> {
    match v {
        Value::Array(a) => a,
        _ => Vec::new(),
    }
}

pub struct LocalStore {
    db: Db,
    rejects: Mutex<HashMap<String, u32>>,
    full_at: Mutex<Option<Instant>>,
}

impl Default for LocalStore {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalStore {
    pub fn new() -> Self {
        LocalStore {
            db: Db::new(),
            rejects: Mutex::default(),
            full_at: Mutex::default(),
        }
    }

    pub fn query(&self, sql: &str, params: &[Value]) -> Result<Vec<Row>, String> {
        self.db.query(sql, params)
    }

    fn state(&self, key: &str) -> Result<String, String> {
        let rows = self.query("SELECT value FROM sync_state WHERE key = ?", &[json!(key)])?;
        Ok(rows.first().map(|r| text(r, "value").to_string()).unwrap_or_default())
    }

    fn set_state(&self, key: &str, value: impl ToString) -> Result<(), String> {
        self.db
            .exec(
                "INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)",
                &[json!(key), json!(value.to_string())],
            )
            .map(|_| ())
    }

    pub fn since(&self) -> Result<i64, String> {
        Ok(self.state("since")?.parse().unwrap_or(0))
    }

    // Opens the copy at `path` and brings its schema up to date; answers the name an unreadable old copy was kept
    // under, if any.
    pub fn open(&self, path: &Path, stamp: &str) -> Result<Option<String>, String> {
        let kept = self.db.open_or_set_aside(path, stamp)?;
        let known: BTreeSet<String> = self
            .query("SELECT name FROM sqlite_master WHERE type = 'table'", &[])?
            .iter()
            .map(|t| text(t, "name").to_string())
            .collect();
        self.db.batch(&schema())?;
        // Rows pulled before a column existed never get its value unless everything is pulled again.
        let mut added = TABLES.iter().any(|t| !known.contains(*t));
        for t in TABLES {
            let have: BTreeSet<String> = self
                .query(&format!("PRAGMA table_info({t})"), &[])?
                .iter()
                .map(|c| text(c, "name").into())
                .collect();
            if have.is_empty() {
                continue;
            }
            for c in fields(t) {
                if !have.contains(c) {
                    self.db.batch(&format!("ALTER TABLE {t} ADD COLUMN {c}"))?;
                    added = true;
                }
            }
        }
        if added || self.state("meeting_link_repulled")?.is_empty() {
            self.set_state("since", 0)?;
            self.set_state("meeting_link_repulled", 1)?;
        }
        if self.state("sample_cleared")?.is_empty() {
            let sql: Vec<String> = WIKI_TABLES
                .iter()
                .map(|t| format!("DELETE FROM {t} WHERE updated_at < {SAMPLE_GONE};"))
                .collect();
            self.db.batch(&sql.join("\n"))?;
            self.set_state("sample_cleared", 1)?;
        }
        if self.state("sample_repulled")?.is_empty() {
            self.set_state("since", 0)?;
            self.set_state("sample_repulled", 1)?;
        }
        Ok(kept)
    }

    pub fn close(&self) {
        self.db.close();
    }

    // The rows a table shows: not deleted, and for items, done or raised ones only for 60 days.
    pub fn read(&self, table: &str, now: i64) -> Result<Vec<Row>, String> {
        if table == "items" {
            return self.query(
                "SELECT * FROM items WHERE deleted = 0 AND (IFNULL(status, '') NOT IN ('done', 'raised') OR updated_at > ?)",
                &[json!(done_cutoff(now))],
            );
        }
        self.query(&format!("SELECT * FROM {table} WHERE deleted = 0"), &[])
    }

    fn local(&self, name: &str, profile: &str, id: &str) -> Result<Option<Row>, String> {
        let rows = self.query(
            &format!("SELECT * FROM {name} WHERE profile = ? AND id = ?"),
            &[json!(profile), json!(id)],
        )?;
        Ok(rows.into_iter().next())
    }

    fn swap(&self, name: &str, profile: &str, id: &str, next: impl Fn(Option<&Row>) -> Row) -> Result<(), String> {
        for _ in 0..5 {
            let local = self.local(name, profile, id)?;
            let s = swap_sql(name, &next(local.as_ref()), local.as_ref());
            if self.db.exec(&s.sql, &s.params)? > 0 {
                return Ok(());
            }
        }
        Err(format!("Could not save {name} row {id}"))
    }

    fn apply_change(&self, c: &PulledChange) -> Result<(), String> {
        self.swap(&c.table, &c.profile, &c.id, |local| merge_incoming(local, c))
    }

    // Applies a pulled page in one transaction; a row changed by another write since it was read is retried alone.
    fn apply_changes(&self, changes: &[PulledChange]) -> Result<(), String> {
        let mut locals: HashMap<String, Row> = HashMap::new();
        let names: BTreeSet<&str> = changes.iter().map(|c| c.table.as_str()).collect();
        for name in names {
            let ids: Vec<Value> = changes
                .iter()
                .filter(|c| c.table == name)
                .map(|c| json!(c.id))
                .collect();
            for chunk in ids.chunks(400) {
                let marks = vec!["?"; chunk.len()].join(", ");
                for r in self.query(&format!("SELECT * FROM {name} WHERE id IN ({marks})"), chunk)? {
                    locals.insert(format!("{name}:{}:{}", text(&r, "profile"), text(&r, "id")), r);
                }
            }
        }
        let key = |c: &PulledChange| format!("{}:{}:{}", c.table, c.profile, c.id);
        let statements: Vec<(String, Vec<Value>)> = changes
            .iter()
            .map(|c| {
                let local = locals.get(&key(c));
                let s = swap_sql(&c.table, &merge_incoming(local, c), local);
                (s.sql, s.params)
            })
            .collect();
        let counts = self.db.exec_many(&statements)?;
        for (c, n) in changes.iter().zip(counts) {
            if n == 0 && locals.contains_key(&key(c)) {
                self.apply_change(c)?;
            }
        }
        Ok(())
    }

    // Wiki rows are pushed only once the hub has sent some, so a hub without the tables is never asked to store them.
    pub fn dirty_rows(&self) -> Result<Vec<Dirty>, String> {
        let any: Vec<String> = WIKI_TABLES
            .iter()
            .map(|t| format!("SELECT 1 FROM {t} WHERE version > 0"))
            .collect();
        let wiki = !self.query(&format!("{} LIMIT 1", any.join(" UNION ")), &[])?.is_empty();
        let tables: &[&str] = if wiki { &TABLES } else { &TABLES[..1] };
        let mut out = Vec::new();
        for t in tables {
            for row in self.query(&format!("SELECT * FROM {t} WHERE dirty = 1"), &[])? {
                out.push(Dirty {
                    table: t.to_string(),
                    row,
                });
            }
        }
        Ok(out)
    }

    pub fn edit_row(&self, name: &str, row: &Row, patch: &Row, now: i64) -> Result<(), String> {
        self.swap(name, text(row, "profile"), text(row, "id"), |local| {
            edited(local.unwrap_or(row), patch, now)
        })
    }

    pub fn capture(&self, row: &Row) -> Result<(), String> {
        self.db.exec(CAPTURE_SQL, &capture_params(row)).map(|_| ())
    }

    pub fn update(&self, row: &Row, patch: &Row, now: i64) -> Result<(), String> {
        let Some(p) = patch_sql(patch, now) else {
            return Ok(());
        };
        let mut params = p.params;
        params.extend([json!(now), json!(text(row, "profile")), json!(text(row, "id"))]);
        let sql = format!(
            "UPDATE items SET {}, updated_at = max(updated_at, ?), dirty = 1 WHERE profile = ? AND id = ?",
            p.sql
        );
        self.db.exec(&sql, &params).map(|_| ())
    }

    // Moves an item to the other profile: a copy there with every field timed now, and this one deleted.
    pub fn move_item(&self, row: &Row, profile: &str, goal: Option<&str>, now: i64) -> Result<(), String> {
        let current = self
            .local("items", text(row, "profile"), text(row, "id"))?
            .unwrap_or_else(|| row.clone());
        self.swap("items", profile, text(row, "id"), |there| {
            moved(&current, there, profile, now, goal)
        })?;
        let mut gone = Row::new();
        gone.insert("deleted".into(), json!(1));
        self.update(row, &gone, now)
    }

    // One sync round with the hub: pushes dirty rows in batches, then pulls pages until the hub has no more. `post`
    // sends `(since, changes, full)` to the hub.
    pub fn sync(&self, mut post: impl FnMut(i64, &[Change], bool) -> Result<Reply, String>) -> Result<Synced, String> {
        let mut since = self.since()?;
        let mut out = Synced::default();
        let mut rejects = self.rejects.lock().unwrap_or_else(|e| e.into_inner());
        let mut queue: Vec<Dirty> = self
            .dirty_rows()?
            .into_iter()
            .filter(|d| rejects.get(&d.key()).copied().unwrap_or(0) < PARK_AFTER)
            .collect();
        let mut rejected: Vec<Rejected> = Vec::new();
        let mut more = true;
        while more {
            let batch = take_batch(&queue);
            queue.drain(..batch.len());
            let changes: Vec<Change> = batch.iter().map(|(_, c)| c.clone()).collect();
            let full = self
                .full_at
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .is_none_or(|t| t.elapsed() >= FULL_EVERY);
            let data = post(since, &changes, full)?;
            let (Some(version), Some(pulled)) = (data.version, data.changes) else {
                return Err("Unexpected hub response".into());
            };
            if full {
                *self.full_at.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
            }
            if let Some(p) = data.paused {
                out.paused = Some(list(p));
            }
            if let Some(s) = data.scans {
                out.scans = Some(list(s));
            }
            let refused = data.rejected.unwrap_or_default();
            for r in &refused {
                let sent = batch
                    .iter()
                    .find(|(d, _)| d.table == r.table && text(&d.row, "id") == r.id);
                match sent {
                    Some((d, _)) => {
                        let count = rejects.entry(d.key()).or_insert(0);
                        *count += 1;
                        if *count >= PARK_AFTER {
                            out.parked.push(d.clone());
                        } else {
                            rejected.push(r.clone());
                        }
                    }
                    None => rejected.push(r.clone()),
                }
            }
            for (d, _) in &batch {
                if refused.iter().any(|r| r.table == d.table && r.id == text(&d.row, "id")) {
                    continue;
                }
                rejects.remove(&d.key());
                let r = &d.row;
                let sql = format!(
                    "UPDATE {} SET dirty = 0 WHERE profile = ? AND id = ? AND updated_at = ? AND field_times = ?",
                    d.table
                );
                self.db.exec(
                    &sql,
                    &[
                        r["profile"].clone(),
                        r["id"].clone(),
                        r["updated_at"].clone(),
                        r["field_times"].clone(),
                    ],
                )?;
                out.touched.insert(d.table.clone());
            }
            out.changed |= !batch.is_empty();
            if !queue.is_empty() {
                continue;
            }
            let valid: Vec<PulledChange> = pulled.iter().filter_map(PulledChange::parse).collect();
            self.apply_changes(&valid)?;
            out.touched.extend(valid.iter().map(|c| c.table.clone()));
            out.changed |= !valid.is_empty();
            more = data.has_more;
            if more && version == since {
                return Err("Hub did not advance the sync version".into());
            }
            since = version;
            self.set_state("since", since)?;
        }
        if let Some(first) = rejected.first() {
            let n = rejected.len();
            out.rejected = Some(format!(
                "{n} change{} rejected: {}",
                if n > 1 { "s" } else { "" },
                first.reason
            ));
        }
        Ok(out)
    }
}

fn take_batch(rows: &[Dirty]) -> Vec<(Dirty, Change)> {
    let mut batch = Vec::new();
    let mut bytes = 0;
    for d in rows.iter().take(BATCH_ROWS) {
        let change = row_to_change(&d.row, &d.table);
        let size = serde_json::to_string(&change).map(|s| s.len()).unwrap_or(0);
        if !batch.is_empty() && bytes + size > BATCH_BYTES {
            break;
        }
        batch.push((d.clone(), change));
        bytes += size;
    }
    batch
}
