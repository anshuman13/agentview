// What a folder's memory file is marked with, and where a rule or memory file belongs. The same rules as the phone's in
// `chat/MemoryLogic.kt`.
use hubstore::sync::{Row, text};

use crate::hub::rows::deleted;
use crate::hub::wiki::claims::{ClaimIndex, RETIRE_AFTER, state};
use crate::hub::wiki::rules::{page_of, restated_claim};
use crate::net::MemoryFile;
use crate::time::when;

#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    pub name: &'static str,
    // The claim it is like, none for Stale.
    pub claim: String,
}

pub fn is_index(path: &str) -> bool {
    path.ends_with("/MEMORY.md")
}

// A `.md` file directly in `projects/<folder>/memory/`.
fn is_memory(path: &str) -> bool {
    let mut parts = path.rsplit('/');
    parts
        .next()
        .is_some_and(|f| f.ends_with(".md") && f.len() > ".md".len())
        && parts.next() == Some("memory")
        && parts.next().is_some_and(|slug| !slug.is_empty())
        && parts.next() == Some("projects")
}

// Conflicts when the file repeats a memory you rejected, else In wiki when a current memory says the same, else Stale
// when it has not changed for long. Rule files and MEMORY.md have none.
pub fn mark_of(file: &MemoryFile, facts: &[Row], profile: &str, now: i64) -> Option<Mark> {
    if !is_memory(&file.path) || is_index(&file.path) {
        return None;
    }
    let texts = || [&file.description, &file.text].into_iter().filter(|t| !t.is_empty());
    let mark = |name, claim: &Row| Mark {
        name,
        claim: text(claim, "text").to_string(),
    };
    let rejected = ClaimIndex::new(
        facts
            .iter()
            .filter(|f| {
                !deleted(f) && state(f) == Some("rejected") && text(f, "profile") == profile && page_of(f).is_none()
            })
            .map(|f| (f, text(f, "text"))),
    );
    if let Some(f) = texts().find_map(|t| rejected.similar(t)) {
        return Some(mark("Conflicts", f));
    }
    if let Some(f) = texts().find_map(|t| restated_claim(t, facts, profile)) {
        return Some(mark("In wiki", f));
    }
    (file.at > 0 && now - file.at > RETIRE_AFTER).then(|| Mark {
        name: "Stale",
        claim: String::new(),
    })
}

pub fn mark_line(m: &Mark, at: i64, now: i64) -> String {
    match m.name {
        "Conflicts" => format!("Similar to a memory you rejected: {}", m.claim),
        "In wiki" => format!("Also in Memory: {}", m.claim),
        _ => format!("Not changed since {}", when(at, now)),
    }
}

pub fn where_of(file: &MemoryFile, folder: &str) -> String {
    if file.path.rsplit_once('/').is_some_and(|(dir, _)| dir == folder) {
        return "Repo instructions".into();
    }
    let mut parts = file.path.rsplit('/');
    let account = parts.find(|p| p.starts_with(".claude") || *p == ".codex").unwrap_or("");
    let what = if file.path.contains("/memory/") {
        "Memory"
    } else {
        "Global instructions"
    };
    if account.is_empty() {
        what.into()
    } else {
        format!("{what} · {account}")
    }
}

// What the list of a folder calls its file: rules by whom they are for, and a memory file by its name.
pub fn title_of(file: &MemoryFile, folder: &str, all: &[MemoryFile]) -> String {
    let own = |f: &MemoryFile| f.path.rsplit_once('/').is_some_and(|(dir, _)| dir == folder);
    let memory = |f: &MemoryFile| f.path.contains("/memory/") && !f.rules;
    if memory(file) {
        return file.name.clone();
    }
    let mine = own(file);
    let same = all.iter().filter(|f| !memory(f) && own(f) == mine).count() > 1;
    let mut parts = file.path.rsplit('/');
    let name = parts.next().unwrap_or("");
    let (title, which) = if mine {
        ("Rules of the folder", name)
    } else {
        ("Rules of every folder", parts.next().unwrap_or(name))
    };
    if same {
        format!("{title}, {which}")
    } else {
        title.into()
    }
}
