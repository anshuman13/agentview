use super::{Kind, Picks, Row, answers, line_count, pick, plan, rows, sends_on_click, step_label};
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
    let rows = rows(&events, false);
    assert_eq!(keys(&rows), ["u1", "t1", "a2"]);
    assert_eq!(rows[1].result, Some(2));
    assert_eq!(rows[1].ver & 3, 3);
}

#[test]
fn streaming_text_changes_the_version() {
    let a = |text: &str, streaming: bool| {
        rows(
            &[ev(
                json!({ "kind": "assistant", "id": "a", "text": text, "streaming": streaming, "at": 1 }),
            )],
            false,
        )
    };
    assert_ne!(a("he", true)[0].ver, a("hel", true)[0].ver);
    assert_ne!(a("hel", true)[0].ver, a("hel", false)[0].ver);
}

#[test]
fn plan_splices_appends_prepends_trims_and_changes() {
    let r = |ids: &[&str]| rows(&ids.iter().map(|id| user(id)).collect::<Vec<_>>(), false);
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

#[test]
fn text_before_a_step_is_a_note_and_the_last_text_the_reply() {
    let events = vec![
        user("u1"),
        ev(json!({ "kind": "assistant", "id": "a1", "text": "Looking", "at": 2 })),
        ev(json!({ "kind": "tool_use", "id": "t1", "name": "Bash", "at": 3 })),
        ev(json!({ "kind": "tool_use", "id": "s1", "name": "mcp__agentview__set_status", "at": 4 })),
        ev(json!({ "kind": "thinking", "id": "k1", "text": "hm", "at": 5 })),
        ev(json!({ "kind": "status", "id": "st", "text": "x", "at": 5 })),
        ev(json!({ "kind": "assistant", "id": "a2", "text": "Done", "at": 6 })),
        user("u2"),
        ev(json!({ "kind": "assistant", "id": "a3", "text": "Still going", "at": 8 })),
    ];
    let done = rows(&events, false);
    assert_eq!(keys(&done), ["u1", "a1", "t1", "a2", "u2", "a3"]);
    let kinds: Vec<Kind> = done.iter().map(|r| r.kind).collect();
    use Kind::*;
    assert_eq!(kinds, [Plain, Note, Step, Reply, Plain, Reply]);
    assert!(done[1].first && !done[1].last && done[2].last);
    let live = rows(&events, true);
    assert_eq!(live[5].kind, Note);
    assert_ne!(live[5].ver, done[5].ver);
}

#[test]
fn step_labels_read_as_web_words_them() {
    let l = |name: &str, input: serde_json::Value, summary: &str| {
        let (a, b) = step_label(name, &input, summary, "/repo");
        format!("{a}|{b}")
    };
    assert_eq!(
        l("Bash", json!({ "command": "ls\nx", "description": "List" }), ""),
        "Bash|List"
    );
    assert_eq!(l("Bash", json!({ "command": "ls -a\npwd" }), ""), "Bash|ls -a");
    assert_eq!(l("Read", json!({ "file_path": "/repo/a/b.rs" }), ""), "Read|a/b.rs");
    assert_eq!(l("Read", json!({ "file_path": "/other/b.rs" }), ""), "Read|/other/b.rs");
    assert_eq!(
        l("mcp__agentview__open_file", json!({}), "Opened x"),
        "open_file|Opened x"
    );
    assert_eq!(l("Agent", json!({ "description": "Fix it" }), ""), "Agent|Fix it");
    assert_eq!(line_count(""), "");
    assert_eq!(line_count("a\n"), "1 line");
    assert_eq!(line_count("a\nb\n\n"), "2 lines");
}

#[test]
fn header_and_composer_read_the_session_as_web() {
    use super::head::{short_model, started_from};
    use crate::net::SavedSession;
    let s = |id: &str, title: &str, parent: Option<&str>, by: Option<&str>| SavedSession {
        session_id: id.into(),
        title: title.into(),
        cwd: String::new(),
        last_modified: 0.,
        parent_id: parent.map(Into::into),
        spawned_by: by.map(Into::into),
    };
    let saved = vec![
        s("p", "Parent", None, None),
        s("p2", "", Some("p"), None),
        s("c", "Child", None, Some("p2")),
        s("c2", "", Some("c"), None),
    ];
    assert_eq!(
        started_from(&saved, Some("c2"), None),
        Some(("p".into(), "Started from Parent".into()))
    );
    assert_eq!(started_from(&saved, Some("p"), None), None);
    assert_eq!(
        started_from(&saved, None, Some("x")),
        Some(("x".into(), "Started from another chat".into()))
    );
    assert_eq!(short_model("claude-opus-5-5"), "Opus 5.5");
    assert_eq!(short_model("Opus 5.5 (1M context)"), "Opus 5.5");
    assert_eq!(short_model("gpt-5"), "gpt-5");
    assert_eq!(super::timeline::meter(59_600, 0), "1m 0s");
    assert_eq!(super::timeline::meter(550_000, 32_400), "9m 10s · 32k tokens");
    assert_eq!(super::timeline::meter(5_000, 1_500), "5s · 1.5k tokens");
    assert!(super::composer::placeholder("Claude", false, false, true).starts_with("Claude reads this"));
}

#[test]
fn settings_menu_offers_the_models_efforts() {
    use super::head::{can, effort_choices, model_row};
    use crate::protocol::SessionInfo;
    let s: SessionInfo = serde_json::from_value(json!({
        "model": "claude-opus-5-5",
        "models": [
            { "value": "default", "displayName": "Default" },
            { "value": "opus", "displayName": "Opus 5.5", "efforts": ["max", "low", "high"] }
        ],
        "capabilities": { "effort": false }
    }))
    .expect("session");
    assert_eq!(model_row(&s).as_deref(), Some("opus"));
    assert_eq!(effort_choices(&s), ["low", "high", "max"]);
    assert!(!can(&s, "effort"));
    let other: SessionInfo = serde_json::from_value(json!({ "model": "x" })).expect("session");
    assert_eq!(effort_choices(&other).len(), 5);
    assert!(can(&other, "effort"));
}

#[test]
fn attached_files_get_the_web_marks() {
    use super::composer::{attach_mark, mime_for};
    assert_eq!(mime_for("Shot.PNG"), "image/png");
    assert_eq!(mime_for("notes.txt"), "application/octet-stream");
    assert_eq!(mime_for("Makefile"), "application/octet-stream");
    assert_eq!(attach_mark("image/png", "/p/a.png"), "[Image: /p/a.png] ");
    assert_eq!(attach_mark("application/octet-stream", "/p/a.txt"), "[File: /p/a.txt] ");
}
