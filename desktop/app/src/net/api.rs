use crate::protocol::{ClientMessage, Earlier};
use std::error::Error;
use std::time::Duration;

pub const SERVER: &str = "http://127.0.0.1:7777";
// Events per page, as ROW_WINDOW in shared/protocol.ts.
pub const ROW_WINDOW: usize = 150;

pub type NetResult<T> = Result<T, Box<dyn Error + Send + Sync>>;

// The server's HTTP API. No Origin header is sent, as on Android, so the access check passes as for the phone.
#[derive(Clone)]
pub struct Api {
    base: String,
    pub(super) agent: ureq::Agent,
}

impl Api {
    pub fn new(base: &str) -> Self {
        let agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_global(Some(Duration::from_secs(60)))
            .build()
            .new_agent();
        Self {
            base: base.trim_end_matches('/').to_owned(),
            agent,
        }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub fn url(&self, path: &str, query: &[(&str, &str)]) -> String {
        let mut url = format!("{}{}", self.base, path);
        let mut sep = if path.contains('?') { '&' } else { '?' };
        for (k, v) in query.iter().filter(|(_, v)| !v.is_empty()) {
            url.push(sep);
            url.push_str(k);
            url.push('=');
            url.push_str(&enc(v));
            sep = '&';
        }
        url
    }

    // POST /api/cmd for the chat; `cid` names the event stream the reply goes to.
    pub fn cmd(&self, cid: &str, chat: &str, msg: &ClientMessage) -> NetResult<()> {
        let url = self.url("/api/cmd", &[("cid", cid), ("chat", chat)]);
        self.agent
            .post(&url)
            .header("content-type", "application/json")
            .send(serde_json::to_string(msg)?)?;
        Ok(())
    }

    // GET /api/chat/events: up to `limit` events before the event `before`.
    pub fn earlier(&self, chat: &str, before: &str, limit: usize) -> NetResult<Earlier> {
        let limit = limit.to_string();
        let url = self.url(
            "/api/chat/events",
            &[("chat", chat), ("before", before), ("limit", &limit)],
        );
        let body = self
            .agent
            .get(&url)
            .call()?
            .into_body()
            .with_config()
            .limit(64 << 20)
            .read_to_string()?;
        Ok(serde_json::from_str(&body)?)
    }
}

pub fn enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_skips_empty_and_encodes() {
        let api = Api::new("http://h:1/");
        assert_eq!(
            api.url("/api/cmd", &[("cid", "a b"), ("chat", "")]),
            "http://h:1/api/cmd?cid=a%20b"
        );
        assert_eq!(
            api.url("/x?y=1", &[("chat", "c/é")]),
            "http://h:1/x?y=1&chat=c%2F%C3%A9"
        );
    }
}
