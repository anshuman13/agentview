use serde_json::{Value, json};

use super::rules::{Line, List};
use crate::protocol::{BuildRun, LiveChat};
use crate::sidebar::{NeedsRow, RowState, row_state};

fn line(chat: Value, builds: &Value) -> Line {
    let chat: LiveChat = serde_json::from_value(chat).unwrap();
    let builds: Vec<BuildRun> = serde_json::from_value(builds.clone()).unwrap();
    Line::of(&NeedsRow::new("s1", &chat), row_state(&chat).unwrap(), &builds)
}

#[test]
fn a_row_says_what_the_chat_asks_or_last_did() {
    let says = |chat: Value| line(chat, &json!([])).text;
    let question =
        json!({ "kind": "question", "id": "q", "questions": [{ "question": "Which port?", "options": [] }] });
    let bash = json!({ "kind": "permission", "id": "p", "toolName": "Bash", "title": "Can it run this command?", "input": { "command": "bun test\nls" } });
    let plan =
        json!({ "kind": "permission", "id": "p", "toolName": "ExitPlanMode", "title": "", "input": { "plan": "# A" } });
    assert_eq!(
        says(json!({ "id": "a", "pending": 1, "ask": "Question", "request": question })),
        "Which port?"
    );
    assert_eq!(
        says(json!({ "id": "a", "pending": 1, "ask": "Can it run this command?", "request": bash })),
        "Can it run this command? bun test"
    );
    assert_eq!(
        says(json!({ "id": "a", "pending": 1, "ask": "Plan approval", "request": plan })),
        "Plan approval"
    );
    let waits = json!({ "kind": "build", "state": "paused", "needsYou": true, "why": "Waits for approval" });
    assert_eq!(says(json!({ "id": "a", "run": waits })), "Waits for approval");
    assert_eq!(says(json!({ "id": "a", "pending": 1 })), "Needs you");
    assert_eq!(
        says(json!({ "id": "a", "failed": true, "unseen": true, "last": "Old" })),
        "Failed"
    );
    assert_eq!(
        says(json!({ "id": "a", "unseen": true, "last": "\nFixed it.\nMore" })),
        "Fixed it."
    );
    assert_eq!(says(json!({ "id": "a", "unseen": true })), "Finished");
}

#[test]
fn a_permission_is_asked_with_the_shared_words() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/ask-words.json");
    let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    for c in &cases {
        let chat = json!({ "id": "a", "pending": 1, "request": c["request"] });
        assert_eq!(line(chat, &json!([])).text, c["line"], "{}", c["name"]);
    }
}

#[test]
fn a_running_row_says_what_it_works_on_and_how_far_it_is() {
    let builds = json!([{ "id": "r1", "kind": "build", "chatId": "a", "state": "running", "why": "", "task": "Add the export" }]);
    let run = json!({ "id": "r1", "kind": "build", "state": "running", "progress": "7 of 18" });
    let l = line(
        json!({ "id": "a", "cwd": "/code/shop/", "status": "Working", "agents": 2, "run": run }),
        &builds,
    );
    assert_eq!(
        (l.text.as_str(), l.progress.as_str(), l.project.as_str()),
        ("Add the export", "7 of 18 · 2 agents", "shop")
    );
    let l = line(
        json!({ "id": "a", "running": true, "status": "Working", "now": { "text": "Reads the tests", "at": 1 },
            "todos": { "done": 1, "total": 4 }, "agents": 1 }),
        &json!([]),
    );
    assert_eq!(
        (l.text.as_str(), l.progress.as_str()),
        ("Reads the tests", "1 of 4 · 1 agent")
    );
}

#[test]
fn rows_keep_their_places_while_the_list_is_open() {
    let line = |row: &str| Line {
        row: row.into(),
        title: row.into(),
        state: RowState::Finished,
        project: String::new(),
        text: String::new(),
        progress: String::new(),
    };
    let lines = |rows: &str| rows.split(' ').map(line).collect::<Vec<_>>();
    let mut list = List::default();
    let mut take = |rows: &str| {
        let changed = list.take(lines(rows));
        let shown: Vec<&str> = list.rows.iter().map(|l| l.row.as_str()).collect();
        (shown.join(" "), list.more, changed)
    };
    assert_eq!(take("a b"), ("a b".into(), 0, true));
    assert_eq!(take("b a"), ("a b".into(), 0, false));
    // The newest finished one would go first when the page opens.
    assert_eq!(take("d c b a"), ("a b d".into(), 1, true));
    assert_eq!(take("c b a d"), ("a b d".into(), 1, false));
    assert_eq!(take("c d a"), ("a d c".into(), 0, true));
    // One that comes back goes last.
    assert_eq!(take("b c d a"), ("a d c".into(), 1, true));
}
