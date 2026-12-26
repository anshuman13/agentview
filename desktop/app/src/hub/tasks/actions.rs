// What the Tasks page does to tasks: each action gives the edits and the line that says what happened, so that the page,
// the sheet, a selection and Home do the same and one Undo takes it back.
use hubstore::sync::{Row, fields, new_capture, parse_times, reopen_patch, restore_toast, text};
use serde_json::{Map, Value, json};

use super::capture::Capture;
use super::moves::moved_words;
use super::parts::task_title;
use super::repeat::{move_rule, next_repeat};
use super::rules::{self, move_to};
use super::when::due_when;
use crate::hub::rows::slid;
use crate::hub::undo::Change;
use crate::time::{EVENING, MORNING, at_hour, at_time, day_end, day_start, hour_minute, local, today_at};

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
    let is_done = format!("{} is done", task_title(row));
    let mut deed = one(row, json!({ "status": "done" }), is_done.clone());
    if let Some(at) = next_repeat(row, now, rows) {
        let words = format!("{}\n{}", text(row, "title"), text(row, "text"));
        let id = uuid::Uuid::new_v4().to_string();
        let next = new_capture(id, &words, "task", text(row, "profile"), now, Some(at), None);
        deed.said = format!("{is_done} \u{b7} next {}", due_when(at, now));
        deed.changes.push(Change::added("items", next, json!({})));
    }
    deed
}

// A task that kept sliding starts its history over once it is open again.
pub fn with_rolls(row: &Row, mut patch: Value) -> Value {
    if slid(row) {
        patch["rolls"] = Value::Null;
        patch["rolled_from"] = Value::Null;
    }
    patch
}

pub fn reopen(row: &Row) -> Deed {
    let tags = row.get("tags").and_then(Value::as_str);
    one(row, with_rolls(row, json!(reopen_patch(tags, "open"))), "Open again")
}

// A task Mordin found becomes yours.
pub fn accept(row: &Row) -> Deed {
    one(row, with_rolls(row, json!({ "status": "open" })), "Added to your tasks")
}

pub fn dismiss(row: &Row) -> Deed {
    one(row, json!({ "status": "dismissed" }), "Dismissed")
}

// A task that may be done stays open.
pub fn not_done(row: &Row) -> Deed {
    let (tags, note) = rules::not_done(text(row, "tags"), text(row, "text"));
    one(row, json!({ "tags": tags, "text": note }), "Kept open")
}

// One that was dropped is open again; the others go back to where they waited.
pub fn restore(row: &Row) -> Deed {
    if slid(row) {
        return reopen(row);
    }
    let p = reopen_patch(row.get("tags").and_then(Value::as_str), "suggested");
    let said = restore_toast(&p.status);
    one(row, json!(p), said)
}

// The day and time a task moves to when no date is picked.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Shift {
    Tonight,
    Tomorrow,
    NextWeek,
    // Only an answer about a task that kept sliding has it.
    Month,
    NoDate,
}

impl Shift {
    pub fn at(self, now: i64) -> Option<i64> {
        match self {
            Self::Tonight => Some(at_hour(now, 0, EVENING)),
            Self::Tomorrow => Some(at_hour(now, 1, MORNING)),
            Self::NextWeek => {
                let days = 7 - i64::from(local(now).weekday().to_monday_zero_offset());
                Some(at_hour(now, days, MORNING))
            }
            Self::Month => {
                let day = local(now).date().saturating_add(jiff::Span::new().months(1));
                let at = day.at(MORNING, 0, 0, 0).to_zoned(jiff::tz::TimeZone::system());
                at.ok().map(|z| z.timestamp().as_millisecond())
            }
            Self::NoDate => None,
        }
    }

    pub fn deed(self, rows: &[Row], now: i64) -> Deed {
        let mut deed = reschedule(rows, self.at(now), now);
        if self == Self::NextWeek {
            deed.said = many("Moved to next week", rows.len());
        }
        deed
    }
}

// "Moved to tomorrow" for one task, "Moved 3 tasks to tomorrow" for more.
fn many(said: &str, n: usize) -> String {
    match said.strip_prefix("Moved ") {
        _ if n == 1 => said.into(),
        Some(to) => format!("Moved {n} tasks {to}"),
        None => format!("{n} tasks have no date now"),
    }
}

// To another due time, with the rule of a task that repeats. A task that was not confirmed yet is yours with it.
pub fn reschedule(rows: &[Row], at: Option<i64>, now: i64) -> Deed {
    let to = |r: &Row| {
        let mut patch = due_patch(at, now);
        let from = at_time(r.get("at")).map(local);
        if let Some(rule) = at.and_then(|at| move_rule(text(r, "text"), from.as_ref(), &local(at))) {
            patch.insert("text".into(), json!(rule));
        }
        if at.is_some() && text(r, "status") == "suggested" {
            patch.insert("status".into(), json!("open"));
        }
        edit(r, with_rolls(r, Value::Object(patch)))
    };
    Deed {
        said: many(&moved_words(at, now), rows.len()),
        changes: rows.iter().map(to).collect(),
    }
}

// A repeating task goes on to its next time without being done, which starts its history over.
pub fn skip(row: &Row, to: i64, now: i64) -> Deed {
    let patch = json!({ "at": to, "rolls": null, "rolled_from": null, "moves": null });
    one(row, patch, format!("Skipped \u{b7} next {}", due_when(to, now)))
}

// A note becomes a task.
pub fn to_task(row: &Row) -> Deed {
    one(row, json!({ "status": "open" }), "Added to your tasks")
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
    // When it was written goes along, so No date still knows how old it is.
    let made = parse_times(row.get("field_times")).get("source").copied();
    let times = made.map_or_else(|| json!({}), |at| json!({ "source": at }));
    copy.insert("field_times".into(), json!(times.to_string()));
    Deed {
        said: format!("{} now", profile_label(to)),
        changes: vec![
            Change::added("items", copy, Value::Object(patch)),
            edit(row, json!({ "deleted": 1 })),
        ],
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Bulk {
    Done,
    Delete,
}

fn plural(n: usize) -> String {
    if n == 1 { "1 task".into() } else { format!("{n} tasks") }
}

pub fn bulk(kind: Bulk, picked: &[Row], rows: &[Row], now: i64) -> Deed {
    let n = plural(picked.len());
    let each = |r: &Row| match kind {
        Bulk::Done => done(r, rows, now),
        Bulk::Delete => remove(r),
    };
    Deed {
        said: match kind {
            Bulk::Done => format!("Done {n}"),
            Bulk::Delete => format!("Deleted {n}"),
        },
        changes: picked.iter().flat_map(|r| each(r).changes).collect(),
    }
}

pub fn drop_on_day(row: &Row, day: i64, label: &str) -> Option<Deed> {
    let at = move_to(at_time(row.get("at")), day)?;
    Some(one(row, on_day(Some(at)), format!("Moved to {label}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hub::undo::obj;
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
    fn a_move_takes_the_rule_along_and_confirms_the_task() {
        let now = at("2027-01-13T09:42");
        let mut r = row("a", Some("2027-01-13T09:00"));
        r.insert("text".into(), json!("Repeats: every wednesday 09:00"));
        r.insert("status".into(), json!("suggested"));
        let deed = reschedule(&[r.clone()], Some(at("2027-01-18T15:00")), now);
        assert_eq!(deed.said, "Moved to Monday 15:00");
        let patch = &deed.changes[0].patch;
        assert_eq!(patch["text"], json!("Repeats: every monday 15:00"));
        assert_eq!(patch["status"], json!("open"));
        assert_eq!(
            Shift::NextWeek.deed(&[r.clone(), r], now).said,
            "Moved 2 tasks to next week"
        );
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
    fn a_move_to_the_other_profile_leaves_the_goal() {
        let deed = move_profile(&row("a", None));
        let copy = &deed.changes[0];
        assert_eq!((text(&copy.row, "id"), text(&copy.row, "profile")), ("a", "personal"));
        assert_eq!((&copy.patch["title"], &copy.patch["goal"]), (&json!("a"), &Value::Null));
        assert_eq!(deed.changes[1].patch, obj(json!({ "deleted": 1 })));
        assert_eq!(deed.said, "Personal now");
    }
}
