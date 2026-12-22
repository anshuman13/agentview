// What is between me and other people: a person's Slack DM, messages, mail without an answer and tasks, and who I wait on.
use std::sync::LazyLock;

use hubstore::sync::{Row, num, parse_times, text};
use regex::Regex;
use serde_json::Value;

use super::rules::{DAY, display_name, same_name};
use crate::hub::rows::{live, shown_title};
use crate::hub::tasks::parts::task_title;
use crate::hub::wiki::rules::fact_time;

pub fn made_at(r: &Row) -> i64 {
    let times = parse_times(r.get("field_times"));
    let first = times.values().copied().filter(|t| *t > 0).min();
    first.map_or(num(r, "updated_at"), |t| t.min(num(r, "updated_at")))
}

// An open task of mine, not a calendar entry.
pub fn is_open(r: &Row) -> bool {
    num(r, "deleted") == 0 && text(r, "status") == "open" && text(r, "source") != "calendar"
}

// Sent mail the hub found no answer to.
#[derive(Debug, Clone, PartialEq)]
pub struct Mail {
    pub thread: String,
    pub url: String,
    pub to: String,
    pub subject: String,
    pub sent_at: i64,
}

pub fn unanswered(briefs: &[Row]) -> Vec<Mail> {
    let read = |b: &Row| match serde_json::from_str(text(b, "text")) {
        Ok(Value::Array(list)) => list,
        _ => Vec::new(),
    };
    let mail = |w: Value| {
        let s = |k: &str| w[k].as_str().unwrap_or("").trim().to_string();
        Mail {
            thread: s("thread"),
            url: s("url"),
            to: s("to"),
            subject: s("subject"),
            sent_at: w["sent_at"].as_i64().unwrap_or(0),
        }
    };
    briefs
        .iter()
        .filter(|b| num(b, "deleted") == 0 && text(b, "kind") == "waiting")
        .flat_map(read)
        .map(mail)
        .filter(|w| !w.to.is_empty() && !w.subject.is_empty())
        .collect()
}

static ADDRESS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>").unwrap());

// "Ada Lovelace <ada@example.com> · #rollout" is Ada Lovelace.
fn person_of(people: &str) -> String {
    let first = people.split(" \u{b7} ").next().unwrap_or("");
    ADDRESS.replace(first, "").trim().to_string()
}

fn is_ask(r: &Row) -> bool {
    num(r, "deleted") == 0
        && matches!(text(r, "source"), "slack" | "gmail")
        && matches!(text(r, "status"), "open" | "suggested")
}

#[derive(Default)]
pub struct Inbox {
    pub dm: Option<Row>,
    // Messages that ask me for something.
    pub asks: Vec<Row>,
    // What I said I would do.
    pub promises: Vec<Row>,
    pub mail: Vec<Mail>,
    pub tasks: Vec<Row>,
}

pub fn person_inbox(name: &str, items: &[Row], chats: &[Row], briefs: &[Row]) -> Inbox {
    let theirs = |r: &&Row| same_name(&person_of(text(r, "people")), name);
    let (promises, asks) = items
        .iter()
        .filter(|r| is_ask(r))
        .filter(theirs)
        .cloned()
        .partition(|r| text(r, "id").starts_with("said:"));
    Inbox {
        dm: live(chats)
            .find(|c| text(c, "kind") == "dm" && !text(c, "summary").is_empty() && same_name(text(c, "name"), name))
            .cloned(),
        asks,
        promises,
        mail: unanswered(briefs)
            .into_iter()
            .filter(|w| same_name(&person_of(&w.to), name))
            .collect(),
        tasks: items
            .iter()
            .filter(|r| is_open(r) && !is_ask(r))
            .filter(theirs)
            .cloned()
            .collect(),
    }
}

// The current claims that name a person, newest first.
pub fn claims_mentioning(facts: &[Row], person: &str) -> Vec<Row> {
    let name = person.trim().to_lowercase();
    if name.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<Row> = live(facts)
        .filter(|f| text(f, "superseded_by").is_empty() && text(f, "text").to_lowercase().contains(&name))
        .cloned()
        .collect();
    out.sort_by_key(|f| std::cmp::Reverse(fact_time(f)));
    out
}

static WAITS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:waiting\s+(?:on|for)\s+([^:,\-\n(]+)|@(\S+))").unwrap());
static WAITING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bwaiting\b").unwrap());

// Who a task waits on: named at the start of its title, else the first of its people when it says "waiting".
fn waiting_on(r: &Row) -> Option<String> {
    let title = shown_title(r);
    if let Some(m) = WAITS.captures(&title) {
        let name = m.get(1).or_else(|| m.get(2))?.as_str().trim();
        return (!name.is_empty()).then(|| name.to_string());
    }
    let first = text(r, "people").split(',').next().unwrap_or("").trim();
    (!first.is_empty() && WAITING.is_match(&format!("{title} {}", text(r, "text")))).then(|| first.to_string())
}

// One task or sent mail that waits on someone.
pub struct Waiting {
    pub name: String,
    pub title: String,
    pub days: i64,
    pub task: Option<Row>,
    // Where the mail opens.
    pub url: String,
}

pub fn waiting(items: &[Row], mail: &[Mail], now: i64) -> Vec<Waiting> {
    let days = |since: i64| ((now - since) / DAY).max(0);
    let task = |r: &Row| {
        let name = display_name(&waiting_on(r)?);
        let shown = task_title(r);
        let rest = WAITS.replace(&shown, "");
        let rest = rest
            .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | ',' | '-'))
            .trim_end();
        Some(Waiting {
            name,
            title: if rest.is_empty() {
                shown.clone()
            } else {
                rest.to_string()
            },
            days: days(made_at(r)),
            task: Some(r.clone()),
            url: String::new(),
        })
    };
    let sent = mail.iter().map(|w| Waiting {
        name: match person_of(&w.to) {
            name if name.is_empty() => display_name(w.to.trim_matches(['<', '>'])),
            name => display_name(&name),
        },
        title: w.subject.clone(),
        days: days(w.sent_at),
        task: None,
        url: w.url.clone(),
    });
    items
        .iter()
        .filter(|r| is_open(r))
        .filter_map(task)
        .chain(sent)
        .collect()
}

pub fn nudge_text(w: &Waiting) -> String {
    let first = w.name.split(' ').next().unwrap_or("");
    format!(
        "Hi {first}, a quick nudge on {}. Any update when you have a moment? Thanks!",
        w.title
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::hub::undo::obj;

    fn fixture(name: &str) -> Vec<Value> {
        let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn rows(v: &Value) -> Vec<Row> {
        v.as_array().unwrap().iter().cloned().map(obj).collect()
    }

    #[test]
    fn a_person_has_what_the_fixtures_say() {
        for case in fixture("person-inbox") {
            let got = person_inbox(
                case["person"].as_str().unwrap(),
                &rows(&case["items"]),
                &rows(&case["chats"]),
                &rows(&case["briefs"]),
            );
            let ids = |rows: &[Row]| rows.iter().map(|r| text(r, "id").to_string()).collect::<Vec<_>>();
            let shown = json!({
                "dm": got.dm.as_ref().map(|d| text(d, "id")),
                "asks": ids(&got.asks),
                "promises": ids(&got.promises),
                "mail": got.mail.iter().map(|m| m.thread.clone()).collect::<Vec<_>>(),
            });
            assert_eq!(shown, case["expected"], "{}", case["name"]);
        }
    }

    #[test]
    fn tasks_and_mail_say_who_they_wait_on() {
        let now = 100 * DAY;
        let item = |title: &str, people: &str, days: i64| {
            obj(
                json!({ "title": title, "people": people, "status": "open", "deleted": 0, "updated_at": now - days * DAY }),
            )
        };
        let items = [
            item("Waiting on Ana: contract", "", 1),
            item("Slides, still waiting", "Bo, Cy", 0),
            item("Plain", "Bo", 0),
        ];
        let mail = [Mail {
            thread: "t".into(),
            url: String::new(),
            to: "Ana Berg <ana@example.com>".into(),
            subject: "Budget".into(),
            sent_at: now - 10 * DAY,
        }];
        let got = waiting(&items, &mail, now);
        let shown: Vec<(&str, &str, i64)> = got
            .iter()
            .map(|w| (w.name.as_str(), w.title.as_str(), w.days))
            .collect();
        assert_eq!(
            shown,
            [
                ("Ana", "contract", 1),
                ("Bo", "Slides, still waiting", 0),
                ("Ana Berg", "Budget", 10)
            ]
        );
        assert_eq!(
            nudge_text(&got[2]),
            "Hi Ana, a quick nudge on Budget. Any update when you have a moment? Thanks!"
        );
    }
}
