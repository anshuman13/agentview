use super::Api;
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

const WAIT: Duration = Duration::from_secs(15);

// One saved chat from GET /api/sessions.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedSession {
    pub session_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub last_modified: f64,
    pub parent_id: Option<String>,
    pub spawned_by: Option<String>,
    // On the row only; an open chat's own marks win.
    #[serde(default)]
    pub unseen: bool,
    #[serde(default)]
    pub failed: bool,
}

impl Api {
    pub fn saved_sessions(&self) -> Result<Vec<SavedSession>, String> {
        let v = self.json_call("GET", "/api/sessions", &[], &Value::Null, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    // The sessions of the pinned chats, on every device.
    pub fn pins(&self) -> Option<Vec<String>> {
        let v = self
            .json_call("GET", "/api/sessions/pins", &[], &Value::Null, WAIT)
            .ok()?;
        serde_json::from_value(v).ok()
    }

    pub fn pin(&self, id: &str, on: bool) -> Result<(), String> {
        self.listed("/api/sessions/pins", id, on)
    }

    // The sessions of the muted chats, which send nothing.
    pub fn mutes(&self) -> Option<Vec<String>> {
        let v = self
            .json_call("GET", "/api/sessions/mutes", &[], &Value::Null, WAIT)
            .ok()?;
        serde_json::from_value(v).ok()
    }

    pub fn mute(&self, id: &str, on: bool) -> Result<(), String> {
        self.listed("/api/sessions/mutes", id, on)
    }

    fn listed(&self, path: &str, id: &str, on: bool) -> Result<(), String> {
        let method = if on { "POST" } else { "DELETE" };
        self.json_call(method, path, &[("id", id)], &Value::Null, WAIT)
            .map(|_| ())
    }

    // The chat is on screen now. Any session of its row will do.
    pub fn mark_seen(&self, id: &str) -> Result<(), String> {
        self.json_call("POST", "/api/sessions/seen", &[("id", id)], &Value::Null, WAIT)
            .map(|_| ())
    }

    pub fn rename_chat(&self, id: &str, title: &str) -> Result<(), String> {
        let body = json!({ "title": title });
        self.json_call("POST", "/api/sessions/rename", &[("id", id)], &body, WAIT)
            .map(|_| ())
    }

    // To the bin, with the builds it started; `only` takes one build and leaves the chat that started it.
    pub fn archive(&self, id: &str, only: bool) -> Result<(), String> {
        let q = [("id", id), ("archive", "1"), ("only", "1")];
        let q = if only { &q[..] } else { &q[..2] };
        self.json_call("DELETE", "/api/sessions", q, &Value::Null, WAIT)
            .map(|_| ())
    }
}
