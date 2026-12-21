use gpui_kit::KeyContext;
use hubstore::sync::Row;
use serde_json::{Value, json};

use super::rules::{
    DayRow, TaskDay, add_check, group_order, task_day, task_group, task_origin, toggle_check, week_board, week_strip,
};
use super::search::{TASK_CHIPS, has_token, hit_state, match_hits, search_tasks, toggle_token};
use crate::hub::time::parse;

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn ms(v: &Value) -> Option<i64> {
    v.as_str().and_then(parse)
}

fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

fn day_rows(v: &Value) -> Vec<DayRow> {
    list(v)
        .iter()
        .map(|r| DayRow {
            key: r["key"].as_str().unwrap().into(),
            at: ms(&r["at"]),
            status: r["status"].as_str().map(Into::into),
            rank: r["rank"].as_f64(),
        })
        .collect()
}

#[test]
fn task_days() {
    for c in list(&fixture("task-days")["cases"]) {
        let out = match task_day(ms(&c["at"]), ms(&c["now"]).unwrap()) {
            TaskDay::NoDate => json!("nodate"),
            TaskDay::Overdue => json!("overdue"),
            TaskDay::Today => json!("today"),
            TaskDay::Later => json!("later"),
            TaskDay::Day(d) => json!(d),
        };
        let want = ms(&c["out"]).map_or(c["out"].clone(), |d| json!(d));
        assert_eq!(out, want, "{}", c["name"]);
    }
}

#[test]
fn week_strips() {
    for c in list(&fixture("week-strip")["cases"]) {
        let out = week_strip(
            &day_rows(&c["tasks"]),
            &day_rows(&c["meetings"]),
            ms(&c["now"]).unwrap(),
        );
        let want: Vec<(i64, usize, usize)> = list(&c["out"])
            .iter()
            .map(|o| {
                (
                    ms(&o["day"]).unwrap(),
                    o["tasks"].as_u64().unwrap() as usize,
                    o["meetings"].as_u64().unwrap() as usize,
                )
            })
            .collect();
        assert_eq!(out, want, "{}", c["name"]);
    }
}

#[test]
fn week_boards() {
    for c in list(&fixture("week-board")["cases"]) {
        let b = week_board(
            &day_rows(&c["tasks"]),
            &day_rows(&c["meetings"]),
            ms(&c["now"]).unwrap(),
        );
        let cols: Vec<Value> = b
            .columns
            .iter()
            .map(|col| json!({ "day": col.day, "tasks": col.tasks, "meetings": col.meetings }))
            .collect();
        let want: Vec<Value> = list(&c["out"]["columns"])
            .iter()
            .map(|o| json!({ "day": ms(&o["day"]).unwrap(), "tasks": o["tasks"], "meetings": o["meetings"] }))
            .collect();
        assert_eq!(cols, want, "{}", c["name"]);
        assert_eq!(
            json!({ "later": b.later, "nodate": b.nodate }),
            c["out"]["rest"],
            "{}",
            c["name"]
        );
    }
}

#[test]
fn task_groups() {
    for c in list(&fixture("task-groups")) {
        if let Some(groups) = c["groups"].as_array() {
            let names: Vec<String> = groups.iter().map(|g| g.as_str().unwrap().into()).collect();
            assert_eq!(json!(group_order(&names)), c["expected"], "{}", c["name"]);
            continue;
        }
        let t = &c["task"];
        let out = task_group(
            t["status"].as_str().unwrap_or(""),
            t["at"].as_i64(),
            t["group_name"].as_str(),
            c["endOfToday"].as_i64().unwrap(),
        );
        assert_eq!(json!(out), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn task_origins() {
    let fx = fixture("task-origin");
    for c in list(&fx["cases"]) {
        let r = &c["row"];
        let out = task_origin(
            r["meeting"].as_str(),
            r["source"].as_str().unwrap_or(""),
            r["people"].as_str().unwrap_or(""),
            |k| fx["meetings"][k].as_str().map(Into::into),
        );
        assert_eq!(out, c["out"].as_str().unwrap(), "{}", c["name"]);
    }
}

#[test]
fn task_checklist() {
    for c in list(&fixture("task-checklist")) {
        let text = c["text"].as_str().unwrap();
        let out = match c["toggle"].as_u64() {
            Some(n) => toggle_check(text, n as usize),
            None => add_check(text, c["add"].as_str().unwrap_or("")),
        };
        assert_eq!(out, c["expected"].as_str().unwrap(), "{}", c["name"]);
    }
}

fn rows(v: &Value) -> Vec<Row> {
    list(v).iter().map(|r| r.as_object().unwrap().clone()).collect()
}

fn ids(found: Vec<&Row>) -> Value {
    json!(found.iter().map(|r| r["id"].clone()).collect::<Vec<_>>())
}

#[test]
fn task_search() {
    let fx = fixture("task-search");
    let all = rows(&fx["rows"]);
    for c in list(&fx["cases"]) {
        assert_eq!(
            ids(search_tasks(&all, c["query"].as_str().unwrap(), 0)),
            c["ids"],
            "{}",
            c["name"]
        );
    }
    let f = &fx["filters"];
    let (all, now) = (rows(&f["rows"]), ms(&f["now"]).unwrap());
    for c in list(&f["cases"]) {
        assert_eq!(
            ids(search_tasks(&all, c["query"].as_str().unwrap(), now)),
            c["ids"],
            "{}",
            c["name"]
        );
    }
    for c in list(&fx["highlight"]) {
        let hits = match_hits(c["text"].as_str().unwrap(), c["query"].as_str().unwrap());
        assert_eq!(json!(hits), c["hits"], "{}", c["name"]);
    }
    let s = &fx["states"];
    for c in list(&s["cases"]) {
        let row = c["row"].as_object().unwrap();
        let out = hit_state(row, s["now"].as_i64().unwrap(), |t| t.to_string(), |t| t.to_string());
        assert_eq!(json!(out), c["state"], "{}", c["name"]);
    }
    let labels: Vec<Value> = TASK_CHIPS
        .iter()
        .map(|(t, l)| json!({ "token": t, "label": l }))
        .collect();
    assert_eq!(json!(labels), fx["chips"]["labels"]);
    for c in list(&fx["chips"]["cases"]) {
        let out = toggle_token(c["query"].as_str().unwrap(), c["token"].as_str().unwrap());
        assert_eq!(out, c["out"].as_str().unwrap(), "{}", c["name"]);
        let on: Vec<&str> = TASK_CHIPS.iter().map(|c| c.0).filter(|t| has_token(&out, t)).collect();
        assert_eq!(json!(on), c["on"], "{}", c["name"]);
    }
}

#[test]
fn typing_in_a_field_is_not_a_list_key() {
    let at = |names: &[&str]| -> Vec<KeyContext> { names.iter().map(|n| KeyContext::parse(n).unwrap()).collect() };
    let (list, field) = (at(&["TaskList"]), at(&["TaskList", "Input"]));
    for b in super::bindings() {
        let when = b.predicate().unwrap();
        let key = b.keystrokes()[0].inner().key.clone();
        assert!(when.eval(&list), "{key} in the list");
        let kept = matches!(key.as_str(), "up" | "down" | "enter" | "escape");
        assert_eq!(when.depth_of(&field).is_some(), kept, "{key} in a field");
    }
}
