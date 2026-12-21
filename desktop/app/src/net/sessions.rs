use super::Api;
use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;

// One saved chat from GET /api/sessions.
#[derive(Debug, Clone, Deserialize, PartialEq)]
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
}

impl Api {
    pub fn saved_sessions(&self) -> Result<Vec<SavedSession>, String> {
        let v = self.json_call("GET", "/api/sessions", &[], &Value::Null, Duration::from_secs(15))?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }
}
