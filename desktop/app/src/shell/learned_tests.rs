// The line under a chat's newest turn that says what the chat taught Memory: its buttons change the synced claim, and it
// goes when the next turn starts.
use std::time::Duration;

use gpui_kit::{Entity, Modifiers, TestAppContext, VisualTestContext};
use serde_json::{Value, json};

use super::Shell;
use super::open_file_tests::{say, state, window};
use crate::hub::undo::{Change, obj};
use crate::hub::wiki::rules::new_fact;
use crate::theme::rest::REST;

fn chat(events: &Value, running: bool, shell: &Entity<Shell>, cx: &mut VisualTestContext) {
    let msg = json!({ "type": "init", "state": {
        "session": { "id": "c1", "sessionId": "s1", "cwd": "/tmp/repo", "running": running },
        "events": events, "earlier": 0,
    } });
    say(shell, &msg, cx);
    // The store tells what follows an answer a moment later.
    cx.executor().advance_clock(Duration::from_secs(1));
    cx.run_until_parked();
}

fn press(button: &'static str, cx: &mut VisualTestContext) {
    // Lines that came up just now take no press.
    cx.executor().advance_clock(REST);
    cx.run_until_parked();
    let at = cx.debug_bounds(button).expect("a button").center();
    cx.simulate_click(at, Modifiers::default());
    cx.run_until_parked();
}

#[gpui_kit::test]
fn a_chat_says_what_it_learned(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let sent = json!({ "kind": "user", "id": "u1", "text": "Always use pnpm", "at": 1000 });
    chat(&json!([sent]), false, &shell, cx);
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    let fact = |id: &str, state: &str, text: &str, at: i64| {
        let mut row = new_fact(id.into(), text, None, "work", at);
        row.extend(obj(json!({ "state": state, "added_by": "claude:s1" })));
        Change::added("facts", row, json!({}))
    };
    let replaces = |mut c: Change, id: &str| {
        c.row.insert("replaces".into(), json!(id));
        c
    };
    let facts = [
        fact("said:a", "live", "Use pnpm", 2000),
        replaces(fact("learn:b", "proposed", "Never use npm", 3000), "said:a"),
    ];
    hub.update(cx, |h, cx| h.apply(&facts, cx));
    cx.run_until_parked();
    let card = |cx: &mut VisualTestContext| {
        let s = &state(&shell, cx)["learned"];
        json!([s["head"], s["text"], s["old"], s["more"]])
    };
    let asks = json!([
        "May every new chat remember this?",
        "Never use npm",
        "Use pnpm",
        Value::Null
    ]);
    // One at a time: the one that asks first, with what it takes the place of.
    assert_eq!(card(cx), asks);
    press("learned-approve", cx);
    let kept = json!([
        "Remembered. It replaces an older one.",
        "Never use npm",
        Value::Null,
        Value::Null
    ]);
    assert_eq!(card(cx), kept);
    press("learned-undo", cx);
    assert_eq!(card(cx), asks);
    let other = fact("learn:c", "proposed", "Keep it short", 500);
    hub.update(cx, |h, cx| h.apply(&[other], cx));
    cx.run_until_parked();
    press("learned-reject", cx);
    let more = "One more waits in Memory";
    assert_eq!(card(cx), json!(["Not remembered.", Value::Null, Value::Null, more]));
    press("learned-more", cx);
    assert_eq!(state(&shell, cx)["page"], "memory");
    assert_eq!(state(&shell, cx)["memory"]["asks"], "suggested:work:learn:c");

    let next = json!({ "kind": "user", "id": "u2", "text": "And now", "at": 4000 });
    chat(&json!([sent, next]), true, &shell, cx);
    assert_eq!(state(&shell, cx)["learned"]["shown"], false);
}
