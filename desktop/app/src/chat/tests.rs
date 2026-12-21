use super::{Picks, Row, answers, pick, plan, rows, sends_on_click};
use crate::protocol::{ChatEvent, PendingOption, PendingQuestion};
use serde_json::json;

fn ev(v: serde_json::Value) -> ChatEvent {
    serde_json::from_value(v).expect("event")
}

fn user(id: &str) -> ChatEvent {
    ev(json!({ "kind": "user", "id": id, "text": "hi", "at": 1 }))
}

fn keys(rows: &[Row]) -> Vec<&str> {
    rows.iter().map(|r| r.key.as_str()).collect()
}

// Applies the planned splices to `old` keys, taking new rows' keys from `new`.
fn apply(old: &[Row], new: &[Row]) -> Vec<String> {
    let mut list: Vec<String> = old.iter().map(|r| r.key.clone()).collect();
    for (range, n) in plan(old, new).expect("plan") {
        let start = range.start;
        list.splice(range, new[start..start + n].iter().map(|r| r.key.clone()));
    }
    list
}

#[test]
fn rows_join_results_and_skip_subagent_events() {
    let events = vec![
        user("u1"),
        ev(json!({ "kind": "tool_use", "id": "t1", "name": "Bash", "at": 2 })),
        ev(json!({ "kind": "tool_result", "id": "r1", "toolUseId": "t1", "isError": true, "at": 3 })),
        ev(json!({ "kind": "assistant", "id": "a0", "text": "inner", "at": 4, "parent": "t1" })),
        ev(json!({ "kind": "assistant", "id": "a1", "text": "", "at": 5 })),
        ev(json!({ "kind": "assistant", "id": "a2", "text": "done", "at": 6 })),
    ];
    let rows = rows(&events);
    assert_eq!(keys(&rows), ["u1", "t1", "a2"]);
    assert_eq!(rows[1].result, Some(2));
    assert_eq!(rows[1].ver, 3);
}

#[test]
fn streaming_text_changes_the_version() {
    let a = |text: &str, streaming: bool| {
        rows(&[ev(
            json!({ "kind": "assistant", "id": "a", "text": text, "streaming": streaming, "at": 1 }),
        )])
    };
    assert_ne!(a("he", true)[0].ver, a("hel", true)[0].ver);
    assert_ne!(a("hel", true)[0].ver, a("hel", false)[0].ver);
}

#[test]
fn plan_splices_appends_prepends_trims_and_changes() {
    let r = |ids: &[&str]| rows(&ids.iter().map(|id| user(id)).collect::<Vec<_>>());
    let old = r(&["b", "c", "d"]);
    assert_eq!(apply(&old, &r(&["b", "c", "d", "e"])), ["b", "c", "d", "e"]);
    assert_eq!(apply(&old, &r(&["a", "b", "c", "d"])), ["a", "b", "c", "d"]);
    assert_eq!(apply(&old, &r(&["c", "d", "e"])), ["c", "d", "e"]);
    assert_eq!(apply(&old, &r(&["b", "c"])), ["b", "c"]);
    assert_eq!(plan(&old, &old), Some(vec![]));
    assert_eq!(plan(&old, &r(&["x", "y"])), None);
    assert_eq!(plan(&old, &r(&["b", "x", "d"])), None);
    assert_eq!(plan(&[], &old), None);

    let mut changed = old.clone();
    changed[1].ver = 9;
    assert_eq!(plan(&old, &changed), Some(vec![(1..2, 1)]));
}

fn question(text: &str, multi: bool) -> PendingQuestion {
    PendingQuestion {
        question: text.into(),
        header: String::new(),
        multi_select: multi,
        options: ["A", "B"]
            .iter()
            .map(|l| PendingOption {
                label: (*l).into(),
                description: String::new(),
                preview: None,
            })
            .collect(),
    }
}

#[test]
fn answers_wait_for_every_question() {
    let qs = vec![question("One?", false), question("Two?", true)];
    let mut picks = Picks::new();
    assert!(!sends_on_click(&qs));
    pick(&mut picks, &qs, 0, "A");
    pick(&mut picks, &qs, 0, "B");
    assert_eq!(answers(&qs, &picks), None);
    pick(&mut picks, &qs, 1, "A");
    pick(&mut picks, &qs, 1, "B");
    let got = answers(&qs, &picks).expect("answers");
    assert_eq!(got["One?"], "B");
    assert_eq!(got["Two?"], "A, B");
    pick(&mut picks, &qs, 1, "A");
    pick(&mut picks, &qs, 1, "B");
    assert_eq!(answers(&qs, &picks), None);
    assert!(sends_on_click(&qs[..1]));
}

#[test]
fn composer_queues_while_a_turn_runs() {
    use super::message;
    use crate::protocol::ClientMessage;
    assert_eq!(message("  \n ", false, "a".into()), None);
    assert_eq!(
        message(" hi\n", false, "a".into()),
        Some(ClientMessage::Prompt {
            text: "hi".into(),
            id: Some("a".into())
        })
    );
    assert_eq!(
        message("next", true, "b".into()),
        Some(ClientMessage::Queue {
            text: "next".into(),
            id: Some("b".into())
        })
    );
}
