// Folds the steps of a turn to one line in words. An older turn is its prompt, one fold and its reply; the newest turn
// keeps its text in place and folds each run of steps between. The phone's `WorkFold.kt` runs the same cases
// (`shared/fixtures/work-fold.json`, the words in `timeline-rows.json`).
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};

use super::rows::{Kind, LOOK_TOOL, OPEN_TOOL, Row};
use crate::chat::running::rules::time;
use crate::protocol::{ChatEvent, Sending};

// One fold's line. `open` lists its rows under it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fold {
    pub words: String,
    pub failed: usize,
    // How long an older turn took; the newest turn has none.
    pub ms: i64,
    // The tasks the turn finished, on its last fold.
    pub done: Vec<String>,
    pub open: bool,
    // The keys of the rows it stands for.
    pub hidden: Vec<String>,
}

// Tools whose steps have a card on the phone: one after the reply does not make it a note.
const CARD_TOOLS: [&str; 4] = [
    LOOK_TOOL,
    "mcp__agentview__phone_alarm",
    "mcp__agentview__start_build",
    OPEN_TOOL,
];

const FINISHED: usize = 4;

const DENIED: [&str; 6] = [
    "The user doesn't want to proceed",
    "User denied this action",
    // With the reason after it.
    "The user declined",
    "aborted",
    "Session closed",
    "The user sent a new message instead",
];

pub fn denied(text: &str) -> bool {
    let text = text.trim();
    DENIED.iter().any(|d| text.starts_with(d))
        || text
            .split_once(' ')
            .is_some_and(|(_, rest)| rest.starts_with("exited before this was answered"))
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

fn kind_of(tool: &str) -> usize {
    match tool {
        "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => 0,
        "Bash" => 1,
        "Agent" | "Task" => 2,
        "Read" => 3,
        "Grep" | "Glob" | "LS" => 4,
        "WebFetch" | "WebSearch" => 5,
        _ => 6,
    }
}

// Steps, each a tool and the file it works on or its own id, as "Edited 3 files, ran 2 commands": what changed or ran
// first, then what was read. More than three kinds show the first two and how many steps are left.
pub fn words(steps: &[(&str, &str)]) -> String {
    let of = |k: usize| steps.iter().filter(move |s| kind_of(s.0) == k);
    let kinds: Vec<usize> = (0..7).filter(|k| of(*k).count() > 0).collect();
    let shown = if kinds.len() > 3 { &kinds[..2] } else { &kinds[..] };
    let mut parts: Vec<String> = shown
        .iter()
        .map(|k| {
            let n = of(*k).count();
            let files = of(*k).map(|s| s.1).collect::<HashSet<_>>().len();
            match k {
                0 => format!("edited {}", plural(files, "file", "files")),
                1 => format!("ran {}", plural(n, "command", "commands")),
                2 => format!("started {}", plural(n, "agent", "agents")),
                3 => format!("read {}", plural(files, "file", "files")),
                4 => format!("ran {}", plural(n, "search", "searches")),
                5 => format!("opened {}", plural(n, "web page", "web pages")),
                _ => format!("used {}", plural(n, "tool", "tools")),
            }
        })
        .collect();
    let rest = steps.len() - shown.iter().map(|k| of(*k).count()).sum::<usize>();
    if rest > 0 {
        parts.push(plural(rest, "more step", "more steps"));
    }
    let text = parts.join(", ");
    match text.chars().next() {
        Some(c) => format!("{}{}", c.to_ascii_uppercase(), &text[c.len_utf8()..]),
        None => text,
    }
}

// "4s", "3m", "1h 29m"; empty under a second.
pub fn duration(ms: i64) -> String {
    if ms < 1000 { String::new() } else { time(ms) }
}

// Whether this prompt starts a turn. One sent while the agent works joins the turn that runs.
fn starts(event: &ChatEvent, live: bool) -> bool {
    matches!(event, ChatEvent::User { mid_turn: false, queued: false, sending, .. }
        if !live || *sending == Sending::Taken)
}

// What the events between two prompts say of their turn.
#[derive(Default)]
struct Turn {
    at: i64,
    end: i64,
    done: Vec<String>,
}

fn turn_of(events: &[ChatEvent]) -> Turn {
    let mut t = Turn {
        at: events.first().map_or(0, ChatEvent::at),
        ..Turn::default()
    };
    for e in events {
        match e {
            ChatEvent::Result { at, .. } => t.end = *at,
            ChatEvent::ToolUse {
                name,
                input,
                parent: None,
                ..
            } if name.ends_with("__set_status") => {
                let title = input.get("done").and_then(|d| d.as_str()).unwrap_or_default().trim();
                if !title.is_empty() && !t.done.iter().any(|d| d == title) {
                    t.done.push(title.to_owned());
                }
            }
            _ => {}
        }
    }
    t
}

// What the last turn finished, in words, for under its reply: the last four at most.
pub fn finished(events: &[ChatEvent]) -> Vec<String> {
    let from = events.iter().rposition(|e| starts(e, false)).unwrap_or(0);
    let mut out: Vec<String> = Vec::new();
    for title in turn_of(&events[from..]).done {
        let title = title.strip_suffix('.').unwrap_or(&title);
        if !out.iter().any(|t| t == title) {
            out.push(title.to_owned());
        }
    }
    out.split_off(out.len().saturating_sub(FINISHED))
}

// The rows of a chat with their steps folded. `live` says its last turn still runs, `open` holds the keys of open folds.
pub fn folded(rows: Vec<Row>, events: &[ChatEvent], live: bool, open: &HashSet<String>) -> Vec<Row> {
    let mut groups: Vec<Vec<Row>> = Vec::new();
    for r in rows {
        if groups.is_empty() || starts(&events[r.event], live) {
            groups.push(Vec::new());
        }
        if let Some(group) = groups.last_mut() {
            group.push(r);
        }
    }
    let ends: Vec<usize> = groups
        .iter()
        .skip(1)
        .map(|g| g[0].event)
        .chain([events.len()])
        .collect();
    let count = groups.len();
    let mut out = Vec::new();
    for (g, group) in groups.into_iter().enumerate() {
        let from = if g == 0 { 0 } else { group[0].event };
        let turn = turn_of(&events[from..ends[g]]);
        let last = g + 1 == count;
        out.extend(fold_turn(group, events, &turn, (last, last && live), open));
    }
    out
}

fn is_card(row: &Row, events: &[ChatEvent]) -> bool {
    matches!(
        events[row.event],
        ChatEvent::Blocked { .. }
            | ChatEvent::Review { .. }
            | ChatEvent::System { error: true, .. }
            | ChatEvent::System { starts: true, .. }
            | ChatEvent::Result { .. }
    ) || matches!(row.kind, Kind::File | Kind::Plan | Kind::Denied | Kind::Answers)
        // What a chat saw of your page stays in sight.
        || matches!(&events[row.event], ChatEvent::ToolUse { name, .. } if name == LOOK_TOOL)
}

fn fold_turn(
    group: Vec<Row>,
    events: &[ChatEvent],
    turn: &Turn,
    (last, live): (bool, bool),
    open: &HashSet<String>,
) -> Vec<Row> {
    let id = group[0].key.clone();
    let step =
        |r: &Row| matches!(&events[r.event], ChatEvent::ToolUse { name, .. } if !CARD_TOOLS.contains(&name.as_str()));
    let reply = group
        .iter()
        .rposition(|r| r.kind == Kind::Reply)
        .filter(|at| !group[at + 1..].iter().any(step));
    let shows = |i: usize, r: &Row| {
        matches!(events[r.event], ChatEvent::User { .. })
            || Some(i) == reply
            || (last && r.kind == Kind::Reply)
            || is_card(r, events)
    };
    // An older turn is one run, which stands before its reply and before the line that says you stopped it.
    let mut parts: Vec<Result<Row, Vec<Row>>> = Vec::new();
    let mut before = Vec::new();
    for (i, mut r) in group.into_iter().enumerate() {
        let shown = shows(i, &r);
        let stopped = matches!(events[r.event], ChatEvent::Result { stopped: true, .. });
        if r.kind == Kind::Reply && (live || Some(i) != reply) {
            r.kind = Kind::Note;
        }
        match (shown, last) {
            (true, false) if Some(i) == reply || stopped => {
                parts.push(Err(std::mem::take(&mut before)));
                parts.push(Ok(r));
            }
            (true, _) => parts.push(Ok(r)),
            (false, false) => before.push(r),
            (false, true) => match parts.last_mut() {
                Some(Err(run)) => run.push(r),
                _ => parts.push(Err(vec![r])),
            },
        }
    }
    parts.push(Err(before));
    let mut out = Vec::new();
    let mut at = None;
    for part in parts {
        match part {
            Ok(r) => out.push(r),
            Err(run) => {
                let key = if at.is_none() {
                    id.clone()
                } else {
                    run.first().map(|r| r.key.clone()).unwrap_or_default()
                };
                match fold_of(&key, &run, events, open) {
                    Some(fold) => {
                        at = Some(out.len());
                        let shown = fold.fold.as_ref().is_some_and(|f| f.open);
                        out.push(fold);
                        out.extend(run.into_iter().filter(|_| shown));
                    }
                    // Lines without a step have nothing to say in one.
                    None => out.extend(run),
                }
            }
        }
    }
    if let Some(row) = at.map(|at| &mut out[at])
        && let Some(fold) = &mut row.fold
    {
        fold.done.clone_from(&turn.done);
        if !last {
            fold.ms = (turn.end - turn.at).max(0);
        }
    }
    for r in out.iter_mut().filter(|r| r.fold.is_some()) {
        let mut h = DefaultHasher::new();
        if let Some(f) = &r.fold {
            (&f.words, f.failed, f.ms, &f.done, f.open).hash(&mut h);
        }
        r.ver = h.finish() >> 4;
    }
    out
}

fn fold_of(id: &str, run: &[Row], events: &[ChatEvent], open: &HashSet<String>) -> Option<Row> {
    let mut steps = Vec::new();
    let mut failed = 0;
    for r in run {
        let ChatEvent::ToolUse { id, name, input, .. } = &events[r.event] else {
            continue;
        };
        let path = input
            .get("file_path")
            .and_then(|p| p.as_str())
            .filter(|p| !p.is_empty());
        steps.push((name.as_str(), path.unwrap_or(id)));
        match r.result.map(|i| &events[i]) {
            Some(ChatEvent::ToolResult {
                is_error: true, text, ..
            }) if !denied(text) => failed += 1,
            _ => {}
        }
    }
    let first = run.first().filter(|_| !steps.is_empty())?;
    let key = fold_key(id);
    Some(Row {
        event: first.event,
        result: None,
        ver: 0,
        kind: Kind::Fold,
        first: false,
        last: false,
        sending: false,
        newest: false,
        fold: Some(Box::new(Fold {
            words: words(&steps),
            failed,
            ms: 0,
            done: Vec::new(),
            // The runs of the newest turn become one fold once it is older, which one opened run keeps open.
            open: open.contains(&key) || run.iter().any(|r| open.contains(&fold_key(&r.key))),
            hidden: run.iter().map(|r| r.key.clone()).collect(),
        })),
        key,
    })
}

pub fn fold_key(id: &str) -> String {
    format!("work:{id}")
}

#[cfg(test)]
mod tests {
    use super::super::rows::rows;
    use super::*;
    use serde::Deserialize;
    use serde_json::{Value, json};

    fn fixture(name: &str) -> Value {
        let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn events(v: Value) -> Vec<ChatEvent> {
        serde_json::from_value(v).unwrap()
    }

    fn keys(rows: &[Row]) -> Vec<&str> {
        rows.iter().map(|r| r.key.as_str()).collect()
    }

    fn closed(events: &[ChatEvent], live: bool) -> Vec<Row> {
        rows(events, live, &HashSet::new())
    }

    #[test]
    fn work_fold_cases() {
        #[derive(Deserialize)]
        struct Line {
            text: String,
            #[serde(default)]
            failed: usize,
        }
        #[derive(Deserialize)]
        struct Task {
            title: String,
            done: bool,
        }
        #[derive(Deserialize)]
        struct Case {
            name: String,
            events: Vec<ChatEvent>,
            rows: Vec<String>,
            lines: Vec<Line>,
            steps: Option<Vec<Vec<Task>>>,
        }
        for c in serde_json::from_value::<Vec<Case>>(fixture("work-fold")).unwrap() {
            let rows = closed(&c.events, false);
            assert_eq!(keys(&rows), c.rows, "{}", c.name);
            let folds: Vec<&Fold> = rows.iter().filter_map(|r| r.fold.as_deref()).collect();
            let lines: Vec<_> = folds.iter().map(|f| (f.words.clone(), f.failed)).collect();
            let want: Vec<_> = c.lines.into_iter().map(|l| (l.text, l.failed)).collect();
            assert_eq!(lines, want, "{}", c.name);
            for (fold, tasks) in folds.iter().zip(c.steps.unwrap_or_default()) {
                let done: Vec<_> = tasks.into_iter().filter(|t| t.done).map(|t| t.title).collect();
                assert_eq!(fold.done, done, "{}", c.name);
            }
        }
    }

    #[test]
    fn finished_cases() {
        #[derive(Deserialize)]
        struct Case {
            name: String,
            events: Vec<ChatEvent>,
            shown: Vec<String>,
        }
        for c in serde_json::from_value::<Vec<Case>>(fixture("finished")).unwrap() {
            assert_eq!(finished(&c.events), c.shown, "{}", c.name);
        }
    }

    #[test]
    fn step_words_cases() {
        #[derive(Deserialize)]
        struct Step {
            name: String,
            path: Option<String>,
        }
        #[derive(Deserialize)]
        struct Case {
            name: String,
            r#in: Vec<Step>,
            text: String,
        }
        for c in serde_json::from_value::<Vec<Case>>(fixture("timeline-rows")["words"].clone()).unwrap() {
            let ids: Vec<String> = (0..c.r#in.len()).map(|i| i.to_string()).collect();
            let steps: Vec<_> = c
                .r#in
                .iter()
                .zip(&ids)
                .filter(|(s, _)| !super::super::rows::hidden_tool(&s.name))
                .map(|(s, id)| (s.name.as_str(), s.path.as_deref().unwrap_or(id)))
                .collect();
            assert_eq!(words(&steps), c.text, "{}", c.name);
        }
    }

    #[test]
    fn a_plan_keeps_its_line_in_the_newest_and_in_an_older_turn() {
        let plan = |id: &str| json!({ "kind": "tool_use", "id": id, "name": "ExitPlanMode", "input": { "plan": "# A" }, "at": 6500 });
        let mut list = turn();
        list.insert(5, serde_json::from_value(plan("p1")).unwrap());
        assert_eq!(
            keys(&closed(&list, false)),
            ["u1", "a1", "work:u1", "a2", "p1", "work:t2", "a3"]
        );
        let next = json!({ "kind": "user", "id": "u2", "text": "next", "at": 300_000 });
        assert_eq!(
            keys(&closed(&with(list, next), false)),
            ["u1", "p1", "work:u1", "a3", "u2"]
        );
    }

    #[test]
    fn plan_step_cases() {
        for c in fixture("plan-step").as_array().unwrap() {
            let s = |k: &str| c[k].as_str();
            let result = s("result").map(|text| (c["isError"] == true, text));
            let got = super::super::rows::plan_step(s("plan").unwrap(), result);
            let want = (s("verb").unwrap(), s("object").unwrap(), s("note"));
            assert_eq!((got.verb, got.object.as_str(), got.note), want, "{}", c["name"]);
        }
        let text = "The user declined this and wrote: Use pnpm";
        let refused = super::super::rows::plan_step("A", Some((true, text)));
        assert_eq!(refused.reason, Some("Use pnpm"));
    }

    fn turn() -> Vec<ChatEvent> {
        events(json!([
            { "kind": "user", "id": "u1", "text": "go", "at": 1000 },
            { "kind": "assistant", "id": "a1", "text": "Looking", "at": 2000 },
            { "kind": "tool_use", "id": "t1", "name": "Bash", "at": 3000 },
            { "kind": "tool_result", "id": "r1", "toolUseId": "t1", "at": 4000 },
            { "kind": "assistant", "id": "a2", "text": "Found it", "at": 5000 },
            { "kind": "tool_use", "id": "t2", "name": "Bash", "at": 6000 },
            { "kind": "tool_result", "id": "r2", "toolUseId": "t2", "at": 7000 },
            { "kind": "assistant", "id": "a3", "text": "Fixed", "at": 8000 },
            { "kind": "result", "id": "d1", "at": 242_000 },
        ]))
    }

    fn with(mut events: Vec<ChatEvent>, more: Value) -> Vec<ChatEvent> {
        events.push(serde_json::from_value(more).unwrap());
        events
    }

    #[test]
    fn the_newest_turn_keeps_its_text_and_an_older_one_is_one_line() {
        let now = closed(&turn(), false);
        assert_eq!(keys(&now), ["u1", "a1", "work:u1", "a2", "work:t2", "a3"]);
        let older = with(
            turn(),
            json!({ "kind": "user", "id": "u2", "text": "next", "at": 300_000 }),
        );
        let older = closed(&older, false);
        assert_eq!(keys(&older), ["u1", "work:u1", "a3", "u2"]);
        let fold = older[1].fold.as_ref().unwrap();
        assert_eq!(
            (fold.words.as_str(), duration(fold.ms).as_str()),
            ("Ran 2 commands", "4m")
        );
    }

    #[test]
    fn an_opened_run_stays_open_when_its_turn_folds() {
        let open = HashSet::from([fold_key("t2")]);
        let now = rows(&turn(), false, &open);
        assert_eq!(keys(&now), ["u1", "a1", "work:u1", "a2", "work:t2", "t2", "a3"]);
        let older = with(
            turn(),
            json!({ "kind": "user", "id": "u2", "text": "next", "at": 300_000 }),
        );
        let older = rows(&older, false, &open);
        assert_eq!(keys(&older), ["u1", "work:u1", "a1", "t1", "a2", "t2", "a3", "u2"]);
    }

    #[test]
    fn a_stopped_turn_says_so_after_its_steps_also_once_it_is_older() {
        let stopped = |more: Option<Value>| {
            let mut list = turn();
            // Stopped in a step, so it has no reply.
            list.truncate(7);
            list.push(
                serde_json::from_value(json!({ "kind": "result", "id": "d1", "at": 9000, "stopped": true })).unwrap(),
            );
            list.extend(more.map(|m| serde_json::from_value::<ChatEvent>(m).unwrap()));
            closed(&list, false)
        };
        assert_eq!(keys(&stopped(None)), ["u1", "a1", "work:u1", "a2", "work:t2", "d1"]);
        let next = json!({ "kind": "user", "id": "u2", "text": "next", "at": 300_000 });
        assert_eq!(keys(&stopped(Some(next))), ["u1", "work:u1", "d1", "u2"]);
    }

    #[test]
    fn a_message_that_waits_does_not_fold_the_turn_that_runs() {
        let waits = json!({ "kind": "user", "id": "u2", "text": "next", "at": 9000, "queued": true });
        let live = closed(&with(turn(), waits), true);
        assert_eq!(keys(&live), ["u1", "a1", "work:u1", "a2", "work:t2", "a3"]);
    }

    #[test]
    fn a_turn_ends_without_moving_its_text() {
        let (live, ended) = (closed(&turn(), true), closed(&turn(), false));
        assert_eq!(keys(&live), keys(&ended));
        assert_eq!((live[5].kind, ended[5].kind), (Kind::Note, Kind::Reply));
    }

    #[test]
    fn a_denied_step_is_not_a_failed_one() {
        assert!(denied("User denied this action in the Mekk UI."));
        assert!(denied("The user declined this and wrote: Use pnpm"));
        assert!(denied("Claude exited before this was answered"));
        assert!(!denied("make: *** [all] Error 2"));
    }
}
