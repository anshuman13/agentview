use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::now::now_line;
use super::rules::{
    Act, Kind, Shell, agent_names, build_act, build_meta, build_needs, build_round, build_status, build_tasks, counts,
    shell_detail, shell_label, time, work,
};
use crate::protocol::{ChatEvent, SessionInfo, SpawnedBuild, parse_message};
use crate::sidebar::{RowState, row_state};
use crate::store::Chats;

fn cases<T: DeserializeOwned>(name: &str) -> T {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).expect("fixture")).expect("fixture shape")
}

#[derive(Deserialize)]
struct Shells {
    name: String,
    now: i64,
    shells: Vec<Shell>,
    running: Vec<Value>,
    finished: Vec<Value>,
}

#[test]
fn times_and_connector_steps_read_as_on_the_phone() {
    use crate::chat::step_label;
    use crate::chat::transcript::fold::duration;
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
}

#[test]
fn commands_read_as_on_the_phone() {
    for c in cases::<Vec<Shells>>("shell-rows") {
        let row = |s: &Shell| {
            let time = match (s.failed, s.stopped) {
                (true, _) => "Failed".to_owned(),
                (_, true) => "Stopped".to_owned(),
                _ => time(s.ended_at.unwrap_or(c.now) - s.started_at),
            };
            json!({ "toolUseId": s.tool_use_id, "label": shell_label(s), "time": time, "failed": s.failed,
                "detail": shell_detail(s) })
        };
        let of = |ended: bool| -> Vec<Value> {
            c.shells
                .iter()
                .filter(|s| s.ended_at.is_some() == ended)
                .map(row)
                .collect()
        };
        assert_eq!(of(false), c.running, "{}", c.name);
        assert_eq!(of(true), c.finished, "{}", c.name);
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
fn agents_keep_their_name_and_earlier_start() {
    for c in cases::<Value>("agent-rows")["live"].as_array().unwrap() {
        let names = |v: &Value| {
            (
                v["startedAt"].as_i64().unwrap(),
                v["description"].as_str().unwrap().to_owned(),
            )
        };
        // Without a live entry the agent does not run, so it has no row.
        if c["live"].is_null() {
            continue;
        }
        let (own, live) = (names(&c["own"]), names(&c["live"]));
        let own = (c["known"] == true).then_some((own.0, own.1.as_str()));
        assert_eq!(agent_names(own, (live.0, &live.1)), names(&c["out"]), "{}", c["name"]);
    }
}

fn chats(session: &Value, live: &Value) -> Chats {
    let mut chats = Chats::new();
    let init = json!({ "type": "init", "state": { "session": session, "events": [
        { "id": "a1", "kind": "agent", "toolUseId": "t1", "description": "Read the docs", "subagentType": "Explore",
          "status": "running", "startedAt": 10, "endedAt": null, "progress": "Reading layout.md", "at": 10 },
    ] } });
    for m in [init, json!({ "type": "live", "chats": live })] {
        chats.apply(parse_message(&m.to_string()).expect("message"));
    }
    chats
}

#[test]
fn what_needs_you_comes_first_and_only_this_chats_work_shows() {
    let ask = json!({ "id": "q1", "kind": "question", "questions": [{ "question": "Which?", "options": [] }] });
    let chats = chats(
        &json!({ "id": "c1", "sessionId": "s2", "running": true, "shells": [
            { "toolUseId": "b1", "label": "Dev server", "startedAt": 5, "output": "starting\nready\n\n" },
            { "toolUseId": "b2", "label": "Lint", "startedAt": 5, "endedAt": 9 },
        ] }),
        &json!([
            { "id": "c1", "sessionId": "s2", "firstSession": "s1", "agentList": [
                { "id": "t1", "description": "Docs", "type": "Explore", "startedAt": 12 },
                { "id": "t2", "description": "", "type": "Explore", "startedAt": 12, "group": "g" },
            ] },
            // Started before this chat's /clear.
            { "id": "c2", "sessionId": "s5", "sideOf": "s1", "title": "Why teal", "running": true, "pending": 1, "request": ask },
            { "id": "c3", "sessionId": "s6", "sideOf": "s1", "title": "At rest" },
            { "id": "c4", "sessionId": "s7", "title": "Another chat", "running": true, "pending": 1 },
        ]),
    );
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
            (Kind::Agent, "Read the docs", "Reading layout.md"),
            (Kind::Agent, "Sub-agent", "Working"),
            (Kind::Build, "footer", "Running · Task 2 of 3"),
            (Kind::Command, "Dev server", "ready"),
        ]
    );
    assert_eq!(counts(&got), "2 agents, 1 build, 1 side chat, 1 command");
    assert_eq!(got[0].ask.as_ref().map(|a| a.id()), Some("q1"));
    assert_eq!((&got[1].acts[..], &got[2].acts[..]), (&[Act::StopTask][..], &[][..]));
}

#[test]
fn a_background_command_reads_as_on_the_phone() {
    for c in cases::<Value>("agent-rows")["commands"].as_array().unwrap() {
        let id = &c["chat"]["id"];
        let chats = chats(
            &json!({ "id": id, "running": false, "shells": c["shells"] }),
            &json!([c["chat"]]),
        );
        let got = work(&chats, &[]);
        let now = c["now"].as_i64().unwrap();
        let rows: Vec<Value> = got
            .iter()
            .map(|i| {
                json!({ "id": i.id, "title": i.title, "line": i.line, "time": time(now - i.started.unwrap()),
                    "stop": i.acts.contains(&Act::StopTask) })
            })
            .collect();
        assert_eq!(json!(rows), c["rows"], "{}", c["name"]);
        assert_eq!(counts(&got), c["counts"].as_str().unwrap());
        let state = row_state(&chats.live[0]).map(RowState::name);
        assert_eq!(state, c["state"].as_str());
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
