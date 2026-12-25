use super::rules::joined;
use super::*;
use crate::protocol::{ChatEvent, Earlier, Sending, ServerMessage, parse_message};
use serde::Deserialize;
use serde::de::DeserializeOwned;

fn cases<T: DeserializeOwned>(name: &str) -> Vec<T> {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).expect("fixture")).expect("fixture shape")
}

fn ev(id: &str) -> ChatEvent {
    ChatEvent::User {
        id: id.into(),
        text: String::new(),
        at: id[1..].parse().unwrap_or(0),
        stopping: false,
        queued: false,
        voice: false,
        mid_turn: false,
        removable: false,
        already_read: false,
        sending: Sending::Taken,
    }
}

fn evs(ids: &[String]) -> Vec<ChatEvent> {
    ids.iter().map(|id| ev(id)).collect()
}

fn ids(events: &[ChatEvent]) -> Vec<String> {
    events.iter().filter_map(|e| e.id().map(str::to_owned)).collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeCase {
    name: String,
    held: Vec<String>,
    held_earlier: u64,
    tail: Vec<String>,
    earlier: u64,
    expected: Vec<String>,
    expected_earlier: u64,
}

#[derive(Deserialize)]
struct PartCase {
    name: String,
    part: Vec<String>,
    earlier: u64,
    later: u64,
    live: Vec<String>,
    #[serde(default)]
    times: std::collections::HashMap<String, i64>,
    expected: Option<PartJoined>,
}

#[derive(Debug, PartialEq, Deserialize)]
struct PartJoined {
    events: Vec<String>,
    earlier: u64,
}

#[test]
fn part_cases() {
    for c in cases::<PartCase>("chat-part") {
        let said = |id: &String| {
            let at = c.times.get(id).copied().or_else(|| id.parse().ok()).unwrap_or(0);
            serde_json::from_value(serde_json::json!({ "kind": "user", "id": id, "text": "", "at": at })).unwrap()
        };
        let part = Earlier {
            events: c.part.iter().map(said).collect(),
            earlier: c.earlier,
            later: c.later,
        };
        let live: Vec<ChatEvent> = c.live.iter().map(said).collect();
        let got = joined(&part, &live).map(|(events, earlier)| PartJoined {
            events: ids(&events),
            earlier,
        });
        assert_eq!(got, c.expected, "{}", c.name);
    }
}

#[test]
fn merge_tail_cases() {
    for c in cases::<MergeCase>("merge-tail") {
        let (events, earlier) = merge_tail(&evs(&c.held), c.held_earlier, evs(&c.tail), c.earlier);
        assert_eq!(ids(&events), c.expected, "{}", c.name);
        assert_eq!(earlier, c.expected_earlier, "{}", c.name);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrimCase {
    name: String,
    events: Vec<String>,
    earlier: u64,
    max: usize,
    keep: usize,
    expected: Vec<String>,
    expected_earlier: u64,
}

#[test]
fn trim_held_cases() {
    for c in cases::<TrimCase>("trim-held") {
        let (mut events, mut earlier) = (evs(&c.events), c.earlier);
        trim_held(&mut events, &mut earlier, c.max, c.keep);
        assert_eq!(ids(&events), c.expected, "{}", c.name);
        assert_eq!(earlier, c.expected_earlier, "{}", c.name);
    }
}

#[derive(Deserialize)]
struct HeldCase {
    name: String,
    held: Option<Vec<String>>,
    keys: Vec<String>,
    expected: Vec<String>,
}

#[test]
fn held_order_cases() {
    for c in cases::<HeldCase>("held-order") {
        assert_eq!(
            held_order(&c.held.unwrap_or_default(), &c.keys),
            c.expected,
            "{}",
            c.name
        );
    }
}

#[derive(Deserialize)]
struct OrderStep {
    now: Vec<String>,
    expected: Vec<String>,
}

#[derive(Deserialize)]
struct OrderCase {
    name: String,
    held: Vec<String>,
    steps: Vec<OrderStep>,
}

#[test]
fn session_order_cases() {
    for c in cases::<OrderCase>("session-order") {
        let mut held = c.held;
        for s in c.steps {
            with_new(&mut held, &s.now);
            assert_eq!(held_order(&held, &s.now), s.expected, "{}", c.name);
        }
    }
}

#[test]
fn a_stream_that_is_back_ends_only_the_not_connected_line() {
    let left = |line: &str| {
        let mut failed = Some(("a".to_owned(), line.to_owned()));
        relinked(&mut failed);
        failed.map(|(_, line)| line)
    };
    assert_eq!(left(NOT_CONNECTED), None);
    assert_eq!(left("This chat was closed").as_deref(), Some("This chat was closed"));
    assert_eq!(left(crate::net::NO_ANSWER).as_deref(), Some(crate::net::NO_ANSWER));
}

#[test]
fn an_ask_sent_again_unchanged_keeps_its_id() {
    let failed = ("What is due?".to_owned(), "1".to_owned());
    assert_eq!(ask_id(Some(&failed), "What is due?"), "1");
    assert_ne!(ask_id(Some(&failed), "What is new?"), "1");
    assert_ne!(ask_id(None, "What is due?"), ask_id(None, "What is due?"));
}

fn assistant(text: &str) -> ChatEvent {
    ChatEvent::Assistant {
        id: "a1".into(),
        text: text.into(),
        streaming: true,
        at: 0,
        parent: None,
    }
}

fn text(e: &ChatEvent) -> &str {
    match e {
        ChatEvent::Assistant { text, .. } => text,
        _ => panic!("not assistant"),
    }
}

#[test]
fn append_adds_only_the_new_part() {
    assert_eq!(
        text(&append_to(&assistant("Hello"), 3, "lo world").unwrap()),
        "Hello world"
    );
    assert_eq!(text(&append_to(&assistant("Hello"), 5, "!").unwrap()), "Hello!");
    assert!(append_to(&assistant("Hello"), 6, "x").is_none());
    assert!(append_to(&assistant("Hello"), 2, "llo").is_none());
    assert!(append_to(&ev("u1"), 0, "x").is_none());
}

#[test]
fn append_counts_utf16_units_as_js() {
    // "a😀" is 3 UTF-16 units; the server's offset 3 means the end of the held text.
    assert_eq!(text(&append_to(&assistant("a😀"), 3, "é").unwrap()), "a😀é");
    assert_eq!(text(&append_to(&assistant("a😀"), 1, "😀ok").unwrap()), "a😀ok");
}

fn msg(json: &str) -> ServerMessage {
    parse_message(json).expect("parses")
}

fn init(earlier: u64, ids: &[&str]) -> ServerMessage {
    let events: Vec<String> = ids
        .iter()
        .map(|id| format!(r#"{{"id":"{id}","kind":"user","text":"","at":{}}}"#, &id[1..]))
        .collect();
    msg(&format!(
        r#"{{"type":"init","state":{{"session":{{"id":"c1"}},"events":[{}],"earlier":{earlier}}}}}"#,
        events.join(",")
    ))
}

#[test]
fn events_wait_for_init_and_replace_by_id() {
    let mut c = Chats::new();
    let event = r#"{"type":"event","event":{"id":"e9","kind":"assistant","text":"hi","at":9}}"#;
    assert!(!c.apply(msg(event)).any());
    c.apply(init(0, &["e1", "e2"]));
    assert_eq!(c.apply(msg(event)).events, ["e9"]);
    let grown = c.apply(msg(r#"{"type":"append","id":"e9","offset":2,"text":" there"}"#));
    assert_eq!((grown.grown, grown.events), (vec!["e9".to_owned()], vec![]));
    let done = c.apply(msg(
        r#"{"type":"event","event":{"id":"e9","kind":"assistant","text":"done","at":9}}"#,
    ));
    assert_eq!(done.events, ["e9"]);
    assert_eq!(ids(&c.events), ["e1", "e2", "e9"]);
    assert_eq!(text(&c.events[2]), "done");
}

#[derive(Deserialize)]
#[serde(untagged)]
enum SentStep {
    Send {
        send: String,
    },
    Taken {
        taken: String,
        now: i64,
    },
    Failed {
        failed: String,
    },
    Event {
        event: String,
        unsent: Option<String>,
    },
    Init {
        init: Vec<String>,
        chat: Option<String>,
        now: i64,
    },
}

#[test]
fn sent_message_cases() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        start: Vec<String>,
        steps: Vec<SentStep>,
        want: Vec<String>,
    }
    let init = |chat: &str, ids: &[String]| {
        let events: Vec<_> = ids
            .iter()
            .map(|id| serde_json::json!({ "kind": "user", "id": id, "text": "", "at": 1 }))
            .collect();
        msg(
            &serde_json::json!({ "type": "init", "state": { "session": { "id": chat }, "events": events } })
                .to_string(),
        )
    };
    for c in cases::<Case>("sent-message") {
        let mut chats = Chats::new();
        chats.apply_at(init("a", &c.start), 0);
        for step in c.steps {
            match step {
                SentStep::Send { send } => chats.send(&send, "hi", false, 0),
                SentStep::Taken { taken, now } => chats.sent(&taken, now),
                SentStep::Failed { failed } => {
                    chats.unsend(&failed);
                }
                SentStep::Event { event, unsent } => {
                    let kind = if unsent.is_some() { "system" } else { "user" };
                    let event = serde_json::json!({ "kind": kind, "id": event, "text": "", "at": 1, "unsent": unsent });
                    chats.apply_at(
                        msg(&serde_json::json!({ "type": "event", "event": event }).to_string()),
                        0,
                    );
                }
                SentStep::Init { init: ids, chat, now } => {
                    chats.apply_at(init(chat.as_deref().unwrap_or("a"), &ids), now);
                }
            }
        }
        let shown: Vec<String> = chats
            .events
            .iter()
            .map(|e| format!("{}{}", if e.sending() { "~" } else { "" }, e.id().unwrap_or_default()))
            .collect();
        assert_eq!(shown, c.want, "{}", c.name);
    }
}

#[test]
fn reconnect_keeps_paged_events_and_page_prepends() {
    let mut c = Chats::new();
    c.apply(init(4, &["e5", "e6"]));
    assert!(c.prepend(
        "e5",
        Earlier {
            events: evs(&["e3".into(), "e4".into()]),
            earlier: 2,
            later: 0,
        }
    ));
    assert!(!c.prepend("e9", Earlier::default()));
    c.apply(init(4, &["e5", "e6", "e7"]));
    assert_eq!(ids(&c.events), ["e3", "e4", "e5", "e6", "e7"]);
    assert_eq!(c.earlier, 2);
    // An event older than the held page waits for that page.
    let old = c.apply(msg(
        r#"{"type":"event","event":{"id":"e1","kind":"user","text":"","at":1}}"#,
    ));
    assert!(!old.any());
}

#[test]
fn pending_live_and_session_merge() {
    let mut c = Chats::new();
    c.apply(init(0, &[]));
    let q = r#"{"type":"pending","request":{"kind":"question","id":"q1","questions":[]}}"#;
    c.apply(msg(q));
    c.apply(msg(q));
    assert_eq!(c.pending.len(), 1);
    c.apply(msg(r#"{"type":"resolved","id":"q1"}"#));
    assert!(c.pending.is_empty());
    c.apply(msg(r#"{"type":"session","session":{"running":true,"pr":7}}"#));
    assert_eq!((c.session.id.as_str(), c.session.running), ("c1", Some(true)));
    assert!(c.session.rest.contains_key("pr"));
    c.apply(msg(r#"{"type":"live","chats":[{"id":"a"},{"id":"b"}]}"#));
    c.apply(msg(
        r#"{"type":"live","chats":[{"id":"n"},{"id":"b","running":true},{"id":"a"}]}"#,
    ));
    let rows: Vec<_> = c.rows().map(|r| r.id.as_str()).collect();
    assert_eq!(rows, ["n", "a", "b"]);
}
