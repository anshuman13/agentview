use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::super::memory::groups::{Folder, memory_groups};
use super::claims::{ClaimIndex, edited_claim_text, is_old, past_age, replace_target};
use super::never_store::never_store;
use super::rules::{
    Claim, Mentions, approve_all_changes, approve_changes, drift_facts, next_claim, page_lines, recent_pages,
    reject_changes, review_list, search_wiki, shared_source, stale_facts, step_claim,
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

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(ToString::to_string).collect()
}

#[test]
fn review_goes_on_to_the_next_claim_left() {
    let order = names(&["a", "b", "c", "d"]);
    let next = |at: &str, gone: &[&str]| next_claim(&order, at, &names(gone));
    assert_eq!(next("b", &["b"]).as_deref(), Some("c"));
    // After the last one the skipped ones come again.
    assert_eq!(next("d", &["d"]).as_deref(), Some("a"));
    // Deciding on others leaves the focus where it is, unless it is one of them.
    assert_eq!(next("b", &["a", "d"]).as_deref(), Some("b"));
    assert_eq!(next("b", &["b", "c"]).as_deref(), Some("d"));
    assert_eq!(next_claim(&names(&["a"]), "a", &names(&["a"])), None);
}

#[test]
fn the_arrows_stop_at_the_first_and_last_claim() {
    let order = names(&["a", "b"]);
    let step = |at: Option<&str>, down: bool| step_claim(&order, at, down);
    assert_eq!(step(None, true).as_deref(), Some("a"));
    assert_eq!(step(None, false), None);
    assert_eq!(step(Some("a"), true).as_deref(), Some("b"));
    assert_eq!(step(Some("b"), true).as_deref(), Some("b"));
    assert_eq!(step(Some("a"), false).as_deref(), Some("a"));
    assert_eq!(step_claim(&[], Some("a"), true), None);
}

#[test]
fn a_page_changes_with_its_claims_but_not_when_a_chat_reads_one() {
    let page = |id: &str, at: i64| {
        let times = json!({ "title": at, "sort": 99 }).to_string();
        row(
            json!({ "profile": "work" }),
            &json!({ "id": id, "title": id, "field_times": times }),
        )
    };
    let fact = |id: &str, of: &str, at: i64, more: Value| {
        let times = json!({ "text": at, "used_at": 90 }).to_string();
        let base = json!({ "id": id, "profile": "work", "page_id": of, "text": id, "at": at, "field_times": times });
        row(base, &more)
    };
    let pages = [page("shops", 3), page("import", 5), page("search", 1)];
    let facts = [
        fact("old", "shops", 2, json!({})),
        fact("new", "shops", 7, json!({})),
        fact("gone", "import", 6, json!({ "state": "retired" })),
        fact("waits", "search", 80, json!({ "state": "proposed" })),
    ];
    let lines = page_lines(&pages, &facts);
    let line = |id: &str| {
        let l = &lines[&format!("work:{id}")];
        (l.newest.as_deref(), l.changed)
    };
    assert_eq!(line("shops"), (Some("new"), 7));
    assert_eq!(line("import"), (None, 6));
    assert_eq!(line("search"), (None, 1));
    let recent: Vec<Row> = recent_pages(&pages, &lines, 2);
    let ids: Vec<&str> = recent.iter().map(|p| text(p, "id")).collect();
    assert_eq!(ids, ["shops", "import"]);
    assert!(recent_pages(&pages, &lines, 3).is_empty());
}

#[test]
fn a_source_stands_under_a_group_only_when_all_its_claims_have_it() {
    let claim = |label: &str| {
        let sources = json!([{ "kind": "doc", "label": label }]).to_string();
        Claim {
            fact: row(json!({}), &json!({ "sources": sources })),
            old: Vec::new(),
        }
    };
    let bare = || Claim {
        fact: Row::new(),
        old: Vec::new(),
    };
    assert_eq!(
        shared_source(&[claim("Handbook"), claim("Handbook")]).as_deref(),
        Some("Handbook")
    );
    assert_eq!(shared_source(&[claim("Handbook"), claim("Help line")]), None);
    assert_eq!(shared_source(&[claim("Handbook"), bare()]), None);
    assert_eq!(shared_source(&[claim("Handbook")]), None);
    assert_eq!(shared_source(&[bare(), bare()]), None);
}

#[test]
fn a_search_lists_claims_by_their_words_then_the_newest() {
    let fact = |id: &str, t: &str, source: &str, at: i64| {
        let sources = json!([{ "kind": "doc", "label": source }]).to_string();
        let base = json!({ "profile": "work", "state": "live", "page_id": "shops" });
        row(base, &json!({ "id": id, "text": t, "sources": sources, "at": at }))
    };
    let facts = [
        fact("source", "Shops call first", "Price list", 9),
        fact("part", "The price is on the front page", "Weekly list", 8),
        fact("older", "The price list is sent by mail", "Handbook", 1),
        fact("newer", "A price list has one owner", "Handbook", 2),
        fact("other", "Nothing about it", "Handbook", 10),
    ];
    let (_, claims) = search_wiki(&[], &facts, "price LIST");
    let ids: Vec<&str> = claims.iter().map(|f| text(f, "id")).collect();
    assert_eq!(ids, ["newer", "older", "part", "source"]);
}
