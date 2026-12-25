// The page of a new chat, from its first words to the chat they start.
use gpui_kit::{Entity, TestAppContext, VisualTestContext};
use serde_json::{Value, json};

use super::open_file_tests::{say, state, window};
use super::{Shell, bindings};
use crate::chat::OpenMore;
use crate::store::How;

fn page(cx: &mut TestAppContext) -> (Entity<Shell>, &mut VisualTestContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    cx.update(|_, cx| crate::theme::dialog::init(cx));
    cx.simulate_keystrokes("cmd-n");
    cx.run_until_parked();
    (shell, cx)
}

fn until(shell: &Entity<Shell>, cx: &mut VisualTestContext, ready: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..200 {
        cx.run_until_parked();
        let s = state(shell, cx);
        if ready(&s["newChat"]) {
            return s;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("not reached: {}", state(shell, cx)["newChat"]);
}

#[gpui_kit::test]
fn a_failed_start_keeps_the_words_and_the_choices(cx: &mut TestAppContext) {
    let (shell, cx) = page(cx);
    let store = shell.read_with(cx, |s, _| s.store.clone());
    let picked = How {
        place: Some("project".into()),
        start: Some("plan".into()),
        mode: Some("default".into()),
        ..How::default()
    };
    store.update(cx, |s, cx| s.choose(picked, cx));
    cx.simulate_input("Fix the late fees");
    cx.simulate_keystrokes("enter");
    let s = until(&shell, cx, |new| new["failed"].is_string());
    let new = &s["newChat"];
    assert_eq!(new["failed"], "Mekk can’t be reached");
    assert_eq!(s["composer"], "Fix the late fees");
    assert_eq!(
        (&new["project"], &new["how"]),
        (
            &json!("/tmp/repo"),
            &json!({ "place": "project", "start": "plan", "mode": "default" })
        )
    );
}

#[gpui_kit::test]
fn the_started_chat_takes_the_page_and_what_was_typed_since(cx: &mut TestAppContext) {
    let (shell, cx) = page(cx);
    let store = shell.read_with(cx, |s, _| s.store.clone());
    store.update(cx, |s, _| s.fresh_mut().expect("page").starts("Fix the late fees"));
    cx.simulate_input("And test it");
    let init = |id: &str| {
        json!({ "type": "init", "state": {
            "session": { "id": id, "cwd": "/tmp/repo" }, "events": [], "earlier": 0,
        } })
    };
    // The chat behind the page says itself again.
    say(&shell, &init("c1"), cx);
    assert!(state(&shell, cx)["newChat"].is_object());
    say(&shell, &init("c2"), cx);
    let s = state(&shell, cx);
    assert_eq!((&s["newChat"], &s["composer"]), (&Value::Null, &json!("And test it")));
}

#[gpui_kit::test]
fn closing_more_gives_the_words_the_keys_back(cx: &mut TestAppContext) {
    let (shell, cx) = page(cx);
    let composer = shell.read_with(cx, |s, cx| s.transcript.read(cx).composer.clone());
    composer.update(cx, |_, cx| cx.emit(OpenMore));
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["newChat"]["more"], true);
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    cx.simulate_input("Hello");
    let s = state(&shell, cx);
    assert_eq!(
        (&s["newChat"]["more"], &s["composer"]),
        (&json!(false), &json!("Hello"))
    );
}

#[gpui_kit::test]
fn an_open_chat_has_more_until_another_one_shows(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let composer = shell.read_with(cx, |s, cx| s.transcript.read(cx).composer.clone());
    composer.update(cx, |_, cx| cx.emit(OpenMore));
    cx.run_until_parked();
    say(
        &shell,
        &json!({ "type": "session", "session": { "permissionMode": "auto", "review": true } }),
        cx,
    );
    let s = state(&shell, cx);
    assert_eq!(
        (&s["more"], &s["box"]["mode"]),
        (&json!(true), &json!("I check after each answer"))
    );
    let other = json!({ "session": { "id": "c9", "cwd": "/tmp/repo" }, "events": [], "earlier": 0 });
    say(&shell, &json!({ "type": "init", "state": other }), cx);
    // What follows shortly on another message is said a moment later.
    cx.executor().advance_clock(std::time::Duration::from_secs(1));
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["more"], false);
}

#[gpui_kit::test]
fn back_leaves_the_page_for_the_chat_before(cx: &mut TestAppContext) {
    let (shell, cx) = page(cx);
    // Back opens only a chat that is still among the open ones.
    say(
        &shell,
        &json!({ "type": "live", "chats": [{ "id": "c1", "cwd": "/tmp/repo", "title": "Late fees" }] }),
        cx,
    );
    assert!(state(&shell, cx)["newChat"].is_object());
    cx.simulate_keystrokes("cmd-[");
    cx.run_until_parked();
    let s = state(&shell, cx);
    assert_eq!((&s["newChat"], &s["chat"]), (&Value::Null, &json!("c1")));
}
