use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::groups::Folder;
use super::marks::{mark_of, where_of};
use super::rules::{can_undo, given, learned, reach_line, undone};
use super::view::folder_line;
use crate::hub::wiki::tests::{fixture, list, row, rows};
use crate::net::MemoryFile;

const DAY: i64 = 86_400_000;

fn fact(v: Value) -> Row {
    row(json!({ "profile": "work" }), &v)
}

#[test]
fn what_new_chats_get() {
    for c in list(&fixture("preferences")) {
        let facts = rows(&json!({}), &c["facts"]);
        let (got, _) = given(&facts, c["profile"].as_str().unwrap());
        let ids: Vec<&str> = got.iter().map(|f| text(f, "id")).collect();
        assert_eq!(json!(ids), c["expected"], "{}", c["name"]);
    }
    for c in list(&fixture("preferences-left")) {
        let facts = rows(&json!({}), &c["facts"]);
        let (_, left) = given(&facts, c["profile"].as_str().unwrap());
        assert_eq!(json!(left), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn the_page_says_how_many_reach_a_chat() {
    let short = |id: &str, profile: &str| {
        row(
            json!({ "text": "Short", "at": 9 }),
            &json!({ "id": id, "profile": profile }),
        )
    };
    let mut facts = vec![short("a", "work"), short("b", "personal")];
    assert_eq!(reach_line(&[], &["work"]), None);
    assert_eq!(reach_line(&facts, &["work"]).unwrap(), "It reaches new chats");
    assert_eq!(
        reach_line(&facts, &["work", "personal"]).unwrap(),
        "All 2 reach new chats"
    );
    facts.push(fact(json!({ "id": "long", "at": 1, "text": "x".repeat(6000) })));
    assert_eq!(
        reach_line(&facts, &["work", "personal"]).unwrap(),
        "2 of 3 reach new chats"
    );
}

#[test]
fn undo_shows_for_two_weeks_and_is_a_rejection() {
    let now = 100 * DAY;
    let said = |days: i64| fact(json!({ "id": "said:1", "at": now - days * DAY }));
    assert!(can_undo(&said(13), now));
    assert!(!can_undo(&said(14), now));
    assert!(!can_undo(&fact(json!({ "id": "learn:1", "at": now })), now));
    let c = undone(&said(1), now);
    assert_eq!(
        json!(c.patch),
        json!({ "state": "rejected", "decided_at": now, "reject_reason": "Undone" })
    );
    assert_eq!(
        json!(c.undo),
        json!({ "state": null, "decided_at": null, "reject_reason": null })
    );
}

#[test]
fn memory_marks() {
    for c in list(&fixture("memory-marks")) {
        let file: MemoryFile = serde_json::from_value(c["file"].clone()).unwrap();
        let facts = rows(&json!({}), &c["facts"]);
        let got = mark_of(
            &file,
            &facts,
            c["profile"].as_str().unwrap(),
            c["now"].as_i64().unwrap(),
        );
        let got = got.map(|m| json!({ "mark": m.name, "claim": m.claim }));
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn files_say_where_they_belong() {
    let at = |path: &str| {
        let file = MemoryFile {
            path: path.into(),
            ..MemoryFile::default()
        };
        where_of(&file, "/w/demo")
    };
    assert_eq!(at("/w/demo/AGENTS.md"), "Repo instructions");
    assert_eq!(at("/me/.claude/CLAUDE.md"), "Global instructions · .claude");
    assert_eq!(
        at("/me/.claude-work/projects/-w-demo/memory/git.md"),
        "Memory · .claude-work"
    );
}

#[test]
fn a_folder_says_what_it_has() {
    let line = |files: &[&str]| {
        let files: Vec<Value> = files
            .iter()
            .map(|p| json!({ "path": p, "name": "", "description": "" }))
            .collect();
        let folder: Folder = serde_json::from_value(json!({ "path": "/w", "files": files })).unwrap();
        folder_line(&folder)
    };
    assert_eq!(line(&["/w/CLAUDE.md"]), "Rules");
    assert_eq!(line(&["/m/a.md"]), "1 memory file");
    assert_eq!(
        line(&["/w/CLAUDE.md", "/m/a.md", "/m/b.md"]),
        "Rules and 2 memory files"
    );
}

#[test]
fn chat_learned() {
    for c in list(&fixture("chat-learned")) {
        let facts = rows(&json!({ "profile": "work" }), &c["facts"]);
        let got: Vec<Value> = learned(
            &facts,
            c["chat"].as_str().unwrap(),
            c["turn"].as_i64().unwrap(),
            c["running"].as_bool().unwrap(),
        )
        .iter()
        .map(|l| json!({ "id": text(&l.fact, "id"), "text": l.line() }))
        .collect();
        assert_eq!(json!(got), c["want"], "{}", c["name"]);
    }
}
