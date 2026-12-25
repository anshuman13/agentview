// Finding in a chat of 2,000 messages, of which the app holds the last 100, against a server that has them all.
use gpui_kit::TestAppContext;
use serde_json::{Value, json};

use super::stepped;
use crate::chat::composer::ask_tests::Page;
use crate::chat::work::tests::{Answers, answer, serve};

const DAY: i64 = 86_400_000;

fn said(i: usize) -> Value {
    let text = if i.is_multiple_of(1000) {
        format!("The battery check {i}")
    } else {
        format!("Message {i}")
    };
    let kind = if i.is_multiple_of(2) { "user" } else { "assistant" };
    json!({ "kind": kind, "id": format!("m{i}"), "text": text, "at": 1_760_000_000_000 + i as i64 * DAY / 10 })
}

fn part(from: usize, to: usize) -> Value {
    json!({ "events": (from..to).map(said).collect::<Vec<_>>(), "earlier": from, "later": 2000 - to })
}

fn state(page: &mut Page) -> Value {
    page.chat
        .read_with(page.cx, |t, cx| t.find_state(cx).unwrap_or_default())
}

// The ids of the first and last row, and how many there are.
fn rows(page: &mut Page) -> (String, String, usize) {
    page.chat.read_with(page.cx, |t, _| {
        let key = |r: Option<&crate::chat::Row>| r.map(|r| r.key.clone()).unwrap_or_default();
        (key(t.rows.first()), key(t.rows.last()), t.rows.len())
    })
}

fn until(page: &mut Page, what: &str, is: impl Fn(&mut Page) -> bool) {
    for _ in 0..200 {
        page.cx.run_until_parked();
        page.cx.executor().advance_clock(std::time::Duration::from_millis(100));
        page.cx.update(|window, cx| window.simulate_next_frame(cx));
        if is(page) {
            page.cx.run_until_parked();
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    panic!("{what}: {} {:?}", state(page), rows(page));
}

#[gpui_kit::test]
fn a_word_of_the_first_message_opens_that_part_alone(cx: &mut TestAppContext) {
    let answers = Answers::default();
    let hit =
        |i: usize| json!({ "id": format!("m{i}"), "who": "user", "text": format!("The battery check {i}"), "at": 1 });
    answer(&answers, "/api/chat/find battery", &json!([hit(0), hit(1000)]));
    answer(&answers, "/api/chat/find tyre", &json!([]));
    answer(
        &answers,
        "/api/chat/days ",
        &json!([{ "id": "m1000", "at": 2 }, { "id": "m0", "at": 1 }]),
    );
    answer(&answers, "/api/chat/events m0", &part(0, 150));
    answer(&answers, "/api/chat/events m1000", &part(925, 1075));
    answer(&answers, "/api/chat/events m149", &part(150, 300));
    let mut page = Page::at(&serve(answers), cx);
    page.cx.update(|_, cx| crate::chat::init(cx));
    let session = json!({ "id": "c1", "sessionId": "s-c1", "cwd": "/w" });
    let events: Vec<Value> = (1900..2000).map(said).collect();
    let init = json!({ "type": "init", "state": { "session": session, "events": events, "earlier": 1900 } });
    page.say(&init);

    page.chat.update_in(page.cx, |t, window, cx| t.open_find(window, cx));
    page.cx.simulate_input("tyre");
    until(&mut page, "nothing", |p| state(p)["read"] == true);
    assert_eq!(state(&mut page)["hits"], json!([]));
    page.follow("find-clear");
    page.cx.simulate_input("battery");
    until(&mut page, "two hits", |p| {
        state(p)["hits"].as_array().is_some_and(|h| h.len() == 2)
    });
    page.follow("find-m0");
    until(&mut page, "the first part", |p| rows(p).0 == "m0");
    assert_eq!(state(&mut page)["hit"], "m0");
    assert_eq!(state(&mut page)["page"], false);
    assert_eq!(rows(&mut page).2, 150, "nothing between it and the newest is loaded");
    let top = |p: &mut Page| p.chat.read_with(p.cx, |t, cx| t.top(cx)).map(|(key, _)| key);
    until(&mut page, "at the top", |p| top(p).as_deref() == Some("m0"));
    let bounds = |p: &mut Page, id: &'static str| p.cx.debug_bounds(id).expect(id);
    let (bar, list) = (bounds(&mut page, "find-bar"), bounds(&mut page, "chat-list"));
    assert!(bar.bottom() <= list.top(), "the bar {bar:?} covers the hit in {list:?}");

    // The next hit is in a part of its own, and after the last one comes the first.
    page.cx.simulate_keystrokes("enter");
    until(&mut page, "the second part", |p| rows(p).0 == "m925");
    assert_eq!(state(&mut page)["hit"], "m1000");
    until(&mut page, "at the second hit", |p| top(p).as_deref() == Some("m1000"));
    page.cx.simulate_keystrokes("enter");
    until(&mut page, "the first part again", |p| rows(p).0 == "m0");

    // What the chat says meanwhile waits at its end. Read on to the end of the part, and the next one loads.
    page.say(&json!({ "type": "event", "event": said(2000) }));
    assert_eq!(rows(&mut page).1, "m149");
    page.chat.update(page.cx, |t, cx| {
        let last = t.rows.len() - 1;
        t.scroller.update(cx, |s, cx| s.scroll_to_item(last, cx));
    });
    until(&mut page, "the part after it", |p| rows(p).1 == "m299");
    assert_ne!(top(&mut page).as_deref(), Some("m299"), "the list stays where you read");

    page.cx.simulate_keystrokes("escape");
    assert_eq!(state(&mut page), Value::Null);
    page.chat.update(page.cx, |t, cx| t.to_latest(cx));
    until(&mut page, "the newest messages", |p| rows(p).1 == "m2000");
    assert_eq!(rows(&mut page).2, 101);
    assert_eq!(top(&mut page), None);
}

#[test]
fn the_arrows_go_round() {
    assert_eq!(
        [stepped(0, 4, true), stepped(3, 4, true), stepped(0, 4, false)],
        [1, 0, 3]
    );
}
