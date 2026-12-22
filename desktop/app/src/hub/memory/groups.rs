// The Memory page's groups, in the order they show. The page hides an empty one.
use hubstore::sync::{Row, num, text};
use serde::Deserialize;

use crate::hub::rows::{deleted, live};
use crate::hub::wiki::claims::{past_age, state};
use crate::hub::wiki::rules::{current_claim, has_all, page_of, proposals, query_words};

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FolderFile {
    pub path: String,
    pub name: String,
    pub description: String,
}

// A folder of `GET /api/memory/folders`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Folder {
    pub path: String,
    pub files: Vec<FolderFile>,
}

pub struct Groups {
    // Needs your OK, newest first.
    pub waiting: Vec<Row>,
    // You: pinned first, then newest.
    pub yours: Vec<Row>,
    // Still true?: over 90 days old and not used lately, oldest first.
    pub stale: Vec<Row>,
    pub projects: Vec<Folder>,
    pub retired: Vec<Row>,
}

pub fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or("")
}

// Whether a search finds the file by its name or description.
pub fn file_hit(file: &FolderFile, query: &str) -> bool {
    let words = query_words(query);
    !words.is_empty() && has_all(&words, &[&file.name, &file.description])
}

// `facts` are those of the work or personal filter. A search keeps the claims with every word, and the folders where
// the path or one file has them all.
pub fn memory_groups(facts: &[Row], folders: &[Folder], query: &str, now: i64) -> Groups {
    let words = query_words(query);
    let hit = |parts: &[&str]| words.is_empty() || has_all(&words, parts);
    let mine = |f: &Row| page_of(f).is_none() && hit(&[text(f, "text")]);
    let current = current_claim(facts);
    let (mut stale, mut yours): (Vec<Row>, Vec<Row>) = live(facts)
        .filter(|f| mine(f) && current(f))
        .cloned()
        .partition(|f| past_age(f, now));
    stale.sort_by_key(|f| num(f, "at"));
    yours.sort_by_key(|f| (num(f, "pinned") == 0, -num(f, "at")));
    let mut retired: Vec<Row> = facts
        .iter()
        .filter(|f| !deleted(f) && state(f) == Some("retired") && mine(f))
        .cloned()
        .collect();
    retired.sort_by_key(|f| -num(f, "at"));
    let mut projects: Vec<Folder> = folders
        .iter()
        .filter(|f| hit(&[&f.path]) || f.files.iter().any(|x| hit(&[&x.name, &x.description])))
        .cloned()
        .collect();
    projects.sort_by_cached_key(|f| (name_of(&f.path).to_lowercase(), f.path.clone()));
    Groups {
        waiting: proposals(facts).into_iter().filter(|f| mine(f)).cloned().collect(),
        yours,
        stale,
        projects,
        retired,
    }
}
