use super::*;
use std::collections::BTreeMap;

fn parse(data: &str) -> ServerMessage {
    parse_message(data).expect("parses")
}

#[test]
fn an_answer_to_a_design_reads_as_the_server_takes_it() {
    let note = DesignNote {
        state: "empty".into(),
        x: 52.3,
        y: 4.,
        under: "Add".into(),
        text: "One button".into(),
        view: "s4".into(),
    };
    let (screen, version) = ("work".to_owned(), 2);
    let acts = [
        DesignAct::Path { path: "none" },
        DesignAct::Notes {
            screen: screen.clone(),
            version,
            notes: vec![note],
        },
        DesignAct::Send {
            screen: screen.clone(),
            version,
            text: "iterate".into(),
        },
        DesignAct::Accept { screen: screen.clone() },
        DesignAct::Back {
            screen,
            text: "Wider".into(),
        },
    ];
    let want = serde_json::json!([
        { "op": "path", "path": "none" },
        { "op": "notes", "screen": "work", "version": 2, "notes": [
            { "state": "empty", "x": 52.3, "y": 4.0, "under": "Add", "text": "One button", "view": "s4" }] },
        { "op": "send", "screen": "work", "version": 2, "text": "iterate" },
        { "op": "accept", "screen": "work" },
        { "op": "back", "screen": "work", "text": "Wider" },
    ]);
    assert_eq!(serde_json::to_value(acts).unwrap(), want);
}

#[test]
fn a_change_of_a_sketch_reads_as_the_server_takes_it() {
    let (slug, screen) = ("refunds".to_owned(), "order".to_owned());
    let acts = [
        SketchAct::Change {
            slug: slug.clone(),
            screen: screen.clone(),
            text: "Wider".into(),
            version: Some(2),
            notes: Vec::new(),
        },
        SketchAct::Change {
            slug: slug.clone(),
            screen: screen.clone(),
            text: String::new(),
            version: None,
            notes: Vec::new(),
        },
        SketchAct::Newest {
            slug,
            screen,
            version: 1,
        },
        SketchAct::Draw { text: "A list".into() },
    ];
    let want = serde_json::json!([
        { "op": "change", "slug": "refunds", "screen": "order", "text": "Wider", "version": 2, "notes": [] },
        { "op": "change", "slug": "refunds", "screen": "order", "text": "", "notes": [] },
        { "op": "newest", "slug": "refunds", "screen": "order", "version": 1 },
        { "op": "draw", "text": "A list" },
    ]);
    assert_eq!(serde_json::to_value(acts).unwrap(), want);
}

#[test]
fn a_sketch_says_what_happens_to_its_next_version() {
    let sketch = |drawing: serde_json::Value| -> CardSketch {
        let all = serde_json::json!({ "slug": "refunds", "screen": "order", "versions": [], "drawing": drawing });
        serde_json::from_value(all).unwrap()
    };
    assert_eq!(sketch(serde_json::Value::Null).drawing, None);
    let failed = sketch(serde_json::json!({
        "state": "failed", "version": 3, "text": "Wider", "notes": [], "why": "The chat was stopped",
    }));
    let failed = failed.drawing.unwrap();
    assert_eq!((failed.state, failed.version), (DrawState::Failed, 3));
    assert_eq!(failed.why.as_deref(), Some("The chat was stopped"));
    let said = parse(r#"{"type":"sketch","card":"c1","slug":"refunds","screen":"order","version":3,"state":"done"}"#);
    assert!(matches!(said, ServerMessage::Sketch { card, .. } if card == "c1"));
}

#[test]
fn init_carries_session_tail_and_pending() {
    let ServerMessage::Init { state, boot, .. } = parse(include_str!("recorded/init.json")) else {
        panic!("not init")
    };
    assert_eq!(boot, Some(1_766_300_000_000));
    assert_eq!(state.session.id, "c1");
    assert_eq!(state.session.running, Some(true));
    assert!(state.session.rest.contains_key("commands"));
    assert_eq!(state.earlier, Some(12));
    assert_eq!(state.events.len(), 10);
    assert!(matches!(&state.events[1], ChatEvent::ToolUse { name, .. } if name == "Read"));
    assert!(matches!(&state.events[2], ChatEvent::ToolResult { tool_use_id, .. } if tool_use_id == "t1"));
    assert!(matches!(&state.events[3], ChatEvent::Agent(a) if a.subagent_type == "Explore" && a.background));
    assert!(matches!(&state.events[4], ChatEvent::Review { files, .. } if files[0].hunks[0].add == ["new"]));
    assert_eq!(state.events[7], ChatEvent::Other);
    assert!(matches!(&state.events[9], ChatEvent::Result { cost_usd: Some(c), .. } if *c == 0.12));
    let ids: Vec<_> = state.events.iter().map(ChatEvent::id).collect();
    assert_eq!(ids[0], Some("u1"));
    assert_eq!(ids[7], None);
    assert!(matches!(&state.pending[0], PendingRequest::Question { questions, .. } if questions[0].options.len() == 2));
    assert!(
        matches!(&state.pending[1], PendingRequest::Permission { tool_name, can_always_allow: true, .. } if tool_name == "Bash")
    );
}

#[test]
fn a_permission_carries_what_cant_be_undone() {
    let request: PendingRequest = serde_json::from_str(
        r#"{"id":"p1","kind":"permission","toolName":"Bash","title":"List files","input":{"command":"ls; rm a"},
        "cantUndo":{"parts":[{"at":4,"text":"rm a"}],"says":"This deletes files."}}"#,
    )
    .unwrap();
    let PendingRequest::Permission {
        cant_undo: Some(danger),
        ..
    } = request
    else {
        panic!("no mark")
    };
    assert_eq!((danger.parts[0].at, danger.parts[0].text.as_str()), (4, "rm a"));
    assert_eq!(danger.says, "This deletes files.");
}

#[test]
fn a_request_you_put_off_carries_its_time() {
    let read = |json: &str| serde_json::from_str::<PendingRequest>(json).unwrap();
    let mut request = read(r#"{"id":"q1","kind":"question","questions":[],"until":900,"deadline":950}"#);
    assert_eq!((request.deadline(), request.take_until()), (Some(950), Some(900)));
    assert_eq!(
        request,
        read(r#"{"id":"q1","kind":"question","questions":[],"deadline":950}"#)
    );
}

#[test]
fn session_update_leaves_out_fields() {
    let ServerMessage::Session { session } = parse(include_str!("recorded/session.json")) else {
        panic!("not session")
    };
    assert_eq!(session.model.as_deref(), Some("claude-sonnet-5-5"));
    assert_eq!(session.effort, None);
    assert_eq!(session.read_only, Some(false));
    assert!(!session.rest.contains_key("commands"));
    let ServerMessage::Session { session } = parse(r#"{"type":"session","session":{"id":"s"}}"#) else {
        panic!("not session")
    };
    assert_eq!((session.id.as_str(), session.running), ("s", None));
}

#[test]
fn every_server_type_parses() {
    let all = [
        r#"{"type":"findings","review":{"repo":"r","target":"local","at":1,"findings":[]}}"#,
        r#"{"type":"status","text":"Idle"}"#,
        r#"{"type":"pending","request":{"id":"p","kind":"permission","toolName":"Edit","title":"t","input":{}}}"#,
        r#"{"type":"resolved","id":"p"}"#,
        r#"{"type":"file_changed","path":"a.ts","source":"tool"}"#,
        r#"{"type":"open_file","path":"a.ts","line":4}"#,
        r#"{"type":"runs","runs":[{"id":"r"}]}"#,
        r#"{"type":"attention","items":[]}"#,
        r#"{"type":"restarting","waitingOn":[{"id":"c","title":"T","why":"turn running"}]}"#,
        r#"{"type":"restarting"}"#,
        r#"{"type":"restart_cancelled","text":"no"}"#,
        r#"{"type":"pins","pins":["a"],"mutes":[]}"#,
        r#"{"type":"app_update"}"#,
        r#"{"type":"phone_alarm","id":"a","time":"07:00"}"#,
        r#"{"type":"error","text":"boom"}"#,
    ];
    for m in all {
        assert!(!matches!(parse(m), ServerMessage::Unknown), "{m}");
    }
}

#[test]
fn unknown_or_broken_messages_are_skipped() {
    assert!(parse_message(r#"{"type":"brand_new","x":1}"#).is_none());
    assert!(parse_message(r#"{"type":"brand_new"}"#).is_none());
    assert!(parse_message(r#"{"type":"append","id":"a"}"#).is_none());
    assert!(parse_message("not json").is_none());
}

#[test]
fn client_messages_as_web_sends_them() {
    let json = |m: ClientMessage| serde_json::to_string(&m).unwrap();
    assert_eq!(
        json(ClientMessage::Prompt {
            text: "a \"q\"".into(),
            id: Some("i".into())
        }),
        r#"{"type":"prompt","text":"a \"q\"","id":"i"}"#
    );
    assert_eq!(
        json(ClientMessage::Queue {
            text: "b".into(),
            id: None
        }),
        r#"{"type":"queue","text":"b"}"#
    );
    assert_eq!(
        json(ClientMessage::View { id: "c".into() }),
        r#"{"type":"view","id":"c"}"#
    );
    assert_eq!(json(ClientMessage::Interrupt), r#"{"type":"interrupt"}"#);
    assert_eq!(
        json(ClientMessage::SetPermissionMode { mode: "plan".into() }),
        r#"{"type":"set_permission_mode","mode":"plan"}"#
    );
    assert_eq!(
        json(ClientMessage::SetEffort { effort: "high".into() }),
        r#"{"type":"set_effort","effort":"high"}"#
    );
    assert_eq!(
        json(ClientMessage::SetAccount { account: "alt".into() }),
        r#"{"type":"set_account","account":"alt"}"#
    );
    assert_eq!(
        json(ClientMessage::NewSession {
            profile: "work".into(),
            provider: "claude",
            text: "q".into(),
            id: "1".into()
        }),
        r#"{"type":"new_session","profile":"work","provider":"claude","text":"q","id":"1"}"#
    );
    assert_eq!(
        json(ClientMessage::NewIn {
            cwd: "/w/x".into(),
            text: "q".into(),
            id: "1".into(),
            how: serde_json::json!({ "place": "copy" }),
        }),
        r#"{"type":"new_session","cwd":"/w/x","text":"q","id":"1","how":{"place":"copy"}}"#
    );
    assert_eq!(
        json(ClientMessage::Review {
            id: "r".into(),
            action: "undo",
            file: Some("a.ts".into()),
            hunk: Some(0)
        }),
        r#"{"type":"review","id":"r","action":"undo","file":"a.ts","hunk":0}"#
    );
    assert_eq!(
        json(ClientMessage::SendNow { id: "q".into() }),
        r#"{"type":"send_now","id":"q"}"#
    );
    assert_eq!(
        json(ClientMessage::Permission {
            id: "p".into(),
            allow: true,
            always: false,
            note: None,
            read: false,
            changes: None,
        }),
        r#"{"type":"permission","id":"p","allow":true}"#
    );
    assert_eq!(
        json(ClientMessage::Permission {
            id: "p".into(),
            allow: false,
            always: false,
            note: None,
            read: false,
            changes: None,
        }),
        r#"{"type":"permission","id":"p","allow":false}"#
    );
    assert_eq!(
        json(ClientMessage::StopTask {
            tool_use_id: "t".into()
        }),
        r#"{"type":"stop_task","toolUseId":"t"}"#
    );
    let answers = BTreeMap::from([("Which branch?".to_owned(), "main".to_owned())]);
    assert_eq!(
        json(ClientMessage::Answer {
            id: "p".into(),
            answers
        }),
        r#"{"type":"answer","id":"p","answers":{"Which branch?":"main"}}"#
    );
}

#[test]
fn a_build_reads_with_fields_it_does_not_know_or_misses() {
    let view: BuildView = serde_json::from_value(serde_json::json!({
        "id": "b1", "title": "Refunds", "state": "running", "needsYou": true, "done": 7, "total": 12, "startedAt": 5,
        "builds": [{ "id": "b1", "state": "resting" }], "now": "Task 8 runs", "helpers": 3, "colour": "blue",
        "tasks": [{ "n": 8, "text": "Error messages", "what": "Say why", "state": "building", "tries": [{ "n": 1, "start": 6 }] },
            { "n": 9, "state": "dreaming", "needs": { "text": "Which?", "answers": [{ "text": "This" }] } },
            { "n": 10, "state": "paused", "fix": { "task": 8 }, "notBuilt": { "why": "It failed", "acts": [] } }],
        "parts": [{ "id": "form", "state": "running", "notBuilt": { "why": "It failed", "out": true } }],
        "until": 9, "night": [{ "at": 7, "text": "Started", "feature": "form" }, { "at": 8, "text": "Looks", "look": true }],
        "questions": [{ "kind": "request", "task": 8, "request": "p1", "needs": { "text": "Can it?", "command": "ls" } }],
        "screens": [{ "id": "form", "real": { "at": 12.5, "pictures": [{ "state": "filled", "file": "form.png" }] } }],
        "result": { "parts": [{ "id": "form", "try": "Open an order" }] },
    }))
    .expect("reads");
    assert_eq!((view.sum.id.as_str(), view.sum.state), ("b1", BuildState::Running));
    assert!(view.sum.needs_you && view.sum.ended_at.is_none());
    assert_eq!(view.builds[0].state, BuildState::Unknown);
    assert_eq!(view.tasks[0].state, TaskState::Building);
    assert_eq!(
        (view.tasks[0].what.as_str(), view.tasks[0].done.as_str()),
        ("Say why", "")
    );
    assert_eq!(view.tasks[1].state, TaskState::Unknown);
    assert_eq!(view.tasks[1].needs.as_ref().unwrap().answers[0].text, "This");
    assert_eq!(view.tasks[2].fix.as_ref().unwrap().task, Some(8));
    assert!(view.tasks[2].not_built.is_some() && view.parts[0].not_built.as_ref().unwrap().out);
    assert_eq!(view.parts[0].state, FeatureState::Running);
    assert_eq!(view.questions[0].needs.command.as_deref(), Some("ls"));
    assert_eq!((view.until, view.night[1].look, view.night[0].at), (Some(9), true, 7));
    assert_eq!(view.screens[0].real.as_ref().unwrap().at, 12.5);
    assert_eq!(view.result.unwrap().parts[0].how.as_deref(), Some("Open an order"));
}

#[test]
fn a_plan_reads_with_fields_it_does_not_know_or_misses() {
    let plan: BuildPlan = serde_json::from_value(serde_json::json!({
        "slug": "refunds", "title": "Refunds", "at": 1, "rev": "a1", "check": null, "tasks": 12, "mood": "good",
        "parts": [{ "id": "list", "name": "Refund list", "screens": [{ "id": "list", "version": 2,
            "versions": [{ "version": 2, "at": 3.5, "file": "list.v2.html" }] }],
            "tasks": [{ "n": 1, "name": "Send the money back", "first": true }] }],
        "decisions": [{ "id": "late", "what": "They can ask for 30 days." }], "newCheck": true,
        "before": [{ "id": "check-1", "kind": "check", "needs": { "text": "May it?", "command": "bun test" } }], "battery": true,
    }))
    .expect("reads");
    assert_eq!((plan.rev.as_str(), plan.new_check, plan.check), ("a1", true, None));
    assert_eq!(plan.parts[0].screens[0].versions[0].file, "list.v2.html");
    assert!(plan.parts[0].tasks[0].first && !plan.approved);
    assert_eq!(plan.decisions[0].what, "They can ask for 30 days.");
    assert!(plan.battery && plan.before[0].needs.command.is_some());
}

#[test]
fn what_you_do_with_a_plan_or_a_build_reads_as_the_server_takes_it() {
    let plan = [
        PlanAct::Change {
            part: Some("list".into()),
            screen: None,
            text: "Newest first".into(),
        },
        PlanAct::Settle {
            question: "check-1".into(),
            answer: "Run it".into(),
        },
        PlanAct::Approve {
            rev: "a1".into(),
            night: None,
        },
        PlanAct::Approve {
            rev: "a1".into(),
            night: Some(PlanNight {
                until: "07:00".into(),
                more: Some("Look for bugs".into()),
            }),
        },
    ];
    let want = serde_json::json!([
        { "op": "change", "part": "list", "text": "Newest first" },
        { "op": "settle", "question": "check-1", "answer": "Run it" },
        { "op": "approve", "rev": "a1" },
        { "op": "approve", "rev": "a1", "night": { "until": "07:00", "more": "Look for bugs" } },
    ]);
    assert_eq!(serde_json::to_value(plan).unwrap(), want);
    let build = [
        BuildAct::Check { line: None, run: true },
        BuildAct::SendBack {
            screen: "list".into(),
            text: "Wider".into(),
        },
        BuildAct::Problem {
            id: "screen-list".into(),
            again: true,
        },
        BuildAct::SetAside {
            task: Some(4),
            feature: None,
        },
        BuildAct::SetAside {
            task: None,
            feature: Some("form".into()),
        },
        BuildAct::Remove { feature: "day".into() },
        BuildAct::BuildRest,
        BuildAct::StartOver { task: 4 },
        BuildAct::Pause {
            now: false,
            feature: None,
        },
        BuildAct::Pause {
            now: false,
            feature: Some("list".into()),
        },
        BuildAct::Resume { feature: None },
        BuildAct::Stop,
        BuildAct::Set { helpers: 2 },
    ];
    let want = serde_json::json!([
        { "op": "check", "run": true },
        { "op": "send_back", "screen": "list", "text": "Wider" },
        { "op": "problem", "id": "screen-list", "again": true },
        { "op": "set_aside", "task": 4 },
        { "op": "set_aside", "feature": "form" },
        { "op": "remove", "feature": "day" },
        { "op": "build_rest" },
        { "op": "start_over", "task": 4 },
        { "op": "pause" },
        { "op": "pause", "feature": "list" },
        { "op": "resume" },
        { "op": "stop" },
        { "op": "set", "helpers": 2 },
    ]);
    assert_eq!(serde_json::to_value(build).unwrap(), want);
}

#[test]
fn a_look_at_the_open_page_reads_and_answers_as_the_server_does() {
    let asked = parse_message(r#"{"type":"look_at_page","id":"p1","chat":"c1","picture":true}"#).expect("parses");
    assert!(matches!(asked, ServerMessage::LookAtPage { id, chat, picture: true } if id == "p1" && chat == "c1"));
    let answer = ClientMessage::LookAtPageResult {
        id: "p1".into(),
        page: Some("Tasks".into()),
        text: Some("Later".into()),
        picture: Some("TWFu".into()),
        note: None,
        error: None,
    };
    assert_eq!(
        serde_json::to_value(answer).unwrap(),
        serde_json::json!({ "type": "look_at_page_result", "id": "p1", "page": "Tasks", "text": "Later", "picture": "TWFu" })
    );
}
