use hubstore::sync::Row;
use serde_json::{Value, json};

use super::rules::{
    cron_words, custom_start, describe, failed_jobs, held_until, is_change, job_edits, job_place, job_state, new_job,
    parse_schedule, row_line, run_opened, schedule_of, tasks_of,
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
fn an_opened_run_says_each_line_once() {
    for (output, title, rest) in [
        ("The log could not be read", "The log could not be read", ""),
        (
            "\n## Two **shops** wait\n\n- North\n- South\n",
            "Two shops wait",
            "- North\n- South",
        ),
        ("NOTHING NEW", "Nothing new", ""),
        (
            "NOTHING NEW since Monday\nAll read",
            "NOTHING NEW since Monday",
            "All read",
        ),
        ("", "Done, without a reply", ""),
    ] {
        let run = row(json!({ "status": "ok" }), &json!({ "output": output }));
        assert_eq!(run_opened(&run), (title.to_string(), rest.to_string()), "{output}");
    }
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
fn job_no_prompt() {
    let time = |v: &Value| v.as_str().and_then(crate::hub::time::parse);
    for c in list(&fixture("job-no-prompt")) {
        let mut job = row(json!({ "id": "j", "profile": "work" }), &c["job"]);
        job.insert("next_run_at".into(), json!(time(&c["job"]["next"])));
        let runs: Vec<Row> = c["run"]
            .is_object()
            .then(|| {
                row(
                    json!({ "id": "r", "job_id": "j", "profile": "work", "started_at": 1 }),
                    &c["run"],
                )
            })
            .into_iter()
            .collect();
        let now = time(&c["now"]).unwrap();
        let state = job_state(&job, &runs, now, &[]).map(|b| match b.status {
            "running" => "Running",
            "waiting" => "Queued",
            "failed" => "Failed",
            _ => "Off",
        });
        assert_eq!(json!(state), c["state"], "{}", c["name"]);
        assert_eq!(json!(row_line(&job, &runs, now, &[])), c["desktop"], "{}", c["name"]);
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
        json!({ "id": "j", "profile": "work", "prompt": "Read the log", "enabled": 1, "next_run_at": null }),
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
    assert_eq!(st(&q, "error"), Some(("waiting", Some("queued".into()))));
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

#[test]
fn common_cron_lines_read_as_words() {
    for (line, words) in [
        ("*/30 8-17 * * 1-5", "Every 30 min, 08-17 on weekdays"),
        ("*/15 * * * *", "Every 15 min"),
        ("* * * * *", "Every minute"),
        ("*/5 * * * 0,6", "Every 5 min on weekends"),
        ("0 * * * *", "Every hour"),
        ("0 9-16 * * 1-5", "Every hour, 09-16 on weekdays"),
        ("0 */6 * * *", "Every 6 hours"),
        ("30 7 * * *", "Every day 07:30"),
        ("0 9,17 * * 1-5", "Weekdays 09:00, 17:00"),
        ("0 15 * * 5", "Fridays 15:00"),
        ("0 10 * * 7", "Sundays 10:00"),
        ("0 8 * * 1,3", "Mon, Wed 08:00"),
        ("0 12 1 * *", "Day 1 of every month 12:00"),
    ] {
        assert_eq!(cron_words(line).as_deref(), Some(words), "{line}");
        assert_eq!(describe(Some(line)), words);
    }
}

#[test]
fn any_other_cron_line_stays_as_it_is() {
    for line in [
        "*/45 * * * *",
        "*/15 9 * * *",
        "*/10 8,16 * * *",
        "15 * * * *",
        "0 */5 * * *",
        "0 8-17/2 * * *",
        "0 9 1,15 * *",
        "0 9 1 * 1",
        "*/30 * 1 * *",
        "0 9 * 6 *",
        "0 9 * * 2-4",
        "61 * * * *",
        "* * * *",
    ] {
        assert_eq!(cron_words(line), None, "{line}");
        assert_eq!(describe(Some(line)), line);
    }
}

#[test]
fn failed_jobs_stand_first_and_those_off_last() {
    let now = crate::hub::time::parse("2026-12-22T14:00:00").unwrap();
    let hour = 3_600_000;
    let job = |id: &str, on: i32, next: Value| {
        row(
            json!({ "id": id, "name": id, "profile": "work", "schedule": "daily 16:00", "enabled": on,
                "prompt": "Read the log", "next_run_at": next }),
            &json!({}),
        )
    };
    let run = |id: &str, status: &str| {
        row(
            json!({ "id": "r", "job_id": id, "profile": "work", "started_at": 1, "status": status,
                "output": "**Not read**: no answer\nMore" }),
            &json!({}),
        )
    };
    let mut jobs = [
        (job("off", 0, Value::Null), vec![run("off", "error")]),
        (job("unplanned", 1, Value::Null), vec![]),
        (job("later", 1, json!(now + 5 * hour)), vec![run("later", "ok")]),
        (job("failed", 1, json!(now + 9 * hour)), vec![run("failed", "error")]),
        (job("asked again", 1, json!(now - 1)), vec![run("asked again", "error")]),
        (job("soon", 1, json!(now + 2 * hour)), vec![]),
    ];
    jobs.sort_by_cached_key(|(j, runs)| job_place(j, runs, now));
    let ids: Vec<&str> = jobs.iter().map(|j| j.0["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["failed", "asked again", "soon", "later", "unplanned", "off"]);

    let line = |i: usize| row_line(&jobs[i].0, &jobs[i].1, now, &[]);
    assert_eq!(line(0), "Not read: no answer");
    assert_eq!(line(1), "Every day 16:00 · queued");
    assert_eq!(line(2), "Every day 16:00 · next today");
    assert_eq!(line(3), "Every day 16:00 · next today 19:00");
    assert_eq!(line(5), "Every day 16:00");
}

#[test]
fn a_new_job_is_kept_from_its_first_real_change() {
    let new = new_job("j1".into(), "work", 0);
    let changes = |patch: Value| is_change(&new, patch.as_object().unwrap());
    for none in [
        json!({}),
        json!({ "name": "New routine" }),
        json!({ "schedule": "weekdays 08:00", "next_run_at": null }),
        json!({ "prompt": " " }),
        Value::Object(job_edits(&new, " ", "")),
    ] {
        assert!(!changes(none.clone()), "{none}");
    }
    for some in [
        json!({ "name": "Standup" }),
        json!({ "prompt": "List my issues" }),
        json!({ "schedule": "daily 08:00", "next_run_at": null }),
        json!({ "enabled": 0, "next_run_at": null }),
        json!({ "quiet": 1 }),
    ] {
        assert!(changes(some.clone()), "{some}");
    }
}
