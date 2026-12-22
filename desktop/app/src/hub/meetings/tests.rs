use std::collections::HashMap;

use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::rules::{
    Entry, FoldFacts, action_count, attends, decision_log, decisions_with, display_name, filter_meetings,
    fold_meetings, group_meetings, in_series, meeting_state, page_meta, rank_meetings, same_name, search_meetings,
    series_title,
};
use super::text::{
    SUMMARY_TEMPLATES, decisions_markdown, notes_template_caret, notes_template_chips, notes_template_text,
    series_audit, template_for,
};
use crate::hub::time::parse;

const HOUR: i64 = 3_600_000;

// Web runs meetings.json in UTC at 1_800_000_000_000 (2027-01-15 08:00); the same wall clock here keeps its days.
fn now() -> i64 {
    parse("2027-01-15T08:00:00").unwrap()
}

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

fn row(v: Value) -> Row {
    v.as_object().unwrap().clone()
}

fn strings(v: &Value) -> Vec<String> {
    list(v).iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

fn picks(v: &Value) -> HashMap<String, String> {
    v.as_object()
        .unwrap()
        .iter()
        .map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string()))
        .collect()
}

// A meetings.json spec: hours relative to NOW, as `meetingOf` in web's sharedCases test.
fn meeting_of(m: &Value) -> Row {
    let hours = |k: &str| m[k].as_f64().map(|h| now() + (h * HOUR as f64) as i64);
    row(json!({
        "id": m["id"],
        "profile": m["profile"].as_str().unwrap_or("work"),
        "deleted": i32::from(m["deleted"].as_bool().unwrap_or(false)),
        "state": m["state"].as_str().unwrap_or("live"),
        "title": m["title"],
        "starts_at": hours("startsInHours"),
        "ends_at": hours("endsInHours"),
        "people": m["people"],
        "transcript": m["transcript"],
        "summary": m["summary"],
        "organizer_me": m["organizerMe"],
    }))
}

fn item_of(r: &Value, i: usize) -> Row {
    row(json!({
        "id": format!("i{i}"),
        "profile": r["profile"].as_str().unwrap_or("work"),
        "deleted": i32::from(r["deleted"].as_bool().unwrap_or(false)),
        "meeting_id": r["meeting"],
        "status": r["status"],
        "assignee": r["assignee"],
    }))
}

fn ids(rows: &[Row]) -> Vec<String> {
    rows.iter().map(|m| text(m, "id").to_string()).collect()
}

#[test]
fn meetings_cases() {
    let f = fixture("meetings");
    for c in list(&f["state"]) {
        let state = meeting_state(&meeting_of(&c["meeting"]), now());
        assert_eq!(state.name(), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["groups"]) {
        let ms: Vec<Row> = list(&c["meetings"]).iter().map(meeting_of).collect();
        let out: Vec<Value> = group_meetings(&ms, now())
            .iter()
            .map(|(label, rows)| json!({ "today": label == "Today", "ids": ids(rows) }))
            .collect();
        assert_eq!(json!(out), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["seriesTitle"]) {
        assert_eq!(
            series_title(c["title"].as_str().unwrap_or("")),
            c["expected"],
            "{}",
            c["name"]
        );
    }
    for c in list(&f["pageMeta"]) {
        assert_eq!(
            page_meta(&meeting_of(&c["meeting"]), false),
            c["expected"],
            "{}",
            c["name"]
        );
    }
    for c in list(&f["inSeries"]) {
        let ms: Vec<Row> = list(&c["meetings"]).iter().map(meeting_of).collect();
        let keys = in_series(&ms);
        let got: Vec<Row> = ms
            .iter()
            .filter(|m| keys.contains(&crate::hub::rows::key(m)))
            .cloned()
            .collect();
        assert_eq!(ids(&got), strings(&c["expected"]), "{}", c["name"]);
    }
    for c in list(&f["names"]) {
        let (a, b) = (c["a"].as_str().unwrap(), c["b"].as_str().unwrap());
        assert_eq!(display_name(a), c["display"], "{}", c["name"]);
        assert_eq!(same_name(a, b), c["same"], "{}", c["name"]);
    }
    let cal_a = row(json!({ "profile": "work", "id": "cal:a" }));
    for c in list(&f["actionCount"]) {
        let items: Vec<Row> = list(&c["items"])
            .iter()
            .enumerate()
            .map(|(i, r)| item_of(r, i))
            .collect();
        let n = action_count(&items, &cal_a);
        let got = json!({ "total": n.total, "done": n.done, "review": n.review, "unassigned": n.unassigned, "dismissed": n.dismissed });
        assert_eq!(got, c["expected"], "{}", c["name"]);
    }
    let ms: Vec<Row> = list(&f["filter"]["meetings"]).iter().map(meeting_of).collect();
    let items: Vec<Row> = list(&f["filter"]["items"])
        .iter()
        .enumerate()
        .map(|(i, r)| item_of(r, i))
        .collect();
    for c in list(&f["filter"]["cases"]) {
        let chips = strings(&c["chips"]);
        let chips: Vec<&str> = chips.iter().map(String::as_str).collect();
        let got = filter_meetings(&ms, &items, &chips, now());
        assert_eq!(ids(&got), strings(&c["expected"]), "{}", c["name"]);
    }
}

#[test]
fn meeting_folds() {
    for c in list(&fixture("meeting-fold")) {
        let rows: Vec<Value> = list(&c["rows"]).clone();
        let out: Vec<Value> = fold_meetings(&rows, |r| FoldFacts {
            series: r["series"].as_bool().unwrap_or(false),
            notes: r["notes"].as_bool().unwrap_or(false),
            ..FoldFacts::default()
        })
        .into_iter()
        .map(|e| match e {
            Entry::One(r) => r["id"].clone(),
            Entry::Fold(rs) => json!(rs.iter().map(|r| r["id"].clone()).collect::<Vec<_>>()),
        })
        .collect();
        assert_eq!(json!(out), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn meeting_search() {
    let f = fixture("meeting-search");
    for c in list(&f["cases"]) {
        let rows: Vec<Row> = list(&c["meetings"])
            .iter()
            .map(|m| {
                let mut r = row(m.clone());
                for k in ["starts_at", "ends_at"] {
                    if let Some(t) = m[k].as_str().and_then(parse) {
                        r.insert(k.into(), json!(t));
                    }
                }
                r
            })
            .collect();
        let people = c.get("people").map(strings).unwrap_or_default();
        let now = parse(c["now"].as_str().unwrap()).unwrap();
        let got: Vec<&str> = rank_meetings(&rows, &strings(&c["words"]), &people, now)
            .iter()
            .map(|r| text(r, "key"))
            .collect();
        assert_eq!(json!(got), c["out"], "{}", c["name"]);
    }
    for c in list(&f["attends"]) {
        let m = row(json!({ "people": c["meeting"] }));
        assert_eq!(attends(&m, &strings(&c["people"])), c["out"], "{}", c["name"]);
    }
}

#[test]
fn a_meeting_found_only_by_its_transcript_comes_last_and_once() {
    let m = |id: &str, title: &str, people: &str| {
        row(json!({ "id": id, "profile": "work", "title": title, "people": people, "starts_at": now() }))
    };
    let rows = [
        m("said", "Sync", "[\"Kim\"]"),
        m("title", "Budget", "[\"Kim\"]"),
        m("other", "Lunch", "[\"Ola\"]"),
    ];
    let heard = ["work:said", "work:title", "work:other"].map(|k| (k.to_string(), "the budget".to_string()));
    let find = |people: &[&str]| -> Vec<String> {
        let people: Vec<String> = people.iter().map(|p| (*p).to_string()).collect();
        let found = search_meetings(&rows, &["budget".into()], &people, &heard.clone().into(), now());
        found.iter().map(|r| text(r, "id").to_string()).collect()
    };
    assert_eq!(find(&[]), ["title", "said", "other"]);
    assert_eq!(find(&["kim"]), ["title", "said"]);
}

#[test]
fn templates() {
    let f = fixture("notes-templates");
    for c in list(&f["templates"]) {
        let k = c["key"].as_str().unwrap();
        assert_eq!(notes_template_text(k), c["text"], "{}", c["name"]);
        assert_eq!(
            notes_template_caret(k),
            c["caret"].as_u64().unwrap() as usize,
            "{}",
            c["name"]
        );
    }
    for c in list(&f["chips"]) {
        let m = row(json!({ "profile": c["profile"], "title": c["title"], "id": c["id"] }));
        let got: Vec<Value> = notes_template_chips(&m, &picks(&c["picks"]))
            .into_iter()
            .map(|(key, selected)| json!({ "key": key, "selected": selected }))
            .collect();
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
    let s = fixture("summary-template");
    let ours: Vec<Value> = SUMMARY_TEMPLATES
        .iter()
        .map(|(key, label, instructions)| json!({ "key": key, "label": label, "instructions": instructions }))
        .collect();
    assert_eq!(json!(ours), s["templates"]);
    for c in list(&s["cases"]) {
        let m =
            |people: &Value| row(json!({ "profile": "work", "id": "cal:1", "title": c["title"], "people": people }));
        let series: Vec<Row> = c.get("series").map(|p| vec![m(p)]).unwrap_or_default();
        assert_eq!(
            template_for(&m(&c["people"]), &series, &picks(&c["picks"])),
            c["expected"],
            "{}",
            c["name"]
        );
    }
}

#[test]
fn series_audits() {
    for c in list(&fixture("series-audit")) {
        let tz = jiff::tz::TimeZone::get(c["zone"].as_str().unwrap_or("Europe/Oslo")).unwrap();
        let ms: Vec<Row> = list(&c["meetings"])
            .iter()
            .map(|m| {
                let mut r = row(json!({ "profile": "work", "deleted": 0, "decisions": null }));
                r.extend(row(m.clone()));
                r
            })
            .collect();
        let items: Vec<Row> = list(&c["items"])
            .iter()
            .map(|i| {
                let mut r = row(json!({ "profile": "work", "deleted": 0 }));
                r.extend(row(i.clone()));
                r
            })
            .collect();
        let got: Vec<Value> = series_audit(&ms, &items, c["now"].as_i64().unwrap(), &tz)
            .iter()
            .map(|r| {
                json!({
                    "title": r.title, "quiet": r.quiet, "count": r.count, "hours": r.hours,
                    "recentHours": r.recent_hours, "decisions": r.decisions, "actions": r.actions,
                    "latest": r.latest["id"],
                })
            })
            .collect();
        let want: Vec<Value> = list(&c["expected"])
            .iter()
            .map(|e| {
                let mut e = e.clone();
                for k in ["hours", "recentHours"] {
                    e[k] = json!(e[k].as_f64().unwrap());
                }
                e
            })
            .collect();
        assert_eq!(json!(got), json!(want), "{}", c["name"]);
    }
}

#[test]
fn decisions_markdown_cases() {
    let f = fixture("decisions-markdown");
    let ms: Vec<Row> = list(&f["meetings"])
        .iter()
        .map(|m| {
            let mut r = row(m.clone());
            r.insert("profile".into(), json!("work"));
            r.insert("decisions".into(), json!(m["decisions"].to_string()));
            r
        })
        .collect();
    for c in list(&f["cases"]) {
        let rows = decisions_with(decision_log(&ms), c["person"].as_str().unwrap());
        assert_eq!(decisions_markdown(&rows), c["markdown"], "{}", c["name"]);
    }
}
