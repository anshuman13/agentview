// The groups of the Meetings list: what runs now with what is next, today and the coming days, and for a search or a
// filter the days behind. The day is in a group's label, so a row shows only its time.
use std::collections::HashSet;

use hubstore::sync::{Row, text};

use super::rules::{
    ActionCount, ends, group_meetings, is_all_day, is_call, is_event, is_live_now, links_of, list_of, starts,
};
use crate::hub::rows::{live, same_event};
use crate::hub::time::{at_hour, day_end, day_start, week_day};
use crate::hub::wiki::index::plural;

// A meeting this close to its start can be joined, as on Home.
const SOON: i64 = 10 * 60_000;
// The list ends its coming days before this one, counted from today.
const DAYS_AHEAD: i64 = 8;
pub const TODAY: &str = "Today";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum When {
    // Runs, or is the next one today.
    Now,
    // Today and later.
    Ahead,
    Earlier,
}

pub struct Group {
    pub label: String,
    pub when: When,
    pub rows: Vec<Row>,
}

// The meetings with a time by their start, each event once.
fn dated(meetings: &[Row]) -> Vec<Row> {
    let mut rows: Vec<&Row> = live(meetings).filter(|m| starts(m).is_some()).collect();
    rows.sort_by_key(|m| starts(m));
    let mut ids = HashSet::new();
    let mut out: Vec<Row> = Vec::new();
    for m in rows {
        let at = starts(m);
        let mut beside = out.iter().rev().take_while(|k| starts(k) == at);
        if ids.insert(text(m, "id")) && !beside.any(|k| same_event(k, m)) {
            out.push(m.clone());
        }
    }
    out
}

// `narrowed` are the meetings a search or a filter found: those have no Now and next, but all
// coming days and the days behind.
pub fn groups(meetings: &[Row], narrowed: bool, now: i64) -> Vec<Group> {
    let (today, tomorrow) = (day_start(now), day_end(now));
    let limit = if narrowed {
        i64::MAX
    } else {
        at_hour(now, DAYS_AHEAD, 0)
    };
    let at = |m: &Row| starts(m).unwrap_or(0);
    let (earlier, rest): (Vec<Row>, Vec<Row>) = dated(meetings)
        .into_iter()
        .partition(|m| at(m) < today && ends(m).unwrap_or(at(m)) <= now);
    let next = rest.iter().map(at).find(|s| *s > now && *s < tomorrow);
    let (first, rest): (Vec<Row>, Vec<Row>) = rest
        .into_iter()
        .partition(|m| !narrowed && !is_all_day(m) && (is_live_now(m, now) || Some(at(m)) == next));
    let mut out: Vec<Group> = Vec::new();
    if !first.is_empty() {
        out.push(Group {
            label: "Now and next".into(),
            when: When::Now,
            rows: first,
        });
    }
    for m in rest.into_iter().filter(|m| at(m) < limit) {
        let s = at(&m);
        let label = if s < tomorrow {
            TODAY.to_string()
        } else if s < at_hour(now, 2, 0) {
            "Tomorrow".to_string()
        } else {
            week_day(s, now)
        };
        match out.last_mut() {
            Some(g) if g.label == label => g.rows.push(m),
            _ => out.push(Group {
                label,
                when: When::Ahead,
                rows: vec![m],
            }),
        }
    }
    if narrowed {
        out.extend(group_meetings(&earlier, now).into_iter().map(|(label, rows)| Group {
            label,
            when: When::Earlier,
            rows,
        }));
    }
    out
}

// Where to join a meeting that runs or is about to: its call, else its page in the calendar.
pub fn join_url(m: &Row, now: i64) -> Option<String> {
    let s = starts(m)?;
    if is_event(m) || is_all_day(m) || s > now + SOON || ends(m).unwrap_or(s) <= now {
        return None;
    }
    let call = links_of(m).into_iter().map(|(_, url)| url).find(|url| is_call(url));
    call.or_else(|| calendar_url(m))
}

pub fn calendar_url(m: &Row) -> Option<String> {
    Some(text(m, "calendar_url"))
        .filter(|url| url.starts_with("https://"))
        .map(str::to_string)
}

// "2 decisions · 1 action for you", or nothing.
pub fn outcome(m: &Row, mine: ActionCount) -> String {
    let decisions = list_of(text(m, "decisions")).len();
    let actions = mine.total + mine.review;
    [
        (decisions > 0).then(|| plural(decisions, "decision")),
        (actions > 0).then(|| format!("{} for you", plural(actions, "action"))),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join(" · ")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::hub::time::parse;
    use crate::hub::undo::obj;

    fn meeting(id: &str, from: &str, to: &str) -> Row {
        obj(json!({
            "id": format!("cal:{id}"), "profile": "work", "deleted": 0, "title": id, "people": "[\"Ada Lovelace\"]",
            "starts_at": from, "ends_at": to, "calendar_url": format!("https://calendar.example.com/{id}"),
        }))
    }

    fn at(s: &str) -> i64 {
        parse(s).unwrap()
    }

    #[test]
    fn a_meeting_stands_once_and_the_days_behind_only_when_searched() {
        let all = [
            meeting("two-days-ago", "2026-12-20T10:00:00", "2026-12-20T11:00:00"),
            meeting("yesterday-late", "2026-12-21T15:00:00", "2026-12-21T16:00:00"),
            meeting("yesterday", "2026-12-21T09:00:00", "2026-12-21T10:00:00"),
            meeting("morning", "2026-12-22T09:00:00", "2026-12-22T10:00:00"),
            meeting("holiday", "2026-12-22T00:00:00", "2026-12-23T00:00:00"),
            meeting("live", "2026-12-22T11:30:00", "2026-12-22T12:30:00"),
            meeting("next", "2026-12-22T13:00:00", "2026-12-22T14:00:00"),
            meeting("later", "2026-12-22T15:00:00", "2026-12-22T16:00:00"),
            meeting("tomorrow", "2026-12-23T09:00:00", "2026-12-23T10:00:00"),
            meeting("thursday", "2026-12-24T09:00:00", "2026-12-24T10:00:00"),
            meeting("far", "2027-01-20T09:00:00", "2027-01-20T10:00:00"),
        ];
        let got = |narrowed: bool, now: &str| -> Vec<(String, Vec<String>)> {
            groups(&all, narrowed, at(now))
                .into_iter()
                .map(|g| (g.label, g.rows.iter().map(|m| text(m, "title").to_string()).collect()))
                .collect()
        };
        let is = |label: &str, rows: &[&str]| -> (String, Vec<String>) {
            (label.to_string(), rows.iter().map(|r| (*r).to_string()).collect())
        };
        let behind = [
            is("Mon 21 Dec", &["yesterday", "yesterday-late"]),
            is("Sun 20 Dec", &["two-days-ago"]),
        ];
        let noon = vec![
            is("Now and next", &["live", "next"]),
            is("Today", &["holiday", "morning", "later"]),
            is("Tomorrow", &["tomorrow"]),
            is("Thu 24 Dec", &["thursday"]),
        ];
        assert_eq!(got(false, "2026-12-22T12:00:00"), noon);
        // Nothing is next once the day has no more meetings.
        assert_eq!(got(false, "2026-12-22T17:00:00")[0].0, "Today");
        let found = got(true, "2026-12-22T12:00:00");
        assert_eq!(found[0], is("Today", &["holiday", "morning", "live", "next", "later"]));
        assert_eq!(found[3], is("Wed 20 Jan 2027", &["far"]));
        assert_eq!(found[4..], behind);
    }

    #[test]
    fn a_meeting_that_began_yesterday_and_still_runs_is_now() {
        let night = [meeting("night", "2026-12-21T23:00:00", "2026-12-22T01:00:00")];
        let label = |now: &str| groups(&night, false, at(now)).first().map(|g| g.label.clone());
        assert_eq!(label("2026-12-22T00:30:00").as_deref(), Some("Now and next"));
        assert_eq!(label("2026-12-22T01:00:00"), None);
    }

    #[test]
    fn join_shows_from_ten_minutes_before_until_the_end() {
        let mut m = meeting("sync", "2026-12-22T13:00:00", "2026-12-22T14:00:00");
        let join = |m: &Row, now: &str| join_url(m, at(now));
        assert_eq!(join(&m, "2026-12-22T12:49:00"), None);
        assert!(join(&m, "2026-12-22T12:50:00").is_some());
        assert!(join(&m, "2026-12-22T13:59:00").is_some());
        assert_eq!(join(&m, "2026-12-22T14:00:00"), None);
        let call = "https://meet.google.com/abc";
        m.insert(
            "links".into(),
            json!(json!([{ "title": "Call", "url": call }]).to_string()),
        );
        assert_eq!(join(&m, "2026-12-22T13:00:00").as_deref(), Some(call));
    }
}
