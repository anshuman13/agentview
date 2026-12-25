// The Tasks "/" search: every word must match, then rank by status group,
// title hits and due time; `is:`, `due:`, `#tag` and `@person` tokens filter.
use hubstore::sync::{Row, num, text};

use crate::hub::rows::{shown_title, status_time};
use crate::time::{at_hour, at_time, month};

pub const TASK_CHIPS: &[(&str, &str)] = &[
    ("is:open", "Open"),
    ("due:today", "Due today"),
    ("due:week", "This week"),
    ("due:overdue", "Overdue"),
    ("is:review", "Review"),
    ("is:unassigned", "Unassigned"),
    ("is:note", "Notes"),
    ("is:done", "Finished"),
];

fn is_statuses(v: &str) -> Option<&'static [&'static str]> {
    Some(match v {
        "open" => &["open", "suggested"],
        "done" => &["done", "dismissed"],
        "note" => &["note"],
        "review" => &["suggested"],
        "unassigned" => &["unassigned"],
        _ => return None,
    })
}

const DUE: [&str; 3] = ["today", "overdue", "week"];

#[derive(Default)]
pub struct Query {
    pub words: Vec<String>,
    pub tags: Vec<String>,
    pub people: Vec<String>,
    pub is: Vec<String>,
    pub due: Vec<String>,
}

impl Query {
    fn is_empty(&self) -> bool {
        self.words.is_empty()
            && self.tags.is_empty()
            && self.people.is_empty()
            && self.is.is_empty()
            && self.due.is_empty()
    }

    pub fn only_finished(&self) -> bool {
        self.is.iter().any(|v| v == "done")
    }
}

pub fn parse_query(query: &str) -> Query {
    let mut q = Query::default();
    for w in query.to_lowercase().split_whitespace() {
        if let Some(t) = w.strip_prefix('#') {
            if !t.is_empty() {
                q.tags.push(t.into());
            }
        } else if let Some(p) = w.strip_prefix('@') {
            if !p.is_empty() {
                q.people.push(p.into());
            }
        } else if let Some(v) = w.strip_prefix("is:").filter(|v| is_statuses(v).is_some()) {
            q.is.push(v.into());
        } else if let Some(v) = w.strip_prefix("due:").filter(|v| DUE.contains(v)) {
            q.due.push(v.into());
        } else {
            q.words.push(w.into());
        }
    }
    q
}

fn tag_list(tags: &str) -> Vec<String> {
    tags.to_lowercase()
        .split_whitespace()
        .map(|t| t.trim_start_matches('#').to_string())
        .collect()
}

fn due_before(due: &str, now: i64) -> i64 {
    at_hour(
        now,
        match due {
            "week" => 7,
            "today" => 1,
            _ => 0,
        },
        0,
    )
}

pub fn overdue(row: &Row, now: i64) -> bool {
    text(row, "status") == "open" && at_time(row.get("at")).is_some_and(|at| at < due_before("overdue", now))
}

fn passes(q: &Query, row: &Row, now: i64) -> bool {
    let status = text(row, "status");
    if !q.is.iter().all(|v| is_statuses(v).is_some_and(|s| s.contains(&status))) {
        return false;
    }
    if q.due.is_empty() {
        return true;
    }
    let Some(at) = at_time(row.get("at")) else {
        return false;
    };
    status == "open"
        && q.due.iter().all(|d| {
            if d == "overdue" {
                overdue(row, now)
            } else {
                at < due_before(d, now)
            }
        })
}

fn group(status: &str) -> u8 {
    match status {
        "unassigned" => 1,
        "note" => 2,
        "done" | "dismissed" => 3,
        _ => 0,
    }
}

pub fn search_tasks<'a>(rows: &'a [Row], query: &str, now: i64) -> Vec<&'a Row> {
    let q = parse_query(query);
    if q.is_empty() {
        return Vec::new();
    }
    // Finished tasks are listed by when they were finished, wherever the words are.
    let by_time = q.only_finished();
    let mut scored: Vec<(&Row, u8, u8, i64)> = Vec::new();
    for row in rows {
        if !passes(&q, row, now) {
            continue;
        }
        let tags = tag_list(text(row, "tags"));
        if !q.tags.iter().all(|w| tags.iter().any(|t| t.contains(w.as_str()))) {
            continue;
        }
        let people = text(row, "people").to_lowercase();
        if !q.people.iter().all(|w| people.contains(w.as_str())) {
            continue;
        }
        let tag_text = tags.join(" ");
        let hay = [
            text(row, "title"),
            text(row, "text"),
            text(row, "people"),
            text(row, "source"),
            &tag_text,
        ]
        .map(str::to_lowercase)
        .join(" ");
        if !q.words.iter().all(|w| hay.contains(w.as_str())) {
            continue;
        }
        let title = shown_title(row).to_lowercase();
        let in_title = q.words.iter().filter(|w| title.contains(w.as_str())).count();
        let tier = if by_time || in_title == q.words.len() {
            0
        } else if in_title > 0 {
            1
        } else {
            2
        };
        let group = group(text(row, "status"));
        let changed = if group == 3 {
            status_time(row)
        } else {
            num(row, "updated_at")
        };
        scored.push((row, group, tier, changed));
    }
    scored.sort_by(|a, b| {
        a.1.cmp(&b.1).then(a.2.cmp(&b.2)).then_with(|| {
            if a.1 <= 1 {
                match (at_time(a.0.get("at")), at_time(b.0.get("at"))) {
                    (None, None) => std::cmp::Ordering::Equal,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (Some(x), Some(y)) => x.cmp(&y),
                }
            } else {
                b.3.cmp(&a.3)
            }
        })
    });
    scored.into_iter().map(|s| s.0).collect()
}

// Finished tasks, the newest first, under the month they were finished in.
pub fn by_month(rows: Vec<Row>, now: i64) -> Vec<(String, Vec<Row>)> {
    let mut out: Vec<(String, Vec<Row>)> = Vec::new();
    for r in rows {
        let name = month(status_time(&r), now);
        match out.last_mut().filter(|m| m.0 == name) {
            Some(m) => m.1.push(r),
            None => out.push((name, vec![r])),
        }
    }
    out
}

// Char positions in `text` that a word, tag or person of the query covers.
pub fn match_hits(text: &str, query: &str) -> Vec<usize> {
    let q = parse_query(query);
    let lower = |c: char| c.to_lowercase().next().unwrap_or(c);
    let chars: Vec<char> = text.chars().map(lower).collect();
    let mut hits: Vec<usize> = Vec::new();
    for w in q.words.iter().chain(&q.tags).chain(&q.people) {
        let word: Vec<char> = w.chars().collect();
        for i in 0..(chars.len() + 1).saturating_sub(word.len()) {
            if chars[i..i + word.len()] == word[..] {
                hits.extend(i..i + word.len());
            }
        }
    }
    hits.sort_unstable();
    hits.dedup();
    hits
}

pub fn hit_state(row: &Row, now: i64, due: impl Fn(i64) -> String, day: impl Fn(i64) -> String) -> Option<String> {
    match text(row, "status") {
        "done" | "dismissed" => return Some(format!("Done {}", day(status_time(row)))),
        "note" => return Some("Note".into()),
        "suggested" => return Some("To review".into()),
        "unassigned" => return Some("Unassigned".into()),
        _ => {}
    }
    let at = at_time(row.get("at"))?;
    Some(if overdue(row, now) {
        "Overdue".into()
    } else {
        format!("Due {}", due(at))
    })
}

pub fn has_token(query: &str, token: &str) -> bool {
    query.split_whitespace().any(|w| w.to_lowercase() == token)
}

fn chip_key(token: &str) -> &str {
    &token[..token.find(':').map_or(0, |i| i + 1)]
}

pub fn toggle_token(query: &str, token: &str) -> String {
    let words: Vec<&str> = query.split_whitespace().collect();
    if has_token(query, token) {
        return words
            .into_iter()
            .filter(|w| w.to_lowercase() != token)
            .collect::<Vec<_>>()
            .join(" ");
    }
    let rivals: Vec<&str> = TASK_CHIPS
        .iter()
        .map(|c| c.0)
        .filter(|t| chip_key(t) == chip_key(token))
        .collect();
    let mut out: Vec<&str> = words
        .into_iter()
        .filter(|w| !rivals.contains(&w.to_lowercase().as_str()))
        .collect();
    out.push(token);
    out.join(" ")
}
