// The lists of what needs you and what runs, in the window: where they show, their order and what a click opens.
use std::time::Duration;

use gpui_kit::{Entity, Modifiers, TestAppContext, VisualTestContext, px, size};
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

fn finished(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> (String, u64) {
    let (rows, more) = list("finished", "moreFinished", shell, cx);
    (rows.join(" "), more)
}

#[gpui_kit::test]
fn finished_chats_stand_apart_from_those_that_wait_or_failed(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    saved(&shell, json!([]), cx);
    go(&shell, Page::Home, cx);
    let chat = |n: u32, key: &str, more: Value| json!({ "id": format!("c{n}"), "sessionId": format!("s{n}"), "lastActive": n, "unseen": true, key: more });
    let mut chats: Vec<Value> = (1..6).map(|n| chat(n, "last", json!("Done"))).collect();
    live(&shell, &json!(chats), cx);
    assert_eq!(finished(&shell, cx), ("s5 s4 s3".into(), 2));
    chats.extend([
        chat(6, "failed", json!(true)),
        chat(7, "pending", json!(1)),
        chat(8, "pending", json!(1)),
    ]);
    live(&shell, &json!(chats), cx);
    assert_eq!(calls(&shell, cx), ("s7 s8 s6".into(), 0));
    assert_eq!(finished(&shell, cx), ("s5 s4 s3".into(), 2));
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
    assert_eq!(calls(&shell, cx), ("s3".into(), 0));
    assert_eq!(finished(&shell, cx), ("s2".into(), 0));
    assert_eq!(running(cx), ("s4 s5".into(), 0));
    go(&shell, Page::Tasks, cx);
    assert_eq!(calls(&shell, cx), (String::new(), 0));
    go(&shell, Page::Home, cx);
    assert_eq!(calls(&shell, cx), ("s3".into(), 0));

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
