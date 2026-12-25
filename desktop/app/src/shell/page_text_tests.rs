// What a chat reads of the page in the window when it calls look_at_page.
use gpui_kit::{Entity, TestAppContext, VisualTestContext};
use hubstore::sync::{new_capture, text};
use serde_json::{Value, json};

use super::Shell;
use super::board_tests::{cards, on_board, open};
use super::open_file_tests::{go, window};
use crate::hub::tasks;
use crate::sidebar::Page;
use crate::store::LookAtPage;

// The answer the server gets for a look by `chat`; the window shows c1.
fn look(shell: &Entity<Shell>, chat: &str, cx: &mut VisualTestContext) -> Value {
    let ask = LookAtPage {
        id: "p1".into(),
        chat: chat.into(),
        picture: false,
    };
    let said = shell.read_with(cx, |s, cx| s.told_page(&ask, cx));
    serde_json::to_value(said).unwrap()
}

fn has(answer: &Value, parts: &[&str]) {
    let text = answer["text"].as_str().expect("the text");
    for part in parts {
        assert!(text.contains(part), "no {part:?} in:\n{text}");
    }
}

#[gpui_kit::test]
fn an_open_card_reads_with_its_id(cx: &mut TestAppContext) {
    let (shell, cx) = on_board(&["Print labels", "Read the opening hours"], cx);
    let id = |title: &str, cx: &mut VisualTestContext| {
        let all = cards(&shell, cx);
        text(all.iter().find(|r| text(r, "title") == title).unwrap(), "id").to_owned()
    };
    let (labels, hours) = (id("Print labels", cx), id("Read the opening hours", cx));
    has(&look(&shell, "c1", cx), &["Print labels", &labels, &hours]);
    open(&shell, "Print labels", cx);
    let card = look(&shell, "c1", cx);
    has(&card, &["Open card: Print labels\n", &format!("Id: {labels}\n")]);
    assert!(!card["text"].as_str().unwrap().contains(&hours));
}

#[gpui_kit::test]
fn a_chat_the_window_does_not_show_reads_nothing(cx: &mut TestAppContext) {
    let (shell, cx) = on_board(&["Print labels"], cx);
    assert_eq!(
        look(&shell, "c2", cx),
        json!({ "type": "look_at_page_result", "id": "p1", "error": "Mekk shows another chat now" })
    );
    // On the way to another chat the window still has the old one.
    let store = shell.read_with(cx, |s, _| s.store.clone());
    store.update(cx, |s, _| s.chats.open());
    assert_eq!(look(&shell, "c1", cx)["text"], Value::Null);
}

#[gpui_kit::test]
fn an_open_task_reads_with_its_id(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| tasks::init(cx));
    go(&shell, Page::Tasks, cx);
    let row = new_capture("t1".into(), "Call the shop", "task", "home", 1, None, None);
    let patch = json!({ "text": "About the lamp" }).as_object().unwrap().clone();
    let (hub, tasks) = shell.read_with(cx, |s, _| (s.hub.clone(), s.tasks.clone()));
    hub.update(cx, |h, cx| h.capture_with(row, patch, cx));
    cx.run_until_parked();
    let row = cards(&shell, cx).remove(0);
    let id = format!("id {}", text(&row, "id"));
    cx.update(|window, cx| tasks.update(cx, |t, cx| t.open(&row, window, cx)));
    cx.run_until_parked();
    let page = look(&shell, "c1", cx);
    assert_eq!(page["page"], "Tasks, a task");
    has(&page, &["Task: Call the shop\n", &id, "Text: About the lamp\n"]);
}

#[gpui_kit::test]
fn a_stock_reads_without_what_you_hold_while_amounts_are_hidden(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    go(&shell, Page::Finance, cx);
    let finance = shell.read_with(cx, |s, _| s.finance.clone());
    let set = |shown: bool, cx: &mut VisualTestContext| {
        cx.update(|window, cx| {
            finance.update(cx, |f, cx| {
                f.open("ACME".into(), window, cx);
                f.set_mine(shown, cx);
                f.data.data = serde_json::from_value(json!({ "holdings": [
                    { "accountId": "a", "symbol": "ACME", "name": "Acme", "currency": "USD", "quantity": 7319.0,
                      "valueLocal": 80509.0, "valueNok": 80509.0 }
                ] }))
                .unwrap();
                f.stock.data = serde_json::from_value(json!({
                    "entry": { "symbol": "ACME", "name": "Acme", "currency": "USD" },
                    "bars": [{ "day": "2999-01-01", "close": 10.0 }, { "day": "2999-01-02", "close": 11.0 }],
                }))
                .unwrap();
            });
        });
        look(&shell, "c1", cx)
    };
    let hidden = set(false, cx);
    assert_eq!(hidden["page"], "Finance, ACME");
    has(
        &hidden,
        &[
            "Open stock or instrument: ACME\n",
            "from 10 on 2999-01-01 to 11 on 2999-01-02 (+10.0%)",
        ],
    );
    assert!(!hidden["text"].as_str().unwrap().contains("7319"), "{hidden}");
    has(&set(true, cx), &["7319"]);
}

#[gpui_kit::test]
fn settings_leave_out_the_key_that_is_typed(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    go(&shell, Page::Settings, cx);
    let settings = shell.read_with(cx, |s, _| s.settings.clone());
    for group in crate::settings::GROUPS {
        cx.update(|window, cx| {
            settings.update(cx, |s, cx| {
                s.open(group, window, cx);
                s.key.update(cx, |k, cx| k.set_value("typed-secret", window, cx));
            });
        });
        let page = look(&shell, "c1", cx);
        assert_eq!(page["page"], format!("Settings, {group}"));
        assert!(!page.to_string().contains("typed-secret"), "{page}");
        if group == "Models" {
            has(&page, &["OpenRouter key: not set\n"]);
        }
    }
}
