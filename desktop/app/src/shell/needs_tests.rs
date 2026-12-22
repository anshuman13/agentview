// The lists of what needs you and what runs, in the window: where they show, their order and what a click opens.
use std::time::Duration;

use gpui_kit::{Entity, Modifiers, TestAppContext, VisualTestContext};
use serde_json::{Value, json};

use super::Shell;
use super::open_file_tests::{go, say, state, window};
use crate::sidebar::Page;

pub fn tell(shell: &Entity<Shell>, msg: &Value, cx: &mut VisualTestContext) {
    say(shell, msg, cx);
    // The store tells what follows an answer a moment later.
    cx.executor().advance_clock(Duration::from_secs(1));
    cx.run_until_parked();
}

pub fn live(shell: &Entity<Shell>, chats: &Value, cx: &mut VisualTestContext) {
    tell(shell, &json!({ "type": "live", "chats": chats }), cx);
}

pub fn saved(shell: &Entity<Shell>, chats: Value, cx: &mut VisualTestContext) {
    let sidebar = shell.read_with(cx, |s, _| s.sidebar.clone());
    sidebar.update(cx, |b, cx| b.answer(serde_json::from_value(chats).unwrap(), cx));
    cx.run_until_parked();
}

// The rows of a list, by session, and how many more there are.
fn list(name: &str, more: &str, shell: &Entity<Shell>, cx: &mut VisualTestContext) -> (Vec<String>, u64) {
    let needs = state(shell, cx)["needs"].clone();
    let rows = needs[name].as_array().unwrap();
    let ids = rows.iter().map(|r| r[0].as_str().unwrap().to_owned());
    (ids.collect(), needs[more].as_u64().unwrap())
}

fn calls(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> (String, u64) {
    let (rows, more) = list("calls", "more", shell, cx);
    (rows.join(" "), more)
}

#[gpui_kit::test]
fn the_list_goes_when_you_send(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let done = json!([{ "id": "c2", "sessionId": "s2", "unseen": true }]);
    live(&shell, &done, cx);
    // The saved chats are not read yet, and would change the order.
    assert_eq!(calls(&shell, cx), (String::new(), 0));
    let closed = json!([{ "sessionId": "s3", "title": "Closed", "failed": true, "unseen": true, "lastModified": 5.0 }]);
    saved(&shell, closed, cx);
    assert_eq!(calls(&shell, cx), ("s3 s2".into(), 0));
    assert!(cx.debug_bounds("needs-row-s3").is_some());

    let store = shell.read_with(cx, |s, _| s.store.clone());
    let sent = json!({ "type": "event", "event": { "kind": "user", "id": "u1", "text": "Hello", "at": 1 } });
    tell(&shell, &sent, cx);
    assert_eq!(store.read_with(cx, |s, _| s.chats.events.len()), 1);
    assert_eq!(calls(&shell, cx), (String::new(), 0));
    assert!(cx.debug_bounds("needs-row-s3").is_none());
}

#[gpui_kit::test]
fn home_lists_what_needs_you_and_what_runs(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    saved(&shell, json!([]), cx);
    let chat = |n: u32, more: Value| {
        let mut c = json!({ "id": format!("c{n}"), "sessionId": format!("s{n}"), "title": format!("Chat {n}"), "lastActive": n });
        c.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        c
    };
    let runs = || json!({ "running": true });
    let mut chats: Vec<Value> = (2..6).map(|n| chat(n, runs())).collect();
    live(&shell, &json!(chats), cx);
    // An empty chat does not list what runs.
    assert_eq!(list("running", "moreRunning", &shell, cx).0.len(), 0);
    go(&shell, Page::Home, cx);
    let running = |cx: &mut VisualTestContext| {
        let (rows, more) = list("running", "moreRunning", &shell, cx);
        (rows.join(" "), more)
    };
    assert_eq!(running(cx), ("s2 s3 s4".into(), 1));
    assert_eq!(calls(&shell, cx), (String::new(), 0));

    // One finishes, then one asks: a new row goes last until the page opens again.
    chats[0] = chat(2, json!({ "unseen": true }));
    live(&shell, &json!(chats), cx);
    chats[1] = chat(3, json!({ "pending": 1 }));
    live(&shell, &json!(chats), cx);
    assert_eq!(calls(&shell, cx), ("s2 s3".into(), 0));
    assert_eq!(running(cx), ("s4 s5".into(), 0));
    go(&shell, Page::Tasks, cx);
    assert_eq!(calls(&shell, cx), (String::new(), 0));
    go(&shell, Page::Home, cx);
    assert_eq!(calls(&shell, cx), ("s3 s2".into(), 0));

    // At rest the page draws nothing.
    let mut frames = || {
        for _ in 0..3000 {
            cx.executor().advance_clock(Duration::from_millis(10));
            cx.run_until_parked();
            cx.update(|window, cx| window.simulate_next_frame(cx));
        }
        shell.read_with(cx, |s, _| s.frames.take())["frames"].as_u64()
    };
    assert!(frames() > Some(0));
    assert_eq!(frames(), Some(0));

    let at = cx.debug_bounds("needs-row-s2").expect("a row").center();
    cx.simulate_click(at, Modifiers::default());
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["page"], "chat");
}
