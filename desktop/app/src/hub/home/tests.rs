use serde_json::{Value, json};

use super::rules::{
    LiveItem, LiveMeeting, PlainRow, live_morning, morning_lines, next_up, parse_morning_rows, task_rows, today_rows,
};
use super::today::today;
use crate::hub::plan::{PlanTask, at_risk, estimate_min, minutes_text, plan_today};
use crate::time::{parse, when};

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn ms(v: &Value) -> Option<i64> {
    v.as_str().and_then(parse)
}

fn plain(list: &Value) -> Vec<PlainRow> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|r| PlainRow {
            key: r["key"].as_str().unwrap().into(),
            at: ms(&r["at"]),
            ends_at: ms(&r["ends_at"]),
            status: r["status"].as_str().map(Into::into),
        })
        .collect()
}

#[test]
fn today_rows_cases() {
    for c in fixture("today-rows")["cases"].as_array().unwrap() {
        let out = today_rows(
            &plain(&c["overdue"]),
            &plain(&c["meetings"]),
            &plain(&c["tasks"]),
            (c["pick"]["meeting"].as_str(), c["pick"]["task"].as_str()),
            ms(&c["now"]).unwrap(),
            c["brief"].as_bool().unwrap_or(false),
        );
        assert_eq!(json!(out), c["out"], "{}", c["name"]);
    }
}

#[test]
fn live_morning_cases() {
    for c in fixture("morning-live")["cases"].as_array().unwrap() {
        let flag = |v: &Value| v.as_i64().unwrap_or(0) != 0 || v.as_bool().unwrap_or(false);
        let items: Vec<LiveItem> = c["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| LiveItem {
                id: i["id"].as_str().unwrap(),
                status: i["status"].as_str().unwrap_or(""),
                deleted: flag(&i["deleted"]),
            })
            .collect();
        let meetings: Vec<LiveMeeting> = c["meetings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| LiveMeeting {
                id: m["id"].as_str().unwrap(),
                starts_at: ms(&m["starts_at"]),
                ends_at: ms(&m["ends_at"]),
                deleted: flag(&m["deleted"]),
            })
            .collect();
        let rows = parse_morning_rows(&c["rows"].to_string());
        let now = ms(&c["now"]).unwrap();
        let day = ms(&c["day"]).unwrap_or(now);
        let (headline, left) = live_morning(&rows, &items, &meetings, day, now);
        assert_eq!(json!({ "headline": headline, "rows": left }), c["out"], "{}", c["name"]);
    }
}

#[test]
fn morning_lines_join_topics() {
    let rows = parse_morning_rows(
        &json!([
            { "section": "tasks", "title": "Send invoice", "meta": "overdue" },
            { "section": "meetings", "title": "Standup", "meta": "09:00-09:30" },
            { "section": "meetings", "title": "Review", "meta": "13:00-14:00" },
            { "section": "plan", "title": "Free 7h30", "meta": "" },
            { "section": "plan", "title": "1 task at risk", "meta": "" },
            { "section": "closed", "title": "Reply to Per", "meta": "Answered", "item": "t1" },
        ])
        .to_string(),
    );
    assert_eq!(
        morning_lines(&rows),
        vec![
            ("Meetings", "Standup (09:00-09:30) and 1 more".to_string()),
            ("Time", "Free 7h30, 1 task at risk".to_string()),
            ("Tasks", "Send invoice (overdue)".to_string()),
        ]
    );
    assert_eq!(task_rows(&rows, "closed").len(), 1);
    assert!(parse_morning_rows("nope").is_empty());
}

#[test]
fn plan_fits_estimated_tasks_around_meetings() {
    let at = |s: &str| parse(s).unwrap();
    let now = at("2026-12-03T08:00:00");
    let tasks = [
        PlanTask {
            task: "a",
            title: "Write notes ~1h",
            due: None,
            timed: false,
        },
        PlanTask {
            task: "b",
            title: "No estimate",
            due: None,
            timed: false,
        },
        PlanTask {
            task: "c",
            title: "Call ~30m",
            due: Some(at("2026-12-03T10:00:00")),
            timed: true,
        },
    ];
    let plan = plan_today(&tasks, &[(at("2026-12-03T08:00:00"), at("2026-12-03T09:30:00"))], now);
    assert_eq!(
        plan,
        vec![("a", (at("2026-12-03T10:30:00"), at("2026-12-03T11:30:00")))]
    );
    assert_eq!(estimate_min("Deck ~1h 15m"), Some(75));
    assert_eq!(minutes_text(75), "1h15");
    assert_eq!(minutes_text(120), "2h");
}

#[test]
fn a_task_past_the_free_time_is_at_risk() {
    let at = |s: &str| parse(s).unwrap();
    // A Thursday, booked until 16:30.
    let now = at("2026-12-03T08:00:00");
    let busy = [(now, at("2026-12-03T16:30:00"))];
    let risk = at_risk(&[("x", "Report ~2h", at("2026-12-03T17:00:00"))], &busy, now);
    assert_eq!(risk, vec![("x", 90)]);
    assert_eq!(when(at("2026-12-04T09:00:00"), now), "tomorrow morning");
    assert_eq!(when(at("2026-12-03T11:15:00"), now), "11:15");
}

#[test]
fn next_is_the_meeting_to_be_in() {
    const MIN: i64 = 60_000;
    let spans = [(0, 240 * MIN), (60 * MIN, 90 * MIN), (120 * MIN, 150 * MIN)];
    assert_eq!(next_up(&spans, -30 * MIN), Some(0));
    assert_eq!(next_up(&spans, 49 * MIN), Some(0));
    assert_eq!(next_up(&spans, 50 * MIN), Some(1));
    assert_eq!(next_up(&[], 0), None);
}

#[test]
fn what_stands_under_next_is_not_in_today_too() {
    let row = |v: Value| v.as_object().unwrap().clone();
    let task = |id: &str, at: &str| {
        row(json!({ "profile": "work", "id": id, "title": id, "status": "open", "at": parse(at) }))
    };
    let items = [
        task("day", "2026-12-03T00:00:00"),
        task("past", "2026-12-03T10:00:00"),
        task("next", "2026-12-03T15:00:00"),
        task("later", "2026-12-03T16:00:00"),
    ];
    let meeting = |id: &str, from: &str, to: &str| {
        row(json!({ "profile": "work", "id": id, "title": id, "starts_at": parse(from), "ends_at": parse(to) }))
    };
    let meetings = [
        meeting("fair", "2026-12-03T00:00:00", "2026-12-04T00:00:00"),
        meeting("sync", "2026-12-03T13:00:00", "2026-12-03T13:30:00"),
    ];
    let t = today(&items, &meetings, &[], &[], parse("2026-12-03T12:00:00").unwrap());
    assert_eq!(t.next_meeting.as_deref(), Some("work:sync"));
    assert_eq!(t.next_task.as_deref(), Some("work:next"));
    // A task due at 00:00 has only its day, so it comes after those with a time.
    let rows = json!(t.entries);
    let keys: Vec<_> = rows
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["key"].as_str().unwrap())
        .collect();
    assert_eq!(keys, ["work:fair", "work:past", "work:later", "work:day"]);
}

#[test]
fn a_copy_of_a_meeting_shows_once() {
    let meeting = |id: &str, title: &str, from: &str| {
        let m =
            json!({ "profile": "work", "id": id, "title": title, "starts_at": from, "ends_at": "2026-12-03T14:00:00" });
        m.as_object().unwrap().clone()
    };
    let meetings = [
        meeting("a", "Team sync", "2026-12-03T13:00:00"),
        meeting("copy", "Team sync (moved)", "2026-12-03T13:00:00"),
        meeting("beside", "Store rollout", "2026-12-03T13:00:00"),
        meeting("later", "Team sync", "2026-12-03T13:30:00"),
        meeting("a", "Another title", "2026-12-03T13:30:00"),
    ];
    let t = today(&[], &meetings, &[], &[], parse("2026-12-03T12:00:00").unwrap());
    let ids: Vec<_> = t.meetings_today.iter().map(|m| m["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["a", "beside", "later"]);
}
