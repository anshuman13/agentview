use std::collections::HashSet;

use super::waiting::{Held, acted, folds, line, waiting};
use super::{Kind, Picks, Row, answers, line_count, pick, plan, rows, sends_on_click, step_label};
use crate::protocol::{ChatEvent, PendingOption, PendingQuestion, Sending};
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
    let rows = rows(&events, false, &HashSet::from(["work:u1".into()]));
    assert_eq!(keys(&rows), ["u1", "work:u1", "t1", "a2"]);
    assert_eq!(rows[2].result, Some(2));
    assert_eq!(rows[2].ver & 3, 3);
}

#[test]
fn streaming_text_changes_the_version() {
    let a = |text: &str, streaming: bool| {
        rows(
            &[ev(
                json!({ "kind": "assistant", "id": "a", "text": text, "streaming": streaming, "at": 1 }),
            )],
            false,
            &HashSet::new(),
        )
    };
    assert_ne!(a("he", true)[0].ver, a("hel", true)[0].ver);
    assert_ne!(a("hel", true)[0].ver, a("hel", false)[0].ver);
}

#[test]
fn plan_splices_appends_prepends_trims_and_changes() {
    let r = |ids: &[&str]| {
        rows(
            &ids.iter().map(|id| user(id)).collect::<Vec<_>>(),
            false,
            &HashSet::new(),
        )
    };
    let old = r(&["b", "c", "d"]);
    assert_eq!(apply(&old, &r(&["b", "c", "d", "e"])), ["b", "c", "d", "e"]);
    assert_eq!(apply(&old, &r(&["a", "b", "c", "d"])), ["a", "b", "c", "d"]);
    assert_eq!(apply(&old, &r(&["c", "d", "e"])), ["c", "d", "e"]);
    assert_eq!(apply(&old, &r(&["b", "c"])), ["b", "c"]);
    assert_eq!(plan(&old, &old), Some(vec![]));
    assert_eq!(plan(&old, &r(&["x", "y"])), None);
    assert_eq!(plan(&old, &r(&["b", "x", "d"])), Some(vec![(1..2, 1)]));
    assert_eq!(
        apply(&r(&["a", "x", "y", "b"]), &r(&["a", "z", "b", "c"])),
        ["a", "z", "b", "c"]
    );
    assert_eq!(plan(&[], &old), None);

    let mut changed = old.clone();
    changed[1].ver = 9;
    assert_eq!(plan(&old, &changed), Some(vec![(1..2, 1)]));
}

#[test]
fn an_event_before_a_message_on_its_way_keeps_the_list() {
    let row = |id: &str, sending: bool| Row {
        sending,
        ..rows(&[user(id)], false, &HashSet::new()).remove(0)
    };
    let old = [row("a", false), row("m", true)];
    let with = [row("a", false), row("b", false), row("m", true)];
    assert_eq!(apply(&old, &with), ["a", "b", "m"]);
    assert_eq!(apply(&old, &[row("a", false), row("m", false)]), ["a", "m"]);
    assert_eq!(apply(&old, &[row("a", false)]), ["a"]);
    assert_eq!(
        apply(&[row("m", true)], &[row("m", false), row("b", false)]),
        ["m", "b"]
    );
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
fn a_typed_answer_replaces_one_pick_and_joins_several() {
    let qs = vec![question("One?", false), question("Two?", true)];
    let mut picks = Picks::new();
    pick(&mut picks, &qs, 0, "A");
    pick(&mut picks, &qs, 1, "B");
    let typed = ["Teal".to_owned(), "and C".to_owned()];
    let got = answers(&qs, &picks, &typed).expect("answers");
    assert_eq!((got["One?"].as_str(), got["Two?"].as_str()), ("Teal", "B, and C"));
    assert_eq!(answers(&qs, &Picks::new(), &typed[..1]), None);
}

#[test]
fn answers_wait_for_every_question() {
    let qs = vec![question("One?", false), question("Two?", true)];
    let mut picks = Picks::new();
    assert!(!sends_on_click(&qs));
    pick(&mut picks, &qs, 0, "A");
    pick(&mut picks, &qs, 0, "B");
    assert_eq!(answers(&qs, &picks, &[]), None);
    pick(&mut picks, &qs, 1, "A");
    pick(&mut picks, &qs, 1, "B");
    let got = answers(&qs, &picks, &[]).expect("answers");
    assert_eq!(got["One?"], "B");
    assert_eq!(got["Two?"], "A, B");
    pick(&mut picks, &qs, 1, "A");
    pick(&mut picks, &qs, 1, "B");
    assert_eq!(answers(&qs, &picks, &[]), None);
    assert!(sends_on_click(&qs[..1]));
}

#[test]
fn a_permission_card_shows_what_it_asks() {
    use super::asked;
    let bash = json!({ "command": "rm -rf build\nbun run build", "description": "Rebuild" });
    assert_eq!(asked("Bash", &bash), "rm -rf build\nbun run build");
    assert_eq!(asked("ExitPlanMode", &json!({ "plan": "1. Read" })), "1. Read");
    let edit = json!({ "file_path": "/a.ts", "new_string": "b\nc", "old_string": "", "replace_all": true });
    let shown = asked("Edit", &edit);
    let mut lines: Vec<&str> = shown.lines().collect();
    lines.sort_unstable();
    assert_eq!(
        lines,
        ["b", "c", "file_path: /a.ts", "new_string:", "replace_all: true"]
    );
    assert_eq!(asked("Read", &serde_json::Value::Null), "");
}

#[test]
fn composer_queues_or_stops_while_a_turn_runs() {
    use super::message;
    use crate::protocol::ClientMessage;
    assert_eq!(message("  \n ", false, false, "a".into()), None);
    assert_eq!(
        message(" hi\n", false, true, "a".into()),
        Some(ClientMessage::Prompt {
            text: "hi".into(),
            id: Some("a".into())
        })
    );
    assert_eq!(
        message("next", true, false, "b".into()),
        Some(ClientMessage::Queue {
            text: "next".into(),
            id: Some("b".into())
        })
    );
    assert_eq!(
        serde_json::to_value(message("now", true, true, "c".into())).unwrap(),
        serde_json::json!({ "type": "steer", "text": "now", "id": "c" })
    );
}

#[test]
fn the_end_button_stops_only_while_the_box_is_empty() {
    use super::composer::stops;
    assert!(stops(true, " \n"));
    assert!(!stops(true, "next"));
    assert!(!stops(false, ""));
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
    let open = HashSet::from(["work:u1".into()]);
    let done = rows(&events, false, &open);
    assert_eq!(keys(&done), ["u1", "work:u1", "a1", "t1", "a2", "u2", "a3"]);
    let kinds: Vec<Kind> = done.iter().map(|r| r.kind).collect();
    use Kind::*;
    assert_eq!(kinds, [Plain, Fold, Note, Step, Reply, Plain, Reply]);
    assert!(done[3].first && done[3].last);
    // Only the last reply shows its time and Copy at rest.
    assert_eq!(done.iter().position(|r| r.newest), Some(6));
    assert_eq!(done.iter().filter(|r| r.newest).count(), 1);
    let live = rows(&events, true, &open);
    assert_eq!(live[6].kind, Note);
    assert_ne!(live[6].ver, done[6].ver);
}

#[test]
fn step_labels() {
    let l = |name: &str, input: serde_json::Value, summary: &str| {
        let (a, b) = step_label(name, &input, summary, "/repo");
        format!("{a}|{b}")
    };
    assert_eq!(
        l("Bash", json!({ "command": "ls\nx", "description": "List" }), ""),
        "Bash|List"
    );
    assert_eq!(l("Bash", json!({ "command": "ls -a\npwd" }), ""), "Bash|Listed files");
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
        ..SavedSession::default()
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
    assert_eq!(super::transcript::timeline::meter(59_600, 0), "1m 0s");
    assert_eq!(
        super::transcript::timeline::meter(550_000, 32_400),
        "9m 10s · 32k tokens"
    );
    assert_eq!(super::transcript::timeline::meter(5_000, 1_500), "5s · 1.5k tokens");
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
fn a_chat_with_two_claude_accounts_offers_both() {
    use super::head::account_choices;
    use crate::protocol::SessionInfo;
    let offered = |v: serde_json::Value| {
        let s: SessionInfo = serde_json::from_value(v).expect("session");
        account_choices(&s)
            .into_iter()
            .map(|a| (a.name, a.on))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        offered(json!({ "account": "main", "accounts": ["main", "alt"] })),
        [("Personal".into(), true), ("Work".into(), false)]
    );
    assert!(offered(json!({ "account": "main", "accounts": ["main"] })).is_empty());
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

#[test]
fn a_sent_message_is_cut_at_its_attached_files() {
    use super::transcript::timeline::{Piece::*, blocks};
    assert_eq!(blocks("a\n\nb"), [vec![Text("a\n\nb")]]);
    assert_eq!(blocks(""), [vec![Text("")]]);
    assert_eq!(blocks("[File: /p/a b.txt] "), [vec![File("/p/a b.txt")]]);
    assert_eq!(
        blocks("one\ntwo\n[File: /p/a.txt] or [File: /p/b.txt]\n  three\n[Image: /p/c.png]"),
        [
            vec![Text("one\ntwo")],
            vec![File("/p/a.txt"), Text("or"), File("/p/b.txt")],
            vec![Text("  three\n[Image: /p/c.png]")],
        ]
    );
}

#[test]
fn newest_models_match_the_shared_fixture() {
    use super::head::{Model, newest_models};
    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        current: Option<String>,
        models: Vec<String>,
        shown: Vec<String>,
    }
    let path = format!(
        "{}/../../shared/fixtures/newest-models.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    for c in cases {
        let models = c.models.iter().map(|n| Model {
            value: n.clone(),
            name: n.clone(),
            about: String::new(),
        });
        let (new, old) = newest_models(models.collect(), c.current.as_deref());
        assert_eq!(
            new.iter().map(|m| &m.name).collect::<Vec<_>>(),
            c.shown.iter().collect::<Vec<_>>(),
            "{}",
            c.name
        );
        assert_eq!(new.len() + old.len(), c.models.len());
    }
}

#[test]
fn voice_keeps_the_words_said_before_a_pause() {
    use super::voice::Words;
    let mut w = Words::after("Hi");
    assert_eq!(w.hear("fix", false), "Hi fix");
    assert_eq!(w.hear("fix the bug.", true), "Hi fix the bug.");
    assert_eq!(w.hear("Then", false), "Hi fix the bug. Then");
    assert_eq!(w.hear("Then push", true), "Hi fix the bug. Then push");
    assert_eq!(w.hear("", true), "Hi fix the bug. Then push");
    let mut all = Words::after("");
    assert_eq!(all.hear("One.", true), "One.");
    assert_eq!(all.hear("One. Two", false), "One. Two");
}

#[test]
fn voice_goes_on_after_an_edit_by_hand() {
    use super::voice::Words;
    let mut w = Words::after("");
    assert_eq!(w.hear("fix the bug", false), "fix the bug");
    w.edited("Please fix the bug now,");
    assert_eq!(w.hear("Fix the bug", false), "Please fix the bug now,");
    assert_eq!(w.hear("Fix the bug and push", true), "Please fix the bug now, and push");
    assert_eq!(w.hear("Then stop", false), "Please fix the bug now, and push Then stop");
    w.edited("");
    assert_eq!(w.hear("Then stop here", false), "here");
}

#[test]
fn voice_starts_again_until_it_keeps_ending_at_once() {
    use super::voice::Restarts;
    use std::time::Duration;
    let (quick, long) = (Duration::from_millis(50), Duration::from_secs(20));
    let mut r = Restarts::default();
    assert!((0..50).all(|_| r.again(long)));
    assert!(r.again(quick) && r.again(quick) && r.again(long));
    assert!(r.again(quick) && r.again(quick) && !r.again(quick));
}

#[test]
fn voice_says_where_to_allow_what_macos_refused() {
    use super::voice::allowed;
    assert_eq!(allowed(true, "Microphone"), Ok(()));
    assert_eq!(
        allowed(false, "Microphone").unwrap_err(),
        "Allow Mekk in System Settings > Microphone"
    );
}

#[test]
fn files_that_were_not_attached_are_named_with_the_reason() {
    use super::composer::not_attached;
    let failed = |all: &[(&str, &str)]| {
        let all: Vec<_> = all.iter().map(|(n, w)| (n.to_string(), w.to_string())).collect();
        not_attached(&all)
    };
    assert_eq!(failed(&[]), None);
    assert_eq!(
        failed(&[("a.txt", "permission denied")]).unwrap(),
        "Not attached: a.txt (permission denied)"
    );
    assert_eq!(
        failed(&[
            ("a.txt", "too large"),
            ("b.png", "permission denied"),
            ("c.txt", "too large")
        ])
        .unwrap(),
        "Not attached: a.txt, c.txt (too large); b.png (permission denied)"
    );
}

#[derive(serde::Deserialize)]
struct Strip {
    name: String,
    held: Option<StripHeld>,
    #[serde(default)]
    compacting: bool,
    messages: Vec<serde_json::Value>,
    line: String,
    folds: bool,
    rows: Vec<serde_json::Value>,
}

#[derive(serde::Deserialize)]
struct StripHeld {
    until: Option<String>,
}

#[test]
fn waiting_messages_read_as_the_shared_list_says() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/queue-strip.json");
    let cases: Vec<Strip> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    for c in cases {
        let events: Vec<ChatEvent> = c
            .messages
            .into_iter()
            .map(|mut m| {
                let on_its_way = m["sending"] == true;
                m["kind"] = "user".into();
                m["at"] = 1.into();
                let mut e = ev(m);
                if let ChatEvent::User { sending, .. } = &mut e
                    && on_its_way
                {
                    *sending = Sending::Now;
                }
                e
            })
            .collect();
        let held = match c.held {
            None => Held::No,
            Some(StripHeld { until: None }) => Held::Yes,
            Some(StripHeld { until: Some(at) }) => Held::Until(at),
        };
        let got = waiting(&events);
        assert_eq!(line(got.len(), &held, c.compacting), c.line, "{}", c.name);
        assert_eq!(folds(got.len()), c.folds, "{}", c.name);
        let rows: Vec<_> = got
            .iter()
            .map(|m| json!({ "id": m.id, "text": m.text, "files": m.files, "actions": m.actions(c.compacting) }))
            .collect();
        assert_eq!(rows, c.rows, "{}", c.name);
        // None of them is a row of the chat as well.
        let shown = rows_of(&events);
        assert!(got.iter().all(|m| !shown.contains(&m.id)), "{}", c.name);
    }
}

fn rows_of(events: &[ChatEvent]) -> Vec<String> {
    rows(events, true, &HashSet::new()).into_iter().map(|r| r.key).collect()
}

#[test]
fn a_key_takes_the_newest_waiting_message_back_and_sends_the_first() {
    let message = |id: &str, queued: bool, removable: bool| {
        ev(json!({ "id": id, "kind": "user", "text": id, "at": 1, "queued": queued, "removable": removable }))
    };
    let events = [
        message("read", false, false),
        message("a", true, true),
        message("b", true, true),
        message("handed", true, false),
    ];
    let key = |name, compacting| acted(&events, name, compacting);
    assert_eq!(key("remove", false).as_deref(), Some("b"));
    assert_eq!(key("send_now", false).as_deref(), Some("a"));
    assert_eq!(key("send_now", true), None);
    assert_eq!(acted(&events[..1], "remove", false), None);
}
