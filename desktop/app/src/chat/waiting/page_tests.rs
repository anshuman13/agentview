// The page of the waiting messages, against a server that takes every command and says nothing back by itself.
use std::io::{Read, Write};
use std::net::TcpListener;

use gpui_kit::TestAppContext;
use serde_json::{Value, json};

use crate::chat::composer::ask_tests::Page;
use crate::protocol::ClientMessage;

fn page(cx: &mut TestAppContext) -> Page<'_> {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let _ = stream.read(&mut [0; 4096]);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: 2\r\n\r\n{}");
        }
    });
    Page::at(&url, cx)
}

fn user(id: &str, text: &str, queued: bool) -> Value {
    json!({ "id": id, "kind": "user", "text": text, "at": 1, "queued": queued, "removable": true })
}

fn show(page: &mut Page, events: &[Value]) {
    let session = json!({ "id": "c1", "sessionId": "s-c1", "cwd": "/w", "running": true });
    let state = json!({ "session": session, "status": "", "events": events, "pending": [] });
    page.say(&json!({ "type": "init", "state": state }));
}

fn state(page: &mut Page) -> Value {
    let page_of = |t: &crate::chat::Transcript, cx: &gpui_kit::App| t.waiting_page.read(cx).bridge_state(cx);
    page.chat.read_with(page.cx, page_of)
}

fn last(page: &mut Page) -> Option<ClientMessage> {
    page.sent().pop()
}

fn write(page: &mut Page, text: &str) {
    page.cx.update(|window, cx| {
        let field = page.chat.read(cx).waiting_page.read(cx).field.clone();
        field.update(cx, |f, cx| f.set_value(text.to_owned(), window, cx));
    });
    page.cx.run_until_parked();
}

#[gpui_kit::test]
fn all_are_removed_with_one_click_and_brought_back_with_one(cx: &mut TestAppContext) {
    let mut page = page(cx);
    let all: Vec<Value> = (0..20).map(|i| user(&format!("m{i}"), "words", true)).collect();
    show(&mut page, &all);
    page.follow("waiting-next");
    assert_eq!(state(&mut page)["open"], true);
    page.follow("waiting-remove-all");
    let ids: Vec<String> = (0..20).map(|i| format!("m{i}")).collect();
    assert_eq!(last(&mut page), Some(ClientMessage::UnqueueAll { ids: ids.clone() }));
    // One was read before it could be taken.
    show(&mut page, &[user("m0", "words", false)]);
    assert_eq!(state(&mut page)["note"], "19 messages removed");
    page.follow("waiting-undo");
    assert_eq!(last(&mut page), Some(ClientMessage::Requeue { ids: ids[1..].to_vec() }));
    assert_eq!(state(&mut page)["note"], Value::Null);
}

#[gpui_kit::test]
fn a_changed_message_keeps_its_files(cx: &mut TestAppContext) {
    let mut page = page(cx);
    let sent = |text: &str| user("a", &format!("{text} [Image: /up/a.png]"), true);
    show(&mut page, &[sent("one")]);
    page.follow("waiting-next");
    page.follow("waiting-open-a");
    assert_eq!(state(&mut page)["changing"]["text"], "one");
    write(&mut page, "two");
    page.follow("waiting-save");
    let text = "two [Image: /up/a.png]".to_owned();
    assert_eq!(
        last(&mut page),
        Some(ClientMessage::ChangeQueued { id: "a".into(), text })
    );
    // It stays open until the server has the new words.
    assert_eq!(state(&mut page)["changing"]["text"], "two");
    show(&mut page, &[sent("two")]);
    assert_eq!(state(&mut page)["changing"], Value::Null);
}

#[gpui_kit::test]
fn a_long_title_leaves_the_page_its_name(cx: &mut TestAppContext) {
    let mut page = page(cx);
    show(&mut page, &[user("a", "one", true)]);
    page.follow("waiting-next");
    let mut name = |title: &str| {
        page.say(&json!({ "type": "live", "chats": [{ "id": "c1", "title": title, "running": true }] }));
        page.cx.debug_bounds("Waiting messages").unwrap().size.width
    };
    let short = name("Shop");
    assert_eq!(name(&"Photos on the repair page ".repeat(20)), short);
}

#[gpui_kit::test]
fn a_message_read_while_it_is_changed_says_so_and_keeps_the_new_words(cx: &mut TestAppContext) {
    let mut page = page(cx);
    show(&mut page, &[user("a", "one", true)]);
    page.follow("waiting-next");
    page.follow("waiting-open-a");
    write(&mut page, "two");
    show(&mut page, &[user("a", "one", false)]);
    let now = state(&mut page)["changing"].clone();
    assert_eq!((&now["read"], &now["text"]), (&json!(true), &json!("two")));
    page.follow("waiting-save");
    let sent = last(&mut page);
    assert!(
        matches!(&sent, Some(ClientMessage::Queue { text, .. }) if text == "two"),
        "{sent:?}"
    );
    assert_eq!(state(&mut page)["changing"], Value::Null);
}
