use serde_json::{Value, json};

use super::day::{Entry, day, late_for};
use super::first::{Kind, Meet, Need, Waiting, asks, comes_up, later, order};
use super::rules::{LiveItem, LiveMeeting, live_morning, morning_lines, parse_morning_rows, task_rows};
use super::same::{Asker, SameAsk, groups};
use super::today::{due_at, today};
use crate::hub::plan::{PlanTask, estimate_min, minutes_text, plan_today};
use crate::time::{parse, when};

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn ms(v: &Value) -> Option<i64> {
    v.as_str().and_then(parse)
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

fn word(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_owned()
}

#[test]
fn what_stands_first_cases() {
    let fx = fixture("home-first");
    let now = ms(&fx["now"]).unwrap();
    let kind = |v: &Value| match v.as_str().unwrap() {
        "chat" => Kind::Chat,
        "after" => Kind::After,
        "drafted" => Kind::Drafted,
        "ask" => Kind::Ask,
        "confirm" => Kind::Confirm,
        "unsure" => Kind::Unsure,
        "setup" => Kind::Setup,
        other => panic!("{other}"),
    };
    for c in list(&fx["cases"]) {
        let w = Waiting {
            offline: c["offline"] == true,
            full: c["full"] == true,
            connections: list(&c["connections"]).iter().map(word).collect(),
            meetings: list(&c["meetings"])
                .iter()
                .map(|m| Meet {
                    key: word(&m["key"]),
                    starts: ms(&m["starts"]).unwrap(),
                    ends: ms(&m["ends"]).unwrap(),
                    link: m["link"] == true,
                    joined: m["joined"] == true,
                })
                .collect(),
            needs: list(&c["needs"])
                .iter()
                .map(|n| Need {
                    key: word(&n["key"]),
                    kind: kind(&n["kind"]),
                    at: n["at"].as_i64().unwrap(),
                    by: ms(&n["by"]),
                    follows: n["follows"].as_str().map(str::to_owned),
                })
                .collect(),
            away: c["away"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(k, v)| (k.clone(), ms(v).unwrap()))
                .collect(),
        };
        let got = order(&w, now);
        assert_eq!(json!(got.first()), c["out"], "{}", c["name"]);
        if c["order"].is_array() {
            assert_eq!(json!(got), c["order"], "{}", c["name"]);
        }
    }
    for c in list(&fx["later"]) {
        let want: Vec<(String, i64)> = list(&c["out"])
            .iter()
            .map(|t| (word(&t[0]), ms(&t[1]).unwrap()))
            .collect();
        assert_eq!(later(ms(&c["now"]).unwrap(), ms(&c["by"])), want, "{c}");
    }
    for c in list(&fx["up"]) {
        let made = ms(&c["made"]).unwrap();
        let got = comes_up(made, ms(&c["focus"]), ms(&c["off"]), c["meeting"] == true, now);
        assert_eq!(got, ms(&c["out"]), "{}", c["name"]);
    }
    for c in list(&fx["asks"]) {
        let text = |k: &str| c[k].as_str().unwrap();
        let got = asks(text("who"), text("people"), text("title"), text("text"));
        assert_eq!(json!([got.0, got.1]), c["out"]);
    }
}

#[test]
fn same_ask_cases() {
    for c in list(&fixture("same-ask")["cases"]) {
        let rows: Vec<Asker> = list(&c["rows"])
            .iter()
            .filter_map(|r| {
                Some(Asker {
                    key: word(&r["key"]),
                    who: word(&r["who"]),
                    same: SameAsk::parse(&r["same"].to_string())?,
                })
            })
            .collect();
        let got: Vec<Value> = groups(rows)
            .iter()
            .map(|g| {
                let keys = |list: &[Asker]| list.iter().map(|a| a.key.clone()).collect::<Vec<_>>();
                json!({ "key": g.key(), "send": keys(&g.send), "more": keys(&g.more), "people": g.people(), "count": g.count() })
            })
            .collect();
        assert_eq!(json!(got), c["out"], "{}", c["name"]);
    }
}

#[test]
fn today_cases() {
    let fx = fixture("home-day");
    let now = ms(&fx["now"]).unwrap();
    let keys = |part: &[Entry]| json!(part.iter().map(|e| &e.key).collect::<Vec<_>>());
    for c in list(&fx["cases"]) {
        let due = |t: &Value| Some((word(&t[0]), due_at(ms(&t[1])?)));
        let tasks = list(&c["tasks"]).iter().filter_map(due).collect();
        let meetings = list(&c["meetings"])
            .iter()
            .map(|m| (word(&m[0]), ms(&m[1]).unwrap(), ms(&m[2]).unwrap()))
            .collect();
        let d = day(tasks, meetings, now);
        let rows: Vec<&String> = d.rows(c["first"].as_str()).iter().map(|e| &e.key).collect();
        assert_eq!(json!(rows), c["rows"], "{}", c["name"]);
        let all =
            json!({ "late": keys(&d.late), "before": keys(&d.before), "after": keys(&d.after), "any": keys(&d.any) });
        assert_eq!(all, c["all"], "{}", c["name"]);
    }
    for c in list(&fx["late"]) {
        assert_eq!(json!(late_for(ms(&c[0]).unwrap(), now)), c[1]);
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
fn a_time_is_said_as_people_say_it() {
    let at = |s: &str| parse(s).unwrap();
    let now = at("2026-12-03T08:00:00");
    assert_eq!(when(at("2026-12-04T09:00:00"), now), "tomorrow morning");
    assert_eq!(when(at("2026-12-03T11:15:00"), now), "11:15");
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
    let t = today(&[], &meetings, &[], parse("2026-12-03T12:00:00").unwrap());
    let ids: Vec<_> = t.all.iter().map(|m| m["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["a", "beside", "later"]);
}
