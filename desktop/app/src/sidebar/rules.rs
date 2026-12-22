use serde_json::Value;

use crate::protocol::LiveChat;

// A row's busy state from `live`, most urgent first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RowState {
    Needs,
    Failed,
    Running,
}

pub fn row_state(c: &LiveChat) -> Option<RowState> {
    let run = c.rest.get("run").filter(|r| r.is_object());
    let building = run.is_some_and(|r| r["kind"] == "build" && r["state"] == "running");
    if c.pending > 0 || run.is_some_and(|r| r["needsYou"] == true) {
        Some(RowState::Needs)
    } else if c.failed {
        Some(RowState::Failed)
    } else if (c.running || c.agents > 0 || building) && !c.stalled {
        Some(RowState::Running)
    } else {
        None
    }
}

// What a busy chat is on, one line each: a build's "7 of 18 done", then its running agents, or its status without any.
pub fn work_lines(c: &LiveChat) -> Vec<String> {
    const SHOWN: usize = 5;
    let agents = c.rest.get("agentList").and_then(Value::as_array);
    let mut names: Vec<String> = agents
        .into_iter()
        .flatten()
        .filter_map(|a| a["description"].as_str())
        .filter(|d| !d.is_empty())
        .map(str::to_owned)
        .collect();
    let more = names.len().saturating_sub(SHOWN);
    names.truncate(SHOWN);
    if more > 0 {
        names.push(format!("{more} more"));
    }
    if names.is_empty() && !c.status.is_empty() {
        names.push(c.status.clone());
    }
    let progress = c.rest.get("run").and_then(|r| r["progress"].as_str());
    progress.map(|p| format!("{p} done")).into_iter().chain(names).collect()
}

// The chat Up (-1) or Down (1) from `current`; from none Down takes the first and Up the last, the ends stay put.
pub fn step<'a>(ids: &[&'a str], current: Option<&str>, delta: i32) -> Option<&'a str> {
    let last = ids.len().checked_sub(1)?;
    let i = match current.and_then(|c| ids.iter().position(|id| *id == c)) {
        Some(i) if delta < 0 => i.saturating_sub(1),
        Some(i) => (i + 1).min(last),
        None if delta < 0 => last,
        None => 0,
    };
    Some(ids[i])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn live(json: &str) -> LiveChat {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn state_follows_web_order() {
        let s = |j: &str| row_state(&live(j));
        assert_eq!(
            s(r#"{"id":"a","pending":1,"failed":true,"running":true}"#),
            Some(RowState::Needs)
        );
        assert_eq!(s(r#"{"id":"a","failed":true,"running":true}"#), Some(RowState::Failed));
        assert_eq!(s(r#"{"id":"a","running":true}"#), Some(RowState::Running));
        assert_eq!(s(r#"{"id":"a","running":true,"stalled":true}"#), None);
        assert_eq!(s(r#"{"id":"a"}"#), None);
        assert_eq!(s(r#"{"id":"a","agents":2}"#), Some(RowState::Running));
        let run = |state, needs| {
            s(&format!(
                r#"{{"id":"a","run":{{"kind":"build","state":"{state}","needsYou":{needs}}}}}"#
            ))
        };
        assert_eq!(run("running", false), Some(RowState::Running));
        assert_eq!(run("paused", true), Some(RowState::Needs));
        assert_eq!(run("paused", false), None);
    }

    #[test]
    fn work_lines_name_the_agents_or_the_status() {
        let w = |j: &str| work_lines(&live(j));
        assert_eq!(w(r#"{"id":"a","status":"Reading"}"#), ["Reading"]);
        assert_eq!(
            w(
                r#"{"id":"a","status":"Waiting","agentList":[{"description":"Task 6"},{"description":"Task 12"}],
                "run":{"progress":"7 of 18"}}"#
            ),
            ["7 of 18 done", "Task 6", "Task 12"]
        );
        assert!(w(r#"{"id":"a"}"#).is_empty());
    }

    #[test]
    fn step_moves_and_clamps() {
        let ids = ["a", "b", "c"];
        assert_eq!(step(&ids, None, 1), Some("a"));
        assert_eq!(step(&ids, None, -1), Some("c"));
        assert_eq!(step(&ids, Some("gone"), 1), Some("a"));
        assert_eq!(step(&ids, Some("b"), 1), Some("c"));
        assert_eq!(step(&ids, Some("b"), -1), Some("a"));
        assert_eq!(step(&ids, Some("c"), 1), Some("c"));
        assert_eq!(step(&ids, Some("a"), -1), Some("a"));
        assert_eq!(step(&[], None, 1), None);
    }
}
