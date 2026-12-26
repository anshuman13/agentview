// Where a task came from, what its note links to, and what Mordin is told when you give it the task. The phone has the
// same in TaskFrom.kt; both run `shared/fixtures/task-from.json` and `task-chat-prompt.json`.
use std::ops::Range;
use std::sync::LazyLock;

use hubstore::sync::{Row, text};
use regex::Regex;

use super::moves::date;
use super::pages::{days_from, made};
use super::rules::is_link;
use crate::format::clip;
use crate::hub::rows::{asked, who};
use crate::time::local;

const PATH_MAX: usize = 40;

static SESSION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[?&]session=([^&#]+)").unwrap());
// A Markdown link, or an address by itself.
static LINK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\[([^\]\n]+)\]\(<?(https?://[^)>\s]+)>?\)|https?://[^\s<>"'\[\]]+"#).unwrap());

// The channel or the kind of chat they wrote in, after the name in `people`.
fn place(r: &Row) -> &str {
    text(r, "people").split_once(" · ").map_or("", |p| p.1).trim()
}

// The saved chat that a link of a task opens.
pub fn chat_of(r: &Row) -> Option<String> {
    SESSION
        .captures(text(r, "source_url"))
        .map(|c| c[1].replace("%3A", ":"))
}

// `meeting` is the title of the meeting it came from.
pub fn from_label(r: &Row, meeting: Option<String>) -> Option<String> {
    if meeting.is_some() {
        return meeting;
    }
    if asked(r) {
        let (name, place) = (who(r), place(r));
        return Some(match text(r, "source") {
            "slack" if place.starts_with('#') => place.into(),
            "slack" => format!("Chat with {name}"),
            _ => format!("Mail from {name}"),
        });
    }
    if chat_of(r).is_some() {
        return Some("Chat".into());
    }
    let url = text(r, "source_url");
    is_link(url).then(|| match text(r, "source") {
        "linear" => "Linear".into(),
        "github" => "GitHub".into(),
        "slack" => "Slack".into(),
        "gmail" | "mail" => "Mail".into(),
        "calendar" => "Calendar".into(),
        _ => domain(url).into(),
    })
}

// Who asked, when and where: "Ada asked this morning in your chat with them".
pub fn asked_line(r: &Row, now: i64) -> Option<String> {
    if !asked(r) {
        return None;
    }
    let when = made(r).map(|at| match days_from(at, now) {
        0 => match local(at).hour() {
            0..12 => " this morning".into(),
            12..18 => " this afternoon".into(),
            _ => " this evening".into(),
        },
        1 => " yesterday".into(),
        2..=6 => format!(" on {}", local(at).strftime("%A")),
        _ => format!(" on {}", date(at, now)),
    });
    let place = match (text(r, "source"), place(r)) {
        ("slack", place) if place.starts_with('#') => format!("in {place}"),
        ("slack", _) => "in your chat with them".into(),
        _ => "in a mail".into(),
    };
    Some(format!("{} asked{} {place}", who(r), when.unwrap_or_default()))
}

fn domain(url: &str) -> &str {
    let host = url.split_once("://").map_or(url, |u| u.1);
    let host = host.split(['/', '?', '#']).next().unwrap_or(host);
    host.strip_prefix("www.").unwrap_or(host)
}

// "example.com/plan" for the whole address.
pub fn short_link(url: &str) -> String {
    let rest = url.split_once("://").map_or("", |u| u.1);
    let path = rest.find('/').map_or("", |i| &rest[i..]);
    let path = path.split('#').next().unwrap_or_default();
    let path = if path == "/" { "" } else { path };
    format!("{}{}", domain(url), clip(path, PATH_MAX))
}

// A note as it is read: the links by their names, and where each stands.
pub fn read_note(note: &str) -> (String, Vec<(Range<usize>, String)>) {
    let (mut out, mut links, mut from) = (String::new(), Vec::new(), 0);
    for m in LINK.captures_iter(note) {
        let Some(all) = m.get(0) else { continue };
        let (name, url, end) = if let (Some(name), Some(url)) = (m.get(1), m.get(2)) {
            (name.as_str().to_owned(), url.as_str(), all.end())
        } else {
            let url = all.as_str().trim_end_matches(['.', ',', ';', ':', ')']);
            (short_link(url), url, all.start() + url.len())
        };
        out.push_str(&note[from..all.start()]);
        links.push((out.len()..out.len() + name.len(), url.to_owned()));
        out.push_str(&name);
        from = end;
    }
    out.push_str(&note[from..]);
    (out, links)
}

// The first message of the chat that works on a task. You say yourself when the task is done.
pub fn chat_prompt(id: Option<&str>, title: &str, notes: &str, url: &str) -> String {
    let task =
        id.map(|id| format!("Mekk task [{id}]. Leave it open when the work is done: I decide whether it is done."));
    let parts = [title, notes, url, task.as_deref().unwrap_or_default()];
    let parts: Vec<&str> = parts.iter().map(|p| p.trim()).filter(|p| !p.is_empty()).collect();
    parts.join("\n\n")
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{chat_prompt, read_note, short_link};

    #[test]
    fn a_note_shows_its_links_by_name() {
        let (shown, links) = read_note("See [the plan](https://x.test/p) and https://www.example.com/a/b. Bye");
        assert_eq!(shown, "See the plan and example.com/a/b. Bye");
        let named: Vec<(&str, &str)> = links.iter().map(|(r, url)| (&shown[r.clone()], url.as_str())).collect();
        assert_eq!(
            named,
            [
                ("the plan", "https://x.test/p"),
                ("example.com/a/b", "https://www.example.com/a/b")
            ]
        );
    }

    #[test]
    fn a_link_has_a_short_name() {
        let all: Value = serde_json::from_str(include_str!("../../../../../shared/fixtures/links-in.json")).unwrap();
        for link in all
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|c| c["expected"].as_array().unwrap())
        {
            let name = short_link(link["url"].as_str().unwrap()).replace('…', "...");
            assert_eq!(
                json!(name),
                json!(format!(
                    "{}{}",
                    link["domain"].as_str().unwrap(),
                    link["path"].as_str().unwrap()
                ))
            );
        }
    }

    #[test]
    fn what_mordin_is_told() {
        let all = include_str!("../../../../../shared/fixtures/task-chat-prompt.json");
        let all: Value = serde_json::from_str(all).unwrap();
        for c in all.as_array().unwrap() {
            let t = |k: &str| c["task"][k].as_str().unwrap_or_default();
            let said = chat_prompt(c["task"]["id"].as_str(), t("title"), t("text"), t("sourceUrl"));
            assert_eq!(json!(said), c["expected"], "{}", c["name"]);
        }
    }
}
