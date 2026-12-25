// How far each feature of a build and each of its tasks is, and whether it can be paused. The phone has the same in
// FeatureLogic.kt.
use crate::chat::build::plain_name;
use crate::protocol::{
    BuildPart, BuildScreen, BuildState, BuildStep, BuildTask, BuildView, FeatureState, NotBuilt, TaskState,
};

const REVIEW: &str = "Review";
const FIX_WAITING: &str = "Fix waiting";
// The kind of a search for more work.
pub const LOOK: &str = "look";
pub const LOOKING: &str = "Looking for more work";
// The checks and reviews have the places over it.
const STEP_FROM: u32 = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    Waiting,
    Working,
    // A plan the build found is made ready.
    Planning,
    NeedsYou,
    NotBuilt,
    Done,
}

// A row of the feature's list. word: only for what goes on, is paused, left out, waits for its fix or needs you.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkRow {
    pub n: u32,
    pub name: String,
    pub mark: Mark,
    pub word: Option<&'static str>,
}

// A row of the build's list. tasks: how many it has, without the fixes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FeatureRow {
    pub id: String,
    pub name: String,
    pub tasks: usize,
    pub mark: Mark,
    pub word: Option<&'static str>,
}

// The mark of a row in words, where it has no word of its own.
pub fn status(mark: Mark, word: Option<&'static str>) -> &'static str {
    word.unwrap_or(match mark {
        Mark::Waiting => "Waiting",
        Mark::Working => "Building",
        Mark::Planning => "Planning",
        Mark::NeedsYou => "Needs you",
        Mark::NotBuilt => "Not built",
        Mark::Done => "Done",
    })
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

// The only feature has the name of the build.
pub fn feature_name<'a>(view: &'a BuildView, part: &'a BuildPart) -> &'a str {
    if view.parts.len() == 1 || part.name.is_empty() {
        &view.sum.title
    } else {
        &part.name
    }
}

// asks: something of it waits for you.
fn row(n: u32, name: &str, state: TaskState, asks: bool, word: Option<&'static str>) -> WorkRow {
    let (mark, word) = match state {
        _ if asks => (Mark::NeedsYou, Some("Needs you")),
        TaskState::Blocked => (Mark::NeedsYou, Some("Needs you")),
        TaskState::Done => (Mark::Done, None),
        TaskState::Aside => (Mark::NotBuilt, word),
        TaskState::Paused | TaskState::Waiting => (Mark::Waiting, word),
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
    if it.removed {
        "Removed"
    } else if it.out {
        "Left out"
    } else {
        "Not built"
    }
}

fn mends(t: &BuildTask) -> Option<u32> {
    t.fix.as_ref()?.task
}

// The fix a task waits for.
fn open_fix(view: &BuildView, n: u32) -> Option<&BuildTask> {
    let mut fixes = view.tasks.iter().rev();
    fixes.find(|t| mends(t) == Some(n) && t.state != TaskState::Done)
}

// The task whose row and page a fix has, else the place itself.
pub fn home_of(view: &BuildView, n: u32) -> u32 {
    let task = view.tasks.iter().find(|t| t.n == n);
    task.and_then(mends).unwrap_or(n)
}

// The feature a check or review is of.
pub fn reviewed_at(view: &BuildView, n: u32) -> Option<&BuildPart> {
    let step = view.steps.iter().find(|s| s.n == n)?;
    view.parts.iter().find(|p| step.feature.as_ref() == Some(&p.id))
}

// The feature a task or step is of. The recap is of none.
pub fn feature_of(view: &BuildView, n: u32) -> Option<&BuildPart> {
    let own = view.parts.iter().find(|p| p.tasks.contains(&n));
    own.or_else(|| reviewed_at(view, n))
}

// Whose agent works on it: that of its fix while there is one, and the review's for its check.
pub fn agent_at(view: &BuildView, n: u32) -> u32 {
    if let Some(part) = reviewed_at(view, n) {
        let review = feature_steps(view, part).rev().find(|s| s.kind == "review");
        return review.map_or(n, |s| s.n);
    }
    open_fix(view, home_of(view, n)).map_or(n, |t| t.n)
}

// The screens of a task that are built again.
pub fn sent_back(view: &BuildView, n: u32) -> Vec<&BuildScreen> {
    let fixes = |n: &u32| view.tasks.iter().any(|t| t.n == *n && t.fix.is_some());
    let own = |s: &&BuildScreen| s.back.is_some() && s.tasks.iter().rfind(|n| !fixes(n)) == Some(&n);
    view.screens.iter().filter(own).collect()
}

fn fix_word(state: TaskState) -> Option<&'static str> {
    match state {
        TaskState::Paused | TaskState::Aside => task_word(state),
        TaskState::Waiting => Some(FIX_WAITING),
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
    // Only a finished task waits for a fix of a screen that was sent back.
    if fix.is_none() && (t.state != TaskState::Done || sent_back(view, t.n).is_empty()) {
        return row(t.n, name, t.state, asked, task_word(t.state));
    }
    let state = fix.map_or(TaskState::Waiting, |f| f.state);
    row(t.n, name, state, asked, fix_word(state))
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

fn step_row(view: &BuildView, s: &BuildStep, asks: bool, name: &str) -> WorkRow {
    let (state, word) = match s.state.as_str() {
        "done" => (TaskState::Done, "Done"),
        "blocked" => (TaskState::Blocked, "Needs you"),
        _ if view.sum.state == BuildState::Paused => (TaskState::Paused, "Paused"),
        _ => (TaskState::Building, step_word(&s.kind)),
    };
    row(s.n, name, state, asks, Some(word))
}

fn step_word(kind: &str) -> &'static str {
    match kind {
        "check" => "Testing",
        "review" => "Reviewing",
        LOOK => "Looking",
        _ => "Running",
    }
}

// The check and the review of a feature are one row. It waits while something is fixed, and looks again after that.
fn review_row(view: &BuildView, part: &BuildPart, asks: &[u32]) -> Option<WorkRow> {
    let step = feature_steps(view, part).next_back()?;
    let ended = |t: &BuildTask| matches!(t.state, TaskState::Done | TaskState::Aside);
    let fixing = || tasks_of(view, part).iter().any(|t| t.fix.is_some() && !ended(t));
    if step.state == "done" && !over(view) && fixing() {
        return Some(row(step.n, REVIEW, TaskState::Waiting, false, None));
    }
    Some(step_row(view, step, asks.contains(&step.n), REVIEW))
}

// Its tasks, then its review while that goes on or asks. asks: the places of what waits for you.
pub fn work_rows(view: &BuildView, part: &BuildPart, asks: &[u32]) -> Vec<WorkRow> {
    let tasks = tasks_of(view, part).into_iter().filter(|t| mends(t).is_none());
    let review = if over(view) { None } else { review_row(view, part, asks) };
    let review = review.filter(|r| r.mark != Mark::Done);
    tasks.map(|t| task_row(view, t, asks)).chain(review).collect()
}

// One of them, on its own page.
pub fn work_row(view: &BuildView, n: u32, asks: &[u32]) -> Option<WorkRow> {
    if let Some(t) = view.tasks.iter().find(|t| t.n == n) {
        return Some(task_row(view, t, asks));
    }
    if let Some(part) = reviewed_at(view, n) {
        return review_row(view, part, asks);
    }
    let step = view.steps.iter().find(|s| s.n == n)?;
    let name = if step.kind == LOOK { LOOKING } else { &step.name };
    Some(step_row(view, step, asks.contains(&n), name))
}

// The tasks a task comes after.
pub fn rows_before(view: &BuildView, n: u32, asks: &[u32]) -> Vec<WorkRow> {
    let Some(task) = view.tasks.iter().find(|t| t.n == n) else {
        return Vec::new();
    };
    let before = view.tasks.iter().filter(|t| task.after.contains(&t.n));
    before.map(|t| task_row(view, t, asks)).collect()
}

// Why nothing goes on with a feature that is not all built.
fn stuck_on<'a>(part: &'a BuildPart, rows: &[WorkRow]) -> Option<&'a NotBuilt> {
    let works = rows.iter().any(|r| r.mark == Mark::Working);
    part.not_built.as_ref().filter(|_| !works)
}

// What goes on in a feature that runs. Its check or review stands last, once its tasks are over.
fn doing(rows: &[WorkRow]) -> (Mark, &'static str) {
    let review = rows.iter().rfind(|r| r.n > STEP_FROM);
    if let Some(word) = review.filter(|r| r.mark == Mark::Working).and_then(|r| r.word) {
        return (Mark::Working, word);
    }
    if rows.iter().any(|r| r.word == Some("Fixing")) {
        return (Mark::Working, "Fixing");
    }
    // Its fix comes after what another feature builds now.
    if review.is_some() && !rows.iter().any(|r| r.mark == Mark::Working) {
        return (Mark::Waiting, FIX_WAITING);
    }
    (Mark::Working, "Building")
}

fn feature_row(view: &BuildView, part: &BuildPart, asks: &[u32]) -> FeatureRow {
    let rows = work_rows(view, part, asks);
    let (mark, word) = if rows.iter().any(|r| r.mark == Mark::NeedsYou) {
        (Mark::NeedsYou, Some("Needs you"))
    } else {
        match (part.state, stuck_on(part, &rows)) {
            (FeatureState::Done, _) => (Mark::Done, None),
            (FeatureState::Paused, _) => (Mark::Waiting, Some("Paused")),
            (_, Some(missing)) => (Mark::NotBuilt, Some(missing_word(missing))),
            (FeatureState::Running, None) => {
                let (mark, word) = doing(&rows);
                (mark, Some(word))
            }
            _ => (Mark::Waiting, None),
        }
    };
    FeatureRow {
        id: part.id.clone(),
        name: feature_name(view, part).to_owned(),
        tasks: tasks_of(view, part).iter().filter(|t| mends(t).is_none()).count(),
        mark,
        word,
    }
}

// Every feature you asked for.
pub fn feature_rows(view: &BuildView, asks: &[u32]) -> Vec<FeatureRow> {
    let own = view.parts.iter().filter(|p| !p.tasks.is_empty() && p.found.is_none());
    own.map(|p| feature_row(view, p, asks)).collect()
}

// What the build found by itself. planning: the slug of the chat's plan that is made ready now.
pub fn found_rows(view: &BuildView, asks: &[u32], planning: Option<&str>) -> Vec<FeatureRow> {
    let found = view.parts.iter().filter_map(|p| Some((p, p.found.as_ref()?)));
    let rows = found.map(|(part, found)| {
        let Some(plan) = found.plan.as_deref() else {
            return feature_row(view, part, asks);
        };
        let (mark, word) = match &part.not_built {
            Some(missing) => (Mark::NotBuilt, missing_word(missing)),
            None if planning == Some(plan) => (Mark::Planning, "Planning"),
            None => (Mark::Waiting, "Plan ready"),
        };
        FeatureRow {
            id: part.id.clone(),
            name: part.name.clone(),
            tasks: 0,
            mark,
            word: Some(word),
        }
    });
    rows.collect()
}

// The search for more work, while it goes on.
pub fn look_row(view: &BuildView, asks: &[u32]) -> Option<WorkRow> {
    let step = view.steps.iter().rfind(|s| s.kind == LOOK && s.state != "done")?;
    (!over(view)).then(|| step_row(view, step, asks.contains(&step.n), LOOKING))
}

// The steps of no feature, such as the recap at the end.
pub fn build_rows(view: &BuildView, asks: &[u32]) -> Vec<WorkRow> {
    if over(view) {
        return Vec::new();
    }
    let open = |s: &&BuildStep| s.feature.is_none() && s.kind != LOOK && s.state != "done";
    let steps = view.steps.iter().filter(open);
    steps.map(|s| step_row(view, s, asks.contains(&s.n), &s.name)).collect()
}

// Pause or Resume on the feature's page. asks: a question stands there, and only its answer goes on with it.
pub fn hold(view: &BuildView, part: &BuildPart, asks: bool) -> Option<Hold> {
    let stuck = || stuck_on(part, &work_rows(view, part, &[])).is_some();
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

    // The place, kind, state and feature of a step.
    type Step = (u32, String, String, Option<String>);
    // The name, mark and word of a row.
    type Line = (String, String, Option<String>);

    fn cases<T: serde::de::DeserializeOwned>(file: &str) -> Vec<T> {
        let path = format!("{}/../../shared/fixtures/{file}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn view(state: BuildState, tasks: &[Task], steps: &[Step], parts: Vec<BuildPart>) -> BuildView {
        let tasks = tasks.iter().map(|Task(n, state, fix, not_built)| BuildTask {
            n: *n,
            text: format!("Task {n}"),
            state: *state,
            fix: fix.clone(),
            not_built: not_built.clone(),
            ..Default::default()
        });
        let steps = steps.iter().map(|(n, kind, state, feature)| BuildStep {
            n: *n,
            kind: kind.clone(),
            state: state.clone(),
            feature: feature.clone(),
            ..Default::default()
        });
        BuildView {
            sum: BuildSummary {
                state,
                ..Default::default()
            },
            parts,
            tasks: tasks.collect(),
            steps: steps.collect(),
            ..Default::default()
        }
    }

    fn line(name: String, mark: Mark, word: Option<&str>) -> Line {
        let mark = match mark {
            Mark::Waiting => "waiting",
            Mark::Working => "working",
            Mark::Planning => "planning",
            Mark::NeedsYou => "needs",
            Mark::NotBuilt => "out",
            Mark::Done => "done",
        };
        (name, mark.to_owned(), word.map(str::to_owned))
    }

    // The phone reads the same list.
    #[test]
    fn the_rows_and_pause_of_a_feature() {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Case {
            name: String,
            state: BuildState,
            feature: FeatureState,
            asks: Vec<u32>,
            not_built: Option<NotBuilt>,
            tasks: Vec<Task>,
            steps: Vec<Step>,
            rows: Vec<Line>,
            hold: Option<String>,
        }
        for case in cases::<Case>("build-feature.json") {
            let part = BuildPart {
                id: "a".into(),
                state: case.feature,
                tasks: case.tasks.iter().map(|t| t.0).collect(),
                not_built: case.not_built,
                ..Default::default()
            };
            let view = view(case.state, &case.tasks, &case.steps, vec![part]);
            let rows = work_rows(&view, &view.parts[0], &case.asks);
            let own: Vec<_> = rows.iter().filter_map(|r| work_row(&view, r.n, &case.asks)).collect();
            assert_eq!(own, rows, "{}", case.name);
            let got = rows.into_iter().map(|r| line(r.name, r.mark, r.word));
            assert_eq!(got.collect::<Vec<_>>(), case.rows, "{}", case.name);
            let hold = hold(&view, &view.parts[0], !case.asks.is_empty()).map(|h| format!("{h:?}"));
            assert_eq!(hold, case.hold, "{}", case.name);
        }
    }

    // The phone reads the same list.
    #[test]
    fn the_features_of_a_build() {
        // Its id, state and tasks, and what else it has.
        #[derive(serde::Deserialize)]
        struct Feature(String, FeatureState, Vec<u32>, #[serde(default)] BuildPart);
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            state: BuildState,
            asks: Vec<u32>,
            tasks: Vec<Task>,
            steps: Vec<Step>,
            features: Vec<Feature>,
            rows: Vec<Line>,
            // The slug of the plan that is made ready, and the rows of what the build found.
            planning: Option<String>,
            #[serde(default)]
            found: Vec<Line>,
        }
        for case in cases::<Case>("build-features.json") {
            let parts = case
                .features
                .into_iter()
                .map(|Feature(id, state, tasks, more)| BuildPart {
                    name: id.clone(),
                    id,
                    state,
                    tasks,
                    ..more
                });
            let view = view(case.state, &case.tasks, &case.steps, parts.collect());
            let mut want = case.rows;
            // The only one has the name of the build.
            if let ([_], [row]) = (view.parts.as_slice(), want.as_mut_slice()) {
                row.0.clear();
            }
            let got = feature_rows(&view, &case.asks).into_iter();
            let got: Vec<_> = got.map(|r| line(r.name, r.mark, r.word)).collect();
            assert_eq!(got, want, "{}", case.name);
            let found = found_rows(&view, &case.asks, case.planning.as_deref()).into_iter();
            let found: Vec<_> = found.map(|r| line(r.name, r.mark, r.word)).collect();
            assert_eq!(found, case.found, "{}", case.name);
        }
    }

    #[test]
    fn a_fix_has_the_page_of_the_task_it_mends() {
        let fix = Some(BuildFix { task: Some(1) });
        let tasks = [
            Task(1, TaskState::Done, None, None),
            Task(2, TaskState::Building, fix, None),
        ];
        let step = |n, kind: &str| (n, kind.to_owned(), "done".to_owned(), Some("a".to_owned()));
        let part = BuildPart {
            id: "a".into(),
            tasks: vec![1, 2],
            ..Default::default()
        };
        let steps = [step(1001, "check"), step(1002, "review"), step(1003, "check")];
        let mut view = view(BuildState::Running, &tasks, &steps, vec![part]);
        assert_eq!((home_of(&view, 2), agent_at(&view, 1)), (1, 2));
        // A check has no agent of its own.
        assert_eq!(agent_at(&view, 1003), 1002);
        view.tasks[1].state = TaskState::Done;
        assert_eq!(agent_at(&view, 1), 1);
    }
}
