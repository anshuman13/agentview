use hubstore::sync::Row;
use serde_json::{Value, json};

use super::rules::{
    custom_start, failed_jobs, held_until, job_edits, job_state, parse_schedule, schedule_of, tasks_of,
};

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

fn row(defaults: Value, v: &Value) -> Row {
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

#[test]
fn job_schedule() {
    for c in list(&fixture("job-schedule")) {
        let p = parse_schedule(c["schedule"].as_str());
        assert_eq!(
            json!([p.kind, p.day, p.time]),
            json!([c["kind"], c["day"], c["time"]]),
            "{}",
            c["name"]
        );
        if let Some(w) = c["written"].as_str() {
            assert_eq!(schedule_of(&p.kind, &p.day, &p.time), w, "{}", c["name"]);
        }
    }
    let p = parse_schedule(Some(&schedule_of("weekly", "fri", "16:00")));
    assert_eq!(
        (p.kind.as_str(), p.day.as_str(), p.time.as_str()),
        ("weekly", "fri", "16:00")
    );
}

#[test]
fn job_tasks() {
    for c in list(&fixture("job-tasks")) {
        let job = row(json!({}), &c["job"]);
        let items: Vec<Row> = list(&c["items"])
            .iter()
            .map(|i| {
                let mut r = row(
                    json!({ "profile": c["job"]["profile"], "source": "job", "people": c["job"]["name"],
                        "deleted": 0, "field_times": "{}" }),
                    i,
                );
                r.insert("updated_at".into(), i["madeAt"].clone());
                r
            })
            .collect();
        let got: Vec<&str> = tasks_of(&items, &job)
            .iter()
            .map(|r| r["id"].as_str().unwrap())
            .collect();
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn job_held() {
    for c in list(&fixture("job-held")) {
        let job = row(json!({}), &c["job"]);
        let got = held_until(&job, list(&c["paused"]), c["now"].as_i64().unwrap());
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn failed() {
    for c in list(&fixture("failed-jobs")) {
        let jobs: Vec<Row> = list(&c["jobs"])
            .iter()
            .map(|j| row(json!({ "deleted": 0, "enabled": 1, "next_run_at": null }), j))
            .collect();
        let runs: Vec<Row> = list(&c["runs"])
            .iter()
            .map(|r| row(json!({ "deleted": 0 }), r))
            .collect();
        let got: Vec<Value> = failed_jobs(&jobs, &runs, c["now"].as_i64().unwrap())
            .iter()
            .map(|(j, r)| json!({ "job": j["id"], "run": r["id"] }))
            .collect();
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn job_edit() {
    // The cases with a form are for the phone's routine form.
    for c in list(&fixture("job-edit")).iter().filter(|c| c.get("form").is_none()) {
        let job = row(json!({}), &c["job"]);
        let got = job_edits(&job, c["name_in"].as_str().unwrap(), c["prompt_in"].as_str().unwrap());
        assert_eq!(Value::Object(got), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn badge_order() {
    let job = row(
        json!({ "id": "j", "profile": "work", "enabled": 1, "next_run_at": null }),
        &json!({}),
    );
    let run = |s: &str| {
        row(
            json!({ "id": "r", "job_id": "j", "profile": "work", "started_at": 1, "status": s }),
            &json!({}),
        )
    };
    let st = |j: &Row, s: &str| job_state(j, &[run(s)], 10, &[]).map(|b| (b.status, b.reason));
    assert_eq!(st(&job, "running"), Some(("running", None)));
    let mut q = job.clone();
    q.insert("next_run_at".into(), json!(5));
    assert_eq!(st(&q, "error"), Some(("waiting", Some("Queued".into()))));
    assert_eq!(st(&job, "error"), Some(("failed", None)));
    let mut off = job.clone();
    off.insert("enabled".into(), json!(0));
    assert_eq!(st(&off, "ok"), Some(("skipped", Some("Off".into()))));
    assert_eq!(st(&job, "ok"), None);
}

#[test]
fn schedules_the_hub_runs() {
    use super::rules::valid_schedule;
    for s in [
        "hourly",
        "daily 7:30",
        "weekly fri 16:00",
        "once 2027-01-04 09:00",
        "*/15 0-8 * * 1-5",
        "0 9 1,15 * *",
    ] {
        assert!(valid_schedule(s), "{s}");
    }
    for s in [
        "",
        "daily 25:00",
        "weekly 16:00",
        "once 2027-13-04 09:00",
        "* * * *",
        "61 * * * *",
        "*/0 * * * *",
    ] {
        assert!(!valid_schedule(s), "{s}");
    }
}

#[test]
fn custom_starts_an_hour_from_now() {
    let at = |s: &str| custom_start(crate::hub::time::parse(s).unwrap());
    assert_eq!(at("2026-12-22T14:20:00"), "once 2026-12-22 15:20");
    assert_eq!(at("2026-12-22T23:30:00"), "once 2026-12-23 00:30");
}
