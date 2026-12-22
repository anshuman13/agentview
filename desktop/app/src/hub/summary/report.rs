// The summary report: tasks done in a date range and open tasks due before its end, as groups and Markdown.
use hubstore::sync::{Row, num, text};
use jiff::tz::TimeZone;

use crate::hub::rows::{deleted, shown_title, status_time};
use crate::hub::search::rules::day_label;
use crate::hub::time::{at_hour, at_time, day_start, local};

pub const RANGES: [(&str, &str); 4] = [
    ("today", "Today"),
    ("week", "This week"),
    ("last", "Last week"),
    ("month", "This month"),
];
pub const STATUSES: [(&str, &str); 3] = [("all", "All"), ("done", "Completed"), ("open", "Not completed")];

pub struct Line {
    pub row: Row,
    pub at: i64,
    pub text: String,
}

pub struct Group {
    pub name: &'static str,
    pub lines: Vec<Line>,
}

pub struct Report {
    pub title: String,
    pub groups: Vec<Group>,
    pub markdown: String,
}

// Monday of the week of `now`, at midnight.
pub fn week_start(now: i64) -> i64 {
    let back = i64::from(local(now).weekday().to_monday_zero_offset());
    at_hour(now, -back, 0)
}

fn month_start(now: i64, months: i32) -> i64 {
    let d = local(now).date().first_of_month();
    let d = d.checked_add(jiff::Span::new().months(months)).unwrap_or(d);
    d.to_zoned(TimeZone::system())
        .map_or(now, |z| z.timestamp().as_millisecond())
}

fn span(range: &str, now: i64) -> (i64, i64) {
    let week = week_start(now);
    match range {
        "today" => (day_start(now), at_hour(now, 1, 0)),
        "last" => (at_hour(week, -7, 0), week),
        "month" => (month_start(now, 0), month_start(now, 1)),
        _ => (week, at_hour(week, 7, 0)),
    }
}

pub fn build_report(items: &[Row], range: &str, status: &str, now: i64) -> Report {
    let (from, to) = span(range, now);
    let mut done = Vec::new();
    let mut open = Vec::new();
    for r in items.iter().filter(|r| !deleted(r)) {
        let line = |at| Line {
            row: r.clone(),
            at,
            text: shown_title(r),
        };
        match text(r, "status") {
            "done" => {
                let t = status_time(r);
                if t >= from && t < to {
                    done.push(line(t));
                }
            }
            "open" => {
                if let Some(t) = at_time(r.get("at")).filter(|t| *t < to) {
                    open.push(line(t));
                }
            }
            _ => {}
        }
    }
    done.sort_by_key(|l| l.at);
    open.sort_by_key(|l| l.at);
    let title = if range == "today" {
        day_label(from)
    } else {
        format!("{} - {}", day_label(from), day_label(to - 1))
    };
    let groups: Vec<Group> = [
        Group {
            name: "Completed",
            lines: if status == "open" { vec![] } else { done },
        },
        Group {
            name: "Not completed",
            lines: if status == "done" { vec![] } else { open },
        },
    ]
    .into_iter()
    .filter(|g| !g.lines.is_empty())
    .collect();
    let mut md = vec![format!("## {title}")];
    for g in &groups {
        md.push(String::new());
        md.push(format!("### {}", g.name));
        md.extend(g.lines.iter().map(|l| format!("- [{}] {}", day_label(l.at), l.text)));
    }
    Report {
        title,
        groups,
        markdown: md.join("\n"),
    }
}

// The Slack chats with a summary whose last message lies in the report's range, newest first.
pub fn chats_in(chats: &[Row], range: &str, now: i64) -> Vec<Row> {
    let (from, to) = span(range, now);
    let mut out: Vec<Row> = chats
        .iter()
        .filter(|c| !deleted(c) && !text(c, "summary").trim().is_empty() && (from..to).contains(&num(c, "last_at")))
        .cloned()
        .collect();
    out.sort_by_key(|c| -num(c, "last_at"));
    out
}

// The brief's first lines up to the last blank line within them, with an open code fence closed.
pub fn brief_head(lines: &[&str], max: usize) -> String {
    let blank = lines
        .iter()
        .take(max + 1)
        .rposition(|l| l.trim().is_empty())
        .filter(|i| *i > 0);
    let mut cut: Vec<&str> = lines.iter().take(blank.unwrap_or(max)).copied().collect();
    if cut.iter().filter(|l| l.trim_start().starts_with("```")).count() % 2 == 1 {
        cut.push("```");
    }
    cut.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;
    use serde_json::json;

    fn at(day: i8) -> i64 {
        date(2026, 10, day)
            .at(9, 0, 0, 0)
            .to_zoned(TimeZone::system())
            .unwrap()
            .timestamp()
            .as_millisecond()
    }

    fn row(v: serde_json::Value) -> Row {
        let mut r = json!({"id": "x", "profile": "work", "deleted": 0, "field_times": "{}", "updated_at": 0, "title": "t", "status": "open", "at": null});
        for (k, val) in v.as_object().unwrap() {
            r[k] = val.clone();
        }
        r.as_object().unwrap().clone()
    }

    #[test]
    fn groups_completed_and_not_completed_for_the_week() {
        let now = date(2026, 10, 29)
            .at(12, 0, 0, 0)
            .to_zoned(TimeZone::system())
            .unwrap()
            .timestamp()
            .as_millisecond();
        let items = [
            row(json!({"title": "Shipped", "status": "done", "updated_at": at(28)})),
            row(json!({"title": "Old done", "status": "done", "updated_at": at(20)})),
            row(json!({"title": "Overdue", "at": at(20)})),
            row(json!({"title": "Later", "at": at(30)})),
            row(json!({"title": "Next week", "at": at(31) + 3 * 86_400_000})),
            row(json!({"title": "Gone", "at": at(29), "deleted": 1})),
            row(json!({"title": "Note", "status": "note", "at": at(29)})),
        ];
        let r = build_report(&items, "week", "all", now);
        assert_eq!(r.title, "26 Oct - 1 Nov");
        assert_eq!(
            r.markdown,
            "## 26 Oct - 1 Nov\n\n### Completed\n- [28 Oct] Shipped\n\n### Not completed\n- [20 Oct] Overdue\n- [30 Oct] Later"
        );
        assert_eq!(build_report(&items, "week", "done", now).groups.len(), 1);
        assert_eq!(build_report(&items, "today", "all", now).title, "29 Oct");
        assert_eq!(build_report(&items, "month", "done", now).title, "1 Oct - 31 Oct");
    }

    #[test]
    fn chats_follow_the_range() {
        let now = at(29);
        let chat = |id: &str, day: i8| row(json!({"id": id, "summary": "Said something", "last_at": at(day)}));
        let chats = [
            chat("month", 2),
            chat("last", 20),
            chat("sunday", 25),
            chat("monday", 26),
            chat("today", 29),
            row(json!({"id": "unread", "summary": " ", "last_at": at(29)})),
            row(json!({"id": "gone", "summary": "x", "last_at": at(29), "deleted": 1})),
        ];
        let ids = |range: &str| -> Vec<String> {
            chats_in(&chats, range, now)
                .iter()
                .map(|c| text(c, "id").to_string())
                .collect()
        };
        assert_eq!(ids("last"), ["sunday", "last"]);
        assert_eq!(ids("today"), ["today"]);
        assert_eq!(ids("week"), ["today", "monday"]);
        assert_eq!(ids("month"), ["today", "monday", "sunday", "last", "month"]);
    }

    #[test]
    fn head_cuts_at_a_blank_line_and_closes_fences() {
        let lines = ["a", "b", "", "c", "d"];
        assert_eq!(brief_head(&lines, 3), "a\nb");
        assert_eq!(brief_head(&["```", "x", "y", "z"], 2), "```\nx\n```");
    }
}
