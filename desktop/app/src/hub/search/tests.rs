use std::collections::HashMap;

use hubstore::sync::Row;
use serde_json::{Value, json};

use super::rules::{
    Data, Hit, SCOPES, hit_meta, names_profile, parse_recent, remember, search_all, search_marks, search_wiki_jobs,
    shown_scope, snippet,
};

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn rows(v: &Value) -> Vec<Row> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|r| r.as_object().unwrap().clone())
        .collect()
}

fn strings(v: &Value) -> Vec<String> {
    serde_json::from_value(v.clone()).unwrap_or_default()
}

#[test]
fn search_marks_cases() {
    for c in fixture("search-marks")["cases"].as_array().unwrap() {
        let row = c["row"].as_object().unwrap().clone();
        let (title, snip) = search_marks(&row, c["query"].as_str().unwrap());
        let snip = snip.map_or(Value::Null, |(text, hits)| json!({ "text": text, "hits": hits }));
        assert_eq!(
            (json!(title), snip),
            (c["title"].clone(), c["snip"].clone()),
            "{}",
            c["name"]
        );
    }
}

#[test]
fn search_recent_cases() {
    let fx = fixture("search-recent");
    for c in fx["query"]
        .as_array()
        .unwrap()
        .iter()
        .chain(fx["open"].as_array().unwrap())
    {
        let got = remember(&strings(&c["list"]), c["value"].as_str().unwrap());
        assert_eq!(got, strings(&c["out"]), "{}", c["name"]);
    }
    for c in fx["parse"].as_array().unwrap() {
        let r = parse_recent(c["json"].as_str().unwrap());
        assert_eq!(json!(r.queries), c["out"]["queries"], "{}", c["name"]);
    }
}

#[test]
fn wiki_job_search_cases() {
    for c in fixture("wiki-job-search")["cases"].as_array().unwrap() {
        let (pages, claims, jobs) = (rows(&c["pages"]), rows(&c["claims"]), rows(&c["jobs"]));
        let r = search_wiki_jobs(
            pages.iter().collect(),
            claims.iter().collect(),
            jobs.iter().collect(),
            &strings(&c["words"]),
            &strings(&c["people"]),
        );
        let keys = |rs: Vec<&Row>| rs.iter().map(|r| r["key"].clone()).collect::<Vec<_>>();
        let got = json!({ "pages": keys(r.pages), "claims": keys(r.claims), "jobs": keys(r.jobs) });
        assert_eq!(got, c["out"], "{}", c["name"]);
    }
}

#[test]
fn snippet_cuts_around_the_first_hit() {
    let long = format!("{} budget {}", "a ".repeat(40), "b ".repeat(40));
    let s = snippet(&["budget".into()], &["", &long]);
    assert!(
        s.starts_with("...") && s.ends_with("...") && s.contains("budget"),
        "{s}"
    );
    assert_eq!(snippet(&["x".into()], &["none"]), "");
}

fn row(v: Value) -> Row {
    let mut r = json!({ "profile": "work", "deleted": 0, "updated_at": 0 })
        .as_object()
        .unwrap()
        .clone();
    r.extend(v.as_object().unwrap().clone());
    r
}

fn ids(g: &super::rules::Group) -> Vec<&str> {
    g.hits.iter().map(|h| h.id.as_str()).collect()
}

#[test]
fn search_all_groups_hits() {
    let items = [
        json!({ "id": "i1", "title": "Send budget", "status": "open" }),
        json!({ "id": "i2", "title": "Budget gone", "status": "dismissed" }),
        json!({ "id": "i4", "title": "Budget point", "status": "point" }),
        json!({ "id": "i3", "title": "Other", "status": "open" }),
    ]
    .map(row);
    let meetings = [row(
        json!({ "id": "m1", "title": "Planning", "starts_at": 1, "summary": "We agreed the budget is fixed" }),
    )];
    let facts = [
        row(json!({ "id": "f1", "page_id": "p1", "text": "Budget owner is Sam" })),
        row(json!({ "id": "f2", "page_id": "p1", "text": "Budget old", "superseded_by": "f1" })),
    ];
    let pages = [row(json!({ "id": "p1", "title": "Budget page" }))];
    let jobs = [row(
        json!({ "id": "j1", "name": "Digest", "prompt": "Summarise the budget" }),
    )];
    let data = Data {
        items: &items,
        meetings: &meetings,
        facts: &facts,
        pages: &pages,
        jobs: &jobs,
    };
    let r = search_all(&data, "budget", &HashMap::new(), 0);
    assert_eq!(ids(&r.tasks), ["i1"]);
    assert_eq!(ids(&r.meetings), ["m1"]);
    assert_eq!(ids(&r.wiki), ["p1", "f1"]);
    assert_eq!(ids(&r.jobs), ["j1"]);
    assert_eq!(r.total, 5);
    assert_eq!(search_all(&data, "  ", &HashMap::new(), 0).total, 0);
}

#[test]
fn an_empty_scope_shows_all() {
    for c in fixture("task-search")["scopes"].as_array().unwrap() {
        let scope = SCOPES.iter().find(|s| json!(s.0) == c["scope"]).unwrap().0;
        let hits = c["hits"].as_u64().unwrap() as usize;
        assert_eq!(json!(shown_scope(scope, hits)), c["out"], "{}", c["name"]);
    }
}

#[test]
fn work_is_named_only_beside_personal() {
    let hit = |profile: &str| Hit {
        profile: profile.into(),
        state: Some("Note".into()),
        ..Hit::default()
    };
    let meta = |hits: &[Hit]| -> Vec<String> {
        let named = names_profile(hits.iter());
        hits.iter().map(|h| hit_meta(h, named)).collect()
    };
    assert_eq!(meta(&[hit("work"), hit("work")]), ["Note", "Note"]);
    assert_eq!(
        meta(&[hit("work"), hit("personal")]),
        ["Work \u{b7} Note", "Personal \u{b7} Note"]
    );
}

#[test]
fn a_due_day_without_a_time_shows_no_clock() {
    let now = crate::hub::time::parse("2026-12-22T14:00:00").unwrap();
    let due = |at: &str| {
        let items = [row(json!({ "id": "i", "title": "Budget", "status": "open", "at": at }))];
        let data = Data {
            items: &items,
            meetings: &[],
            facts: &[],
            pages: &[],
            jobs: &[],
        };
        let found = search_all(&data, "budget", &HashMap::new(), now);
        found.tasks.hits[0].state.clone().unwrap()
    };
    assert_eq!(due("2026-12-22T00:00:00"), "Due today");
    assert_eq!(due("2026-12-23T00:00:00"), "Due tomorrow");
    assert_eq!(due("2026-12-22T16:30:00"), "Due 16:30");
}
