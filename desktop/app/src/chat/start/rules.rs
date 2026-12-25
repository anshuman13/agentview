// What can be chosen for a new chat, and which projects its list shows.
use crate::net::{Repo, SavedSession};
use crate::sidebar::Places;

#[derive(Debug, PartialEq)]
pub struct Choice {
    pub value: &'static str,
    pub label: &'static str,
    // What happens then.
    pub about: &'static str,
}

const fn choice(value: &'static str, label: &'static str, about: &'static str) -> Choice {
    Choice { value, label, about }
}

pub static PLACES: &[Choice] = &[
    choice("project", "In the project", "You see each change at once"),
    choice("copy", "In its own copy", "It doesn’t disturb your files"),
];

pub static WAYS: &[Choice] = &[
    choice("now", "Right away", "It begins as soon as you send"),
    choice("plan", "Plan first", "It writes a plan and waits for your yes"),
    choice("build", "Build", "For something large, task by task"),
];

// "check" is Auto with a review of each turn.
pub static PERMISSIONS: &[Choice] = &[
    choice("default", "Ask me", "Before it changes a file or runs a command"),
    choice("auto", "Auto", "It asks only for what can’t be undone"),
    choice(
        "check",
        "I check after each answer",
        "It changes files freely, and you keep or undo",
    ),
];

// Values of the output style.
pub static STYLES: &[Choice] = &[
    choice("Concise", "Short", "The outcome first"),
    choice("Explanatory", "With reasons", "It explains its choices"),
];

// The first one for a value that is not listed.
pub fn chosen(choices: &'static [Choice], value: &str) -> &'static Choice {
    choices.iter().find(|c| c.value == value).unwrap_or(&choices[0])
}

// The permission a mode stands for, None for one that only the menu of a running chat has.
pub fn permission(mode: Option<&str>, review: bool) -> Option<&'static Choice> {
    let value = match mode.unwrap_or("auto") {
        "auto" if review => "check",
        mode => mode,
    };
    PERMISSIONS.iter().find(|c| c.value == value)
}

pub fn name(cwd: &str) -> &str {
    let cwd = cwd.trim_end_matches('/');
    cwd.rsplit('/').next().unwrap_or(cwd)
}

// Before you search.
const FEW: usize = 5;

// The projects used last, or those with every word in their name or folder: a name that starts with the first word
// comes first, then one that has it. The cases are in `shared/fixtures/project-list.json`, for Android too.
pub fn projects<'a>(places: &'a Places, chats: &[SavedSession], query: &str) -> Vec<&'a Repo> {
    let used = |r: &Repo| {
        let here = chats.iter().filter(|c| places.home(&c.cwd) == r.cwd);
        here.map(|c| c.last_modified).fold(0., f64::max)
    };
    let mut found: Vec<(f64, &Repo)> = places.repos.iter().map(|r| (used(r), r)).collect();
    found.sort_by(|(a, x), (b, y)| b.total_cmp(a).then(y.last_commit.total_cmp(&x.last_commit)));
    let query = query.to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    let Some(first) = words.first() else {
        return found.into_iter().take(FEW).map(|(_, r)| r).collect();
    };
    let has = |r: &Repo| {
        let text = format!("{} {}", r.name, r.cwd).to_lowercase();
        words.iter().all(|w| text.contains(w))
    };
    let mut found: Vec<&Repo> = found.into_iter().map(|(_, r)| r).filter(|r| has(r)).collect();
    found.sort_by_key(|r| match r.name.to_lowercase().find(first) {
        Some(0) => 0,
        Some(_) => 1,
        None => 2,
    });
    found
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    #[test]
    fn finds_a_project_as_the_shared_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/project-list.json");
        let all: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("read")).expect("json");
        let places = Places {
            repos: serde_json::from_value(all["repos"].clone()).expect("repos"),
            trees: serde_json::from_value(all["trees"].clone()).expect("trees"),
            ..Places::default()
        };
        let chats: Vec<SavedSession> = serde_json::from_value(all["chats"].clone()).expect("chats");
        let found = |query: &str| {
            let got = projects(&places, &chats, query);
            got.into_iter().map(|r| r.name.as_str()).collect::<Vec<_>>()
        };
        for c in all["cases"].as_array().expect("cases") {
            let got = found(c["query"].as_str().expect("query"));
            assert_eq!(serde_json::json!(got), c["expected"], "{}", c["name"]);
        }
        let letters = all["letters"].as_object().expect("letters");
        assert_eq!(letters.len(), places.repos.len());
        for (name, three) in letters {
            assert_eq!(found(three.as_str().expect("letters")).first(), Some(&name.as_str()));
        }
    }
}
