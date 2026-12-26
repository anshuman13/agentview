// The foot of an archived chat, in the place of the box: the day it is deleted for good, and Restore.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Transcript;
use crate::protocol::SessionInfo;
use crate::store::Restored;
use crate::theme::{Colors, kit, tokens};
use crate::time::{day, now_ms};

// A chat on its way back to its project.
pub struct Bringing {
    chat: String,
    // Why it is still archived.
    failed: Option<String>,
}

// None for a chat that is not archived. The inner one is when it is deleted for good, None for one that stays.
pub fn archived(s: &SessionInfo) -> Option<Option<i64>> {
    let archived = s.rest.get("archived").filter(|a| !a.is_null())?;
    Some(archived.get("until").and_then(serde_json::Value::as_i64))
}

fn stand(until: Option<i64>, now: i64) -> String {
    match until {
        Some(t) => format!("Archived. It is deleted for good on {}.", day(t, now)),
        None => "Archived. Restore it to write on.".to_owned(),
    }
}

impl Transcript {
    pub(super) fn is_archived(&self, cx: &App) -> bool {
        archived(&self.store.read(cx).chats.session).is_some()
    }

    fn restore(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let Some(session) = store.chats.session.session_id.clone() else {
            return;
        };
        let (api, chat) = (store.api(), self.chat.clone());
        self.bringing = Some(Bringing {
            chat: chat.clone(),
            failed: None,
        });
        cx.notify();
        cx.spawn(async move |this, cx| {
            let id = session.clone();
            let done = cx.background_spawn(async move { api.restore(&id) }).await;
            let _ = this.update(cx, |t, cx| {
                match done {
                    // It says Restoring until the session itself says that it is back.
                    Ok(()) => t.store.update(cx, |s, cx| {
                        if s.chat_id() == chat {
                            s.from_all = false;
                        }
                        cx.emit(Restored(session));
                    }),
                    Err(why) => {
                        t.bringing = Some(Bringing {
                            chat,
                            failed: Some(why),
                        });
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn bringing(&self) -> Option<&Bringing> {
        self.bringing.as_ref().filter(|b| b.chat == self.chat)
    }

    fn foot_text(&self, until: Option<i64>) -> String {
        match self.bringing() {
            None => stand(until, now_ms()),
            Some(Bringing { failed: None, .. }) => "Restoring the chat".to_owned(),
            Some(Bringing { failed: Some(why), .. }) => {
                format!(
                    "It was not restored: {}. The chat is still here to read.",
                    why.trim_end_matches('.')
                )
            }
        }
    }

    pub(super) fn archived_state(&self, cx: &App) -> Option<String> {
        let until = archived(&self.store.read(cx).chats.session)?;
        Some(self.foot_text(until))
    }

    pub(super) fn archived_foot(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let until = archived(&self.store.read(cx).chats.session)?;
        let failed = self.bringing().map(|b| b.failed.is_some());
        let label = if failed.is_some() { "Retry" } else { "Restore" };
        let button = (failed != Some(false)).then(|| {
            kit::primary("chat-restore", label, "", c)
                .font_weight(FontWeight::NORMAL)
                .debug_selector(|| "chat-restore".into())
                .on_click(cx.listener(|t, _, _, cx| t.restore(cx)))
        });
        let sign = match failed {
            Some(true) => Some(kit::icon("mark-failed", tokens::ICON_ROW, c.err)),
            Some(false) => Some(kit::icon("mark-working", tokens::ICON_ROW, c.modified)),
            None => None,
        };
        let line = div()
            .track_focus(&self.foot_keys)
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(tokens::H_HEADER)
            .pl(tokens::SPACE_12)
            .pr(tokens::SPACE_8)
            .py(tokens::SPACE_6)
            .rounded(tokens::R_CARD)
            .bg(c.background_quiet)
            .text_size(tokens::TEXT_SMALL)
            .text_color(if failed.is_some() { c.fg_muted } else { c.fg })
            .children(sign)
            .child(div().flex_1().min_w_0().child(self.foot_text(until)))
            .children(button);
        Some(
            div()
                .flex_none()
                .px(tokens::SPACE_16)
                .pt(tokens::SPACE_8)
                .pb(tokens::SPACE_16)
                .child(line),
        )
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use serde_json::Value;

    use super::*;
    use crate::time::parse;

    #[test]
    fn names_the_day_only_when_it_is_deleted_by_itself() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/found-line.json");
        let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in all["archived"].as_array().unwrap() {
            let until = c["until"].as_str().and_then(parse);
            let now = parse(c["now"].as_str().unwrap()).unwrap();
            assert_eq!(stand(until, now), c["mac"].as_str().unwrap(), "{}", c["name"]);
        }
        let session = |text: &str| serde_json::from_str::<SessionInfo>(text).unwrap();
        assert_eq!(archived(&session(r#"{"archived":null}"#)), None);
        assert_eq!(archived(&session(r#"{"archived":{}}"#)), Some(None));
        assert_eq!(archived(&session(r#"{"archived":{"until":5}}"#)), Some(Some(5)));
    }
}
