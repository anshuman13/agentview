// What waits for you on Home, in the window, and what the pages draw while nothing changes.
use std::time::Duration;

use gpui_kit::{Entity, TestAppContext, VisualTestContext, px, size};
use serde_json::{Value, json};

use super::open_file_tests::{go, say, state, window};
use super::{Shell, wake};
use crate::sidebar::{PAGES, Page};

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

// The chats that wait on Home, by session.
fn calls(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> String {
    let needs = state(shell, cx)["needs"].clone();
    let rows = needs["calls"].as_array().unwrap().iter();
    rows.map(|r| r[0].as_str().unwrap()).collect::<Vec<_>>().join(" ")
}

#[gpui_kit::test]
fn home_knows_the_chats_that_wait(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    saved(&shell, json!([]), cx);
    let chat = |n: u32, key: &str, more: Value| json!({ "id": format!("c{n}"), "sessionId": format!("s{n}"), "title": format!("Chat {n}"), "lastActive": n, key: more });
    // One that runs, finished or failed does not wait.
    let mut chats = vec![
        chat(1, "running", json!(true)),
        chat(2, "unseen", json!(true)),
        chat(3, "failed", json!(true)),
    ];
    live(&shell, &json!(chats), cx);
    go(&shell, Page::Home, cx);
    assert_eq!(calls(&shell, cx), "");
    chats[0] = chat(1, "pending", json!(1));
    live(&shell, &json!(chats), cx);
    assert_eq!(calls(&shell, cx), "s1");
    go(&shell, Page::Tasks, cx);
    assert_eq!(calls(&shell, cx), "");
    go(&shell, Page::Home, cx);
    assert_eq!(calls(&shell, cx), "s1");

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
}

#[gpui_kit::test]
fn a_streamed_reply_draws_no_page_without_the_chat(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.simulate_resize(size(px(800.), px(600.)));
    saved(&shell, json!([]), cx);
    let reply = json!({ "kind": "assistant", "id": "a1", "text": "", "streaming": true, "at": 1 });
    let session = json!({ "id": "c1", "cwd": "/tmp/repo", "running": true });
    let init = json!({ "type": "init", "state": { "session": session, "events": [reply], "earlier": 0 } });
    say(&shell, &init, cx);
    // The test's window starts behind another, where content draws once a second.
    cx.update(|_, cx| {
        wake::init(cx);
        wake::stand(true, true, cx);
    });
    let mut held = 0;
    let mut drawn = |page: Page| {
        go(&shell, page, cx);
        let mut frames = || {
            for i in 0..600 {
                if i % 5 == 0 {
                    let more = json!({ "type": "append", "id": "a1", "offset": held, "text": "more " });
                    say(&shell, &more, cx);
                    held += 5;
                }
                cx.executor().advance_clock(Duration::from_millis(10));
                cx.run_until_parked();
                cx.update(|window, cx| window.simulate_next_frame(cx));
            }
            shell.read_with(cx, |s, _| s.frames.take())["frames"].as_u64().unwrap()
        };
        frames();
        frames()
    };
    assert!(drawn(Page::Chat) > 50);
    // The status bar's clock ticks once a second while the chat runs. In a window this narrow the chat has no room beside a
    // page with a list.
    let pages = PAGES.into_iter().map(|p| p.0);
    let pages = pages.filter(|p| p.is_hub() || matches!(p, Page::Memory | Page::GitHub));
    let over: Vec<_> = pages.map(|p| (p, drawn(p))).filter(|(_, n)| *n > 7).collect();
    assert_eq!(over, []);
}

#[gpui_kit::test]
fn a_note_with_undo_goes_by_itself_and_a_failure_stays(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let sidebar = shell.read_with(cx, |s, _| s.sidebar.clone());
    let mut after = |text: &str, deleted: Option<String>, secs: u64| {
        sidebar.update(cx, |b, cx| b.say(text.into(), deleted, cx));
        // Its timer starts first.
        cx.run_until_parked();
        cx.executor().advance_clock(Duration::from_secs(secs));
        cx.run_until_parked();
        state(&shell, cx)["sessions"]["note"].clone()
    };
    let gone = || Some("c1".to_owned());
    assert_eq!(after("Chat moved to the Bin", gone(), 7), "Chat moved to the Bin");
    // The next one has its whole time.
    assert_eq!(after("Chat moved to the Bin", gone(), 7), "Chat moved to the Bin");
    assert!(after("Chat moved to the Bin", gone(), 9).is_null());
    assert_eq!(after("Not deleted: no answer", None, 60), "Not deleted: no answer");
}
