// What the All chats page lists and asks. The same as `sessions/all/AllChatsLogic.kt` on the phone, with the cases in
// `shared/fixtures/all-chats.json`.
use std::ops::Range;

use crate::format::plural;
use crate::net::MessageHit;
use crate::sidebar::RowState;
use crate::sidebar::projects::ago;
use crate::time::{day, day_start, local};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Filter {
    All,
    Needs,
    Working,
    Failed,
    Archived,
}

impl Filter {
    pub const ALL: [Filter; 5] = [
        Filter::All,
        Filter::Needs,
        Filter::Working,
        Filter::Failed,
        Filter::Archived,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Filter::All => "All",
            Filter::Needs => "Needs you",
            Filter::Working => "Working",
            Filter::Failed => "Failed",
            Filter::Archived => "Archived",
        }
    }

    // What stands there without a chat.
    pub fn nothing(self) -> &'static str {
        match self {
            Filter::All => "No chats yet",
            Filter::Needs => "Nothing needs you",
            Filter::Working => "No chat is working",
            Filter::Failed => "No chat failed",
            Filter::Archived => "No archived chats",
        }
    }

    // Archived chats show in Archived, and in what a search in All finds.
    fn takes(self, chat: &Chat, searching: bool) -> bool {
        match self {
            Filter::All => searching || !chat.archived,
            Filter::Needs => chat.state == Some(RowState::Needs),
            Filter::Working => chat.state == Some(RowState::Running),
            Filter::Failed => chat.state == Some(RowState::Failed),
            Filter::Archived => chat.archived,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Chat<'a> {
    pub id: &'a str,
    pub title: &'a str,
    // When it was last used.
    pub at: f64,
    pub state: Option<RowState>,
    pub archived: bool,
    // The line a search found in it.
    pub line: Option<&'a str>,
}

// The words of a search, in lower case.
pub fn words(query: &str) -> Vec<String> {
    query.to_lowercase().split_whitespace().map(str::to_owned).collect()
}

// The hit is in the chat, or in what it went on in after a /clear.
pub fn is_of(hit: &MessageHit, chat: &str) -> bool {
    hit.session_id == chat || hit.parent_id.as_deref() == Some(chat)
}

// The chats that show, the last used first: by the filter, and in a search those with every word in their name or a hit.
pub fn found<'a>(chats: Vec<Chat<'a>>, hits: &'a [MessageHit], query: &str, filter: Filter) -> Vec<Chat<'a>> {
    let words = words(query);
    let mut out: Vec<Chat> = chats
        .into_iter()
        .filter(|c| filter.takes(c, !words.is_empty()))
        .filter_map(|mut c| {
            if words.is_empty() {
                return Some(c);
            }
            c.line = hits.iter().find(|h| is_of(h, c.id)).map(|h| h.text.as_str());
            let title = c.title.to_lowercase();
            (c.line.is_some() || words.iter().all(|w| title.contains(w))).then_some(c)
        })
        .collect();
    out.sort_by(|a, b| b.at.total_cmp(&a.at));
    out
}

#[derive(Debug)]
pub struct Group<T> {
    pub label: String,
    // Until you fold it yourself.
    pub open: bool,
    pub rows: Vec<T>,
}

fn label(at: i64, now: i64) -> String {
    let (then, today) = (local(at), local(now));
    let days = (day_start(now) - day_start(at) + 43_200_000).div_euclid(86_400_000);
    if days <= 0 {
        return "Today".to_owned();
    }
    if days <= 7 {
        return "Last 7 days".to_owned();
    }
    if then.year() != today.year() {
        return then.year().to_string();
    }
    if then.month() == today.month() {
        return then.strftime("%B").to_string();
    }
    let first = format!("{}, January", today.year());
    if today.month() == 2 {
        return first;
    }
    let last = today.date().first_of_month().yesterday();
    last.map_or(first.clone(), |d| format!("{first} to {}", d.strftime("%B")))
}

// By time, from the last used on. Today and the last 7 days are open, and so is the newest group; older ones are closed.
pub fn groups<T>(rows: Vec<T>, at: impl Fn(&T) -> f64, now: i64) -> Vec<Group<T>> {
    let mut out: Vec<Group<T>> = Vec::new();
    for row in rows {
        let label = label(at(&row) as i64, now);
        match out.last_mut().filter(|g| g.label == label) {
            Some(g) => g.rows.push(row),
            None => out.push(Group {
                open: out.is_empty() || label == "Last 7 days",
                label,
                rows: vec![row],
            }),
        }
    }
    out
}

// "5m" today, else "14 Dec", with the year when it is not this one.
pub fn used(at: i64, now: i64) -> String {
    if day_start(at) == day_start(now) {
        ago((now - at) as f64)
    } else {
        day(at, now)
    }
}

const NAMED: usize = 3;

// What Delete for good asks: the title and the text. Without a count it is about every archived chat, and `unmerged` are
// the names of those with work that is not merged.
pub fn question(count: Option<usize>, unmerged: &[String]) -> (String, String) {
    let one = count == Some(1);
    let title = match count {
        None => "Delete all archived chats for good?".to_owned(),
        Some(1) => "Delete this chat for good?".to_owned(),
        Some(n) => format!("Delete {} for good?", plural(n, "chat")),
    };
    let rest = if one {
        "It can’t be restored after this. The files it changed in your project stay."
    } else {
        "They can’t be restored after this. The files they changed in your project stay."
    };
    if unmerged.is_empty() {
        return (title, rest.to_owned());
    }
    let mut names: Vec<String> = unmerged.iter().take(NAMED).map(|t| format!("“{}”", named(t))).collect();
    if unmerged.len() > NAMED {
        names.push(format!("{} more", unmerged.len() - NAMED));
    }
    let last = names.pop().unwrap_or_default();
    let who = if names.is_empty() {
        last
    } else {
        format!("{} and {last}", names.join(", "))
    };
    let have = if unmerged.len() == 1 { "has" } else { "have" };
    let text = format!("{who} {have} changes that are not merged, and they are deleted too. {rest}");
    (title, text)
}

pub fn named(title: &str) -> &str {
    if title.is_empty() { "New chat" } else { title }
}

// Where the words of a search stand in a text, in bytes, without one inside another.
pub fn marks(text: &str, words: &[String]) -> Vec<Range<usize>> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let low: Vec<char> = chars
        .iter()
        .map(|(_, c)| c.to_lowercase().next().unwrap_or(*c))
        .collect();
    let mut on = vec![false; low.len()];
    for word in words {
        let word: Vec<char> = word.chars().collect();
        for i in 0..low.len() {
            if low[i..].starts_with(&word) {
                on[i..i + word.len()].fill(true);
            }
        }
    }
    let mut out: Vec<Range<usize>> = Vec::new();
    for ((at, c), _) in chars.iter().zip(on).filter(|(_, on)| *on) {
        let end = at + c.len_utf8();
        match out.last_mut().filter(|r| r.end == *at) {
            Some(r) => r.end = end,
            None => out.push(*at..end),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;
    use crate::time::parse;

    fn cases() -> Value {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/all-chats.json");
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn at(v: &Value) -> i64 {
        parse(v.as_str().unwrap()).unwrap()
    }

    fn texts(v: &Value) -> Vec<String> {
        serde_json::from_value(v.clone()).unwrap()
    }

    #[test]
    fn groups_by_time_as_on_the_phone() {
        for c in cases()["groups"].as_array().unwrap() {
            let rows: Vec<f64> = c["chats"].as_array().unwrap().iter().map(|a| at(a) as f64).collect();
            let got: Vec<Value> = groups(rows, |a| *a, at(&c["now"]))
                .iter()
                .map(|g| serde_json::json!({ "label": g.label, "open": g.open, "rows": g.rows.len() }))
                .collect();
            assert_eq!(Value::from(got), c["expected"], "{}", c["name"]);
        }
        for c in cases()["used"].as_array().unwrap() {
            assert_eq!(used(at(&c["at"]), at(&c["now"])), c["expected"].as_str().unwrap());
        }
    }

    #[test]
    fn finds_by_filter_name_and_what_was_said() {
        let all = &cases()["found"];
        let hits: Vec<MessageHit> = serde_json::from_value(all["hits"].clone()).unwrap();
        let state = |c: &Value| match c["state"].as_str() {
            Some("needs") => Some(RowState::Needs),
            Some("running") => Some(RowState::Running),
            Some("failed") => Some(RowState::Failed),
            _ => None,
        };
        for c in all["cases"].as_array().unwrap() {
            let chats = all["chats"].as_array().unwrap().iter().map(|c| Chat {
                id: c["id"].as_str().unwrap(),
                title: c["title"].as_str().unwrap(),
                at: c["at"].as_f64().unwrap(),
                state: state(c),
                archived: c["archived"] == true,
                line: None,
            });
            let filter = Filter::ALL.into_iter().find(|f| c["filter"] == f.label()).unwrap();
            let hits = if c["hits"] == false { &[] } else { &hits[..] };
            let got = found(chats.collect(), hits, c["query"].as_str().unwrap(), filter);
            let got: Vec<String> = got
                .iter()
                .map(|c| c.line.map_or(c.id.to_owned(), |l| format!("{}: {l}", c.id)))
                .collect();
            assert_eq!(got, texts(&c["expected"]), "{}", c["name"]);
        }
    }

    #[test]
    fn the_question_names_the_chats_with_unmerged_work() {
        for c in cases()["question"].as_array().unwrap() {
            let (title, text) = question(c["count"].as_u64().map(|n| n as usize), &texts(&c["unmerged"]));
            assert_eq!(
                (title.as_str(), text.as_str()),
                (c["title"].as_str().unwrap(), c["text"].as_str().unwrap())
            );
        }
    }

    #[test]
    fn marks_every_word_also_after_a_letter_of_more_bytes() {
        let text = "Økt TAX, tax rates";
        let got: Vec<&str> = marks(text, &words("tax økt")).into_iter().map(|r| &text[r]).collect();
        assert_eq!(got, ["Økt", "TAX", "tax"]);
    }
}
