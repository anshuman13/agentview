use std::cell::RefCell;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::local::{LocalStore, Reply};
use crate::sync::*;

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).expect("fixture")).expect("fixture shape")
}

fn obj(v: Value) -> Row {
    v.as_object().cloned().expect("object")
}

fn local_row(over: Value) -> Row {
    let mut r: Row = fields("items")
        .into_iter()
        .map(|f| (f.to_string(), Value::Null))
        .collect();
    r.extend(obj(
        json!({"id": "id1", "profile": "work", "version": 1, "updated_at": 1000, "deleted": 0, "dirty": 0,
        "field_times": "{}"}),
    ));
    r.extend(obj(over));
    r
}

fn hub_change(over: Value, fields_in: Value) -> PulledChange {
    let mut v = obj(
        json!({"table": "items", "id": "id1", "profile": "work", "deleted": false, "updated_at": 1000,
        "version": 2, "field_times": {}}),
    );
    v.extend(obj(over));
    let mut f: Row = fields("items")
        .into_iter()
        .map(|f| (f.to_string(), Value::Null))
        .collect();
    f.extend(obj(fields_in));
    v.insert("fields".into(), Value::Object(f));
    PulledChange::parse(&Value::Object(v)).expect("valid change")
}

fn times(r: &Row) -> Times {
    parse_times(r.get("field_times"))
}

#[test]
fn tables_fixture_gives_the_synced_tables_only() {
    let all = fixture("tables");
    for t in TABLES {
        assert_eq!(json!(fields(t)), all[t], "{t}");
    }
    for t in ["people", "links", "embeddings"] {
        assert!(all.get(t).is_some() && table_fields(t).is_none(), "{t}");
    }
}

#[test]
fn reopen_patch_cases() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        tags: Option<String>,
        status: String,
        expected: Reopen,
        toast: Option<String>,
    }
    let cases: Vec<Case> = serde_json::from_value(fixture("reopen-patch")).unwrap();
    for c in cases {
        let got = reopen_patch(c.tags.as_deref(), &c.status);
        assert_eq!(got, c.expected, "{}", c.name);
        if let Some(t) = c.toast {
            assert_eq!(restore_toast(&got.status), t, "{}", c.name);
        }
    }
}

#[test]
fn row_to_change_sends_deleted_with_its_own_time() {
    let row = local_row(json!({"deleted": 1, "updated_at": 3000, "field_times": r#"{"deleted":2000,"title":3000}"#}));
    let c = row_to_change(&row, "items");
    assert_eq!(c.deleted, Some(true));
    assert_eq!(c.updated_at, 2000);
    assert_eq!(c.field_times, Times::from([("title".into(), 3000)]));
}

#[test]
fn merge_takes_the_hub_value_on_a_tie() {
    let m = merge_incoming(
        Some(&local_row(
            json!({"title": "Local", "field_times": r#"{"title":1000}"#}),
        )),
        &hub_change(json!({"field_times": {"title": 1000}}), json!({"title": "Hub"})),
    );
    assert_eq!(m["title"], "Hub");
    assert_eq!(m["dirty"], 0);
}

#[test]
fn merge_each_field_on_its_own_time() {
    let m = merge_incoming(
        Some(&local_row(
            json!({"title": "Local title", "text": "Local text", "updated_at": 2000,
            "field_times": r#"{"title":2000,"text":1500}"#}),
        )),
        &hub_change(
            json!({"updated_at": 1800, "field_times": {"title": 1800, "text": 1800, "status": 1800}}),
            json!({"title": "Hub title", "text": "Hub text", "status": "open"}),
        ),
    );
    assert_eq!(
        (m["title"].as_str(), m["text"].as_str(), m["status"].as_str()),
        (Some("Local title"), Some("Hub text"), Some("open"))
    );
    let t = times(&m);
    assert_eq!(t["title"], 2000);
    assert!(fields("items").iter().filter(|f| **f != "title").all(|f| t[*f] == 1800));
    assert_eq!(m["dirty"], 1);
    assert_eq!(m["updated_at"], 2000);
}

#[test]
fn merge_keeps_a_newer_local_delete_and_takes_a_newer_hub_undelete() {
    let local = local_row(json!({"deleted": 1, "field_times": r#"{"deleted":1500}"#}));
    let m = merge_incoming(Some(&local), &hub_change(json!({}), json!({})));
    assert_eq!(
        (m["deleted"].clone(), times(&m)["deleted"], m["dirty"].clone()),
        (json!(1), 1500, json!(1))
    );
    let m = merge_incoming(
        Some(&local),
        &hub_change(json!({"updated_at": 2000, "field_times": {"deleted": 2000}}), json!({})),
    );
    assert_eq!(
        (m["deleted"].clone(), times(&m)["deleted"], m["dirty"].clone()),
        (json!(0), 2000, json!(0))
    );
}

#[test]
fn edited_times_only_patched_fields_after_the_value_it_replaces() {
    let row = local_row(json!({"updated_at": 5000, "field_times": r#"{"title":9000}"#}));
    let e = edited(&row, &obj(json!({"title": "New", "text": "T"})), 4000);
    assert_eq!(times(&e), Times::from([("title".into(), 9001), ("text".into(), 4000)]));
    assert_eq!((e["updated_at"].clone(), e["dirty"].clone()), (json!(5000), json!(1)));
}

#[test]
fn split_title_cuts_at_a_space_before_120() {
    let long = format!("{} tail words", "a".repeat(115));
    assert_eq!(
        split_title(&long),
        (format!("{} tail", "a".repeat(115)), Some("words".into()))
    );
    assert_eq!(split_title("Title\n\nbody "), ("Title".into(), Some("body".into())));
}

fn store(name: &str) -> LocalStore {
    let d = std::env::temp_dir().join(format!("hubstore-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let s = LocalStore::new();
    s.open(&d.join("assistant.db"), "x").unwrap();
    s
}

fn change(table: &str, id: &str, version: i64) -> Value {
    json!({"table": table, "id": id, "profile": "work", "version": version, "deleted": false, "updated_at": 1,
        "fields": {"title": id}, "field_times": {}})
}

fn reply(version: i64, changes: Vec<Value>) -> Reply {
    Reply {
        version: Some(version),
        changes: Some(changes),
        ..Reply::default()
    }
}

#[test]
fn open_creates_the_schema_and_pulls_everything_again() {
    let s = store("open");
    assert_eq!(s.since().unwrap(), 0);
    for t in TABLES {
        assert!(s.read(t, 0).unwrap().is_empty());
    }
}

#[test]
fn sync_pushes_edits_and_applies_known_tables_only() {
    let s = store("push");
    let row = new_capture("c1".into(), "Buy milk", "task", "work", 1000, None, None);
    s.capture(&row).unwrap();
    s.update(&row, &obj(json!({"status": "done"})), 2000).unwrap();
    let posted = RefCell::new(Vec::new());
    let out = s
        .sync(|since, changes, full| {
            posted.borrow_mut().push((since, changes.to_vec(), full));
            Ok(reply(7, vec![change("pages", "p1", 7), change("secrets", "s1", 7)]))
        })
        .unwrap();
    let posted = posted.into_inner();
    assert_eq!(posted.len(), 1);
    assert!(posted[0].2);
    assert_eq!(posted[0].1[0].fields["status"], "done");
    assert_eq!(posted[0].1[0].field_times["status"], 2000);
    assert_eq!(out.touched.iter().collect::<Vec<_>>(), ["items", "pages"]);
    assert_eq!(s.since().unwrap(), 7);
    assert!(s.dirty_rows().unwrap().is_empty());
    assert_eq!(s.read("pages", 0).unwrap()[0]["title"], "p1");
}

#[test]
fn the_time_of_the_last_sync_outlives_a_restart() {
    let path = std::env::temp_dir().join(format!("hubstore-synced-{}.db", std::process::id()));
    let s = LocalStore::new();
    s.open(&path, "1").unwrap();
    assert_eq!(s.synced_at(), Ok(None));
    s.set_synced_at(1234).unwrap();
    s.close();
    let s = LocalStore::new();
    s.open(&path, "2").unwrap();
    assert_eq!(s.synced_at(), Ok(Some(1234)));
    s.close();
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_task_finished_long_ago_is_still_read() {
    let s = store("finished");
    let row = new_capture("c1".into(), "Buy milk", "task", "work", 1000, None, None);
    s.capture(&row).unwrap();
    s.update(&row, &obj(json!({"status": "done"})), 2000).unwrap();
    assert_eq!(s.read("items", 400 * 86_400_000).unwrap().len(), 1);
}

#[test]
fn sync_follows_a_hub_that_starts_over_below_the_saved_version() {
    let s = store("over");
    s.sync(|_, _, _| Ok(reply(500, vec![]))).unwrap();
    let mut pages = vec![
        Reply {
            has_more: true,
            ..reply(1, vec![change("items", "a", 1)])
        },
        reply(2, vec![change("items", "b", 2)]),
    ]
    .into_iter();
    let mut sent = Vec::new();
    s.sync(|since, _, _| {
        sent.push(since);
        Ok(pages.next().unwrap())
    })
    .unwrap();
    assert_eq!(sent, [500, 1]);
    assert_eq!(s.since().unwrap(), 2);
    assert_eq!(s.read("items", 0).unwrap().len(), 2);
}

#[test]
fn sync_pushes_250_rows_in_batches_of_100() {
    let s = store("batch");
    for i in 0..250 {
        s.capture(&new_capture(format!("r{i}"), "T", "task", "work", 1000, None, None))
            .unwrap();
    }
    let mut sizes = Vec::new();
    s.sync(|_, changes, _| {
        sizes.push(changes.len());
        Ok(reply(sizes.len() as i64, vec![]))
    })
    .unwrap();
    assert_eq!(sizes, [100, 100, 50]);
    assert!(s.dirty_rows().unwrap().is_empty());
}

#[test]
fn sync_parks_a_row_on_its_third_reject() {
    let s = store("park");
    s.capture(&new_capture("bad".into(), "T", "task", "work", 1000, None, None))
        .unwrap();
    s.capture(&new_capture("good".into(), "G", "task", "work", 1000, None, None))
        .unwrap();
    let posted = RefCell::new(Vec::<Vec<String>>::new());
    let run = || {
        s.sync(|_, changes, _| {
            posted.borrow_mut().push(changes.iter().map(|c| c.id.clone()).collect());
            let rejected = changes
                .iter()
                .filter(|c| c.id == "bad")
                .map(|c| json!({"table": "items", "id": c.id, "reason": "no bad"}));
            Ok(Reply {
                rejected: serde_json::from_value(Value::Array(rejected.collect())).ok(),
                ..reply(1, vec![])
            })
        })
        .unwrap()
    };
    assert_eq!(run().rejected.as_deref(), Some("1 change rejected: no bad"));
    assert_eq!(run().rejected.as_deref(), Some("1 change rejected: no bad"));
    let third = run();
    assert_eq!((third.rejected, third.parked.len()), (None, 1));
    run();
    assert_eq!(
        posted.into_inner()[1..],
        [vec!["bad".to_string()], vec!["bad".into()], vec![]]
    );
}
