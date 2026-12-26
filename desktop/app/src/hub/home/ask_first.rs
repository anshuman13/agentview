// Someone to ask before a reply goes out, from assistant/src/slack/truth.ts. The reply says `will` until the question was
// sent, and `did` after that. The phone has the same in AskFirst.kt; both run `shared/fixtures/ask-first.json`.
use hubstore::sync::{Row, text};
use serde::Deserialize;

use super::send::can_reply;
use crate::time::{clock, day_start, local};

#[derive(Debug, Clone, Deserialize)]
pub struct AskFirst {
    pub who: String,
    pub question: String,
    will: String,
    did: String,
    // When it was asked.
    at: Option<i64>,
}

impl AskFirst {
    pub fn of(r: &Row) -> Option<Self> {
        serde_json::from_str(text(r, "ask_first")).ok()
    }

    pub fn label(&self) -> String {
        format!("Ask {} first", self.who)
    }

    pub fn is_asked(&self) -> bool {
        self.at.is_some()
    }

    // "I asked Alan at 09:44, so the reply can say so."
    pub fn asked_line(&self, reply: &str, now: i64) -> Option<String> {
        let at = self.at.filter(|_| reply.contains(&self.did))?;
        let day = if day_start(at) == day_start(now) {
            String::new()
        } else {
            format!(" on {}", local(at).strftime("%Y-%m-%d"))
        };
        let (who, time) = (&self.who, clock(at));
        Some(format!("I asked {who}{day} at {time}, so the reply can say so."))
    }
}

// Who to ask before this reply goes, None once asked or when the text no longer says that you will.
pub fn to_ask(r: &Row, reply: &str) -> Option<AskFirst> {
    AskFirst::of(r).filter(|a| can_reply(r) && !a.is_asked() && reply.contains(&a.will))
}
