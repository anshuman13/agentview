// The line above the box of a chat at rest that is almost full, with Shorten. Before that nothing says how full it is.
// The phone has the same rule in FullLine.kt (`shared/fixtures/almost-full.json`).
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use super::composer::message;
use crate::protocol::{ChatEvent, SessionInfo};
use crate::store::Store;
use crate::theme::{Colors, kit, tokens};

// Shared `COMPACT_AT`, for an agent that does not report its window.
const COMPACT_AT: f64 = 200_000.;
const ALMOST: f64 = 80.;

// The share is of the size at which Mekk shortens the chat by itself (shared `compactAt`).
pub fn almost_full(s: &SessionInfo) -> bool {
    let number = |key: &str| s.rest.get(key).and_then(Value::as_f64).filter(|n| *n > 0.);
    let Some(used) = number("context") else { return false };
    let full = number("contextWindow").map_or(COMPACT_AT, |w| (w * 0.8).round());
    let rests = [s.running, s.compacting, s.read_only]
        .iter()
        .all(|on| *on != Some(true));
    rests && (used / full * 100.).round() >= ALMOST
}

pub fn line(store: &Entity<Store>, c: &Colors, cx: &App) -> Option<Div> {
    let chats = &store.read(cx).chats;
    // A message on its way, such as the click on Shorten, starts a turn.
    let sending = chats.events.last().is_some_and(ChatEvent::sending);
    if sending || !chats.asks.is_empty() || !almost_full(&chats.session) {
        return None;
    }
    let store = store.clone();
    let shorten = kit::button("full-shorten", "Shorten", c)
        .debug_selector(|| "full-shorten".into())
        .on_click(move |_, _, cx| {
            let id = uuid::Uuid::new_v4().to_string();
            let text = "/compact";
            if let Some(msg) = message(text, false, false, id.clone()) {
                store.update(cx, |s, cx| s.say(&id, text, msg, cx)).detach();
            }
        });
    let said = "This chat is almost full. Make it shorter, or go on in a new one.";
    let line = div()
        .debug_selector(|| "full-line".into())
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .bg(c.background_quiet)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg)
        .child(div().flex_1().min_w_0().child(said))
        .child(shorten);
    Some(div().flex_none().px(tokens::SPACE_16).pb(tokens::SPACE_8).child(line))
}

#[cfg(test)]
mod tests {
    use core::prelude::v1::test;

    use gpui_kit::TestAppContext;
    use serde_json::json;

    use super::*;
    use crate::chat::composer::ask_tests::Page;
    use crate::protocol::ClientMessage;

    #[test]
    fn the_line_follows_the_shared_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/almost-full.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases {
            let session: SessionInfo = serde_json::from_value(case["session"].clone()).unwrap();
            assert_eq!(case["shown"], almost_full(&session), "{}", case["name"]);
        }
    }

    #[gpui_kit::test]
    fn shorten_is_offered_from_80_percent_on(cx: &mut TestAppContext) {
        let mut page = Page::at("http://127.0.0.1:9", cx);
        page.show("c1", &json!([]));
        let mut shows = |context: u64| {
            page.say(&json!({ "type": "session", "session": {
                "id": "c1", "context": context, "contextWindow": 200_000,
            } }));
            page.cx.debug_bounds("full-line").is_some()
        };
        assert!(!shows(126_400));
        assert!(shows(128_000));
        page.follow("full-shorten");
        let sent = page.sent().pop();
        assert!(
            matches!(&sent, Some(ClientMessage::Prompt { text, .. }) if text == "/compact"),
            "{sent:?}"
        );
    }
}
