// How far each task of a feature is, and whether it can be paused. The phone has the same in FeatureLogic.kt.
use crate::chat::build::plain_name;
use crate::protocol::{BuildPart, BuildState, BuildStep, BuildTask, BuildView, FeatureState, NotBuilt, TaskState};

const REVIEW: &str = "Review";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    Waiting,
    Working,
    NeedsYou,
    NotBuilt,
    Done,
}

// A row of the feature's list. word: only for what goes on, is paused, left out or needs you.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkRow {
    pub n: u32,
    pub name: String,
    pub mark: Mark,
    pub word: Option<&'static str>,
}

impl WorkRow {
    // Its mark in words, where it has no word of its own.
    pub fn status(&self) -> &'static str {
        self.word.unwrap_or(match self.mark {
            Mark::Waiting => "Waiting",
            Mark::Working => "Building",
            Mark::NeedsYou => "Needs you",
            Mark::NotBuilt => "Not built",
            Mark::Done => "Done",
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hold {
    Pause,
    Resume,
}

fn over(view: &BuildView) -> bool {
    super::super::rules::over(view.sum.state)
}

// A build with one feature opens on it.
pub fn only_feature(view: &BuildView) -> Option<&BuildPart> {
    match view.parts.as_slice() {
        [one] => Some(one),
        _ => None,
    }
}

// asks: something of it waits for you.
fn row(n: u32, name: &str, state: TaskState, asks: bool, word: Option<&'static str>) -> WorkRow {
    let (mark, word) = match state {
        _ if asks => (Mark::NeedsYou, Some("Needs you")),
        TaskState::Blocked => (Mark::NeedsYou, Some("Needs you")),
        TaskState::Done => (Mark::Done, None),
        TaskState::Aside => (Mark::NotBuilt, word),
        TaskState::Paused => (Mark::Waiting, word),
        _ if word.is_some() => (Mark::Working, word),
        _ => (Mark::Waiting, None),
    };
    let name = name.to_owned();
    WorkRow { n, name, mark, word }
}

// None for a task that has not started.
fn task_word(state: TaskState) -> Option<&'static str> {
    match state {
        TaskState::Waiting | TaskState::Unknown => None,
        TaskState::Building => Some("Building"),
        TaskState::Paused => Some("Paused"),
        TaskState::Ready => Some("Waits for its merge"),
        TaskState::Merging => Some("Merging"),
        TaskState::Checking => Some("Testing"),
        TaskState::Blocked => Some("Needs you"),
        TaskState::Aside => Some("Left out"),
        TaskState::Done => Some("Done"),
    }
}

fn missing_word(it: &NotBuilt) -> &'static str {
    if it.out { "Left out" } else { "Not built" }
}

fn mends(t: &BuildTask) -> Option<u32> {
    t.fix.as_ref()?.task
}

// The fix a task waits for.
fn open_fix(view: &BuildView, n: u32) -> Option<&BuildTask> {
    let mut fixes = view.tasks.iter().rev();
    fixes.find(|t| mends(t) == Some(n) && t.state != TaskState::Done)
}

// One of the task's screens is built again.
fn sent_back(view: &BuildView, n: u32) -> bool {
    let fixes = |n: &u32| view.tasks.iter().any(|t| t.n == *n && t.fix.is_some());
    let mut back = view.screens.iter().filter(|s| s.back.is_some());
    back.any(|s| s.tasks.iter().rev().find(|n| !fixes(n)) == Some(&n))
}

fn fix_word(view: &BuildView, state: TaskState) -> Option<&'static str> {
    match state {
        TaskState::Paused | TaskState::Aside => task_word(state),
        TaskState::Waiting if over(view) => None,
        _ => Some("Fixing"),
    }
}

fn task_row(view: &BuildView, t: &BuildTask, asks: &[u32]) -> WorkRow {
    let name = plain_name(&t.text);
    let fix = open_fix(view, t.n);
    let asked = asks.contains(&t.n) || fix.is_some_and(|f| asks.contains(&f.n));
    if let Some(missing) = fix.unwrap_or(t).not_built.as_ref().filter(|_| !asked) {
        let word = if fix.is_some() && !missing.out {
            "Not fixed"
        } else {
            missing_word(missing)
        };
        return WorkRow {
            n: t.n,
            name: name.to_owned(),
            mark: Mark::NotBuilt,
            word: Some(word),
        };
    }
    if fix.is_none() && !sent_back(view, t.n) {
        return row(t.n, name, t.state, asked, task_word(t.state));
    }
    let state = fix.map_or(TaskState::Waiting, |f| f.state);
    row(t.n, name, state, asked, fix_word(view, state))
}

fn tasks_of<'a>(view: &'a BuildView, part: &BuildPart) -> Vec<&'a BuildTask> {
    let task = |n: &u32| view.tasks.iter().find(|t| t.n == *n);
    part.tasks.iter().filter_map(task).collect()
}

// The checks and reviews of a feature.
pub fn feature_steps<'a>(view: &'a BuildView, part: &'a BuildPart) -> impl DoubleEndedIterator<Item = &'a BuildStep> {
    let own =
        move |s: &&BuildStep| s.feature.as_ref() == Some(&part.id) && matches!(s.kind.as_str(), "check" | "review");
    view.steps.iter().filter(own)
}

// The check and the review of a feature are one row, while they go on or ask. It goes on while something is fixed, as
// the review looks again after that.
fn review_row(view: &BuildView, part: &BuildPart, asks: &[u32]) -> Option<WorkRow> {
    let step = feature_steps(view, part).next_back()?;
    let at = |state, asks, word| Some(row(step.n, REVIEW, state, asks, Some(word)));
    if step.state == "done" {
        let ended = |t: &BuildTask| matches!(t.state, TaskState::Done | TaskState::Aside);
        if tasks_of(view, part).iter().all(|t| t.fix.is_none() || ended(t)) {
            return None;
        }
        return match view.sum.state {
            BuildState::Paused => at(TaskState::Paused, false, "Paused"),
            _ => at(TaskState::Building, false, "Reviewing"),
        };
    }
    let asks = asks.contains(&step.n);
    match step.state.as_str() {
        "blocked" => at(TaskState::Blocked, asks, "Needs you"),
        _ if view.sum.state == BuildState::Paused => at(TaskState::Paused, asks, "Paused"),
        _ if step.kind == "check" => at(TaskState::Building, asks, "Testing"),
        _ => at(TaskState::Building, asks, "Reviewing"),
    }
}

// Its tasks, then its review. asks: the places of what waits for you.
pub fn work_rows(view: &BuildView, part: &BuildPart, asks: &[u32]) -> Vec<WorkRow> {
    let tasks = tasks_of(view, part).into_iter().filter(|t| mends(t).is_none());
    let review = if over(view) { None } else { review_row(view, part, asks) };
    tasks.map(|t| task_row(view, t, asks)).chain(review).collect()
}

// Pause or Resume on the feature's page. asks: a question stands there, and only its answer goes on with it.
pub fn hold(view: &BuildView, part: &BuildPart, asks: bool) -> Option<Hold> {
    // Nothing goes on with a feature that is not all built.
    let stuck = || {
        let works = |r: &WorkRow| r.mark == Mark::Working;
        part.not_built.is_some() && !work_rows(view, part, &[]).iter().any(works)
    };
    match part.state {
        _ if over(view) => None,
        FeatureState::Done => None,
        FeatureState::Paused => Some(Hold::Resume),
        _ if asks || stuck() => None,
        _ => Some(Hold::Pause),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{BuildFix, BuildSummary};

    // A task: its place, its state, what it mends and why it is not built.
    #[derive(serde::Deserialize)]
    struct Task(
        u32,
        TaskState,
        #[serde(default)] Option<BuildFix>,
        #[serde(default)] Option<NotBuilt>,
    );

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        name: String,
        state: BuildState,
        feature: FeatureState,
        asks: Vec<u32>,
        not_built: Option<NotBuilt>,
        tasks: Vec<Task>,
        // The place, kind, state and feature of each.
        steps: Vec<(u32, String, String, Option<String>)>,
        rows: Vec<(String, String, Option<String>)>,
        hold: Option<String>,
    }

    fn view(case: &Case) -> BuildView {
        let tasks = case.tasks.iter().map(|Task(n, state, fix, not_built)| BuildTask {
            n: *n,
            text: format!("Task {n}"),
            state: *state,
            fix: fix.clone(),
            not_built: not_built.clone(),
            ..Default::default()
        });
        let steps = case.steps.iter().map(|(n, kind, state, feature)| BuildStep {
            n: *n,
            kind: kind.clone(),
            state: state.clone(),
            feature: feature.clone(),
            ..Default::default()
        });
        let part = BuildPart {
            id: "a".into(),
            state: case.feature,
            tasks: case.tasks.iter().map(|t| t.0).collect(),
            not_built: case.not_built.clone(),
            ..Default::default()
        };
        BuildView {
            sum: BuildSummary {
                state: case.state,
                ..Default::default()
            },
            parts: vec![part],
            tasks: tasks.collect(),
            steps: steps.collect(),
            ..Default::default()
        }
    }

    // The phone reads the same list.
    #[test]
    fn the_rows_and_pause_of_a_feature() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/build-feature.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases {
            let view = view(&case);
            let got = work_rows(&view, &view.parts[0], &case.asks).into_iter().map(|r| {
                let mark = match r.mark {
                    Mark::Waiting => "waiting",
                    Mark::Working => "working",
                    Mark::NeedsYou => "needs",
                    Mark::NotBuilt => "out",
                    Mark::Done => "done",
                };
                (r.name, mark.to_owned(), r.word.map(str::to_owned))
            });
            assert_eq!(got.collect::<Vec<_>>(), case.rows, "{}", case.name);
            let hold = hold(&view, &view.parts[0], !case.asks.is_empty()).map(|h| format!("{h:?}"));
            assert_eq!(hold, case.hold, "{}", case.name);
        }
    }
}
