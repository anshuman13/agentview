// The line under a chat's newest turn that says what the chat taught Memory: its buttons change the synced claim, and it
// goes when the next turn starts.
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Duration;

use gpui_kit::{Entity, Modifiers, TestAppContext, VisualTestContext};
use serde_json::{Value, json};

use super::open_file_tests::{say, state, window};
use super::{Shell, Transcript};
use crate::held::Unsaved;
use crate::hub::memory::Approve;
use crate::hub::undo::{Change, obj};
use crate::hub::wiki::rules::new_fact;
use crate::net::Api;
// How long a new card rests in Tilework.
const REST: std::time::Duration = std::time::Duration::from_millis(500);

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
    // It stands under the turn, and in a short chat that is far above the message box.
    let tall = cx.update(|window, _| window.viewport_size().height);
    let at = cx.debug_bounds("learned-approve").expect("a card").top();
    assert!(at < tall / 2., "{at} of {tall}");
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

// A hub that takes everything and has nothing new.
fn answering() -> Api {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let api = Api::new(&format!("http://{}", listener.local_addr().unwrap()));
    std::thread::spawn(move || {
        for s in listener.incoming() {
            let mut s = s.unwrap();
            let _ = s.read(&mut [0; 4096]);
            let body = r#"{"version":1,"changes":[]}"#;
            let len = body.len();
            let _ = write!(
                s,
                "HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: {len}\r\n\r\n{body}"
            );
            // A close with part of the request unread resets the connection, and the reply is lost.
            let _ = s.shutdown(std::net::Shutdown::Write);
            let _ = std::io::copy(&mut s, &mut std::io::sink());
        }
    });
    api
}

// The list shows only the new words, so A opens the page with the old ones.
#[gpui_kit::test]
fn the_list_does_not_approve_a_replacement(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    let mut new = new_fact("tax".into(), "Show prices with tax", None, "work", 900);
    new.extend(obj(json!({ "state": "proposed", "replaces": "old" })));
    let facts = [
        Change::added(
            "facts",
            new_fact("old".into(), "Show prices without tax", None, "work", 500),
            json!({ "state": "live" }),
        ),
        Change::added("facts", new, json!({})),
        Change::added(
            "facts",
            new_fact("short".into(), "Write short texts", None, "work", 800),
            json!({ "state": "proposed" }),
        ),
    ];
    hub.update(cx, |h, cx| h.apply(&facts, cx));
    shell.update_in(cx, |s, window, cx| s.open_memory("work:old", window, cx));
    cx.run_until_parked();
    let memories = shell.read_with(cx, |s, _| s.memory.clone());
    let approve = |k: &str, cx: &mut VisualTestContext| {
        memories.update_in(cx, |m, window, cx| m.list_waiting(k, window, cx));
        cx.executor().advance_clock(REST);
        cx.run_until_parked();
        cx.dispatch_action(Approve);
        cx.run_until_parked();
        state(&shell, cx)["memory"].clone()
    };
    let at = approve("work:tax", cx);
    assert_eq!((&at["place"], &at["one"]["state"]), (&json!("one"), &json!("proposed")));
    assert_eq!(at["yours"], json!(["Show prices without tax"]));
    let at = approve("work:short", cx);
    assert_eq!((&at["place"], &at["note"]), (&json!("all"), &json!("Saved")));
}

// From an answer to the memory behind it, other words for that, and back.
#[gpui_kit::test]
fn a_memory_is_corrected_from_an_answer(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    let fact = |id: &str, text: &str| {
        let row = new_fact(id.into(), text, None, "work", 500);
        Change::added("facts", row, json!({ "state": "live" }))
    };
    let (old, new) = ("Show prices without tax", "Show prices with tax");
    let facts = [fact("short", "Write short texts"), fact("tax", old)];
    hub.update(cx, |h, cx| h.apply(&facts, cx));
    let msg = json!({ "type": "init", "state": {
        "session": { "id": "c1", "sessionId": "s1", "cwd": "/tmp/repo", "running": false,
            "told": [{ "at": 900, "ids": ["short", "tax"] }] },
        "events": [
            { "kind": "assistant", "id": "a0", "text": "Hello", "at": 800 },
            { "kind": "user", "id": "u1", "text": "Add the price", "at": 1000 },
            { "kind": "assistant", "id": "a1", "text": "It shows 400 kr without tax.", "at": 1100 },
        ], "earlier": 0,
    } });
    say(&shell, &msg, cx);
    cx.executor().advance_clock(Duration::from_secs(1));
    cx.run_until_parked();
    let (chat, store) = shell.read_with(cx, |s, _| (s.transcript.clone(), s.store.clone()));
    let knew = |at: i64, cx: &mut VisualTestContext| store.read_with(cx, |s, _| Transcript::knew(&s.chats.session, at));
    assert_eq!((knew(800, cx), knew(1100, cx)), (false, true));

    chat.update_in(cx, |t, window, cx| t.show_used("a1", window, cx));
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["used"], json!([old, "Write short texts"]));
    press("used-0", cx);
    let at = state(&shell, cx);
    assert_eq!((&at["used"], &at["page"]), (&Value::Null, &json!("memory")));
    let one = &at["memory"]["one"];
    assert_eq!(
        (&one["text"], &one["told"]),
        (&json!(old), &json!("Every new work chat"))
    );

    // No hub answers here, and then a memory cannot be changed.
    let press_on = |button: &'static str, cx: &mut VisualTestContext| {
        hub.update(cx, |h, cx| {
            h.unsynced = None;
            cx.notify();
        });
        press(button, cx);
    };
    press("memory-edit", cx);
    cx.simulate_keystrokes("cmd-a");
    cx.simulate_input(new);
    // The last sync got through, but now the hub is away: nothing is saved, and the words are kept on this Mac.
    press_on("memory-save", cx);
    let memory = |cx: &mut VisualTestContext| state(&shell, cx)["memory"].clone();
    let at = memory(cx);
    assert_eq!(
        (&at["place"], &at["words"], &at["note"]),
        (&json!("edit"), &json!(new), &Value::Null)
    );
    assert!(
        at["failed"]
            .as_str()
            .is_some_and(|f| f.ends_with("Your words stay here."))
    );
    assert!(cx.update(|_, cx| Unsaved::has("memory:words:work:tax", cx)));
    hub.update(cx, |h, _| h.use_api(answering()));
    press("memory-retry-save", cx);
    let at = memory(cx);
    assert_eq!(at["place"], "all");
    assert_eq!(at["note"], "Saved. New chats know it from now on.");
    assert_eq!(at["yours"], json!([new, "Write short texts"]));
    let memories = shell.read_with(cx, |s, _| s.memory.clone());
    memories.update(cx, |m, cx| m.undo_last(cx));
    cx.run_until_parked();
    assert_eq!(
        memory(cx)["yours"].as_array().map(|all| all.contains(&json!(old))),
        Some(true)
    );

    // Retire and Restore go the same way.
    press("memory-row-work:tax", cx);
    press_on("memory-retire", cx);
    let at = memory(cx);
    assert_eq!(
        (&at["yours"], &at["retired"]),
        (&json!(["Write short texts"]), &json!([old]))
    );
    assert_eq!(at["note"], "Retired. New chats are not told it.");
    memories.update_in(cx, |m, window, cx| m.open("work:tax", window, cx));
    cx.run_until_parked();
    press_on("memory-restore", cx);
    let at = memory(cx);
    assert_eq!((&at["note"], &at["retired"]), (&json!("Restored"), &json!([])));
    assert_eq!(at["yours"], json!([old, "Write short texts"]));
    memories.update(cx, |m, cx| m.undo_last(cx));
    cx.run_until_parked();
    assert_eq!(memory(cx)["retired"], json!([old]));
}
