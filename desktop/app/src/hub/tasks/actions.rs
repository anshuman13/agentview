// What the Tasks page does to tasks: each action gives the edits and the line that says what happened, so that the page,
// the sheet, a selection and Home do the same and one Undo takes it back.
use hubstore::sync::{Row, fields, new_capture, reopen_patch, restore_toast, text};
use serde_json::{Map, Value, json};

use super::capture::Capture;
use super::repeat::next_repeat;
use super::rules::{self, drop_order, move_to, next_nine, snooze_later_at};
use super::when::due_when;
use crate::hub::rows::key;
use crate::hub::undo::{Change, obj};
use crate::time::{at_time, day_end, day_start, hour_minute, today_at};

#[derive(Clone, Debug)]
pub struct Deed {
    pub said: String,
    pub changes: Vec<Change>,
}

fn edit(row: &Row, patch: Value) -> Change {
    Change::new("items", row, patch)
}

fn one(row: &Row, patch: Value, said: impl Into<String>) -> Deed {
    Deed {
        said: said.into(),
        changes: vec![edit(row, patch)],
    }
}

// A new task as it was typed.
pub fn add(new: Capture, profile: &str, now: i64) -> Deed {
    let words = match &new.repeat {
        Some(rule) => format!("{}\n{rule}", new.title),
        None => new.title,
    };
    let id = uuid::Uuid::new_v4().to_string();
    let row = new_capture(id, &words, "task", profile, now, new.at, None);
    let tags = if new.tags.is_empty() {
        json!({})
    } else {
        json!({ "tags": new.tags.join(" ") })
    };
    Deed {
        said: new
            .at
            .map_or("Added".into(), |at| format!("Added \u{b7} {}", due_when(at, now))),
        changes: vec![Change::added("items", row, tags)],
    }
}

// A reschedule to a later day starts over, so it clears the rollover history.
pub fn due_patch(at: Option<i64>, now: i64) -> Map<String, Value> {
    let mut p = Map::new();
    p.insert("at".into(), json!(at));
    if at.is_some_and(|a| a >= day_end(now)) {
        p.insert("rolls".into(), Value::Null);
        p.insert("rolled_from".into(), Value::Null);
    }
    p
}

fn on_day(at: Option<i64>) -> Value {
    json!({ "at": at, "rolls": null, "rolled_from": null })
}

// A repeating task leaves its next copy. `rows` are all tasks, to see whether that copy is there already.
pub fn done(row: &Row, rows: &[Row], now: i64) -> Deed {
    let mut deed = one(row, json!({ "status": "done" }), "Done");
    if let Some(at) = next_repeat(row, now, rows) {
        let words = format!("{}\n{}", text(row, "title"), text(row, "text"));
        let id = uuid::Uuid::new_v4().to_string();
        let next = new_capture(id, &words, "task", text(row, "profile"), now, Some(at), None);
        deed.said = format!("Done \u{b7} next {}", due_when(at, now));
        deed.changes.push(Change::added("items", next, json!({})));
    }
    deed
}

pub fn reopen(row: &Row) -> Deed {
    let tags = row.get("tags").and_then(Value::as_str);
    one(row, json!(reopen_patch(tags, "open")), "Moved back to Today")
}

// A task Mordin found becomes yours.
pub fn accept(row: &Row) -> Deed {
    one(row, json!({ "status": "open" }), "Added to your tasks")
}

pub fn dismiss(row: &Row) -> Deed {
    one(row, json!({ "status": "dismissed" }), "Dismissed")
}

// A task that may be done stays open.
pub fn not_done(row: &Row) -> Deed {
    let (tags, note) = rules::not_done(text(row, "tags"), text(row, "text"));
    one(row, json!({ "tags": tags, "text": note }), "Kept open")
}

pub fn restore(row: &Row) -> Deed {
    let p = reopen_patch(row.get("tags").and_then(Value::as_str), "suggested");
    let said = restore_toast(&p.status);
    one(row, json!(p), said)
}

pub fn snooze(row: &Row, now: i64) -> Deed {
    let at = snooze_later_at(at_time(row.get("at")), now, text(row, "profile"));
    let patch = Value::Object(due_patch(Some(at), now));
    one(row, patch, format!("Snoozed to {}", due_when(at, now)))
}

pub fn tomorrow(row: &Row, now: i64) -> Deed {
    let at = next_nine(now, text(row, "profile"));
    one(row, on_day(Some(at)), format!("Moved to {}", due_when(at, now)))
}

pub fn remove(row: &Row) -> Deed {
    one(row, json!({ "deleted": 1 }), "Deleted")
}

// When a task moved to today is due. One due at 00:00 has only a day and keeps it so.
pub fn due_today(at: Option<i64>, now: i64) -> i64 {
    match at {
        Some(t) if hour_minute(t) == (0, 0) => day_start(now),
        _ => today_at(at, now),
    }
}

pub fn to_today(rows: &[Row], now: i64) -> Deed {
    let to = |r: &Row| edit(r, on_day(Some(due_today(at_time(r.get("at")), now))));
    Deed {
        said: match rows.len() {
            1 => "Moved to Today".into(),
            n => format!("Moved {n} to Today"),
        },
        changes: rows.iter().map(to).collect(),
    }
}

pub fn profile_label(p: &str) -> &'static str {
    if p == "work" { "Work" } else { "Personal" }
}

pub fn other_profile(p: &str) -> &'static str {
    if p == "work" { "personal" } else { "work" }
}

// A copy with the same id in the other profile takes the task's place. A weekly goal belongs to one profile, so its link
// stays behind.
pub fn move_profile(row: &Row) -> Deed {
    let to = other_profile(text(row, "profile"));
    let mut patch: Row = fields("items")
        .into_iter()
        .map(|f| (f.to_string(), row.get(f).cloned().unwrap_or(Value::Null)))
        .collect();
    patch.insert("goal".into(), Value::Null);
    patch.insert("deleted".into(), json!(0));
    let mut copy = row.clone();
    copy.insert("profile".into(), json!(to));
    copy.insert("version".into(), json!(0));
    copy.insert("field_times".into(), json!("{}"));
    Deed {
        said: format!("Moved to {}", profile_label(to)),
        changes: vec![
            Change::added("items", copy, Value::Object(patch)),
            edit(row, json!({ "deleted": 1 })),
        ],
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Bulk {
    Done,
    Tomorrow,
    Snooze,
    Delete,
}

fn plural(n: usize) -> String {
    if n == 1 { "1 task".into() } else { format!("{n} tasks") }
}

pub fn bulk(kind: Bulk, picked: &[Row], rows: &[Row], now: i64) -> Deed {
    let n = plural(picked.len());
    let first = picked.first().map_or("work", |r| text(r, "profile"));
    let each = |r: &Row| match kind {
        Bulk::Done => done(r, rows, now),
        Bulk::Tomorrow => tomorrow(r, now),
        Bulk::Snooze => snooze(r, now),
        Bulk::Delete => remove(r),
    };
    Deed {
        said: match kind {
            Bulk::Done => format!("Done {n}"),
            Bulk::Tomorrow => format!("Moved {n} to {}", due_when(next_nine(now, first), now)),
            Bulk::Snooze => format!("Snoozed {n}"),
            Bulk::Delete => format!("Deleted {n}"),
        },
        changes: picked.iter().flat_map(|r| each(r).changes).collect(),
    }
}

// A task dropped at `index` of a day's rows (`day` None is No date): the rows are ranked in their new order, and the task
// gets the day at its own time of day. A drop within the day has nothing to say.
pub fn drop_in(row: &Row, rows: &[Row], index: usize, day: Option<i64>, label: &str) -> Option<Deed> {
    let at = at_time(row.get("at"));
    let to = match day {
        Some(d) => move_to(at, d).map(Some),
        None => at.map(|_| None),
    };
    let keys: Vec<String> = rows.iter().map(key).collect();
    let moving = key(row);
    let order: Option<Vec<&Row>> = drop_order(&keys, &moving, index)
        .iter()
        .map(|k| {
            if *k == moving {
                Some(row)
            } else {
                rows.iter().find(|r| key(r) == *k)
            }
        })
        .collect();
    let order = order?;
    let ranked = |r: &Row| r.get("rank").and_then(Value::as_f64);
    let place = order.iter().position(|r| key(r) == moving)?;
    // Tasks without a rank come after those with one and keep their order, so a rest without ranks is left alone.
    let last = order.iter().rposition(|r| ranked(r).is_some()).unwrap_or(0).max(place);
    let mut changes = Vec::new();
    for (i, r) in order[..=last].iter().enumerate() {
        let rank = i as f64 + 1.;
        let mut patch = Map::new();
        if ranked(r) != Some(rank) {
            patch.insert("rank".into(), json!(rank));
        }
        if let Some(to) = to.filter(|_| i == place) {
            patch.extend(obj(on_day(to)));
        }
        if !patch.is_empty() {
            changes.push(edit(r, Value::Object(patch)));
        }
    }
    let said = if to.is_some() {
        format!("Moved to {label}")
    } else {
        String::new()
    };
    (!changes.is_empty()).then_some(Deed { said, changes })
}

pub fn drop_on_day(row: &Row, day: i64, label: &str) -> Option<Deed> {
    let at = move_to(at_time(row.get("at")), day)?;
    Some(one(row, on_day(Some(at)), format!("Moved to {label}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::time::parse;

    fn at(s: &str) -> i64 {
        parse(s).unwrap()
    }

    fn row(id: &str, due: Option<&str>) -> Row {
        obj(
            json!({ "id": id, "profile": "work", "title": id, "text": null, "status": "open", "at": due.map(at), "goal": "g" }),
        )
    }

    #[test]
    fn done_on_a_repeating_task_adds_its_next_copy() {
        let mut r = row("a", Some("2026-10-30T09:00"));
        r.insert("text".into(), json!("Repeats: every day 09:00\nNotes"));
        let deed = bulk(Bulk::Done, &[r.clone(), row("b", None)], &[r], at("2026-10-30T10:00"));
        assert_eq!(deed.said, "Done 2 tasks");
        let next = &deed.changes[1];
        assert_eq!(next.row["at"], json!(at("2026-10-31T09:00")));
        assert_eq!(next.row["text"], json!("Repeats: every day 09:00\nNotes"));
        assert_eq!(next.undo, obj(json!({ "deleted": 1 })));
        assert_eq!(deed.changes.len(), 3);
    }

    #[test]
    fn a_task_moved_to_today_gets_no_time_it_did_not_have() {
        let now = at("2026-11-03T14:37");
        let rows = [
            row("day", Some("2026-11-02T00:00")),
            row("passed", Some("2026-11-02T09:00")),
            row("ahead", Some("2026-11-02T16:00")),
        ];
        let due: Vec<Value> = to_today(&rows, now)
            .changes
            .iter()
            .map(|c| c.patch["at"].clone())
            .collect();
        assert_eq!(
            due,
            [json!(at("2026-11-03T00:00")), json!(now), json!(at("2026-11-03T16:00"))]
        );
        assert_eq!(due_today(None, now), now);
    }

    #[test]
    fn a_dropped_task_takes_the_day_and_the_place() {
        let day = [row("a", Some("2026-11-03T09:00")), row("b", Some("2026-11-03T10:00"))];
        let moved = row("m", Some("2026-11-01T14:30"));
        let deed = drop_in(&moved, &day, 1, Some(at("2026-11-03T00:00")), "Tue 3 Nov").unwrap();
        let out: Vec<(&str, Value)> = deed
            .changes
            .iter()
            .map(|c| (text(&c.row, "id"), json!(c.patch)))
            .collect();
        let m = json!({ "rank": 2.0, "at": at("2026-11-03T14:30"), "rolls": null, "rolled_from": null });
        assert_eq!(out, [("a", json!({ "rank": 1.0 })), ("m", m)]);
        let mut ranked = day.clone();
        ranked[1].insert("rank".into(), json!(1.));
        let all = drop_in(&moved, &ranked, 1, Some(at("2026-11-03T00:00")), "Tue 3 Nov").unwrap();
        assert_eq!(all.changes[2].patch["rank"], json!(3.));
        assert_eq!(deed.said, "Moved to Tue 3 Nov");
        // Within its day a task keeps its time.
        let same = drop_in(&day[1], &day, 0, Some(at("2026-11-03T00:00")), "Tue 3 Nov").unwrap();
        assert_eq!(same.said, "");
        assert!(same.changes.iter().all(|c| !c.patch.contains_key("at")));
        let undated = drop_in(&day[0], &[row("n", None)], 1, None, "No date").unwrap();
        assert_eq!(undated.changes[1].patch["at"], Value::Null);
    }

    #[test]
    fn a_move_to_the_other_profile_leaves_the_goal() {
        let deed = move_profile(&row("a", None));
        let copy = &deed.changes[0];
        assert_eq!((text(&copy.row, "id"), text(&copy.row, "profile")), ("a", "personal"));
        assert_eq!((&copy.patch["title"], &copy.patch["goal"]), (&json!("a"), &Value::Null));
        assert_eq!(deed.changes[1].patch, obj(json!({ "deleted": 1 })));
        assert_eq!(deed.said, "Moved to Personal");
    }
}
