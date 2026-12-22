// What was said in meetings: the transcript lines the hub found for a page's search words, asked 300 ms after the last
// key.
use std::time::Duration;

use gpui_kit::*;

use super::Hub;

pub struct Heard {
    hub: Entity<Hub>,
    words: String,
    // Meeting keys ("profile:id") with the said text, in the hub's order.
    hits: Vec<(String, String)>,
    // Why the last search has no answer.
    pub failed: Option<String>,
    _asking: Option<Task<()>>,
}

impl Heard {
    pub fn new(hub: Entity<Hub>) -> Self {
        Self {
            hub,
            words: String::new(),
            hits: Vec::new(),
            failed: None,
            _asking: None,
        }
    }

    pub fn ask(&mut self, words: String, cx: &mut Context<Self>) {
        self._asking = None;
        if words == self.words {
            return;
        }
        if words.is_empty() {
            self.words = words;
            self.hits = Vec::new();
            self.failed = None;
            cx.notify();
            return;
        }
        let api = self.hub.read(cx).api();
        self._asking = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(300)).await;
            let q = words.clone();
            let hits = cx
                .background_spawn(async move { api.hub_transcript_search(&q, None) })
                .await;
            let _ = this.update(cx, |h, cx| {
                h.failed = hits.as_ref().err().cloned();
                h.words = words;
                h.hits = hits.unwrap_or_default();
                cx.notify();
            });
        }));
    }

    pub fn again(&mut self, cx: &mut Context<Self>) {
        let words = std::mem::take(&mut self.words);
        self.ask(words, cx);
    }

    // The hits for `words`, none while the hub has not answered for them.
    pub fn hits(&self, words: &str) -> &[(String, String)] {
        if self.words == words { &self.hits } else { &[] }
    }
}
