use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::super::memory::groups::{Folder, memory_groups};
use super::claims::{ClaimIndex, edited_claim_text, is_old, past_age, replace_target};
use super::never_store::never_store;
use super::rules::{
    Mentions, approve_all_changes, approve_changes, drift_facts, reject_changes, review_list, stale_facts,
};

pub fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

pub fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

// A fixture row over defaults, with `deleted: true` as 1 like the store keeps it.
pub fn row(defaults: Value, v: &Value) -> Row {
    let mut r = defaults.as_object().unwrap().clone();
    for (k, x) in v.as_object().unwrap() {
        let x = match x {
            Value::Bool(b) => json!(i32::from(*b)),
            x => x.clone(),
        };
        r.insert(k.clone(), x);
    }
    r
}

pub fn rows(defaults: &Value, v: &Value) -> Vec<Row> {
    list(v).iter().map(|x| row(defaults.clone(), x)).collect()
}

#[test]
fn claim_age() {
    for c in list(&fixture("claim-age")) {
        let f = row(json!({}), c);
        let now = c["now"].as_i64().unwrap();
        assert_eq!(is_old(&f, now), c["expected"], "{}", c["name"]);
        assert_eq!(past_age(&f, now), c["stale"], "{}", c["name"]);
    }
}

#[test]
fn never_stored() {
    for c in list(&fixture("never-store")) {
        let got = never_store(c["text"].as_str().unwrap());
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn stale_claims() {
    let c = fixture("stale-claims");
    let now = c["now"].as_i64().unwrap();
    let base = json!({ "profile": "work" });
    let meetings: Vec<Row> = list(&c["meetings"])
        .iter()
        .map(|m| {
            let mut r = row(base.clone(), m);
            let at = now - m["startsAgoDays"].as_i64().unwrap() * 86_400_000;
            r.insert("starts_at".into(), json!(at));
            r
        })
        .collect();
    let got: Vec<Value> = stale_facts(&rows(&base, &c["facts"]), &rows(&base, &c["pages"]), &meetings, now)
        .iter()
        .map(|f| f["id"].clone())
        .collect();
    assert_eq!(json!(got), c["expected"]);
}

#[test]
fn similar_claims() {
    for c in list(&fixture("similar-claim")) {
        let claims = ClaimIndex::new(list(&c["claims"]).iter().map(|x| (x, x["text"].as_str().unwrap())));
        let got = claims.similar(c["text"].as_str().unwrap());
        assert_eq!(
            got.map(|x| x["id"].clone()).unwrap_or(Value::Null),
            c["expected"],
            "{}",
            c["name"]
        );
    }
}

#[test]
fn claim_edit() {
    for c in list(&fixture("claim-edit")) {
        let got = edited_claim_text(c["old"].as_str(), c["next"].as_str().unwrap());
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn replace_targets() {
    for c in list(&fixture("replace-target")) {
        let facts = rows(&json!({ "profile": "work" }), &c["facts"]);
        let got = replace_target(&facts, c["id"].as_str().unwrap(), "work");
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn review_batch() {
    for c in list(&fixture("review-batch")) {
        let pages = rows(&json!({ "profile": "work" }), &c["pages"]);
        let facts = rows(&json!({ "profile": "work", "state": "proposed", "at": 0 }), &c["facts"]);
        if !c["expected"].is_null() {
            let v = review_list(&pages, &facts, c["filter"].as_str().unwrap());
            let got = json!({
                "filters": v.filters.iter().map(|f| json!({ "key": f.key, "label": f.label, "count": f.count })).collect::<Vec<_>>(),
                "filter": v.filter,
                "sections": v.sections.iter().map(|s| json!({
                    "title": s.title,
                    "claims": s.claims.iter().map(|f| text(f, "id")).collect::<Vec<_>>(),
                })).collect::<Vec<_>>(),
            });
            assert_eq!(got, c["expected"], "{}", c["name"]);
        }
        let d = &c["decide"];
        if !d.is_null() {
            let picked: Vec<Row> = list(&d["ids"])
                .iter()
                .map(|id| {
                    facts
                        .iter()
                        .find(|f| text(f, "id") == id.as_str().unwrap())
                        .unwrap()
                        .clone()
                })
                .collect();
            let now = d["now"].as_i64().unwrap();
            let changes = if d["action"] == "approve" {
                approve_all_changes(&picked, &pages, &facts, now)
            } else {
                reject_changes(&picked, &pages, &facts, d["reason"].as_str(), now)
            };
            let got: Vec<Value> = changes
                .iter()
                .map(|x| json!({ "table": x.table, "id": text(&x.row, "id"), "patch": x.patch, "undo": x.undo }))
                .collect();
            assert_eq!(json!(got), c["changes"], "{}", c["name"]);
        }
    }
}

#[test]
fn memory_groups_in_order() {
    for c in list(&fixture("memory-groups")) {
        let facts = rows(&json!({ "profile": "work" }), &c["facts"]);
        let folders: Vec<Folder> = serde_json::from_value(c["folders"].clone()).unwrap();
        let g = memory_groups(
            &facts,
            &folders,
            c["query"].as_str().unwrap(),
            c["now"].as_i64().unwrap(),
        );
        let ids = |rows: &[Row]| rows.iter().map(|f| text(f, "id").to_string()).collect::<Vec<_>>();
        let got = json!({
            "waiting": ids(&g.waiting),
            "yours": ids(&g.yours),
            "stale": ids(&g.stale),
            "projects": g.projects.iter().map(|f| &f.path).collect::<Vec<_>>(),
            "retired": ids(&g.retired),
        });
        assert_eq!(got, c["expected"], "{}", c["name"]);
    }
}

#[test]
fn drift_claims() {
    let c = fixture("drift-claims");
    let now = c["now"].as_i64().unwrap();
    let at = |r: &Value| now - r["agoDays"].as_i64().unwrap() * 86_400_000;
    let base = json!({ "profile": "work", "deleted": 0, "updated_at": 0 });
    let pages = rows(&base, &c["pages"]);
    let meetings: Vec<Row> = list(&c["meetings"])
        .iter()
        .map(|m| {
            let v = json!({ "id": m["id"], "title": m["title"], "starts_at": at(m), "decisions": m["decisions"].to_string() });
            row(base.clone(), &v)
        })
        .collect();
    let facts: Vec<Row> = list(&c["facts"])
        .iter()
        .map(|f| {
            let mut v = f.as_object().unwrap().clone();
            v.remove("agoDays");
            v.insert("at".into(), json!(at(f)));
            row(base.clone(), &Value::Object(v))
        })
        .collect();
    let got: Vec<Value> = drift_facts(&facts, &pages, &meetings, now, 90)
        .iter()
        .map(|(f, d)| json!([text(f, "id"), d.text]))
        .collect();
    assert_eq!(json!(got), c["expected"]);
}

#[test]
fn claim_mentions() {
    for c in list(&fixture("claim-mentions")) {
        let items = rows(
            &json!({ "profile": "work", "status": "open", "deleted": 0, "at": null, "rank": null, "title": "", "text": null }),
            &c["items"],
        );
        let meetings = rows(
            &json!({ "profile": "work", "deleted": 0, "title": "", "starts_at": 1 }),
            &c["meetings"],
        );
        let claim = row(json!({ "profile": "work" }), &json!({ "text": c["claim"] }));
        let got: Vec<String> = Mentions::new(&items, &meetings, c["title"].as_str().unwrap())
            .of(&claim)
            .into_iter()
            .map(|m| m.key.split_once(':').unwrap().1.to_string())
            .collect();
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn a_memory_that_replaces_a_pinned_one_is_pinned() {
    let base = json!({ "profile": "work" });
    let new = row(
        base.clone(),
        &json!({ "id": "new", "state": "proposed", "replaces": "old" }),
    );
    let old = |pinned: Value| row(base.clone(), &json!({ "id": "old", "state": "live", "pinned": pinned }));
    let approved = |pinned: Value| approve_changes(&new, &[], &[new.clone(), old(pinned)], 7);
    let c = &approved(json!(3))[0];
    assert_eq!((&c.patch["pinned"], &c.undo["pinned"]), (&json!(7), &Value::Null));
    assert!(!approved(Value::Null)[0].patch.contains_key("pinned"));
}
