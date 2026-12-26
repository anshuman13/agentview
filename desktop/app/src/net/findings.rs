use serde_json::json;

use super::{Api, NetResult};
use crate::protocol::ReviewFindings;

impl Api {
    // GET /api/findings/chat: the last review the chat did, None without one.
    pub fn chat_findings(&self, chat: &str) -> NetResult<Option<ReviewFindings>> {
        let url = self.url("/api/findings/chat", &[("chat", chat)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // POST /api/findings/dismiss, restore or fix: what is left of the review after that.
    pub fn answer_finding(
        &self,
        chat: &str,
        action: &str,
        target: &str,
        key: &str,
    ) -> NetResult<Option<ReviewFindings>> {
        let body = json!({ "target": target, "key": key });
        let got = self.post_json(chat, &format!("/api/findings/{action}"), body)?;
        Ok(serde_json::from_str(&got)?)
    }
}
