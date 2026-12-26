use serde_json::{Value, json};

use super::rules::{Ask, Call};
use crate::protocol::LiveChat;
use crate::sidebar::NeedsRow;

fn call(chat: Value) -> Call {
    let chat: LiveChat = serde_json::from_value(chat).unwrap();
    Call::of(&NeedsRow::new("s1", &chat))
}

fn asks(request: Value) -> Call {
    call(json!({ "id": "a", "pending": 1, "ask": "Asks", "request": request }))
}

#[test]
fn only_what_shows_in_full_is_answered_on_home() {
    let question = |options: Value| {
        asks(json!({ "kind": "question", "id": "q", "questions": [{ "question": "Which port?", "options": options }] }))
    };
    let two = question(json!([{ "label": "80" }, { "label": "443" }]));
    assert_eq!((two.question, two.text.as_str()), (true, "Which port?"));
    assert!(matches!(two.ask, Ask::Pick { options, .. } if options == ["80", "443"]));
    assert_eq!(
        question(json!([{ "label": "1" }, { "label": "2" }, { "label": "3" }])).ask,
        Ask::Open
    );

    let may = |tool: &str, input: Value, twice: bool| {
        asks(
            json!({ "kind": "permission", "id": "p", "toolName": tool, "title": "Run a command", "input": input, "confirmFirst": twice }),
        )
    };
    let ls = may("Bash", json!({ "command": "bun test\nls" }), false);
    assert_eq!(ls.text, "Run a command\nbun test\nls");
    assert!(matches!(ls.ask, Ask::Allow { .. }));
    assert_eq!(may("Bash", json!({ "command": "ls" }), true).ask, Ask::Open);
    let long = may("Bash", json!({ "command": "a\nb\nc\nd" }), false);
    assert_eq!((long.ask, long.text.as_str()), (Ask::Open, "Run a command a"));
    let edit = json!({ "file_path": "/a", "old_string": "1", "new_string": "2" });
    assert_eq!(may("Edit", edit, false).ask, Ask::Open);
    assert_eq!(may("ExitPlanMode", json!({ "plan": "# A" }), false).text, "Asks");
}

#[test]
fn a_build_says_why_it_waits() {
    let waits = json!({ "kind": "build", "state": "paused", "needsYou": true, "why": "Waits for approval" });
    assert_eq!(call(json!({ "id": "a", "run": waits })).text, "Waits for approval");
    assert_eq!(call(json!({ "id": "a", "pending": 1 })).text, "");
}

#[test]
fn a_permission_is_asked_with_the_shared_words() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/ask-words.json");
    let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    for c in &cases {
        let chat = json!({ "id": "a", "pending": 1, "request": c["request"] });
        let chat: LiveChat = serde_json::from_value(chat).unwrap();
        assert_eq!(super::asks(&NeedsRow::new("s1", &chat)), c["line"], "{}", c["name"]);
    }
}
