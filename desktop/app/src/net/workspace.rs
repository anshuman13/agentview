// The Sessions view's routes: repos, worktrees, the personal folder and the bin.
use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;

use super::Api;

const WAIT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Repo {
    pub name: String,
    pub kind: String,
    pub cwd: String,
    pub branch: String,
    pub dirty: u32,
    pub last_commit: f64,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Worktree {
    pub id: String,
    pub repo: String,
    pub name: String,
    pub cwd: String,
    pub dirty: u32,
    // The number of its merged pull request.
    pub merged: Option<u64>,
    pub last_active: f64,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Binned {
    pub session_id: String,
    pub title: String,
    pub cwd: String,
    // When it is deleted for good.
    pub until: Option<f64>,
}

// A list route; an error reply (such as no worktree tool) reads as an empty list.
fn list<T: for<'de> Deserialize<'de>>(v: Value) -> Vec<T> {
    serde_json::from_value(v).unwrap_or_default()
}

impl Api {
    pub fn repos(&self) -> Result<Vec<Repo>, String> {
        self.json_call("GET", "/api/repos", &[], &Value::Null, WAIT).map(list)
    }

    pub fn worktrees(&self) -> Vec<Worktree> {
        self.json_call("GET", "/api/worktrees", &[], &Value::Null, WAIT)
            .map(list)
            .unwrap_or_default()
    }

    pub fn personal_root(&self) -> String {
        self.json_call("GET", "/api/settings", &[], &Value::Null, WAIT)
            .ok()
            .and_then(|v| v.get("personalRoot")?.as_str().map(str::to_owned))
            .unwrap_or_default()
    }

    pub fn bin(&self) -> Vec<Binned> {
        self.json_call("GET", "/api/sessions/bin", &[], &Value::Null, WAIT)
            .map(list)
            .unwrap_or_default()
    }

    pub fn restore(&self, id: &str) -> Result<(), String> {
        self.json_call("POST", "/api/sessions/restore", &[("id", id)], &Value::Null, WAIT)
            .map(|_| ())
    }
}
