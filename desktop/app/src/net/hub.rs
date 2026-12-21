// The hub through the server's `/api/assistant/` proxy: the sync the local hub copy runs.
use std::time::Duration;

use hubstore::Reply;
use hubstore::sync::Change;
use serde_json::{Value, json};

use super::Api;

const SYNC_TIMEOUT: Duration = Duration::from_secs(30);

impl Api {
    // POST /api/assistant/sync: pushes `changes` and pulls the page after `since`; a failure carries the hub's error.
    pub fn hub_sync(&self, since: i64, changes: &[Change], full: bool) -> Result<Reply, String> {
        let mut body = json!({ "since": since, "changes": changes });
        if full {
            body["full"] = json!(true);
        }
        let mut r = self
            .agent
            .post(&self.url("/api/assistant/sync", &[]))
            .config()
            .http_status_as_error(false)
            .timeout_global(Some(SYNC_TIMEOUT))
            .build()
            .header("content-type", "application/json")
            .send(body.to_string())
            .map_err(|e| e.to_string())?;
        let status = r.status().as_u16();
        let text = r
            .body_mut()
            .with_config()
            .limit(256 << 20)
            .read_to_string()
            .map_err(|e| e.to_string())?;
        if status >= 400 {
            let v: Value = serde_json::from_str(&text).unwrap_or_default();
            return Err(v["error"]
                .as_str()
                .map_or_else(|| format!("Hub returned HTTP {status}"), str::to_owned));
        }
        serde_json::from_str(&text).map_err(|e| e.to_string())
    }
}
