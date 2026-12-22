// The hub through the server's `/api/assistant/` proxy: the sync the local hub copy runs.
use std::time::Duration;

use hubstore::Reply;
use hubstore::sync::Change;
use serde_json::{Value, json};

use super::Api;
use super::api::read;

const SYNC_TIMEOUT: Duration = Duration::from_secs(30);

impl Api {
    // POST /api/assistant/sync: pushes `changes` and pulls the page after `since`; a failure carries the hub's error.
    pub fn hub_sync(&self, since: i64, changes: &[Change], full: bool) -> Result<Reply, String> {
        let mut body = json!({ "since": since, "changes": changes });
        if full {
            body["full"] = json!(true);
        }
        let sent = self
            .agent
            .post(&self.url("/api/assistant/sync", &[]))
            .config()
            .http_status_as_error(false)
            .timeout_global(Some(SYNC_TIMEOUT))
            .build()
            .header("content-type", "application/json")
            .send(body.to_string());
        let mut r = read(sent).map_err(|e| e.to_string())?;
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

impl Api {
    // GET /api/assistant/transcript: a meeting's transcript text, None when the hub keeps none (404).
    pub fn hub_transcript(&self, profile: &str, id: &str) -> Result<Option<String>, String> {
        let url = self.url("/api/assistant/transcript", &[("profile", profile), ("id", id)]);
        let sent = self
            .agent
            .get(&url)
            .config()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(15)))
            .build()
            .call();
        let mut r = read(sent).map_err(|e| e.to_string())?;
        let status = r.status().as_u16();
        if status == 404 {
            return Ok(None);
        }
        let body = r
            .body_mut()
            .with_config()
            .limit(64 << 20)
            .read_to_string()
            .map_err(|e| e.to_string())?;
        let v: Value = serde_json::from_str(&body).unwrap_or_default();
        if status >= 400 {
            return Err(v["error"]
                .as_str()
                .map_or_else(|| format!("Hub returned HTTP {status}"), str::to_owned));
        }
        Ok(v["text"].as_str().map(str::to_owned))
    }
}

impl Api {
    // POST /api/board: per card id, its linked chats' tokens and its spec's task boxes.
    pub fn board_info(&self, cards: Value) -> Result<Value, String> {
        let sent = self
            .agent
            .post(&self.url("/api/board", &[]))
            .config()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(15)))
            .build()
            .header("content-type", "application/json")
            .send(json!({ "cards": cards }).to_string());
        let mut r = read(sent).map_err(|e| e.to_string())?;
        let status = r.status().as_u16();
        let text = r.body_mut().read_to_string().map_err(|e| e.to_string())?;
        if status >= 400 {
            return Err(format!("Board info returned HTTP {status}"));
        }
        serde_json::from_str(&text).map_err(|e| e.to_string())
    }
}

impl Api {
    // GET /api/assistant/transcripts/search: meeting key ("profile:id") and the said text, in the hub's order.
    pub fn hub_transcript_search(&self, q: &str, profile: Option<&str>) -> Result<Vec<(String, String)>, String> {
        let mut query = vec![("q", q)];
        if let Some(p) = profile {
            query.push(("profile", p));
        }
        let url = self.url("/api/assistant/transcripts/search", &query);
        let sent = self
            .agent
            .get(&url)
            .config()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(10)))
            .build()
            .call();
        let mut r = read(sent).map_err(|e| e.to_string())?;
        let status = r.status().as_u16();
        let body = r.body_mut().read_to_string().map_err(|e| e.to_string())?;
        if status >= 400 {
            return Err(format!("Transcript search returned HTTP {status}"));
        }
        let v: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
        Ok(v["hits"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|h| {
                let k = format!(
                    "{}:{}",
                    h["profile"].as_str().unwrap_or(""),
                    h["id"].as_str().unwrap_or("")
                );
                (k, h["snippet"].as_str().unwrap_or("").to_string())
            })
            .collect())
    }
}

impl Api {
    // POST /api/assistant/slack/summary: the hub reads Slack and writes a brief; returns the suggested tasks added.
    pub fn hub_summarize_slack(&self) -> Result<i64, String> {
        let v = self.json_call(
            "POST",
            "/api/assistant/slack/summary",
            &[],
            &Value::Null,
            Duration::from_secs(300),
        )?;
        Ok(v["added"].as_i64().unwrap_or(0))
    }
}
