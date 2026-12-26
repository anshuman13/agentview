use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::now::now_line;
use super::rules::{
    Act, Kind, build_act, build_meta, build_needs, build_round, build_status, build_tasks, counts, work,
};
use crate::protocol::{ChatEvent, SessionInfo, SpawnedBuild, parse_message};
use crate::sidebar::{RowState, row_state};
use crate::store::Chats;

fn cases<T: DeserializeOwned>(name: &str) -> T {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).expect("fixture")).expect("fixture shape")
}

#[test]
fn times_and_connector_steps_read_as_on_the_phone() {
    use crate::chat::composer::{starts_here, stopped_last};
    use crate::chat::step_label;
    use crate::chat::transcript::fold::duration;
    use crate::chat::transcript::log::step_words;
    let f = cases::<Value>("work-words");
    for c in f["times"].as_array().unwrap() {
        assert_eq!(duration(c["ms"].as_i64().unwrap()), c["text"].as_str().unwrap());
    }
    let session: SessionInfo =
        serde_json::from_value(json!({ "id": "c", "running": true, "turn": { "startedAt": 1, "tokens": 0 } })).unwrap();
    for c in f["connectors"].as_array().unwrap() {
        let tool = c["tool"].as_str().unwrap();
        let (verb, object) = step_label(tool, &json!({}), c["did"].as_str().unwrap(), "/r");
        assert_eq!(format!("{verb} {object}"), c["did"].as_str().unwrap());
        let (verb, object) = step_label(tool, &json!({}), tool, "/r");
        assert!(!format!("{verb} {object}").contains('_'), "{tool} from an older server");
        let event = json!({ "kind": "tool_use", "id": "t", "name": tool, "input": {}, "summary": c["did"],
            "doing": c["doing"], "at": 1 });
        let line = now_line(&session, &[serde_json::from_value(event).unwrap()], 1000).unwrap();
        assert_eq!(line.text, c["doing"].as_str().unwrap());
    }
    for c in f["steps"].as_array().unwrap() {
        let event = json!({ "kind": "tool_use", "id": "t", "name": c["tool"], "input": c["input"], "at": 1 });
        let words = step_words(&serde_json::from_value(event).unwrap(), None, "/r").unwrap();
        assert_eq!(words, c["text"].as_str().unwrap());
    }
    for c in f["stoppedLast"].as_array().unwrap() {
        let event = |k: &Value| {
            let e = match k.as_str().unwrap() {
                "user" => json!({ "kind": "user", "id": "u", "text": "Go on", "at": 1 }),
                k => json!({ "kind": "result", "id": "r", "text": "", "stopped": k == "stopped", "at": 1 }),
            };
            serde_json::from_value(e).unwrap()
        };
        let events: Vec<_> = c["events"].as_array().unwrap().iter().map(event).collect();
        assert_eq!(json!(stopped_last(&events)), c["is"], "{c}");
    }
    for c in f["startsHere"].as_array().unwrap() {
        let events: Vec<ChatEvent> = serde_json::from_value(c["events"].clone()).unwrap();
        assert_eq!(json!(starts_here(&events)), c["is"], "{c}");
    }
}

// The phone's Build all or Resume. The desktop also has Pause.
fn resume(b: &SpawnedBuild) -> Value {
    match build_act(b) {
        Some(Act::Run {
            run,
            op: "resume",
            label,
        }) => json!({ "chat": b.chat_id, "run": run, "label": label }),
        _ => Value::Null,
    }
}

#[test]
fn builds_read_as_on_the_phone() {
    for c in cases::<Vec<Value>>("build-rows") {
        let builds: Vec<SpawnedBuild> = serde_json::from_value(c["builds"].clone()).unwrap();
        for (b, want) in builds.iter().zip(c["expected"].as_array().unwrap()) {
            let got = json!([build_status(&b.state), build_needs(b), build_meta(b), resume(b), b.spec]);
            let want = json!([
                want["status"],
                want["needs"],
                want["meta"],
                want["resume"],
                want["spec"]
            ]);
            assert_eq!(got, want, "{}", c["name"]);
        }
    }
    for c in cases::<Vec<Value>>("build-card") {
        let want = &c["expected"];
        if want["found"] == false {
            continue;
        }
        let builds: Vec<SpawnedBuild> = serde_json::from_value(c["builds"].clone()).unwrap();
        let open = &want["open"];
        let b = builds.iter().find(|b| match &b.chat_id {
            Some(chat) => open["chat"] == chat.as_str(),
            None => open["session"] == b.session_id.as_str(),
        });
        let b = b.expect("the build");
        let got = json!([build_status(&b.state), build_tasks(b), build_round(b), resume(b)]);
        let want = json!([want["status"], want["tasks"], want["round"], want["resume"]]);
        assert_eq!(got, want, "{}", c["name"]);
    }
}

#[test]
fn only_builds_and_side_chats_that_ask_show() {
    let ask = json!({ "id": "q1", "kind": "question", "questions": [{ "question": "Which?", "options": [] }] });
    let mut chats = Chats::new();
    let session = json!({ "id": "c1", "sessionId": "s2", "running": true, "shells": [
        { "toolUseId": "b1", "label": "Dev server", "startedAt": 5 },
    ] });
    let live = json!([
        { "id": "c1", "sessionId": "s2", "firstSession": "s1", "agentList": [
            { "id": "t1", "description": "Docs", "type": "Explore", "startedAt": 12 },
        ] },
        // Started before this chat's /clear.
        { "id": "c2", "sessionId": "s5", "sideOf": "s1", "title": "Why teal", "running": true, "pending": 1, "request": ask },
        { "id": "c3", "sessionId": "s6", "sideOf": "s1", "title": "At work", "running": true },
        { "id": "c4", "sessionId": "s7", "title": "Another chat", "running": true, "pending": 1 },
    ]);
    for m in [
        json!({ "type": "init", "state": { "session": session, "events": [] } }),
        json!({ "type": "live", "chats": live }),
    ] {
        chats.apply(parse_message(&m.to_string()).expect("message"));
    }
    let builds: Vec<SpawnedBuild> = serde_json::from_value(json!([
        { "sessionId": "s8", "title": "footer", "state": "running", "done": 1, "total": 3, "chatId": "c8", "runId": "r8" },
        { "sessionId": "s9", "title": "old", "state": "done", "done": 3, "total": 3 },
    ]))
    .unwrap();
    let got = work(&chats, &builds);
    let rows: Vec<_> = got
        .iter()
        .map(|i| (i.kind, i.title.as_str(), i.line.as_str()))
        .collect();
    assert_eq!(
        rows,
        [
            (Kind::Side, "Why teal", "Needs you"),
            (Kind::Build, "footer", "Running · Task 2 of 3"),
        ]
    );
    assert_eq!(counts(&got), "1 build, 1 side chat");
    assert_eq!(got[0].ask.as_ref().map(|a| a.id()), Some("q1"));
    assert_eq!(got[0].acts, [Act::StopTurn]);
}

#[test]
fn a_chat_that_waits_for_its_command_works_as_on_the_phone() {
    for c in cases::<Value>("agent-rows")["commands"].as_array().unwrap() {
        let state = row_state(&serde_json::from_value(c["chat"].clone()).unwrap()).map(RowState::name);
        assert_eq!(state, c["state"].as_str(), "{}", c["name"]);
    }
}

#[derive(Deserialize)]
struct Lines {
    name: String,
    session: SessionInfo,
    events: Vec<ChatEvent>,
    now: i64,
    expected: Value,
}

#[test]
fn the_last_line_reads_as_on_the_phone() {
    for c in cases::<Vec<Lines>>("now-line") {
        let line = now_line(&c.session, &c.events, c.now);
        let got = line.map_or(Value::Null, |l| json!({ "text": l.text, "time": l.time }));
        assert_eq!(got, c.expected, "{}", c.name);
    }
}
