// The Sessions view's routes: repos, worktrees, the personal folder and the bin.
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};

use super::Api;
use crate::store::NewChatInfo;

const WAIT: Duration = Duration::from_secs(20);
const SEARCH_WAIT: Duration = Duration::from_secs(60);
// The server takes them one by one, with their worktrees.
const DELETE_WAIT: Duration = Duration::from_mins(30);
const BIN: &str = "/api/sessions/bin";
const RESTORE: &str = "/api/sessions/restore";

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
    pub last_modified: f64,
}

// The newest line of a chat that has every word of a search.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct MessageHit {
    pub session_id: String,
    pub parent_id: Option<String>,
    pub text: String,
    // An ISO time.
    pub at: String,
}

// A list route; an error reply (such as no worktree tool) reads as an empty list.
fn list<T: for<'de> Deserialize<'de>>(v: Value) -> Vec<T> {
    serde_json::from_value(v).unwrap_or_default()
}

impl Api {
    pub fn repos(&self) -> Result<Vec<Repo>, String> {
        self.json_call("GET", "/api/repos", &[], &Value::Null, WAIT).map(list)
    }

    pub fn new_chat(&self, cwd: &str) -> Result<NewChatInfo, String> {
        let got = self.json_call("GET", "/api/new-chat", &[("cwd", cwd)], &Value::Null, WAIT)?;
        serde_json::from_value(got).map_err(|e| e.to_string())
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

    pub fn bin(&self) -> Result<Vec<Binned>, String> {
        self.json_call("GET", BIN, &[], &Value::Null, WAIT).map(list)
    }

    pub fn search_messages(&self, query: &str) -> Result<Vec<MessageHit>, String> {
        self.json_call(
            "GET",
            "/api/sessions/search",
            &[("q", query)],
            &Value::Null,
            SEARCH_WAIT,
        )
        .map(list)
    }

    // The titles of those with work that is not merged; without `ids` of every archived one.
    pub fn unmerged(&self, ids: Option<&[String]>) -> Result<Vec<String>, String> {
        let found = match ids {
            Some(ids) => self.json_call("POST", BIN, &[], &json!({ "op": "unmerged", "ids": ids }), DELETE_WAIT),
            None => self.json_call("GET", "/api/sessions/unmerged", &[], &Value::Null, DELETE_WAIT),
        }?;
        Ok(list::<Binned>(found).into_iter().map(|b| b.title).collect())
    }

    pub fn restore_chats(&self, ids: &[String]) -> Result<(), String> {
        self.json_call("POST", BIN, &[], &json!({ "op": "restore", "ids": ids }), DELETE_WAIT)
            .map(|_| ())
    }

    // For good; without `ids` every archived one. `unmerged`: also those with work that is not merged.
    pub fn delete_chats(&self, ids: Option<&[String]>, unmerged: bool) -> Result<(), String> {
        let done = match ids {
            Some(ids) => {
                let body = json!({ "op": "delete", "ids": ids, "unmerged": unmerged });
                self.json_call("POST", BIN, &[], &body, DELETE_WAIT)
            }
            None => {
                let too = if unmerged { "1" } else { "" };
                self.json_call("DELETE", BIN, &[("unmerged", too)], &Value::Null, DELETE_WAIT)
            }
        };
        done.map(|_| ())
    }

    pub fn restore(&self, id: &str) -> Result<(), String> {
        self.json_call("POST", RESTORE, &[("id", id)], &Value::Null, WAIT)
            .map(|_| ())
    }

    // Right after Archive: the chat goes back to its place, where a restored one comes first.
    pub fn undo_archive(&self, id: &str) -> Result<(), String> {
        self.json_call("POST", RESTORE, &[("id", id), ("undo", "1")], &Value::Null, WAIT)
            .map(|_| ())
    }
}
