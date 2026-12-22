use super::Api;
use serde::Deserialize;
use serde_json::Value;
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

    // The chat is on screen now. Any session of its row will do.
    pub fn mark_seen(&self, id: &str) -> Result<(), String> {
        self.json_call("POST", "/api/sessions/seen", &[("id", id)], &Value::Null, WAIT)
            .map(|_| ())
    }
}
