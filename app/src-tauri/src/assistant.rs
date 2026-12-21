use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde_json::{Map, Value};
use std::path::Path;
use std::sync::Mutex;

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

const UNREADABLE: &str = "damaged database";

impl Store {
    pub fn new() -> Self {
        Store(Mutex::new(None))
    }

    pub fn open(&self, path: &Path) -> Result<(), String> {
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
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

    /// Opens the database, or, when it does not open (damaged, or an older encrypted copy), moves it aside (kept,
    /// dated) and opens a fresh one. The file is only a synced copy of the hub, so the next sync fills it.
    /// Returns the name the old file was kept under.
    pub fn open_or_set_aside(&self, path: &Path, stamp: &str) -> Result<Option<String>, String> {
        match self.open(path) {
            Err(e) if e == UNREADABLE && path.exists() => {
                let name = format!("assistant-unreadable-{stamp}.db");
                let aside = path.with_file_name(&name);
                for ext in ["", "-wal", "-shm"] {
                    let from = std::path::PathBuf::from(format!("{}{ext}", path.display()));
                    if from.exists() {
                        std::fs::rename(&from, format!("{}{ext}", aside.display())).map_err(|e| e.to_string())?;
                    }
                }
                self.open(path)?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("assistant-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn round_trip() {
        let d = tmp("rt");
        let s = Store::new();
        s.open(&d.join("a.db")).unwrap();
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
    }

    #[test]
    fn unreadable_database_is_kept_aside_and_a_fresh_one_opens() {
        let d = tmp("aside");
        let file = d.join("assistant.db");
        std::fs::write(&file, vec![7u8; 8192]).unwrap();
        let s = Store::new();
        let kept = s.open_or_set_aside(&file, "20261206-1530").unwrap();
        assert_eq!(kept.as_deref(), Some("assistant-unreadable-20261206-1530.db"));
        assert!(d.join("assistant-unreadable-20261206-1530.db").exists());
        s.batch("create table u(a)").unwrap();
        s.close();
        assert_eq!(Store::new().open_or_set_aside(&file, "x").unwrap(), None);
    }

    #[test]
    fn exec_many_commits_together_and_rolls_back_on_error() {
        let d = tmp("em");
        let s = Store::new();
        s.open(&d.join("a.db")).unwrap();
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
        assert_eq!(s.query("select 1", &[]).unwrap_err(), "locked");
        s.open(&d.join("a.db")).unwrap();
        s.batch("create table t(a)").unwrap();
        s.close();
        assert_eq!(s.query("select 1", &[]).unwrap_err(), "locked");
        s.open(&d.join("a.db")).unwrap();
        assert!(s.query("select * from t", &[]).is_ok());
    }
}
