// What the Meetings page does to rows: actions of a meeting and points to raise with a person. Each gives its edits and
// the line that says what happened, as the Tasks page's actions do.
use std::collections::HashSet;

use hubstore::sync::{Meeting, Row, new_capture, num, parse_times, split_title, text};
use serde_json::{Value, json};

use super::rules::{display_name, ends, first_name, people_of, same_name, starts};
use crate::hub::rows::{key, live, meeting_title, shown_title};
use crate::hub::tasks::actions::Deed;
use crate::hub::tasks::parts::task_title;
use crate::hub::tasks::when::{parse_when, strip_when};
use crate::hub::time::{at_time, local, when};
use crate::hub::undo::Change;
use crate::net::enc;

// A point to raise is an item with this status that names one person; ticked off or past its meeting it is `RAISED`.
const POINT: &str = "point";
const RAISED: &str = "raised";
const RAISE_TO: usize = 6;
// Moved this often, a task to review starts over when it is accepted.
const STALE_ROLLS: i64 = 3;

fn one(row: &Row, patch: Value, said: impl Into<String>) -> Deed {
    Deed {
        said: said.into(),
        changes: vec![Change::new("items", row, patch)],
    }
}

fn person(p: &str) -> String {
    first_name(&display_name(p))
}

fn action(title: &str, at: Option<i64>, m: &Row, now: i64) -> Change {
    let id = uuid::Uuid::new_v4().to_string();
    let from = Meeting {
        id: text(m, "id"),
        title: m.get("title").and_then(Value::as_str),
    };
    let row = new_capture(id, title, "task", text(m, "profile"), now, at, Some(from));
    Change::added("items", row, json!({}))
}

// A typed action without its due time, and that time.
fn read(typed: &str, now: i64) -> (String, Option<i64>) {
    let due = parse_when(typed, &local(now));
    let title = strip_when(typed, due.as_ref());
    (
        if title.is_empty() { typed.to_string() } else { title },
        due.and_then(|w| w.at),
    )
}

pub fn add_action(typed: &str, m: &Row, now: i64) -> Option<Deed> {
    let typed = typed.trim();
    if typed.is_empty() {
        return None;
    }
    let (title, at) = read(typed, now);
    Some(Deed {
        said: at.map_or("Action added".into(), |at| {
            format!("Action added \u{b7} {}", when(at, now))
        }),
        changes: vec![action(&title, at, m, now)],
    })
}

// What was said becomes a task of its meeting, in its own words.
pub fn make_task(said: &str, m: &Row, now: i64) -> Deed {
    Deed {
        said: "Task made".into(),
        changes: vec![action(said.trim(), None, m, now)],
    }
}

pub fn pin_to_task(pin: &Row) -> Deed {
    one(pin, json!({ "status": "open" }), "Task made")
}

pub fn unpin(pin: &Row) -> Deed {
    one(pin, json!({ "deleted": 1 }), "Unpinned")
}

fn same_words(t: &str) -> String {
    let words = t.to_lowercase();
    let words = words.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty());
    words.collect::<Vec<_>>().join(" ")
}

// The unticked "- [ ] text" lines of the notes that are no action of the meeting yet.
pub fn unmade(notes: &str, actions: &[Row], now: i64) -> Vec<String> {
    let mut seen: HashSet<String> = actions
        .iter()
        .filter(|r| matches!(text(r, "status"), "open" | "done"))
        .map(|r| same_words(&shown_title(r)))
        .collect();
    let line = |l: &str| {
        let rest = l.trim_start().strip_prefix(['-', '*'])?;
        let rest = rest.strip_prefix(char::is_whitespace)?.trim_start();
        let rest = rest.strip_prefix("[ ]")?.strip_prefix(char::is_whitespace)?.trim();
        (!rest.is_empty()).then(|| rest.to_string())
    };
    notes
        .lines()
        .filter_map(line)
        .filter(|l| {
            let words = same_words(&read(l, now).0);
            !words.is_empty() && seen.insert(words)
        })
        .collect()
}

pub fn add_unmade(lines: &[String], m: &Row, now: i64) -> Deed {
    let add = |l: &String| {
        let (title, at) = read(l, now);
        action(&title, at, m, now)
    };
    Deed {
        said: match lines.len() {
            1 => "Added 1 action".into(),
            n => format!("Added {n} actions"),
        },
        changes: lines.iter().map(add).collect(),
    }
}

pub fn accept(row: &Row) -> Deed {
    let patch = if num(row, "rolls") >= STALE_ROLLS {
        json!({ "status": "open", "rolls": null, "rolled_from": null })
    } else {
        json!({ "status": "open" })
    };
    one(row, patch, "Added to your actions")
}

pub fn not_mine(row: &Row) -> Deed {
    one(row, json!({ "status": "dismissed" }), "Moved to Not mine")
}

// None is me.
pub fn assign(row: &Row, who: Option<&str>) -> Deed {
    let said = who.map_or("Assigned to you".into(), |w| format!("Assigned to {}", person(w)));
    one(row, json!({ "assignee": who }), said)
}

fn draft_lines(a: &Row, m: &Row) -> Vec<String> {
    let day = |t: i64| local(t).strftime("%Y-%m-%d").to_string();
    let owner = text(a, "assignee").trim();
    let date = starts(m).map_or_else(String::new, |s| format!(" ({})", day(s)));
    [
        (!owner.is_empty()).then(|| format!("Owner: {}", display_name(owner))),
        Some(format!("From: {}{date}", meeting_title(m))),
        at_time(a.get("at")).map(|t| format!("Due: {}", day(t))),
    ]
    .into_iter()
    .flatten()
    .collect()
}

// An action as a message to send on.
pub fn draft(a: &Row, m: &Row) -> String {
    format!("{}\n{}", task_title(a), draft_lines(a, m).join("\n"))
}

pub fn linear_issue(a: &Row, m: &Row) -> String {
    format!(
        "https://linear.app/new?title={}&description={}",
        enc(&task_title(a)),
        enc(&draft_lines(a, m).join("\n"))
    )
}

fn is_point(r: &Row) -> bool {
    num(r, "deleted") == 0 && text(r, "status") == POINT && !text(r, "people").trim().is_empty()
}

fn made_at(r: &Row) -> i64 {
    let times = parse_times(r.get("field_times"));
    times.get("source").copied().unwrap_or_else(|| num(r, "updated_at"))
}

// The first meeting with the person after the point was raised.
pub fn point_meeting<'a>(point: &Row, meetings: &'a [Row]) -> Option<&'a Row> {
    let since = made_at(point);
    live(meetings)
        .filter(|m| {
            text(m, "profile") == text(point, "profile")
                && starts(m).is_some_and(|s| s >= since)
                && people_of(m).iter().any(|p| same_name(p, text(point, "people")))
        })
        .min_by_key(|m| starts(m))
}

fn ended(point: &Row, meetings: &[Row], now: i64) -> bool {
    point_meeting(point, meetings).is_some_and(|m| ends(m).or_else(|| starts(m)).is_some_and(|e| e <= now))
}

fn oldest_first(mut points: Vec<Row>) -> Vec<Row> {
    points.sort_by_key(made_at);
    points
}

// The points that wait for one person.
pub fn points_of(items: &[Row], meetings: &[Row], who: &str, now: i64) -> Vec<Row> {
    let mine = |r: &&Row| is_point(r) && same_name(text(r, "people"), who) && !ended(r, meetings, now);
    oldest_first(items.iter().filter(mine).cloned().collect())
}

// The points that wait for this meeting.
pub fn points_for(m: &Row, items: &[Row], meetings: &[Row]) -> Vec<Row> {
    let here = |r: &&Row| is_point(r) && point_meeting(r, meetings).is_some_and(|x| key(x) == key(m));
    oldest_first(items.iter().filter(here).cloned().collect())
}

// The points whose meeting has ended count as raised.
pub fn mark_raised(items: &[Row], meetings: &[Row], now: i64) -> Vec<Change> {
    let past = |r: &&Row| is_point(r) && ended(r, meetings, now);
    let raised = |r: &Row| Change::new("items", r, json!({ "status": RAISED }));
    items.iter().filter(past).map(raised).collect()
}

pub fn raised(point: &Row) -> Deed {
    one(point, json!({ "status": RAISED }), "Raised")
}

pub fn raise(said: &str, who: &str, profile: &str, items: &[Row], now: i64) -> Option<Deed> {
    let said = said.trim();
    if said.is_empty() {
        return None;
    }
    let (title, body) = split_title(said);
    let again = items.iter().any(|r| {
        is_point(r)
            && same_name(text(r, "people"), who)
            && text(r, "profile") == profile
            && text(r, "title") == title
            && text(r, "text") == body.as_deref().unwrap_or("")
    });
    if again {
        return Some(Deed {
            said: format!("Already raised with {}", person(who)),
            changes: Vec::new(),
        });
    }
    let id = uuid::Uuid::new_v4().to_string();
    let row = new_capture(id, said, "note", profile, now, None, None);
    let patch = json!({ "status": POINT, "source": "raise", "people": who });
    Some(Deed {
        said: format!("Raise with {} next time", person(who)),
        changes: vec![Change::added("items", row, patch)],
    })
}

// Who a point can wait for: the meeting's people, then those of the newest meetings.
pub fn raise_to(m: &Row, meetings: &[Row], now: i64) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |m: &Row| {
        for p in people_of(m) {
            if out.len() < RAISE_TO && !out.iter().any(|q| same_name(&p, q)) {
                out.push(p);
            }
        }
        out.len() < RAISE_TO
    };
    if add(m) {
        let past = |x: &&Row| text(x, "profile") == text(m, "profile") && starts(x).is_some_and(|s| s <= now);
        let mut recent: Vec<&Row> = live(meetings).filter(past).collect();
        recent.sort_by_key(|x| std::cmp::Reverse(starts(x)));
        recent.into_iter().all(add);
    }
    out
}

// The transcript line to open at: the first with every word, else the first with one of them. The hub finds words by
// their letters and digits only, so "stand-up" may be "stand up" there.
pub fn said_line(transcript: &str, words: &str) -> Option<usize> {
    let words = same_words(words);
    let words: Vec<&str> = words.split(' ').filter(|w| !w.is_empty()).collect();
    let lines: Vec<String> = transcript.lines().map(str::to_lowercase).collect();
    let all = |l: &String| !words.is_empty() && words.iter().all(|w| l.contains(w));
    let any = |l: &String| words.iter().any(|w| l.contains(w));
    lines.iter().position(all).or_else(|| lines.iter().position(any))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hub::time::parse;
    use crate::hub::undo::obj;

    const HOUR: i64 = 3_600_000;

    fn meeting(id: &str, start: i64, people: &[&str], profile: &str) -> Row {
        obj(json!({
            "id": id, "profile": profile, "title": id, "starts_at": start, "ends_at": start + HOUR,
            "people": json!(people).to_string(), "deleted": 0,
        }))
    }

    fn point(who: &str, at: i64) -> Row {
        obj(json!({
            "id": format!("{who}{at}"), "profile": "work", "title": "Talk budget", "people": who, "status": "point",
            "deleted": 0, "updated_at": at, "field_times": json!({ "source": at }).to_string(),
        }))
    }

    #[test]
    fn a_point_waits_for_the_first_meeting_with_the_person_after_it() {
        let all = [
            meeting("past", 0, &["Kim Berg"], "work"),
            meeting("later", 20 * HOUR, &["Kim Berg", "Ola Dahl"], "work"),
            meeting("next", 10 * HOUR, &["kim berg"], "work"),
            meeting("other", 5 * HOUR, &["Ola Dahl"], "work"),
            meeting("personal", 3 * HOUR, &["Kim Berg"], "personal"),
        ];
        let waits = |who, at| point_meeting(&point(who, at), &all).map(|m| text(m, "id"));
        assert_eq!(waits("Kim Berg", 2 * HOUR), Some("next"));
        assert_eq!(waits("kim.berg@example.com", 2 * HOUR), Some("next"));
        assert_eq!(waits("Ola Dahl", 6 * HOUR), Some("later"));
        assert_eq!(waits("Kim Berg", 30 * HOUR), None);

        let items = [point("Kim Berg", 2 * HOUR)];
        assert_eq!(points_for(&all[2], &items, &all).len(), 1);
        assert_eq!(points_for(&all[1], &items, &all).len(), 0);
        // It stays through the meeting and counts as raised once that ends.
        assert_eq!(points_of(&items, &all, "Kim Berg", 10 * HOUR + 1).len(), 1);
        assert!(mark_raised(&items, &all, 10 * HOUR + 1).is_empty());
        assert_eq!(points_of(&items, &all, "Kim Berg", 11 * HOUR).len(), 0);
        assert_eq!(mark_raised(&items, &all, 11 * HOUR)[0].patch["status"], json!("raised"));
    }

    #[test]
    fn the_same_point_is_raised_once() {
        let deed = raise(" Talk budget ", "Kim Berg", "work", &[], HOUR).unwrap();
        assert_eq!(deed.said, "Raise with Kim next time");
        let c = &deed.changes[0];
        assert_eq!(
            c.patch,
            obj(json!({ "status": "point", "source": "raise", "people": "Kim Berg" }))
        );
        assert_eq!(
            (text(&c.row, "title"), &c.row["meeting_id"]),
            ("Talk budget", &Value::Null)
        );
        let again = raise(
            "Talk budget",
            "kim.berg@example.com",
            "work",
            &[point("Kim Berg", 0)],
            HOUR,
        )
        .unwrap();
        assert_eq!(
            (again.said.as_str(), again.changes.len()),
            ("Already raised with Kim", 0)
        );
        assert!(raise("  ", "Kim Berg", "work", &[], HOUR).is_none());
    }

    #[test]
    fn a_typed_action_belongs_to_its_meeting_and_takes_its_time() {
        let now = parse("2026-11-04T10:00").unwrap();
        let m = meeting("cal:a", now, &[], "personal");
        let deed = add_action("send the slides friday", &m, now).unwrap();
        let row = &deed.changes[0].row;
        assert_eq!(text(row, "title"), "send the slides");
        assert_eq!((text(row, "meeting_id"), text(row, "profile")), ("cal:a", "personal"));
        assert_eq!((text(row, "status"), text(row, "source")), ("open", "action"));
        assert_eq!(
            local(at_time(row.get("at")).unwrap()).strftime("%F").to_string(),
            "2026-11-06"
        );
        // A decision keeps its words, also a day in them.
        let made = make_task("We ship friday", &m, now);
        assert_eq!(text(&made.changes[0].row, "title"), "We ship friday");
        assert_eq!(made.changes[0].row["at"], Value::Null);
    }

    #[test]
    fn unticked_lines_of_the_notes_become_actions_once() {
        let now = parse("2026-11-04T10:00").unwrap();
        let had = [obj(json!({ "title": "Call Ann", "status": "done" }))];
        let notes = "- [ ] call ann!\n  * [ ] Send slides friday\n- [x] Ticked\n- [ ]\n- [ ] send slides\n- plain";
        assert_eq!(unmade(notes, &had, now), ["Send slides friday"]);
    }

    #[test]
    fn a_hit_opens_at_the_line_that_has_all_words() {
        let t = "Ann: the budget\nBo: hello\nAnn: stand up for the BUDGET";
        assert_eq!(said_line(t, "stand-up budget"), Some(2));
        assert_eq!(said_line(t, "budget"), Some(0));
        assert_eq!(said_line(t, "hello stand"), Some(1));
        assert_eq!(said_line(t, "nothing"), None);
        assert_eq!(said_line(t, ""), None);
    }
}
