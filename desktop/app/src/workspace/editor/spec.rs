// A spec's checkbox tasks for the Tasks header over its rendered view, ported from shared/build/specTasks.ts.
use std::sync::LazyLock;

use regex::Regex;

static TASK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+?)\s*$").unwrap());
static SPEC_PATH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(^|/)\.(mekk|agentview|claude|kiro)/specs/.+\.(md|markdown|mdx)$").unwrap());
static DOING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r" \(in progress(?::[^)]*)?\)$").unwrap());

#[derive(Debug, Clone, PartialEq)]
pub struct SpecTask {
    pub text: String,
    pub done: bool,
    pub doing: bool,
}

pub fn is_spec_path(path: &str) -> bool {
    SPEC_PATH.is_match(path)
}

pub fn spec_tasks(markdown: &str) -> Vec<SpecTask> {
    let mut tasks = Vec::new();
    let mut fence = String::new();
    for line in markdown.lines() {
        let t = line.trim_start();
        let ch = t.chars().next().filter(|c| *c == '`' || *c == '~');
        let run = ch.map_or(0, |c| t.chars().take_while(|x| *x == c).count());
        if run >= 3 {
            let mark = t[..run].to_owned();
            fence = if fence.is_empty() {
                mark
            } else if mark.starts_with(&fence[..1]) && mark.len() >= fence.len() {
                String::new()
            } else {
                fence
            };
            continue;
        }
        if !fence.is_empty() {
            continue;
        }
        if let Some(m) = TASK.captures(line) {
            let done = &m[1] != " ";
            let text = &m[2];
            let doing = !done && DOING.is_match(text);
            tasks.push(SpecTask {
                text: DOING.replace(text, "").into_owned(),
                done,
                doing,
            });
        }
    }
    tasks
}

pub fn spec_progress(tasks: &[SpecTask]) -> String {
    let done = tasks.iter().filter(|t| t.done).count();
    let doing = tasks.iter().filter(|t| t.doing).count();
    let more = if doing > 0 {
        format!(" · {doing} in progress")
    } else {
        String::new()
    };
    format!("{done} of {} done{more}", tasks.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spec_tasks_match_the_shared_fixture() {
        let path = format!("{}/../../shared/fixtures/spec-tasks.json", env!("CARGO_MANIFEST_DIR"));
        let cases: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let name = c["name"].as_str().unwrap();
            let tasks = spec_tasks(c["md"].as_str().unwrap());
            assert_eq!(
                is_spec_path(c["path"].as_str().unwrap()),
                c["isSpec"].as_bool().unwrap(),
                "{name}"
            );
            assert_eq!(spec_progress(&tasks), c["progress"].as_str().unwrap(), "{name}");
            let want = c["tasks"].as_array().unwrap();
            assert_eq!(tasks.len(), want.len(), "{name}");
            for (t, w) in tasks.iter().zip(want) {
                assert_eq!(t.text, w["text"].as_str().unwrap(), "{name}");
                assert_eq!(t.done, w["done"].as_bool().unwrap(), "{name}");
                assert_eq!(t.doing, w["doing"].as_bool().unwrap(), "{name}");
            }
        }
    }
}
