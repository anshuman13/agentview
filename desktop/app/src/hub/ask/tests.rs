use hubstore::sync::Row;
use serde_json::{Value, json};

use super::rules::{ask_text, guess_profile, is_question};
use crate::hub::time::at_hour;

fn row(v: Value) -> Row {
    v.as_object().unwrap().clone()
}

fn meeting(id: &str, starts: Option<i64>, profile: &str) -> Row {
    row(json!({ "id": id, "profile": profile, "deleted": 0, "title": id, "starts_at": starts }))
}

fn item() -> Row {
    row(json!({ "id": "i1", "profile": "work", "deleted": 0, "status": "open", "title": "Ship it" }))
}

#[test]
fn work_text_has_others_and_no_plans() {
    let now = at_hour(1_800_000_000_000, 0, 12);
    let mut sync = meeting("sync", Some(now - 86_400_000), "work");
    sync.insert("others".into(), json!(r#"[{"who":"Kim","what":"send the deck"}]"#));
    let out = ask_text("what next", "work", &[item()], &[sync], now);
    assert!(out.contains("My open items in Mordin:\n- [work] Ship it"));
    assert!(out.contains("Kim: send the deck"));
    assert!(out.contains("it belongs in Personal"));
    for w in ["web search", "opening hours", "personal meetings"] {
        assert!(!out.contains(w), "{w}");
    }
}

#[test]
fn personal_text_lists_plans_from_today_to_today_plus_3() {
    let now = at_hour(1_800_000_000_000, 0, 12);
    let at = |d: i64, h: i8| at_hour(now, d, h);
    let mut gone = meeting("deleted", Some(at(1, 11)), "personal");
    gone.insert("deleted".into(), json!(1));
    let meetings = [
        meeting("late", Some(at(3, 23)), "personal"),
        meeting("earlier-today", Some(at(0, 8)), "personal"),
        meeting("tomorrow", Some(at(1, 9)), "personal"),
        meeting("too-far", Some(at(4, 0)), "personal"),
        meeting("work", Some(at(1, 10)), "work"),
        gone,
        meeting("no-start", None, "personal"),
    ];
    let out = ask_text("plans?", "personal", &[item()], &meetings, now);
    let plans: Vec<&str> = out
        .lines()
        .filter(|l| l.starts_with("- ") && l.contains(':') && !l.contains('['))
        .filter_map(|l| l.split(' ').next_back())
        .collect();
    assert_eq!(plans, ["earlier-today", "tomorrow", "late"]);
    assert!(out.ends_with("Change the calendar only after I confirm."));
    assert!(!out.contains("Linear"));
}

#[test]
fn questions() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/question.json");
    let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    for c in cases {
        assert_eq!(is_question(c["text"].as_str().unwrap()), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn profiles() {
    assert_eq!(guess_profile("book a hotel", &[], "work", 0), "personal");
    assert_eq!(guess_profile("review the deploy", &[], "personal", 0), "work");
    assert_eq!(guess_profile("lunch", &[], "work", 0), "work");
}
