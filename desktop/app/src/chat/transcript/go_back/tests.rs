use core::prelude::v1::test;

use gpui_kit::TestAppContext;
use serde_json::json;

use super::*;
use crate::chat::composer::ask_tests::Page;
use crate::chat::work::tests::{Answers, answer, serve};

fn cases(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn it_goes_back_only_with_the_list_of_files() {
    for c in cases("go-back").as_array().unwrap() {
        let preview: Option<RewindPreview> = serde_json::from_value(c["preview"].clone()).unwrap();
        let (can, line) = can_go(preview.as_ref());
        assert_eq!(
            (json!(can), json!(line)),
            (c["canGoBack"].clone(), c["line"].clone()),
            "{}",
            c["name"]
        );
    }
}

#[test]
fn the_last_reply_to_a_message_goes_back_to_it() {
    for c in cases("rewind-replies").as_array().unwrap() {
        let events: Vec<ChatEvent> = serde_json::from_value(c["events"].clone()).unwrap();
        let replies = (0..events.len()).filter(|ix| matches!(events[*ix], ChatEvent::Assistant { .. }));
        let got: serde_json::Map<String, Value> = replies
            .filter_map(|ix| Some((events[ix].id()?.to_owned(), json!(answered(&events, ix)?.0))))
            .collect();
        assert_eq!(Value::Object(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn undo_says_what_changed_and_takes_the_message_out_of_the_box() {
    let cases = cases("went-back");
    for c in cases["lines"].as_array().unwrap() {
        assert_eq!(went_line(c["files"].as_u64().unwrap()), c["line"]);
    }
    for c in cases["undone"].as_array().unwrap() {
        let text = |key: &str| c[key].as_str().unwrap();
        assert_eq!(undone(text("box"), text("message")), text("expected"), "{}", c["name"]);
    }
}

fn state(page: &mut Page) -> Value {
    page.chat.read_with(page.cx, |t, cx| t.back_state(cx))
}

fn typed(page: &mut Page) -> String {
    page.chat.read_with(page.cx, |t, cx| t.composer.read(cx).text(cx))
}

// The answers come over a real socket.
fn until(page: &mut Page, is: impl Fn(&mut Page) -> bool) {
    for _ in 0..200 {
        page.cx.run_until_parked();
        if is(page) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    panic!("{}", state(page));
}

#[gpui_kit::test]
fn a_reply_goes_on_in_a_new_chat_with_the_cursor_in_its_box(cx: &mut TestAppContext) {
    let mut page = Page::at(&serve(Answers::default()), cx);
    let said = |id: &str, kind: &str, text: &str| json!({ "id": id, "kind": kind, "text": text, "at": 1 });
    let events = [said("u1", "user", "Prices"), said("a1", "assistant", "Done.")];
    let init = |id: &str, events: &[Value]| {
        let session = json!({ "id": id, "sessionId": format!("s-{id}"), "cwd": "/w" });
        json!({ "type": "init", "state": { "session": session, "events": events } })
    };
    page.say(&init("c1", &events));
    let menu: Vec<String> = page.chat.read_with(page.cx, |t, cx| {
        let store = t.store.read(cx);
        let menu = Transcript::reply_menu(&page.chat, store, 1, "a1", "Done.").unwrap();
        menu.iter().map(|e| e.label.to_string()).collect()
    });
    assert_eq!(menu, ["Copy", "Go on in a new chat", "Go back to before this"]);

    page.chat.update(page.cx, |t, cx| t.new_from("a1", cx));
    let here = json!({ "id": "n1", "kind": "system", "text": "New chat from here", "starts": true, "at": 2 });
    page.say(&init("c2", &[events[0].clone(), events[1].clone(), here]));
    page.cx.run_until_parked();
    page.cx.simulate_input("Cargo bikes");
    assert_eq!(typed(&mut page), "Cargo bikes");
}

#[gpui_kit::test]
fn the_message_comes_back_into_the_box_and_undo_takes_it_out(cx: &mut TestAppContext) {
    let answers = Answers::default();
    let mut page = Page::at(&serve(answers.clone()), cx);
    page.cx.update(|_, cx| crate::theme::dialog::init(cx));
    let said = |id: &str, kind: &str, text: &str| json!({ "id": id, "kind": kind, "text": text, "at": 1 });
    let events = [said("u1", "user", "A check is 40"), said("a1", "assistant", "Done.")];
    let session = json!({ "id": "c1", "sessionId": "s-c1", "cwd": "/w" });
    page.say(&json!({ "type": "init", "state": { "session": session, "events": events } }));
    let ask = |page: &mut Page| {
        page.chat
            .update(page.cx, |t, cx| t.ask_go_back("u1".into(), "A check is 40".into(), cx));
    };

    ask(&mut page);
    until(&mut page, |p| state(p)["asks"] == "no list");
    page.cx.simulate_keystrokes("escape");
    assert_eq!(state(&mut page)["asks"], Value::Null);

    answer(
        &answers,
        "/api/rewind/preview u1",
        &json!({ "files": ["prices.ts"], "insertions": 1, "deletions": 0 }),
    );
    ask(&mut page);
    until(&mut page, |p| state(p)["asks"] == "ready");
    page.follow("dialog-act");
    until(&mut page, |p| state(p)["asks"].is_null());
    assert_eq!(typed(&mut page), "A check is 40");

    let went = json!({ "id": "u1", "text": "A check is 40", "files": 1 });
    page.say(&json!({ "type": "session", "session": { "id": "c1", "wentBack": went } }));
    assert_eq!(state(&mut page)["went"], "1 file changed back");
    page.follow("back-undo");
    until(&mut page, |p| typed(p).is_empty());
    page.say(&json!({ "type": "session", "session": { "id": "c1", "wentBack": null } }));
    assert_eq!(state(&mut page)["went"], Value::Null);
}
