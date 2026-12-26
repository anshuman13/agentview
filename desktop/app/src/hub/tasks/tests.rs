use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::actions::Shift;
use super::capture::parse_capture;
use super::from::{asked_line, from_label};
use super::moves::{date, first_due, moved_words, trail, when_words};
use super::old::{self, Answer, Asks};
use super::pages::{End, Page, Part, Show, View, fit, page, row_end, row_line, week};
use super::parts::{join_note, note_of};
use super::repeat::{Cadence, cadence_line, cadence_of, move_rule, next_repeat, parse_repeat, skip_target};
use super::rules::{add_check, closed_on, task_origin, toggle_check};
use super::search::{TASK_CHIPS, has_token, hit_state, match_hits, search_tasks, toggle_token};
use super::when::{due_when, parse_when, strip_when};
use crate::hub::ask::rules::guess_profile;
use crate::hub::rows::finished;
use crate::hub::undo::obj;
use crate::time::{at_hour, local, parse};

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

#[test]
fn old_notes_say_mordin() {
    let cases = fixture("closed-by-codex");
    let c = list(&cases).iter().find(|c| c["note"].is_string()).unwrap();
    let raw = c["text"].as_str().unwrap();
    let shown = note_of(raw);
    assert_eq!(shown, c["note"].as_str().unwrap());
    assert_eq!(
        join_note(raw, &shown),
        raw,
        "an old note that was only read is not saved"
    );
}

#[test]
fn why_mordin_closed_a_task() {
    for c in list(&fixture("closed-by-codex")) {
        let proof = closed_on(c["tags"].as_str().unwrap(), c["text"].as_str().unwrap());
        let said = proof.map(|p| json!({ "label": "Closed by Mordin", "reason": p.reason, "url": p.url }));
        assert_eq!(json!(said), c["expected"], "{}", c["name"]);
    }
}

#[test]
fn a_task_keeps_the_first_day_it_was_due() {
    let fx = fixture("task-moves");
    let now = ms(&fx["now"]).unwrap();
    for c in list(&fx["cases"]) {
        let mut row = json!({ "at": ms(&c["row"]["at"]), "rolled_from": ms(&c["row"]["rolled_from"]) });
        if let Some(moves) = c["row"]["moves"].as_array() {
            let mut moves = moves.clone();
            for m in &mut moves {
                for k in ["at", "from", "to"] {
                    m[k] = json!(ms(&m[k]));
                }
            }
            row["moves"] = json!(json!(moves).to_string());
        }
        let row = row.as_object().unwrap();
        assert_eq!(
            json!(first_due(row).map(|at| date(at, now))),
            c["first"],
            "{}",
            c["name"]
        );
        let page = trail(row, c["title"].as_str().unwrap(), now)
            .map(|t| json!({ "heading": t.heading, "says": t.says, "rows": t.rows }));
        assert_eq!(json!(page), c["page"], "{}", c["name"]);
    }
    for c in list(&fx["when"]) {
        let at = ms(&c["at"]);
        assert_eq!(json!(when_words(at, now)), c["when"]);
        assert_eq!(json!(moved_words(at, now)), c["said"]);
    }
}

fn slid_rows(count: &Value) -> Vec<Row> {
    let first = parse("2026-12-18T09:00:00").unwrap();
    let one = |i: i64| {
        let mut r = task(&json!({ "id": format!("t{i}"), "status": "suggested", "rolls": 3 }));
        r.insert("at".into(), json!(at_hour(first, i + 3, 9)));
        r.insert("rolled_from".into(), json!(at_hour(first, i, 9)));
        r
    };
    (0..count.as_i64().unwrap()).map(one).collect()
}

#[test]
fn a_task_that_kept_sliding_is_asked_about() {
    let fx = fixture("old-tasks");
    let now = ms(&fx["now"]).unwrap();
    for c in list(&fx["asks"]) {
        let rows: Vec<Row> = match c["tasks"].as_array() {
            Some(rows) => rows.iter().map(task).collect(),
            None => slid_rows(&c["count"]),
        };
        let got = old::asks(&rows).map(|a| match a {
            Asks::One(r) => (text(&r, "id").to_owned(), old::question(&r, now)),
            Asks::Many { n, oldest } => old::many_words(n, oldest, now),
        });
        assert_eq!(json!(got), c["asks"], "{}", c["name"]);
    }

    let p = &fx["page"];
    let rows = slid_rows(&p["count"]);
    let first = page(&rows, View::Old(None), 0, now);
    let ids: Vec<&str> = first.parts[0].rows.iter().map(|r| text(r, "id")).collect();
    assert_eq!(json!(ids), p["rows"]);
    assert_eq!(json!(row_end(&first.parts[0].rows[0], End::First, now)), p["end"]);
    let (leads, super::pages::Lead::To(to)) = first.parts[0].leads.clone().unwrap() else {
        panic!("no page behind the line");
    };
    assert_eq!(json!(leads), p["leads"]);
    let mut months = vec![page(&rows, to, 0, now)];
    let next = months[0].folds.iter().map(|f| page(&rows, f.1, 0, now));
    let next: Vec<Page> = next.collect();
    months.extend(next);
    let months: Vec<Value> = months
        .iter()
        .map(|m| json!([m.parts[0].label, m.parts[0].rows.len()]))
        .collect();
    assert_eq!(json!(months), p["months"]);

    let row = task(&fx["task"]);
    for c in list(&fx["answers"]) {
        let answer = match c["answer"].as_str().unwrap() {
            "drop" => Answer::Drop,
            "today" => Answer::Today,
            "tomorrow" => Answer::Another(Shift::Tomorrow),
            "week" => Answer::Another(Shift::NextWeek),
            _ => Answer::Another(Shift::Month),
        };
        let deed = answer.deed(std::slice::from_ref(&row), now);
        let mut writes = c["writes"].clone();
        if writes["at"].is_string() {
            writes["at"] = json!(ms(&writes["at"]));
        }
        assert_eq!(json!(deed.changes[0].patch), writes, "{}", c["answer"]);
        assert_eq!(
            json!([deed.said, answer.said(40, now), answer.over(40, now)]),
            json!([c["one"], c["many"], c["over"]])
        );
    }
    for c in list(&fx["again"]) {
        assert_eq!(
            old::again_words(c[0].as_u64().unwrap() as usize),
            c[1].as_str().unwrap()
        );
    }
    for c in list(&fx["finished"]) {
        assert_eq!(json!(finished(&task(&c["row"]))), c["is"], "{}", c["name"]);
    }
}

#[test]
fn where_a_task_came_from() {
    let fx = fixture("task-from");
    let now = ms(&fx["now"]).unwrap();
    for c in list(&fx["cases"]) {
        let row = task(&c["row"]);
        let meeting = (text(&row, "meeting_id") == "m1").then(|| "Shop sync".to_owned());
        assert_eq!(json!(from_label(&row, meeting)), c["from"], "{}", c["name"]);
        assert_eq!(json!(asked_line(&row, now)), c["asked"], "{}", c["name"]);
    }
}

#[test]
fn a_task_with_only_a_day_shows_no_clock_time() {
    let at = |s: &str| parse(s).unwrap();
    let now = at("2026-11-03T12:00");
    let said = |s: &str| due_when(at(s), now);
    assert_eq!(said("2026-11-03T00:00"), "today");
    assert_eq!(said("2026-11-04T00:00"), "tomorrow");
    assert_eq!(said("2026-11-06T00:00"), "Fri");
    assert_eq!(said("2026-12-24T00:00"), "24 Dec");
    assert_eq!(said("2026-11-03T10:30"), "10:30");
}

// A task of the cases as the hub has it: what a case leaves out, and when its fields were written.
fn task(v: &Value) -> Row {
    let mut r = json!({ "id": "t", "profile": "work", "title": v["id"], "status": "open", "source": "capture", "updated_at": 1 });
    let mut times = json!({});
    for (k, val) in v.as_object().unwrap() {
        let field = match k.as_str() {
            "made" => "source",
            "closed" => "status",
            "assigned" => "assignee",
            _ => {
                r[k] = if k == "at" || k == "rolled_from" {
                    json!(ms(val))
                } else {
                    val.clone()
                };
                continue;
            }
        };
        times[field] = json!(ms(val));
    }
    r["field_times"] = json!(times.to_string());
    r.as_object().unwrap().clone()
}

#[test]
fn what_each_page_shows() {
    let fx = fixture("tasks-page");
    let now = ms(&fx["now"]).unwrap();
    for c in list(&fx["pages"]) {
        let rows: Vec<Row> = list(&fx["sets"][c["set"].as_str().unwrap()]).iter().map(task).collect();
        let name = c["page"].as_str().unwrap();
        let view = match name {
            "first" => View::First,
            "week" => View::Week,
            "thisweek" => View::ThisWeek,
            "later" => View::Later,
            "open" => View::All(Show::Open),
            "people" => View::All(Show::People),
            "waiting" => View::All(Show::Waiting),
            "nodate" => View::All(Show::NoDate),
            "finished" => View::All(Show::Finished),
            "personal" => View::All(Show::Personal),
            day => View::Day(parse(day).unwrap()),
        };
        let shown = match c["cap"].as_u64() {
            // The phone's week has fewer rows a day.
            Some(cap) if cap != super::pages::DAY_ROWS as u64 => Page {
                parts: week(&rows.iter().collect::<Vec<_>>(), cap as usize, now),
                ..Page::default()
            },
            _ => page(&rows, view, c["more"].as_u64().unwrap_or(0) as usize, now),
        };
        let row = |r: &Row, p: &Part| {
            let end = row_end(r, p.end, now).map_or_else(String::new, |t| format!(" {t}"));
            format!("{}{end}", text(r, "id"))
        };
        let part = |p: &Part| {
            let rows: Vec<String> = p.rows.iter().map(|r| row(r, p)).collect();
            json!({ "label": p.label, "rows": rows, "leads": p.leads.as_ref().map(|l| &l.0) })
        };
        let out = json!({
            "note": shown.note,
            "parts": shown.parts.iter().map(part).collect::<Vec<_>>(),
            "folds": shown.folds.iter().map(|f| &f.0).collect::<Vec<_>>(),
        });
        assert_eq!(out, c["out"], "{}", c["name"]);
    }
    for c in list(&fx["lines"]) {
        let end = if c["waits"] == true { End::Waits } else { End::Day };
        let titles = |k: &str| (k == "work:m1").then(|| "Shop sync".to_owned());
        let line = row_line(&task(&c["row"]), end, now, titles);
        assert_eq!(json!(line), c["line"], "{}", c["name"]);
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
            c["title"].as_str().unwrap_or(""),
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

fn utc(v: &Value) -> jiff::Zoned {
    let t: jiff::Timestamp = v.as_str().unwrap().parse().unwrap();
    t.to_zoned(jiff::tz::TimeZone::UTC)
}

fn utc_ms(v: &Value) -> Option<i64> {
    v.as_str().map(|_| utc(v).timestamp().as_millisecond())
}

#[test]
fn typed_dates() {
    for c in list(&fixture("parse-when")) {
        let text = c["text"].as_str().unwrap();
        let w = parse_when(text, &utc(&c["now"]));
        let out = w
            .as_ref()
            .map(|w| json!({ "at": w.at, "spans": w.spans, "stripped": strip_when(text, Some(w)) }));
        let mut want = c["expected"].clone();
        if !want.is_null() {
            want["at"] = json!(utc_ms(&want["at"]));
        }
        assert_eq!(json!(out), want, "{}", c["name"]);
    }
}

#[test]
fn odd_typed_dates_do_not_panic() {
    let now = utc(&json!("2026-11-09T10:00:00Z"));
    for text in [
        "in 99999999999999999999 days",
        "in 9999999999 weeks",
        "in 99999999999 hours",
        "at 25:00",
        "tomorrow at 14:75",
        "kjøp melk i dag 🥛 at 9",
        "~",
    ] {
        parse_capture(text, None, &now);
    }
}

// The phone runs the same sentences, in Add task and in Mordin's box.
#[test]
fn quick_add() {
    let fx = fixture("quick-add");
    let now = ms(&fx["now"]).unwrap();
    for c in list(&fx["cases"]) {
        let typed = c["text"].as_str().unwrap();
        let p = parse_capture(typed, c["off"].as_str(), &local(now));
        let mut want = c["expected"].clone();
        want["at"] = json!(ms(&want["at"]));
        assert_eq!(
            json!({
                "title": p.title, "at": p.at, "tags": p.tags, "repeat": p.repeat,
                "profile": guess_profile(typed, &[], "work", now),
                "when": p.when(now), "added": p.added(now), "listed": p.listed(now),
            }),
            want,
            "{}",
            c["name"]
        );
    }
}

fn cadence(name: &str) -> Cadence {
    match name {
        "never" => Cadence::Never,
        "daily" => Cadence::Daily,
        "weekdays" => Cadence::Weekdays,
        "weekly" => Cadence::Weekly,
        "monthly" => Cadence::Monthly,
        _ => Cadence::Custom,
    }
}

#[test]
fn cadences() {
    let fx = fixture("cadence");
    let at = |v: &Value| ms(v).map(local);
    for c in list(&fx["lines"]) {
        let kind = cadence(c["cadence"].as_str().unwrap());
        let out = cadence_line(kind, at(&c["at"]).as_ref(), &at(&c["now"]).unwrap());
        assert_eq!(json!(out), c["expected"], "{}", c["name"]);
    }
    for c in list(&fx["reads"]) {
        let due = at(&c["at"]).unwrap();
        let out = cadence_of(c["text"].as_str().unwrap(), Some(&due), &due);
        assert_eq!(out, cadence(c["expected"].as_str().unwrap()), "{}", c["name"]);
    }
    for c in list(&fx["moves"]) {
        let out = move_rule(
            c["text"].as_str().unwrap(),
            at(&c["from"]).as_ref(),
            &at(&c["to"]).unwrap(),
        );
        assert_eq!(json!(out), c["expected"], "{}", c["name"]);
    }
}

fn at(s: &str) -> i64 {
    parse(s).unwrap()
}

fn repeating(id: &str, status: &str, rule: &str, due: &str) -> Row {
    let v = json!({ "id": id, "profile": "work", "title": "Pay", "text": rule, "status": status, "deleted": 0, "at": at(due) });
    v.as_object().unwrap().clone()
}

#[test]
fn repeats_are_read_from_typed_text() {
    let now = local(at("2026-10-30T10:00"));
    for (typed, title, rule, due) in [
        (
            "Standup every weekday 9:30",
            "Standup",
            "Repeats: every weekday 09:30",
            "2026-11-02T09:30",
        ),
        (
            "Stretch every day 15",
            "Stretch",
            "Repeats: every day 15:00",
            "2026-10-30T15:00",
        ),
        (
            "Pay rent every month on the 1st",
            "Pay rent",
            "Repeats: every month on the 1st 09:00",
            "2026-11-01T09:00",
        ),
    ] {
        let r = parse_repeat(typed, &now).unwrap();
        assert_eq!((r.title.as_str(), r.rule.as_str(), r.at), (title, rule, at(due)));
    }
}

#[test]
fn the_next_copy_of_a_done_task() {
    let next = |rule: &str, due: &str, now: &str| next_repeat(&repeating("a", "done", rule, due), at(now), &[]);
    let month = "Repeats: every month on the 31st 09:00";
    for (rule, due, now, want) in [
        (
            "Repeats: every weekday 09:30",
            "2026-10-30T09:30",
            "2026-10-30T10:00",
            "2026-11-02T09:30",
        ),
        (month, "2026-01-31T09:00", "2026-01-31T10:00", "2026-02-28T09:00"),
        (month, "2026-02-28T09:00", "2026-02-28T10:00", "2026-03-31T09:00"),
        (
            "Repeats: every day 09:00",
            "2026-03-28T09:00",
            "2026-03-28T10:00",
            "2026-03-29T09:00",
        ),
    ] {
        assert_eq!(next(rule, due, now), Some(at(want)), "{rule} {due}");
    }
    assert_eq!(next("notes", "2026-10-30T09:00", "2026-10-30T10:00"), None);
    let daily = "Repeats: every day 09:00";
    let copy = repeating("b", "open", daily, "2026-10-31T09:00");
    let done = repeating("a", "done", daily, "2026-10-30T09:00");
    assert_eq!(next_repeat(&done, at("2026-10-30T10:00"), &[done.clone(), copy]), None);
    let late = repeating("a", "open", daily, "2026-10-01T09:00");
    assert_eq!(skip_target(&late, at("2026-10-30T10:00")), Some(at("2026-10-31T09:00")));
}

#[test]
fn the_first_page_never_scrolls() {
    let now = parse("2027-01-13T08:00:00").unwrap();
    let row = |i: i64, day: i64| {
        let at = now + day * 86_400_000 + (i + 2) * 3_600_000;
        obj(json!({ "id": format!("{day}-{i}"), "profile": "work", "status": "open", "title": "Call", "at": at }))
    };
    let items: Vec<Row> = (0..5).map(|i| row(i, 0)).chain((0..3).map(|i| row(i, 1))).collect();
    let shown = |tall: f32, two: bool| {
        let p = fit(page(&items, View::First, 0, now), tall, |_, _| two);
        let rows: Vec<usize> = p.parts.iter().map(|p| p.rows.len()).collect();
        (rows, p.folds.iter().any(|f| f.1 == View::Today))
    };
    assert_eq!(shown(0., true), (vec![5, 3], false));
    assert_eq!(shown(600., false), (vec![5, 3], false));
    assert_eq!(shown(650., true), (vec![5, 1], false));
    // What today has more leads on.
    assert_eq!(shown(400., true), (vec![2], true));
    assert_eq!(shown(100., true), (vec![1], true));
}
