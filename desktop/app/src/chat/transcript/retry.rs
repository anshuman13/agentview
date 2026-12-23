// A failed turn: one line that says what happened, and Retry on the last one.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::chat::{Transcript, note};
use crate::protocol::{ChatEvent, ClientMessage};
use crate::store::Changed;
use crate::theme::{Colors, kit, tokens};

// "The agent stopped: Request failed" and the lines after the first. A text that names the agent itself stands alone.
pub fn stopped(text: &str, label: &str) -> (String, String) {
    let text = text.trim();
    let (first, rest) = text.split_once('\n').unwrap_or((text, ""));
    let line = match first.starts_with(label) {
        true => first.trim_end().to_owned(),
        false => format!("The agent stopped: {first}").trim_end().to_owned(),
    };
    (line, rest.trim().to_owned())
}

// The error that ended the last turn.
pub fn last_error(events: &[ChatEvent]) -> Option<&ChatEvent> {
    events
        .iter()
        .rev()
        .take_while(|e| !matches!(e, ChatEvent::User { queued: false, .. }))
        .find(|e| matches!(e, ChatEvent::Result { .. } | ChatEvent::Assistant { parent: None, .. }))
        .filter(|e| matches!(e, ChatEvent::Result { is_error: true, .. }))
}

impl Transcript {
    #[cfg(test)]
    pub fn retry_on(&self) -> Option<&str> {
        self.retry.as_deref()
    }

    // Moves Retry to the error the open chat failed on, or takes it away. A build that tries again by itself is not
    // failed on the server.
    pub(crate) fn offer_retry(&mut self, cx: &mut Context<Self>) {
        let chats = &self.store.read(cx).chats;
        let failed = chats.live.iter().any(|c| c.id == self.chat && c.failed);
        let error = last_error(&chats.events).filter(|_| failed && !self.shown.0);
        let error = error.and_then(ChatEvent::id).map(str::to_owned);
        let now = error.filter(|id| self.retried.as_ref() != Some(id));
        if now == self.retry {
            return;
        }
        let old = std::mem::replace(&mut self.retry, now.clone());
        for key in old.iter().chain(&now) {
            if let Some(row) = self.views.get(key) {
                row.view.update(cx, |_, cx| cx.notify());
            }
            self.measure(key, cx);
        }
    }

    fn retry(&mut self, cx: &mut Context<Self>) {
        self.retried = self.retry.clone();
        self.offer_retry(cx);
        let sent = self.store.update(cx, |s, cx| s.post(ClientMessage::Retry, cx));
        cx.spawn(async move |this, cx| {
            if sent.await {
                return;
            }
            let _ = this.update(cx, |t, cx| {
                t.retried = None;
                t.follow(&Changed::default(), cx);
            });
        })
        .detach();
    }

    pub(super) fn failed(this: &Entity<Self>, id: &str, text: &str, label: &str, c: &Colors, cx: &App) -> AnyElement {
        let (line, rest) = stopped(text, label);
        let head = if this.read(cx).retry.as_deref() == Some(id) {
            let list = this.clone();
            let retry = kit::button("retry", "Retry", c).on_click(move |_, _, cx| list.update(cx, |t, cx| t.retry(cx)));
            kit::failed(line, Some(retry), c).into_any_element()
        } else {
            note(line, c.err)
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .child(head)
            .when(!rest.is_empty(), |d| d.child(note(rest, c.fg_muted)))
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::{last_error, stopped};
    use crate::protocol::ChatEvent;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        name: String,
        label: String,
        events: Vec<serde_json::Value>,
        failed_line: Option<String>,
    }

    #[test]
    fn a_failed_turn_reads_as_the_shared_fixture_says() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/turn-end.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let events: Vec<ChatEvent> = c
                .events
                .into_iter()
                .enumerate()
                .map(|(i, mut e)| {
                    e["id"] = format!("e{i}").into();
                    e["at"] = i.into();
                    serde_json::from_value(e).unwrap()
                })
                .collect();
            let line = last_error(&events).map(|e| match e {
                ChatEvent::Result { text, .. } => stopped(text, &c.label).0,
                _ => String::new(),
            });
            assert_eq!(line, c.failed_line, "{}", c.name);
        }
    }

    #[test]
    fn the_lines_after_the_first_are_kept() {
        assert_eq!(
            stopped("\nRequest failed\nstatus 500\n", "Codex"),
            ("The agent stopped: Request failed".to_owned(), "status 500".to_owned())
        );
    }
}
