use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::ask::{Ask, Doubt, approved, ask, corrected, from, keep_both, keep_one, more_wait, still_true, written};
use super::groups::Folder;
use super::marks::{mark_of, where_of};
use super::rules::{can_undo, given, learned, undone};
use super::view::folder_line;
use crate::hub::wiki::tests::{fixture, list, row, rows};
use crate::net::MemoryFile;
use crate::time::{at_time, parse};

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
        .map(|l| json!({ "id": text(&l.fact, "id"), "head": l.head() }))
        .collect();
        assert_eq!(json!(got), c["want"], "{}", c["name"]);
    }
}

// The times in the cases are local ones.
fn timed(v: &Value) -> Row {
    let mut v = v.clone();
    for k in ["at", "used_at"] {
        if let Some(at) = at_time(v.get(k)) {
            v[k] = json!(at);
        }
    }
    if let Some(at) = at_time(v.get("made")) {
        v["field_times"] = json!(json!({ "added_by": at }).to_string());
    }
    if let Some(d) = v.get("doubt").cloned() {
        let mut d = d;
        for k in ["at", "settled"] {
            if let Some(at) = at_time(d.get(k)) {
                d[k] = json!(at);
            }
        }
        v["doubt"] = json!(d.to_string());
    }
    if let Some(s) = v.get("sources").cloned() {
        v["sources"] = json!(s.to_string());
    }
    fact(v)
}

fn now_of(f: &Value) -> i64 {
    parse(f["now"].as_str().unwrap()).unwrap()
}

#[test]
fn the_page_asks_one_thing() {
    let f = fixture("memory-ask");
    let now = now_of(&f);
    let id = |f: &Row| text(f, "id").to_owned();
    for c in list(&f["cases"]) {
        let facts: Vec<Row> = list(&c["facts"]).iter().map(timed).collect();
        let first = c["first"].as_str().map(|id| format!("work:{id}"));
        let got = match ask(&facts, first.as_deref(), now) {
            Ask::First => json!({ "kind": "first" }),
            Ask::Nothing => json!({ "kind": "nothing" }),
            Ask::Suggested { fact, old } => {
                json!({ "kind": "suggested", "of": [id(&fact)], "old": old.map(|o| id(&o)) })
            }
            Ask::Disagree { new, old } => json!({ "kind": "disagree", "of": [id(&new), id(&old)] }),
            Ask::Old { fact, why } => json!({ "kind": "old", "of": [id(&fact)], "why": why }),
        };
        assert_eq!(got, c["want"], "{}", c["name"]);
    }
    for c in list(&f["more"]) {
        assert_eq!(json!(more_wait(c["n"].as_u64().unwrap() as usize)), c["want"]);
    }
}

#[test]
fn a_memory_says_where_it_came_from() {
    let f = fixture("memory-from");
    for c in list(&f["cases"]) {
        let got = from(&timed(&c["fact"]), now_of(&f));
        assert_eq!(
            json!({ "head": got.head, "words": got.words }),
            json!({ "head": c["head"], "words": c["words"] }),
            "{}",
            c["name"]
        );
    }
}

// The rows after the changes, as the copy holds them.
fn after(mut facts: Vec<Row>, changes: &[crate::hub::undo::Change]) -> Vec<Row> {
    for c in changes {
        let i = facts.iter().position(|f| text(f, "id") == text(&c.row, "id"));
        let i = i.unwrap_or_else(|| {
            facts.push(c.row.clone());
            facts.len() - 1
        });
        facts[i].extend(c.patch.clone());
    }
    facts
}

#[test]
fn an_answer_ends_the_question() {
    let now = 1000 * DAY;
    let open = |id: &str, t: &str, at: i64| fact(json!({ "id": id, "text": t, "at": at }));
    let ten = open("ten", "The shop opens at 10:00 on Saturdays.", now - DAY);
    let mut nine = open("nine", "The shop opens at 09:00 on Saturdays.", now - 2 * DAY);
    nine.insert("pinned".into(), json!(5));
    let both = vec![ten.clone(), nine.clone()];
    assert!(matches!(ask(&both, None, now), Ask::Disagree { .. }));
    let told = |facts: &[Row]| -> Vec<String> {
        given(facts, "work")
            .0
            .iter()
            .map(|f| text(f, "text").to_owned())
            .collect()
    };

    let kept = after(both.clone(), &keep_one(&ten, &nine, now));
    assert_eq!(told(&kept), ["The shop opens at 10:00 on Saturdays."]);
    assert!(kept[0]["pinned"] == now);
    let kept = after(both.clone(), &[keep_both(&ten, &nine)]);
    assert_eq!((told(&kept).len(), ask(&kept, None, now)), (2, Ask::Nothing));
    let new = written(
        "new".into(),
        "It opens at 10:00, in December at 09:00",
        "work",
        &[&ten, &nine],
        now,
    );
    let again = after(both, &new);
    assert_eq!(told(&again), ["It opens at 10:00, in December at 09:00"]);
    assert_eq!(ask(&again, None, now), Ask::Nothing);

    // Still true, and other words, are not asked about again.
    let mut port = open("port", "The test shop runs on port 4000.", now - DAY);
    port.insert(
        "doubt".into(),
        json!(json!({ "at": now - DAY, "found": "it runs on port 4100" }).to_string()),
    );
    assert!(matches!(ask(std::slice::from_ref(&port), None, now), Ask::Old { .. }));
    for answer in [still_true(&port, now), corrected(&port, "It runs on port 4100.", now)] {
        let left = after(vec![port.clone()], &[answer]);
        assert_eq!(
            Doubt::of(&left[0]),
            Doubt {
                settled: Some(now),
                ..Doubt::default()
            }
        );
        assert_eq!(ask(&left, None, now + 2 * DAY), Ask::Nothing);
    }

    // Approved with your words, it takes the old one's place.
    let old = open("old", "Show prices without tax", now - DAY);
    let asks =
        fact(json!({ "id": "a", "text": "Show prices with tax", "state": "proposed", "replaces": "old", "at": now }));
    let facts = vec![old, asks.clone()];
    let changes = approved(&asks, Some("Show all prices with tax"), &facts, now);
    assert_eq!(told(&after(facts, &changes)), ["Show all prices with tax"]);
}
