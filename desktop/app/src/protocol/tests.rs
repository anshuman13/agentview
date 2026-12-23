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
            { "state": "empty", "x": 52.3, "y": 4.0, "under": "Add", "text": "One button" }] },
        { "op": "send", "screen": "work", "version": 2, "text": "iterate" },
        { "op": "accept", "screen": "work" },
        { "op": "back", "screen": "work", "text": "Wider" },
    ]);
    assert_eq!(serde_json::to_value(acts).unwrap(), want);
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
        json(ClientMessage::NewIn { cwd: "/w/x".into() }),
        r#"{"type":"new_session","cwd":"/w/x"}"#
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
            note: None
        }),
        r#"{"type":"permission","id":"p","allow":true}"#
    );
    assert_eq!(
        json(ClientMessage::Permission {
            id: "p".into(),
            allow: false,
            always: false,
            note: Some("Use pnpm".into())
        }),
        r#"{"type":"permission","id":"p","allow":false,"note":"Use pnpm"}"#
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
