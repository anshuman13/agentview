use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde_json::{Map, Value};
use std::path::Path;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

pub struct Store(Mutex<Option<Connection>>);

fn to_sql(v: &Value) -> Result<Sql, String> {
    Ok(match v {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(*b as i64),
        Value::Number(n) => n
            .as_i64()
            .map(Sql::Integer)
            .or_else(|| n.as_f64().map(Sql::Real))
            .ok_or("bad number")?,
        Value::String(s) => Sql::Text(s.clone()),
        _ => return Err("params must be null, number or string".into()),
    })
}

fn from_sql(v: ValueRef) -> Value {
    match v {
        ValueRef::Integer(i) => i.into(),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        _ => Value::Null,
    }
}

const UNREADABLE: &str = "wrong key or damaged database";

fn valid_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Store {
    pub fn new() -> Self {
        Store(Mutex::new(None))
    }

    pub fn open(&self, path: &Path, key: &str) -> Result<(), String> {
        if !valid_key(key) {
            return Err("invalid key".into());
        }
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch(&format!("PRAGMA key = \"x'{key}'\";"))
            .map_err(|e| e.to_string())?;
        conn.query_row("select count(*) from sqlite_master", [], |r| r.get::<_, i64>(0))
            .map_err(|_| UNREADABLE.to_string())?;
        let mode: String = conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if !mode.eq_ignore_ascii_case("wal") {
            conn.pragma_update(None, "journal_mode", "WAL")
                .map_err(|e| e.to_string())?;
        }
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(|e| e.to_string())?;
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(conn);
        Ok(())
    }

    /// Opens the database, or, when the key does not open it, moves it aside (kept, dated) and opens a fresh one.
    /// The file is only a synced copy of the hub, and a file the key cannot open holds no unsent changes that can be
    /// read, so the next sync fills the fresh copy. Returns the name the old file was kept under.
    pub fn open_or_set_aside(&self, path: &Path, key: &str, stamp: &str) -> Result<Option<String>, String> {
        match self.open(path, key) {
            Err(e) if e == UNREADABLE && path.exists() => {
                let name = format!("assistant-unreadable-{stamp}.db");
                let aside = path.with_file_name(&name);
                for ext in ["", "-wal", "-shm"] {
                    let from = std::path::PathBuf::from(format!("{}{ext}", path.display()));
                    if from.exists() {
                        std::fs::rename(&from, format!("{}{ext}", aside.display())).map_err(|e| e.to_string())?;
                    }
                }
                self.open(path, key)?;
                Ok(Some(name))
            }
            r => r.map(|_| None),
        }
    }

    pub fn close(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
        let guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let conn = guard.as_ref().ok_or("locked")?;
        f(conn).map_err(|e| e.to_string())
    }

    pub fn batch(&self, sql: &str) -> Result<(), String> {
        self.with(|c| c.execute_batch(sql))
    }

    pub fn exec(&self, sql: &str, params: &[Value]) -> Result<usize, String> {
        let p = params.iter().map(to_sql).collect::<Result<Vec<_>, _>>()?;
        self.with(|c| c.prepare_cached(sql)?.execute(params_from_iter(p)))
    }

    pub fn exec_many(&self, statements: &[(String, Vec<Value>)]) -> Result<Vec<usize>, String> {
        let bound = statements
            .iter()
            .map(|(sql, params)| Ok((sql, params.iter().map(to_sql).collect::<Result<Vec<_>, String>>()?)))
            .collect::<Result<Vec<_>, String>>()?;
        self.with(|c| {
            let tx = c.unchecked_transaction()?;
            let mut changed = Vec::with_capacity(bound.len());
            for (sql, p) in bound {
                changed.push(tx.prepare_cached(sql)?.execute(params_from_iter(p))?);
            }
            tx.commit()?;
            Ok(changed)
        })
    }

    pub fn query(&self, sql: &str, params: &[Value]) -> Result<Vec<Map<String, Value>>, String> {
        let p = params.iter().map(to_sql).collect::<Result<Vec<_>, _>>()?;
        self.with(|c| {
            let mut stmt = c.prepare_cached(sql)?;
            let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
            let rows = stmt.query_map(params_from_iter(p), |row| {
                let mut m = Map::new();
                for (i, n) in names.iter().enumerate() {
                    m.insert(n.clone(), from_sql(row.get_ref(i)?));
                }
                Ok(m)
            })?;
            rows.collect()
        })
    }
}

fn new_key() -> Result<String, String> {
    let mut raw = [0u8; 32];
    getrandom::getrandom(&mut raw).map_err(|e| e.to_string())?;
    Ok(raw.iter().map(|b| format!("{b:02x}")).collect())
}

/// Where the hub key is kept. The app uses the macOS Keychain; tests use a fake.
pub trait KeyStore: Send + Sync {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, key: &str) -> Result<(), String>;
}

/// Generic password `no.pradhan.agentview` / `assistant-db` in the login Keychain.
#[cfg(target_os = "macos")]
pub struct Keychain;

#[cfg(target_os = "macos")]
impl KeyStore for Keychain {
    fn get(&self) -> Result<Option<String>, String> {
        use security_framework::passwords::get_generic_password;
        const NOT_FOUND: i32 = -25300;
        match get_generic_password(KEY_SERVICE, KEY_ACCOUNT) {
            Ok(raw) => String::from_utf8(raw).map(Some).map_err(|e| e.to_string()),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set(&self, key: &str) -> Result<(), String> {
        security_framework::passwords::set_generic_password(KEY_SERVICE, KEY_ACCOUNT, key.as_bytes())
            .map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "macos")]
const KEY_SERVICE: &str = "no.pradhan.agentview";
#[cfg(target_os = "macos")]
const KEY_ACCOUNT: &str = "assistant-db";

const TIMED_OUT: &str = "keychain call timed out";

/// Runs one store call on its own thread and gives up after `limit`, so a Keychain prompt
/// nobody answers never blocks the app. A call that times out is left to finish on its own.
fn timed<T: Send + 'static>(
    limit: Duration,
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.recv_timeout(limit).map_err(|_| TIMED_OUT.to_string())?
}

/// The hub database key. Prefers the store; moves a valid `dev-key` file from `dir` into the
/// store and deletes the file only after the store gives the same key back. If the store fails
/// or times out, the file stays and its key is used; with no file that is an error, never a new key.
pub fn hub_key(store: Arc<dyn KeyStore>, dir: &Path, limit: Duration) -> Result<String, String> {
    let file = dir.join("dev-key");
    let file_key = std::fs::read_to_string(&file)
        .ok()
        .map(|k| k.trim().to_string())
        .filter(|k| valid_key(k));
    let get = |s: &Arc<dyn KeyStore>| {
        let s = s.clone();
        timed(limit, move || s.get())
    };
    match get(&store) {
        Ok(Some(k)) if valid_key(&k) => {
            if file_key.as_deref() == Some(k.as_str()) {
                let _ = std::fs::remove_file(&file);
            }
            return Ok(k);
        }
        // Only a definite "not found" (or an unusable value) may lead to a write below. A failed or timed-out read
        // may hide the real key, and writing another would leave the database unopenable.
        Err(e) => return file_key.ok_or_else(|| unreadable(&e)),
        _ => {}
    }
    let key = match &file_key {
        Some(k) => k.clone(),
        None => new_key()?,
    };
    let (s, k) = (store.clone(), key.clone());
    let stored = timed(limit, move || s.set(&k)).and_then(|_| get(&store));
    if stored.as_ref().ok().and_then(|k| k.as_deref()) == Some(key.as_str()) {
        let _ = std::fs::remove_file(&file);
        return Ok(key);
    }
    match file_key {
        Some(k) => Ok(k),
        None => Err(
            "Could not save a new hub key in the Keychain. Press Retry and choose Always Allow when macOS asks."
                .to_string(),
        ),
    }
}

/// What the locked page says when the Keychain did not give the key, with what to do next.
fn unreadable(e: &str) -> String {
    if e == TIMED_OUT {
        "Could not read the hub key from the Keychain: macOS is asking for access. Choose Always Allow in the Keychain \
         prompt, then press Retry."
            .to_string()
    } else {
        format!(
            "Could not read the hub key from the Keychain ({e}). Press Retry and choose Always Allow when macOS asks."
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const KEY: &str = "2dd29ca851e7b56e4697b0e1f08507293d761a05ce4d1b628663f411a8086d99";
    const OTHER: &str = "0000000000000000000000000000000000000000000000000000000000000001";

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("assistant-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn round_trip_and_encrypted_at_rest() {
        let d = tmp("rt");
        let file = d.join("a.db");
        let s = Store::new();
        s.open(&file, KEY).unwrap();
        s.batch("create table t(a, b)").unwrap();
        assert_eq!(
            s.exec("insert into t values (?, ?)", &[json!("x"), json!(7)]).unwrap(),
            1
        );
        s.exec("insert into t values (?, ?)", &[json!(null), json!(1.5)])
            .unwrap();
        let rows = s.query("select a, b from t order by b desc", &[]).unwrap();
        assert_eq!(rows[1]["a"], Value::Null);
        assert_eq!(rows[0]["a"], json!("x"));
        assert_eq!(rows[0]["b"], json!(7));
        drop(s);
        let raw = std::fs::read(&file).unwrap();
        assert!(!raw.starts_with(b"SQLite format 3"));
    }

    #[test]
    fn wrong_key_is_rejected_and_locked_store_refuses() {
        let d = tmp("wk");
        let file = d.join("a.db");
        let s = Store::new();
        assert_eq!(s.query("select 1", &[]).unwrap_err(), "locked");
        s.open(&file, KEY).unwrap();
        s.batch("create table t(a)").unwrap();
        drop(s);
        let s2 = Store::new();
        assert!(s2.open(&file, OTHER).is_err());
        assert!(s2.query("select 1", &[]).is_err());
        assert!(s2.open(&file, "short").is_err());
        s2.open(&file, KEY).unwrap();
    }

    #[test]
    fn unreadable_database_is_kept_aside_and_a_fresh_one_opens() {
        let d = tmp("aside");
        let file = d.join("assistant.db");
        let s = Store::new();
        s.open(&file, KEY).unwrap();
        s.batch("create table t(a)").unwrap();
        s.close();
        let s = Store::new();
        let kept = s.open_or_set_aside(&file, OTHER, "20261206-1530").unwrap();
        assert_eq!(kept.as_deref(), Some("assistant-unreadable-20261206-1530.db"));
        assert!(s.query("select * from t", &[]).is_err());
        s.batch("create table u(a)").unwrap();
        s.close();
        Store::new()
            .open(&d.join("assistant-unreadable-20261206-1530.db"), KEY)
            .unwrap();
        assert_eq!(Store::new().open_or_set_aside(&file, OTHER, "x").unwrap(), None);
    }

    #[test]
    fn exec_many_commits_together_and_rolls_back_on_error() {
        let d = tmp("em");
        let s = Store::new();
        s.open(&d.join("a.db"), KEY).unwrap();
        s.batch("create table t(a primary key)").unwrap();
        let ins = |a: &str| ("insert into t values (?)".to_string(), vec![json!(a)]);
        assert_eq!(s.exec_many(&[ins("x"), ins("y")]).unwrap(), vec![1, 1]);
        assert!(s.exec_many(&[ins("z"), ins("x")]).is_err());
        assert_eq!(s.query("select a from t", &[]).unwrap().len(), 2);
    }

    #[test]
    fn close_locks_the_store() {
        let d = tmp("cl");
        let s = Store::new();
        s.open(&d.join("a.db"), KEY).unwrap();
        s.batch("create table t(a)").unwrap();
        s.close();
        assert_eq!(s.query("select 1", &[]).unwrap_err(), "locked");
        s.open(&d.join("a.db"), KEY).unwrap();
        assert!(s.query("select * from t", &[]).is_ok());
    }

    #[derive(Default)]
    struct FakeStore {
        key: Mutex<Option<String>>,
        fail_set: bool,
        wrong_read_back: bool,
        hang: bool,
        fail_get: bool,
        hang_get: bool,
        sets: std::sync::atomic::AtomicUsize,
    }

    impl FakeStore {
        fn with(key: Option<&str>) -> Self {
            FakeStore {
                key: Mutex::new(key.map(str::to_string)),
                ..Default::default()
            }
        }
        fn nap(&self) {
            if self.hang {
                std::thread::sleep(Duration::from_millis(500));
            }
        }
    }

    impl KeyStore for FakeStore {
        fn get(&self) -> Result<Option<String>, String> {
            self.nap();
            if self.hang_get {
                std::thread::sleep(Duration::from_millis(500));
            }
            if self.fail_get {
                return Err("User interaction is not allowed.".into());
            }
            let k = self.key.lock().unwrap().clone();
            Ok(if self.wrong_read_back && k.is_some() {
                Some(OTHER.to_string())
            } else {
                k
            })
        }
        fn set(&self, key: &str) -> Result<(), String> {
            self.sets.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.nap();
            if self.fail_set {
                return Err("denied".into());
            }
            *self.key.lock().unwrap() = Some(key.to_string());
            Ok(())
        }
    }

    const LIMIT: Duration = Duration::from_millis(50);

    fn run(name: &str, file: Option<&str>, store: FakeStore) -> (Result<String, String>, Arc<FakeStore>, bool) {
        let d = tmp(name);
        if let Some(k) = file {
            std::fs::write(d.join("dev-key"), k).unwrap();
        }
        let store = Arc::new(store);
        let key = hub_key(store.clone(), &d, LIMIT);
        (key, store, d.join("dev-key").exists())
    }

    fn stored(s: &FakeStore) -> Option<String> {
        s.key.lock().unwrap().clone()
    }

    #[test]
    fn file_key_moves_into_the_store() {
        let (key, store, file) = run("hk-file", Some(KEY), FakeStore::default());
        assert_eq!(key.unwrap(), KEY);
        assert_eq!(stored(&store).as_deref(), Some(KEY));
        assert!(!file);
    }

    #[test]
    fn store_key_is_used() {
        let (key, _, file) = run("hk-store", None, FakeStore::with(Some(KEY)));
        assert_eq!(key.unwrap(), KEY);
        assert!(!file);
    }

    #[test]
    fn new_key_is_stored_when_there_is_none() {
        let (key, store, file) = run("hk-none", None, FakeStore::default());
        let key = key.unwrap();
        assert!(valid_key(&key));
        assert_eq!(stored(&store), Some(key));
        assert!(!file);
    }

    #[test]
    fn equal_file_is_deleted() {
        let (key, _, file) = run("hk-eq", Some(KEY), FakeStore::with(Some(KEY)));
        assert_eq!(key.unwrap(), KEY);
        assert!(!file);
    }

    #[test]
    fn different_file_is_kept_and_store_wins() {
        let (key, _, file) = run("hk-diff", Some(OTHER), FakeStore::with(Some(KEY)));
        assert_eq!(key.unwrap(), KEY);
        assert!(file);
    }

    #[test]
    fn failed_write_keeps_the_file() {
        let store = FakeStore {
            fail_set: true,
            ..Default::default()
        };
        let (key, store, file) = run("hk-fail", Some(KEY), store);
        assert_eq!(key.unwrap(), KEY);
        assert_eq!(stored(&store), None);
        assert!(file);
    }

    #[test]
    fn wrong_read_back_keeps_the_file() {
        let store = FakeStore {
            wrong_read_back: true,
            ..Default::default()
        };
        let (key, _, file) = run("hk-rb", Some(KEY), store);
        assert_eq!(key.unwrap(), KEY);
        assert!(file);
    }

    #[test]
    fn hanging_store_times_out_and_keeps_the_file() {
        let store = FakeStore {
            hang: true,
            ..Default::default()
        };
        let start = std::time::Instant::now();
        let (key, _, file) = run("hk-hang", Some(KEY), store);
        assert!(start.elapsed() < Duration::from_millis(400));
        assert_eq!(key.unwrap(), KEY);
        assert!(file);
    }

    #[test]
    fn failed_write_without_a_file_is_an_error() {
        let store = FakeStore {
            fail_set: true,
            ..Default::default()
        };
        let (key, _, _) = run("hk-err", None, store);
        assert!(key.is_err());
    }

    // A get that fails or times out (a Keychain prompt is open) is not "no key": with a database already on disk, a
    // new key would replace the real one and the database would no longer open.
    #[test]
    fn unreadable_store_never_writes_a_new_key() {
        for (name, store) in [
            (
                "hk-getfail",
                FakeStore {
                    fail_get: true,
                    ..Default::default()
                },
            ),
            (
                "hk-gethang",
                FakeStore {
                    hang_get: true,
                    ..Default::default()
                },
            ),
        ] {
            let d = tmp(name);
            std::fs::write(d.join("assistant.db"), b"existing").unwrap();
            let store = Arc::new(store);
            let key = hub_key(store.clone(), &d, LIMIT);
            assert_eq!(store.sets.load(std::sync::atomic::Ordering::SeqCst), 0, "{name}");
            let err = key.unwrap_err();
            assert!(
                err.starts_with("Could not read the hub key from the Keychain") && err.contains("Always Allow"),
                "{name}: {err}"
            );
        }
    }
}
