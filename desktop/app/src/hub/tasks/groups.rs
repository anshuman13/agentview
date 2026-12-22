// The Tasks list from the hub rows: `split` (open, review, done today), then `groups` for the open ones (Today, This
// week, Later, No date, Waiting on others), or one day's tasks.
use std::sync::LazyLock;

use hubstore::sync::{Row, num, text};
use regex::Regex;

use super::rules::{TaskDay, task_day};
use crate::hub::rows::{deleted, shown_title, status_time};
use crate::hub::time::{at_hour, at_time, day_start, hour_minute, local};

pub struct Split {
    pub overdue: Vec<Row>,
    pub today: Vec<Row>,
    pub later: Vec<Row>,
    pub review: Vec<Row>,
    pub done_today: Vec<Row>,
}

fn has_tag(r: &Row, tag: &str) -> bool {
    text(r, "tags").split(' ').any(|t| t == tag)
}

pub fn split<'a>(items: impl IntoIterator<Item = &'a Row>, now: i64) -> Split {
    let today = day_start(now);
    let mut open: Vec<Row> = Vec::new();
    let mut review: Vec<Row> = Vec::new();
    let mut done: Vec<Row> = Vec::new();
    for r in items.into_iter().filter(|r| !deleted(r)) {
        match text(r, "status") {
            "open" if text(r, "source") != "calendar" => open.push(r.clone()),
            "suggested" => review.push(r.clone()),
            "done" => done.push(r.clone()),
            "dismissed" if has_tag(r, hubstore::sync::AUTO_DONE) && !has_tag(r, hubstore::sync::WAS_UNASSIGNED) => {
                done.push(r.clone());
            }
            _ => {}
        }
    }
    done.retain(|r| status_time(r) >= today);
    let at = |r: &Row| at_time(r.get("at"));
    open.sort_by_key(|r| (at(r).unwrap_or(0), num(r, "updated_at")));
    review.sort_by_key(|r| std::cmp::Reverse(status_time(r)));
    done.sort_by_key(|r| std::cmp::Reverse(status_time(r)));
    Split {
        overdue: open
            .iter()
            .filter(|r| at(r).is_some_and(|t| t < today))
            .cloned()
            .collect(),
        today: open
            .iter()
            .filter(|r| at(r).is_none_or(|t| t >= today && t <= now))
            .cloned()
            .collect(),
        later: open.iter().filter(|r| at(r).unwrap_or(0) > now).cloned().collect(),
        review,
        done_today: done,
    }
}

pub fn day_label(at: i64, now: i64) -> String {
    if day_start(at) == at_hour(now, 1, 0) {
        return "Tomorrow".into();
    }
    local(at).strftime("%a %-d %b").to_string()
}

fn rank(r: &Row) -> f64 {
    r.get("rank").and_then(serde_json::Value::as_f64).unwrap_or(1e15)
}

fn ranked(rows: &mut [Row]) {
    rows.sort_by(|a, b| {
        rank(a).total_cmp(&rank(b)).then(
            at_time(a.get("at"))
                .unwrap_or(0)
                .cmp(&at_time(b.get("at")).unwrap_or(0)),
        )
    });
}

fn part_of(r: &Row) -> u8 {
    match at_time(r.get("at")).map(|t| hour_minute(t).0) {
        None => 0,
        Some(h) if h < 12 => 1,
        Some(h) if h < 17 => 2,
        Some(_) => 3,
    }
}

// A day's tasks: the parts of the day in order, and in each part the order they were dragged to.
fn by_day(rows: &mut [Row]) {
    ranked(rows);
    rows.sort_by_key(part_of);
}

// The open tasks due on `day`, the start of today or of a later day.
pub fn on_day(s: &Split, day: i64) -> Vec<Row> {
    let due = |r: &&Row| at_time(r.get("at")).is_some_and(|at| day_start(at) == day);
    let mut rows: Vec<Row> = s.today.iter().chain(&s.later).filter(due).cloned().collect();
    by_day(&mut rows);
    rows
}

static WAITS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^waiting\s+(?:on|for)\s").unwrap());

#[derive(Default)]
pub struct Groups {
    pub today: Vec<Row>,
    // The next 7 days.
    pub week: Vec<Row>,
    pub later: Vec<Row>,
    pub nodate: Vec<Row>,
    // Undated tasks whose title says that someone else has to act.
    pub waiting: Vec<Row>,
}

pub fn groups(s: &Split, now: i64) -> Groups {
    let mut g = Groups::default();
    for r in s.today.iter().chain(&s.later) {
        let to = match task_day(at_time(r.get("at")), now) {
            TaskDay::Today | TaskDay::Overdue => &mut g.today,
            TaskDay::Day(_) => &mut g.week,
            TaskDay::Later => &mut g.later,
            TaskDay::NoDate if WAITS.is_match(&shown_title(r)) => &mut g.waiting,
            TaskDay::NoDate => &mut g.nodate,
        };
        to.push(r.clone());
    }
    by_day(&mut g.today);
    by_day(&mut g.week);
    g.week.sort_by_key(|r| at_time(r.get("at")).map(day_start));
    ranked(&mut g.later);
    ranked(&mut g.waiting);
    // Asks from a thread come before the other undated tasks, the newest first, until they are dragged.
    let asked = |r: &Row| (!text(r, "group_name").trim().is_empty()).then(|| status_time(r));
    g.nodate
        .sort_by(|a, b| rank(a).total_cmp(&rank(b)).then_with(|| asked(b).cmp(&asked(a))));
    g
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::hub::time::parse;
    use crate::hub::undo::obj;

    #[test]
    fn each_open_task_is_in_one_group() {
        let at = |s: &str| parse(s).unwrap();
        let task = |id: &str, title: &str, due: Option<&str>, group: &str| {
            obj(json!({
                "id": id, "title": title, "status": "open", "at": due.map(at), "group_name": group, "updated_at": 1
            }))
        };
        let now = at("2026-11-03T12:00");
        let items = [
            task("late", "a", Some("2026-11-02T09:00"), ""),
            task("evening", "a", Some("2026-11-03T18:00"), ""),
            task("day", "a", Some("2026-11-03T00:00"), ""),
            task("thu", "a", Some("2026-11-05T09:00"), ""),
            task("wed", "a", Some("2026-11-04T18:00"), ""),
            task("far", "a", Some("2026-12-01T09:00"), ""),
            task("plain", "a", None, ""),
            task("ask", "a", None, "#shops"),
            task("wait", "Waiting on Ada: the login", None, ""),
            task("wait-dated", "Waiting for Ada", Some("2026-11-05T10:00"), ""),
        ];
        let ids = |rows: &[Row]| rows.iter().map(|r| text(r, "id").to_string()).collect::<Vec<_>>();
        let s = split(&items, now);
        let g = groups(&s, now);
        assert_eq!(ids(&s.overdue), ["late"]);
        assert_eq!(ids(&g.today), ["day", "evening"]);
        assert_eq!(ids(&g.week), ["wed", "thu", "wait-dated"]);
        assert_eq!(ids(&g.later), ["far"]);
        assert_eq!(ids(&g.nodate), ["ask", "plain"]);
        assert_eq!(ids(&g.waiting), ["wait"]);
        assert_eq!(ids(&on_day(&s, at("2026-11-05T00:00"))), ["thu", "wait-dated"]);
        assert_eq!(ids(&on_day(&s, at("2026-11-03T00:00"))), ["day", "evening"]);
    }
}
