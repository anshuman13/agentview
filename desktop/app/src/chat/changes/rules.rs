// The changes of a turn as a list you step through. The phone has the same rules in chat/changes/Change.kt
// (`shared/fixtures/change-steps.json`).
use crate::protocol::{ReviewFile, ReviewHunk};

// A run of changed lines, or a whole file that has none. `k` is its place in the file.
#[derive(Clone, Copy)]
pub struct Change<'a> {
    pub file: &'a ReviewFile,
    pub hunk: Option<&'a ReviewHunk>,
    pub k: usize,
}

pub fn changes(files: &[ReviewFile]) -> Vec<Change<'_>> {
    let of = |file| {
        let whole = Change { file, hunk: None, k: 0 };
        let hunks = file.hunks.iter().enumerate();
        let mut all: Vec<Change> = hunks.map(|(k, h)| Change { k, hunk: Some(h), file }).collect();
        if all.is_empty() {
            all.push(whole);
        }
        all
    };
    files.iter().flat_map(of).collect()
}

impl Change<'_> {
    pub fn state(&self) -> Option<&str> {
        self.hunk.map_or(&self.file.state, |h| &h.state).as_deref()
    }

    pub fn name(&self) -> String {
        let name = self.hunk.map_or(&self.file.name, |h| &h.name);
        match (name, self.hunk) {
            (Some(name), _) => name.clone(),
            (None, Some(h)) => format!("Line {}", h.line),
            _ if self.file.created => "New file".into(),
            _ if self.file.large => "Large change".into(),
            _ => "Binary file".into(),
        }
    }
}

// The one to decide next: the first after `at` that is open, else the first of all.
pub fn next(all: &[Change], at: Option<usize>) -> Option<usize> {
    let open = |i: &usize| all[*i].state().is_none() && Some(*i) != at;
    let from = at.map_or(0, |at| at + 1).min(all.len());
    (from..all.len()).find(open).or_else(|| (0..from).find(open))
}

pub fn changed(files: usize) -> String {
    format!("It changed {files} file{}", if files == 1 { "" } else { "s" })
}

pub fn undo_all(count: usize) -> String {
    match count {
        1 => "Undo the change?".into(),
        n => format!("Undo all {n} changes?"),
    }
}

#[cfg(test)]
mod tests {
    use core::prelude::v1::test;

    use serde_json::Value;

    use super::*;

    fn cases() -> Value {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/change-steps.json");
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    // Four changes a file.
    fn files(states: &str) -> Vec<ReviewFile> {
        let hunk = |c: &char| {
            let state = match c {
                'k' => Some("kept"),
                'u' => Some("undone"),
                _ => None,
            };
            serde_json::json!({ "line": 1, "del": [], "add": ["x"], "state": state })
        };
        let all: Vec<Value> = states.chars().collect::<Vec<_>>().iter().map(hunk).collect();
        let file = |h: &[Value]| serde_json::from_value(serde_json::json!({ "path": "a.ts", "hunks": h })).unwrap();
        all.chunks(4).map(file).collect()
    }

    #[test]
    fn the_steps_and_words_follow_the_shared_cases() {
        let cases = cases();
        for s in cases["steps"].as_array().unwrap() {
            let files = files(s["states"].as_str().unwrap());
            let at = s["at"].as_u64().map(|n| n as usize);
            let want = s["next"].as_u64().map(|n| n as usize);
            assert_eq!(next(&changes(&files), at), want, "{}", s["name"]);
        }
        for n in cases["names"].as_array().unwrap() {
            let files = vec![serde_json::from_value(n["file"].clone()).unwrap()];
            assert_eq!(changes(&files)[0].name(), n["name"].as_str().unwrap());
        }
        for w in cases["words"].as_array().unwrap() {
            let n = w["count"].as_u64().unwrap() as usize;
            assert_eq!(
                (changed(n), undo_all(n)),
                (
                    w["changed"].as_str().unwrap().into(),
                    w["undoAll"].as_str().unwrap().into()
                )
            );
        }
    }

    #[test]
    fn a_hundred_changes_go_on_at_the_same_one_later() {
        let walk = cases()["walk"].clone();
        let (count, stop) = (
            walk["changes"].as_u64().unwrap() as usize,
            walk["stopAfter"].as_u64().unwrap() as usize,
        );
        let mut states = vec!['.'; count];
        let mut seen = vec![];
        let mut at = next(&changes(&files(&states.iter().collect::<String>())), None);
        while let Some(i) = at {
            if seen.len() == stop {
                // Closed, and opened again.
                assert_eq!(
                    next(&changes(&files(&states.iter().collect::<String>())), None),
                    Some(i)
                );
            }
            seen.push(i);
            states[i] = if i % 3 == 0 { 'u' } else { 'k' };
            at = next(&changes(&files(&states.iter().collect::<String>())), Some(i));
        }
        assert_eq!(seen, (0..count).collect::<Vec<_>>());
    }
}
