// What the build's list and the line above the box say, and whether the list fits beside the chat. The server decides
// which tasks are worked on (`shared/build/flow.ts`); nothing here changes that.
use std::sync::LazyLock;

use regex::Regex;

use crate::chat::transcript::rows::{Kind, Row, rows, said, step_label};
use crate::format::plural;
use crate::protocol::{BuildFlow, BuildRun, ChatEvent, FlowState, FlowStep, FlowTask};

pub const PANEL_W: f32 = 340.;
// The least width the chat keeps beside the list.
const CHAT_MIN: f32 = 480.;
// The tasks a lane shows, and the finished ones, before "N more".
const LANE_SHOWN: usize = 2;
pub const DONE_SHOWN: usize = 3;
// As BLOCKED in shared/build/build.ts.
const BLOCKED: &str = "Needs you: a task is blocked";
const BY_YOU: &str = "Paused by you";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Room {
    Closed,
    Beside,
    // Too narrow for both: the list takes the chat's place.
    Instead,
}

pub fn fit(open: bool, room: f32) -> Room {
    match open {
        false => Room::Closed,
        true if room >= PANEL_W + CHAT_MIN => Room::Beside,
        true => Room::Instead,
    }
}

static CODES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s*\([A-Z]{1,2}\d+(?:\s*(?:,|to|-)\s*[A-Z]{0,2}\d+)*\)\s*$").expect("pattern"));

// A task's name without the requirements the spec names after it, "Page shell (S3, V1)".
pub fn plain_name(name: &str) -> &str {
    CODES.find(name).map_or(name, |codes| &name[..codes.start()])
}

pub fn plain_names(mut flow: BuildFlow) -> BuildFlow {
    for t in flow.lanes.iter_mut().flat_map(|l| &mut l.tasks) {
        t.text.truncate(plain_name(&t.text).len());
    }
    flow
}

// The flow's tasks in the order the list shows them.
#[derive(Debug, Default, PartialEq)]
pub struct Lists<'a> {
    pub needs: Vec<&'a FlowTask>,
    // Whoever works on them, then those that wait to be merged or tested.
    pub active: Vec<&'a FlowTask>,
    // By lane, what can run side by side. The lanes that start last come last.
    pub next: Vec<(&'a str, Vec<&'a FlowTask>)>,
    pub aside: Vec<&'a FlowTask>,
    // The newest first.
    pub done: Vec<&'a FlowTask>,
}

pub fn lists(flow: &BuildFlow) -> Lists<'_> {
    let mut l = Lists::default();
    let (last, first): (Vec<_>, Vec<_>) = flow.lanes.iter().partition(|l| l.alone);
    for lane in first.into_iter().chain(last) {
        let mut waits = Vec::new();
        for t in &lane.tasks {
            match t.state {
                _ if t.needs => l.needs.push(t),
                FlowState::Working | FlowState::Started | FlowState::Built => l.active.push(t),
                FlowState::Waiting => waits.push(t),
                FlowState::Blocked => l.aside.push(t),
                FlowState::Merged => l.done.push(t),
            }
        }
        if !waits.is_empty() {
            l.next
                .push((if lane.alone { "After the others" } else { &lane.title }, waits));
        }
    }
    l.active.sort_by_key(|t| (rank(t), t.n));
    l.done.sort_by_key(|t| std::cmp::Reverse(t.n));
    l
}

// The main agent, then the helpers by number, then the tasks without a live agent.
fn rank(t: &FlowTask) -> u32 {
    match (t.state, t.agent.as_deref()) {
        (FlowState::Working, Some(a)) => a.strip_prefix("Helper ").and_then(|n| n.parse().ok()).unwrap_or(0),
        _ => u32::MAX,
    }
}

// How many of `n` rows show before "N more", which never stands for a single row.
pub fn shown(n: usize, most: usize) -> usize {
    if n > most + 1 { most } else { n }
}

pub fn lane_shown(n: usize) -> usize {
    shown(n, LANE_SHOWN)
}

pub fn working(l: &Lists) -> usize {
    l.active.iter().filter(|t| t.state == FlowState::Working).count()
}

// The line under a task's title. `latest` is what its agent does now.
pub fn line(t: &FlowTask, latest: Option<&str>, running: bool) -> String {
    match t.state {
        FlowState::Working => {
            let agent = t.agent.as_deref().unwrap_or("Agent");
            let doing = t.round.as_ref().map(|r| r.replace(": ", ", "));
            let doing = doing.or_else(|| latest.filter(|l| !l.is_empty()).map(str::to_owned));
            format!("{agent} · {}", doing.unwrap_or_else(|| step(t.step).to_owned()))
        }
        FlowState::Started if running => "Helper done, waiting to merge".into(),
        FlowState::Started => "Started, no agent on it now".into(),
        FlowState::Built => "Built, next to test".into(),
        FlowState::Blocked if t.needs => t.why.clone().unwrap_or_default(),
        FlowState::Blocked => t.why.as_deref().map(skipped).unwrap_or_default(),
        FlowState::Merged => match (t.commits.len(), &t.no_commit) {
            (0, Some(why)) => format!("No commit: {why}"),
            (0, None) => String::new(),
            (1, _) => "1 commit".into(),
            (n, _) => format!("{n} commits"),
        },
        FlowState::Waiting => String::new(),
    }
}

// The reason of a task set aside, which the server writes as "skipped: needs a sign-in".
fn skipped(why: &str) -> String {
    format!("Skipped: {}", why.strip_prefix("skipped: ").unwrap_or(why))
}

fn step(s: Option<FlowStep>) -> &'static str {
    match s {
        Some(FlowStep::Build) => "Building",
        Some(FlowStep::Test) => "Testing",
        Some(FlowStep::Evaluate) => "Evaluating",
        Some(FlowStep::Merge) => "Merging",
        None => "Working",
    }
}

// What the main agent does when it is on no task.
pub fn phase(run: &BuildRun) -> Option<&'static str> {
    if run.state != "running" {
        return None;
    }
    match run.phase.as_deref() {
        Some("check") => Some("Final check and review"),
        Some("more") => Some("Looking for more work"),
        Some("recap") => Some("Writing the recap"),
        Some("design") => Some("Drawing the design"),
        Some("spec") => Some("Writing the spec"),
        Some("compare") => Some("Comparing the built screens"),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Act {
    // Goes on, with the button's label.
    Resume(&'static str),
    // Sends so many comments on the spec, which Build all waits for.
    Send(usize),
    // The answer is given beside the chat, on the design or the built screens.
    Design,
    Review,
}

impl Act {
    pub fn label(self) -> String {
        match self {
            Self::Resume(label) => label.into(),
            Self::Send(n) => format!("Send {}", plural(n, "comment")),
            Self::Design => "Show design".into(),
            Self::Review => "Review changes".into(),
        }
    }
}

// The row over the list while the build does not simply run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub title: String,
    pub sub: String,
    pub act: Option<Act>,
    // The act is what the build waits for.
    pub primary: bool,
    // It waits for you.
    pub needs: bool,
    // Before the first task its screens can still be designed first.
    pub start: bool,
}

// The build's state, for the list, the line above the box and the status bar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stand {
    Running,
    Waiting,
    // You paused it, and so many tasks finish first.
    Pausing(usize),
    Paused,
    Blocked,
    Done,
}

impl Stand {
    // One word or two, in the list's first line.
    pub fn word(self) -> &'static str {
        match self {
            Self::Running => "Running",
            Self::Waiting => "Waiting for you",
            Self::Pausing(_) => "Pausing",
            Self::Paused => "Paused",
            Self::Blocked => "Blocked",
            Self::Done => "Done",
        }
    }

    pub fn words(self) -> String {
        match self {
            Self::Pausing(1) => "Pausing · 1 task finishes first".into(),
            Self::Pausing(n) if n > 1 => format!("Pausing · {n} tasks finish first"),
            _ => self.word().into(),
        }
    }
}

pub fn state(run: &BuildRun, flow: &BuildFlow, asks: bool) -> Stand {
    match run.state.as_str() {
        "done" => Stand::Done,
        _ if asks => Stand::Waiting,
        "running" if !run.pausing => Stand::Running,
        _ if by_you(run) => match working(&lists(flow)) {
            0 if !run.pausing => Stand::Paused,
            n => Stand::Pausing(n),
        },
        _ if run.why == BLOCKED => Stand::Blocked,
        _ if notice(run, flow, asks).is_some_and(|n| n.needs) => Stand::Waiting,
        _ => Stand::Paused,
    }
}

// You paused it, or it pauses after this task: Resume stands in the list's first line.
pub fn by_you(run: &BuildRun) -> bool {
    match run.state.as_str() {
        "running" => run.pausing,
        "paused" => run.why == BY_YOU,
        _ => false,
    }
}

// `asks`: a question waits in the chat, and its answer lets the build go on.
pub fn notice(run: &BuildRun, flow: &BuildFlow, asks: bool) -> Option<Notice> {
    let tally = tally(flow);
    let resume = |title: String, sub: String| Notice {
        title,
        sub,
        act: Some(Act::Resume("Resume")),
        primary: true,
        needs: false,
        start: false,
    };
    if run.state == "done" {
        return Some(finished(run, flow, &tally));
    }
    if run.state == "running" {
        return run.pausing.then(|| Notice {
            primary: false,
            ..resume(state(run, flow, false).words(), String::new())
        });
    }
    if asks {
        return None;
    }
    let at = run.next_at.map(clock).unwrap_or_default();
    let blocked = flow.lanes.iter().flat_map(|l| &l.tasks).find(|t| t.needs);
    let quiet = |title: String, sub: String, label: &'static str| Notice {
        act: Some(Act::Resume(label)),
        primary: false,
        ..resume(title, sub)
    };
    Some(match run.why.as_str() {
        w if w.starts_with("Approve the spec") => Notice {
            act: Some(match run.waits {
                Some(_) => Act::Send(run.comments.len()),
                None => Act::Resume("Build all"),
            }),
            needs: true,
            start: run.design.is_some() && run.waits.is_none(),
            ..resume(
                format!("Ready to build · {}", plural(flow.total as usize, "task")),
                run.waits
                    .clone()
                    .unwrap_or_else(|| "Nothing starts before you say so.".into()),
            )
        },
        w if w.starts_with("Waiting for the 5-hour reset") => quiet(
            format!("Paused · continues at {at}"),
            format!("{tally}. Goes on by itself."),
            "Resume now",
        ),
        w if w.starts_with("Retrying") => {
            let why = w.split_once(", ").map(|(_, why)| format!("{}. ", capital(why)));
            let nth = ["First", "Second", "Third"][(run.retries.clamp(1, 3) - 1) as usize];
            quiet(
                format!("Tries again at {at}"),
                format!("{}{nth} try of 3.", why.unwrap_or_default()),
                "Try now",
            )
        }
        BY_YOU => resume(state(run, flow, false).words(), String::new()),
        w if w.starts_with("Choose how to start") || w.starts_with("Look at the ") => Notice {
            act: Some(Act::Design),
            needs: true,
            ..resume(w.to_owned(), String::new())
        },
        w => {
            let title = match blocked {
                Some(t) if w == BLOCKED => format!("Task {} is blocked", t.n),
                _ => capital(w.strip_prefix("Needs you: ").unwrap_or(w)),
            };
            let why = blocked.and_then(|t| t.why.clone()).filter(|y| !w.ends_with(y.as_str()));
            Notice {
                needs: true,
                ..resume(title, why.unwrap_or_default())
            }
        }
    })
}

fn tally(flow: &BuildFlow) -> String {
    format!("{} of {} done", flow.merged, flow.total)
}

fn finished(run: &BuildRun, flow: &BuildFlow, tally: &str) -> Notice {
    let ended = match run.why.as_str() {
        "you stopped it" => Some("Stopped by you".to_owned()),
        // "Weekly usage reached 95%: 3 of 5 done, 2 not done, not checked"
        why => why
            .split_once(": ")
            .filter(|(_, rest)| rest.starts_with(|c: char| c.is_ascii_digit()))
            .map(|(early, _)| early.to_owned()),
    };
    let check = run.check.as_ref().and_then(|c| match c.result.as_str() {
        "passed" => Some("checks pass"),
        "failed" => Some("checks failed"),
        _ => None,
    });
    let title = [ended.as_deref(), Some(tally), check]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
    let aside = lists(flow).aside;
    let aside = match aside.as_slice() {
        [] => String::new(),
        [t] => match &t.why {
            Some(why) => format!("{}. ", skipped(why).trim_end_matches('.')),
            None => "1 task set aside. ".into(),
        },
        many => format!("{} tasks set aside. ", many.len()),
    };
    let made = flow.lanes.iter().flat_map(|l| &l.tasks).flat_map(|t| &t.commits);
    let made: std::collections::HashSet<&str> = made.map(|c| c.hash.as_str()).collect();
    let commits = match made.len() {
        0 => String::new(),
        n => format!("{}.", plural(n, "commit")),
    };
    Notice {
        title,
        sub: format!("{aside}{commits}").trim_end().to_owned(),
        act: run.base.is_some().then_some(Act::Review),
        primary: true,
        needs: false,
        start: false,
    }
}

fn capital(s: &str) -> String {
    let mut c = s.chars();
    c.next()
        .map_or_else(String::new, |f| format!("{}{}", f.to_uppercase(), c.as_str()))
}

fn clock(ms: i64) -> String {
    let at = jiff::Timestamp::from_millisecond(ms).unwrap_or_default();
    at.to_zoned(jiff::tz::TimeZone::system()).strftime("%H:%M").to_string()
}

// The line above the box while the list is closed, after "Build 22 of 35".
pub fn strip(run: &BuildRun, flow: &BuildFlow) -> String {
    if let Some(waits) = &run.waits {
        return waits.clone();
    }
    if let Some(n) = notice(run, flow, false) {
        if run.why == BLOCKED && !n.sub.is_empty() {
            let task = n.title.trim_end_matches(" is blocked");
            return format!("{} · {task}: {}", Stand::Blocked.word(), n.sub);
        }
        // The line starts with the count already.
        let tally = tally(flow);
        let mut parts: Vec<&str> = n.title.split(" · ").filter(|p| *p != tally).collect();
        // An end with a reason has that first.
        if n.title.starts_with(&tally) {
            parts.insert(0, "Done");
        }
        return capital(&parts.join(" · "));
    }
    let l = lists(flow);
    let on = l.active.iter().filter(|t| t.state == FlowState::Working);
    let titles: Vec<&str> = on.map(|t| t.text.as_str()).collect();
    let word = Stand::Running.word();
    match (titles.as_slice(), phase(run)) {
        ([], Some(phase)) => format!("{word} · {phase}"),
        ([], None) => word.into(),
        (some, _) => format!("{word} · {}", some.join(", ")),
    }
}

// Whether the agent a chat started is a build's helper on task `n`: its description names the task.
pub fn names_task(description: &str, n: Option<u32>) -> bool {
    let Some(rest) = description.get(..5).filter(|p| p.eq_ignore_ascii_case("task ")) else {
        return false;
    };
    let digits: String = description[rest.len()..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().is_ok_and(|d: u32| n.is_none_or(|n| n == d))
}

// One row of a helper's work.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Work {
    Steps {
        key: String,
        words: String,
        failed: usize,
        steps: Vec<String>,
    },
    Text {
        key: String,
        text: String,
    },
}

// A helper's own events, which the chat's transcript leaves out, as its texts and folded runs of steps.
pub fn work(events: &[ChatEvent], helper: &str, live: bool, cwd: &str) -> Vec<Work> {
    let own: Vec<ChatEvent> = events.iter().filter_map(|e| of_helper(e, helper)).collect();
    let step = |key: &String| {
        own.iter().find_map(|e| match e {
            ChatEvent::ToolUse {
                id,
                name,
                input,
                summary,
                ..
            } if id == key => {
                let (tool, object) = step_label(name, input, summary, cwd);
                Some(format!("{tool}  {object}"))
            }
            _ => None,
        })
    };
    let work = |r: &Row| match (&r.fold, own.get(r.event)) {
        (Some(f), _) => Some(Work::Steps {
            key: r.key.clone(),
            words: f.words.clone(),
            failed: f.failed,
            steps: f.hidden.iter().filter_map(step).collect(),
        }),
        (None, Some(ChatEvent::Assistant { text, .. })) if matches!(r.kind, Kind::Note | Kind::Reply) => {
            Some(Work::Text {
                key: r.key.clone(),
                text: said(text).into_owned(),
            })
        }
        _ => None,
    };
    rows(&own, live, &std::collections::HashSet::new())
        .iter()
        .filter_map(work)
        .collect()
}

// The helper's newest step, "Edit src/a.rs".
pub fn last_step(events: &[ChatEvent], helper: &str, cwd: &str) -> Option<String> {
    events.iter().rev().find_map(|e| match e {
        ChatEvent::ToolUse {
            name, input, summary, ..
        } if parent(e) == Some(helper) => {
            let (tool, object) = step_label(name, input, summary, cwd);
            Some(format!("{tool} {object}").trim_end().to_owned())
        }
        _ => None,
    })
}

pub fn parent(e: &ChatEvent) -> Option<&str> {
    match e {
        ChatEvent::Assistant { parent, .. }
        | ChatEvent::ToolUse { parent, .. }
        | ChatEvent::ToolResult { parent, .. } => parent.as_deref(),
        _ => None,
    }
}

fn of_helper(e: &ChatEvent, helper: &str) -> Option<ChatEvent> {
    if parent(e) != Some(helper) {
        return None;
    }
    let mut own = e.clone();
    if let ChatEvent::Assistant { parent, .. }
    | ChatEvent::ToolUse { parent, .. }
    | ChatEvent::ToolResult { parent, .. } = &mut own
    {
        *parent = None;
    }
    Some(own)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;
    use serde_json::{Value, json};

    fn flow(name: &str) -> BuildFlow {
        #[derive(Deserialize)]
        struct Case {
            name: String,
            want: BuildFlow,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/build-flow.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        cases.into_iter().find(|c| c.name == name).expect(name).want
    }

    fn run(v: Value) -> BuildRun {
        serde_json::from_value(v).unwrap()
    }

    fn told(v: Value, f: &BuildFlow) -> (String, String) {
        let n = notice(&run(v), f, false).unwrap();
        (n.title, n.sub)
    }

    fn ns(ts: &[&FlowTask]) -> Vec<u32> {
        ts.iter().map(|t| t.n).collect()
    }

    const LANES: &str = "lanes, a helper sent back, one waiting for its test";

    #[test]
    fn the_list_is_beside_the_chat_only_while_the_chat_keeps_its_width() {
        assert_eq!(fit(false, 2000.), Room::Closed);
        assert_eq!(fit(true, 820.), Room::Beside);
        assert_eq!(fit(true, 819.), Room::Instead);
        // Beside the editor the chat has at most 574.
        assert_eq!(fit(true, 574.), Room::Instead);
    }

    #[test]
    fn a_task_is_named_without_its_requirements() {
        assert_eq!(plain_name("Page shell (S3, V1)"), "Page shell");
        assert_eq!(plain_name("Task 4: Page shell (S1 to S9)"), "Task 4: Page shell");
        assert_eq!(plain_name("Page shell (S3) and rows"), "Page shell (S3) and rows");
        assert_eq!(plain_name("Page shell (light and dark)"), "Page shell (light and dark)");
    }

    #[test]
    fn active_tasks_come_first_and_the_rest_by_lane() {
        let f = flow(LANES);
        let l = lists(&f);
        assert_eq!(ns(&l.active), [3, 5, 6]);
        assert_eq!(working(&l), 2);
        let next: Vec<_> = l.next.iter().map(|(lane, ts)| (*lane, ns(ts))).collect();
        assert_eq!(next, [("Chat", vec![4]), ("After the others", vec![7])]);
        assert_eq!(ns(&l.done), [2, 1]);
    }

    #[test]
    fn a_task_says_who_works_on_it_and_what_they_do() {
        let f = flow(LANES);
        let l = lists(&f);
        assert_eq!(
            line(l.active[0], Some("Running the tests"), true),
            "Main agent · Running the tests"
        );
        assert_eq!(line(l.active[0], None, true), "Main agent · Evaluating");
        // A failed check says more than the latest step.
        assert_eq!(
            line(l.active[1], Some("Editing a.rs"), true),
            "Helper 1 · Round 2 of 3, 2 of 9 checks failed"
        );
        let mut started = l.active[2].clone();
        started.state = FlowState::Started;
        assert_eq!(line(&started, None, true), "Helper done, waiting to merge");
        assert_eq!(line(&started, None, false), "Started, no agent on it now");
        let shown = flow("a merged task shows its commits, or why there are none");
        let lines: Vec<_> = lists(&shown).done.iter().map(|t| line(t, None, true)).collect();
        assert_eq!(lines, ["No commit: It only measures.", "2 commits", ""]);
    }

    #[test]
    fn a_pause_says_why_and_when_it_ends() {
        let f = flow(LANES);
        let paused = |why: &str, more: Value| {
            let mut v = json!({ "state": "paused", "why": why });
            v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            told(v, &f)
        };
        let at = clock(1_800_000_000_000);
        let next = json!({ "nextAt": 1_800_000_000_000_i64, "retries": 2 });
        assert_eq!(
            paused("Approve the spec: Build all", json!({})).0,
            "Ready to build · 7 tasks"
        );
        assert_eq!(
            paused("Waiting for the 5-hour reset at 18:01", next.clone()),
            (
                format!("Paused · continues at {at}"),
                "2 of 7 done. Goes on by itself.".into()
            )
        );
        assert_eq!(
            paused("Retrying at 16:20, connection failed", next),
            (
                format!("Tries again at {at}"),
                "Connection failed. Second try of 3.".into()
            )
        );
        // Resume does nothing for an answer that is given on the screens themselves.
        let looks = notice(
            &run(json!({ "state": "paused", "why": "Look at the design" })),
            &f,
            false,
        )
        .unwrap();
        assert_eq!((looks.act, looks.needs), (Some(Act::Design), true));
        assert_eq!(notice(&run(json!({ "state": "running" })), &f, false), None);
        // An answer lets the build go on, so Resume would only be in its way.
        let stuck = run(json!({ "state": "paused", "why": "waiting for your approval" }));
        assert_eq!(notice(&stuck, &f, true), None);
        let blocked = flow("a blocked task needs you and says what was asked");
        let v = json!({ "state": "paused", "why": "Needs you: a task is blocked" });
        assert_eq!(told(v, &blocked), ("Task 2 is blocked".into(), "Which colour?".into()));
    }

    #[test]
    fn every_place_says_the_same_state() {
        let f = flow(LANES);
        let said = |at: &str, why: &str, asks: bool| state(&run(json!({ "state": at, "why": why })), &f, asks);
        assert_eq!(said("running", "", false), Stand::Running);
        assert_eq!(said("running", "", true), Stand::Waiting);
        assert_eq!(
            said("paused", "Waiting for the 5-hour reset at 18:01", false),
            Stand::Paused
        );
        assert_eq!(said("paused", "Approve the spec: Build all", false), Stand::Waiting);
        assert_eq!(
            said("paused", "Needs you: the task stalled twice", false),
            Stand::Waiting
        );
        assert_eq!(said("paused", BLOCKED, false), Stand::Blocked);
        assert_eq!(said("done", "you stopped it", false), Stand::Done);
    }

    #[test]
    fn build_all_waits_for_unsent_comments() {
        let waits = "Build all waits until your comment is sent or removed";
        let waiting = json!({
            "state": "paused",
            "why": "Approve the spec: Build all",
            "design": { "slug": "refunds", "path": null, "at": 1 },
            "comments": [{ "about": "It lists all shops.", "text": "Only the open ones" }],
            "waits": waits,
        });
        let f = flow(LANES);
        let run = run(waiting);
        let n = notice(&run, &f, false).unwrap();
        assert_eq!((n.act, n.sub.as_str(), n.start), (Some(Act::Send(1)), waits, false));
        assert_eq!(Act::Send(1).label(), "Send 1 comment");
        assert_eq!(strip(&run, &f), waits);
    }

    #[test]
    fn a_pause_says_what_still_runs() {
        let both = flow(LANES);
        let mut one = both.clone();
        let mut none = both.clone();
        let stop = |f: &mut BuildFlow, most: usize| {
            let on = f.lanes.iter_mut().flat_map(|l| &mut l.tasks);
            on.filter(|t| t.state == FlowState::Working)
                .take(most)
                .for_each(|t| t.state = FlowState::Started);
        };
        stop(&mut one, 1);
        stop(&mut none, 2);
        let paused = run(json!({ "state": "paused", "why": "Paused by you" }));
        let soon = run(json!({ "state": "running", "pausing": true, "why": "Pausing after this task" }));
        for (r, f, words) in [
            (&paused, &both, "Pausing · 2 tasks finish first"),
            (&paused, &one, "Pausing · 1 task finishes first"),
            (&paused, &none, "Paused"),
            (&soon, &both, "Pausing · 2 tasks finish first"),
            (&soon, &none, "Pausing"),
        ] {
            assert_eq!(state(r, f, false).words(), words);
            assert_eq!(strip(r, f), words);
        }
    }

    #[test]
    fn a_block_and_a_skipped_task_say_why() {
        let blocked = flow("a blocked task needs you and says what was asked");
        let stuck = run(json!({ "state": "paused", "why": BLOCKED }));
        assert_eq!(strip(&stuck, &blocked), "Blocked · Task 2: Which colour?");
        let f = flow("a task set aside is counted and says why");
        let aside = lists(&f).aside;
        assert_eq!(line(aside[0], None, false), "Skipped: sent 3 times, not done");
        let over = json!({ "state": "done", "why": "1 of 2 done, 1 skipped" });
        assert_eq!(told(over, &f).1, "Skipped: sent 3 times, not done.");
    }

    #[test]
    fn the_end_counts_tasks_and_commits() {
        let f = flow("a merged task shows its commits, or why there are none");
        let tally = format!("{} of {} done", f.merged, f.total);
        let v = json!({ "state": "done", "why": "3 of 3 done, checks passed", "check": { "result": "passed" } });
        assert_eq!(strip(&run(v.clone()), &f), "Done · checks pass");
        assert_eq!(told(v, &f), (format!("{tally} · checks pass"), "2 commits.".into()));
        let v = json!({ "state": "done", "why": "3 of 3 done" });
        assert_eq!(strip(&run(v), &f), "Done");
        let v = json!({ "state": "done", "why": "you stopped it" });
        assert_eq!(strip(&run(v.clone()), &f), "Stopped by you");
        assert_eq!(told(v, &f).0, format!("Stopped by you · {tally}"));
        let v = json!({ "state": "done", "why": "Weekly usage reached 95%: 3 of 5 done, not checked" });
        assert_eq!(told(v, &f).0, format!("Weekly usage reached 95% · {tally}"));
    }

    #[test]
    fn n_more_never_stands_for_one_row() {
        assert_eq!([1, 2, 3, 4, 5].map(lane_shown), [1, 2, 3, 2, 2]);
    }

    #[test]
    fn a_helper_is_known_by_its_task() {
        assert!(names_task("Task 9: Header", Some(9)));
        assert!(!names_task("Task 19: Header", Some(9)));
        assert!(!names_task("Find the callers", None));
        assert!(!names_task("Taské", None));
    }

    #[test]
    fn a_helpers_work_is_its_own_events_only() {
        let events: Vec<ChatEvent> = serde_json::from_value(json!([
            { "kind": "assistant", "id": "m", "text": "Main", "at": 1 },
            { "kind": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "ls" }, "at": 2, "parent": "h1" },
            { "kind": "tool_result", "id": "r1", "toolUseId": "t1", "at": 3, "parent": "h1" },
            { "kind": "assistant", "id": "o", "text": "Other", "at": 4, "parent": "h2" },
            { "kind": "assistant", "id": "a", "text": "It draws.", "at": 5, "parent": "h1" },
        ]))
        .unwrap();
        let steps = Work::Steps {
            key: "work:t1".into(),
            words: "Ran 1 command".into(),
            failed: 0,
            steps: vec!["Bash  Listed files".into()],
        };
        let text = Work::Text {
            key: "a".into(),
            text: "It draws.".into(),
        };
        assert_eq!(work(&events, "h1", true, "/repo"), [steps, text]);
        assert_eq!(last_step(&events, "h1", "/repo").as_deref(), Some("Bash Listed files"));
        assert_eq!(last_step(&events, "h2", "/repo"), None);
    }
}
