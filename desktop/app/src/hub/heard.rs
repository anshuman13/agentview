// What was said in meetings: the transcript lines the hub found for a page's search words, asked 300 ms after the last
// key.
use std::time::Duration;

use gpui_kit::*;
use serde_json::Value;

use super::Hub;

// Where a meeting's transcript has the words: who said the sentence, and the lines around it.
#[derive(Debug, Clone, PartialEq)]
pub struct Spot {
    pub who: String,
    pub sentence: String,
    // Who said each line and what; `at` is the one with the words.
    pub lines: Vec<(String, String)>,
    pub at: usize,
}

impl Spot {
    pub fn read(v: &Value) -> Option<Self> {
        let said = |v: &Value, k: &str| v[k].as_str().unwrap_or("").to_string();
        let lines = v["lines"].as_array()?.iter();
        Some(Self {
            who: said(v, "who"),
            sentence: said(v, "sentence"),
            lines: lines.map(|l| (said(l, "who"), said(l, "text"))).collect(),
            at: v["at"].as_u64()? as usize,
        })
    }
}

pub struct SaidHit {
    // "profile:id".
    pub meeting: String,
    pub snippet: String,
    pub spot: Option<Spot>,
}

// From when to when a meeting starts, the end not included. None is all time.
pub type Span = Option<(i64, i64)>;

pub struct Heard {
    hub: Entity<Hub>,
    words: String,
    span: Span,
    // In the hub's order.
    hits: Vec<SaidHit>,
    // Why the last search has no answer.
    pub failed: Option<String>,
    _asking: Option<Task<()>>,
}

impl Heard {
    pub fn new(hub: Entity<Hub>) -> Self {
        Self {
            hub,
            words: String::new(),
            span: None,
            hits: Vec::new(),
            failed: None,
            _asking: None,
        }
    }

    pub fn ask(&mut self, words: String, span: Span, cx: &mut Context<Self>) {
        self._asking = None;
        if words == self.words && span == self.span {
            return;
        }
        if words.is_empty() {
            self.words = words;
            self.span = span;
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
                .background_spawn(async move { api.hub_transcript_search(&q, span) })
                .await;
            let _ = this.update(cx, |h, cx| {
                h.failed = hits.as_ref().err().cloned();
                h.words = words;
                h.span = span;
                h.hits = hits.unwrap_or_default();
                cx.notify();
            });
        }));
    }

    pub fn again(&mut self, cx: &mut Context<Self>) {
        let words = std::mem::take(&mut self.words);
        self.failed = None;
        self.ask(words, self.span, cx);
        cx.notify();
    }

    // Whether the hub has answered for these words.
    pub fn answered(&self, words: &str, span: Span) -> bool {
        self.words == words && self.span == span
    }

    // The hits for `words`, none while the hub has not answered for them.
    pub fn hits(&self, words: &str) -> &[SaidHit] {
        if self.words == words { &self.hits } else { &[] }
    }
}
