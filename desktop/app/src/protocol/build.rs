// The plan of a build and a build on the engine: the `BuildPlan`, `BuildView`, `PlanAct` and `BuildAct` fields the
// window reads and writes. A field that is missing reads as empty and an unknown word as `Unknown`, so a newer server
// never leaves the page blank.
use serde::{Deserialize, Serialize};

use super::{BeforePicture, BuiltPicture, ChatEvent, DesignDifference, DesignNote, DesignVersion, VersionNotes};

// GET /api/build/plan.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildPlan {
    pub slug: String,
    pub title: String,
    pub goal: String,
    pub at: f64,
    // What Build all sends back, so it only ever approves the plan on show.
    pub rev: String,
    // The path of the full spec in the project.
    pub spec: String,
    pub parts: Vec<PlanPart>,
    // What the agent decided by itself, also the choices of an older plan.
    pub decisions: Vec<PlanDecision>,
    pub untouched: Vec<String>,
    pub note: Option<String>,
    // The command that checks each merge, none for a plan of one small task.
    pub check: Option<String>,
    // No build of the project was started with this check command before.
    pub new_check: bool,
    // Why Build all has to wait.
    pub waits: Option<String>,
    pub approved: bool,
    // Its build has started, so it no longer changes.
    pub started: bool,
    // What its build would look for with Find more work, for you to change.
    pub more: String,
    // What Build overnight still has to ask, one at a time.
    pub before: Vec<NightQuestion>,
    // The Mac runs on its battery now.
    pub battery: bool,
}

// kind: "check", "command" or "question", which also takes your own words. task: the place of the task that needs it,
// and part the id of its part.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct NightQuestion {
    pub id: String,
    pub kind: String,
    pub task: Option<u32>,
    pub part: Option<String>,
    pub needs: BuildNeeds,
}

// Each in one sentence.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct PlanDecision {
    pub id: String,
    pub what: String,
    pub why: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct PlanPart {
    pub id: String,
    pub name: String,
    // One line on what you will notice.
    pub notice: String,
    pub screens: Vec<PlanScreen>,
    pub tasks: Vec<PlanTask>,
    pub proof: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct PlanSubtask {
    pub name: String,
    pub what: String,
    // Its work is committed. Only in a build.
    pub done: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct PlanTask {
    // Its place in the spec's list, which is the order they are built in.
    pub n: u32,
    pub id: String,
    pub name: String,
    // Its text, in markdown.
    pub what: String,
    // The pieces its one agent builds, in this order.
    pub subtasks: Vec<PlanSubtask>,
    pub files: Vec<String>,
    // Ids of the screens it changes.
    pub screens: Vec<String>,
    // Ids of the tasks that come before it.
    pub after: Vec<String>,
    // Built before the other parts, because it is the riskiest.
    pub first: bool,
    pub done: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct PlanScreen {
    pub id: String,
    pub name: String,
    // "desktop" or "phone".
    pub app: String,
    // "new", "layout" or "small".
    pub change: String,
    pub why: String,
    // The file of the screen as it is today, a picture or a page. A new screen has none.
    pub now: Option<String>,
    // The picture it was drawn after.
    pub picture: Option<String>,
    // The version of the plan, none for a small change without a drawing.
    pub version: Option<u32>,
    pub versions: Vec<DesignVersion>,
    // Pinned and not sent yet.
    pub notes: Vec<VersionNotes>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum PlanAct {
    // A change to a part or, with a screen, to its drawing. The unsent notes of that version go along.
    Change {
        #[serde(skip_serializing_if = "Option::is_none")]
        part: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        screen: Option<String>,
        text: String,
    },
    // In place of the unsent notes of that version.
    Notes {
        screen: String,
        version: u32,
        notes: Vec<DesignNote>,
    },
    // The answer to one of `before`.
    Settle {
        question: String,
        answer: String,
    },
    // night: Build overnight, else Build all.
    Approve {
        rev: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        night: Option<PlanNight>,
    },
}

// until: the stop time as HH:MM. more: what to look for when all is built before then, none to stop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlanNight {
    pub until: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub more: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuildState {
    // Another build of the chat goes first.
    Waiting,
    Running,
    // It pauses after the tasks that run.
    Pausing,
    Paused,
    Stopped,
    Done,
    #[default]
    #[serde(other)]
    Unknown,
}

// A build in the switch above the parts.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildSummary {
    pub id: String,
    pub title: String,
    pub state: BuildState,
    pub needs_you: bool,
    pub done: u32,
    pub total: u32,
    pub started_at: i64,
    pub ended_at: Option<i64>,
}

// GET /api/build/run.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildView {
    #[serde(flatten)]
    pub sum: BuildSummary,
    // Every build of the chat, oldest first.
    pub builds: Vec<BuildSummary>,
    pub spec: String,
    // The slug of its plan.
    pub plan: Option<String>,
    // The commit it started from, once a task has.
    pub base: Option<String>,
    // One line: what runs and what comes next.
    pub now: String,
    // A build from a spec without a plan has one part without a name.
    pub parts: Vec<BuildPart>,
    pub tasks: Vec<BuildTask>,
    // The places of the tasks that run, and of those that start next.
    pub running: Vec<u32>,
    pub next: Vec<u32>,
    pub screens: Vec<BuildScreen>,
    // What comes after the last task, newest last.
    pub steps: Vec<BuildStep>,
    // What is still wrong in the features that are done.
    pub problems: Vec<BuildProblem>,
    // The weekly limit is reached, so nothing can be sent back.
    pub full: Option<BuildFull>,
    // Once the build has ended or was stopped.
    pub result: Option<BuildResult>,
    pub check: Option<String>,
    // How many tasks run at once.
    pub helpers: u32,
    // Everything that waits for you, in the order to show it, also what was left open when the build ended.
    pub questions: Vec<BuildAsk>,
    // The stop time.
    pub until: Option<i64>,
    // Why one with a stop time ended or does not go on, or what it still builds after that time.
    pub why: Option<String>,
    // What it looks for when all is built before the stop time.
    pub more: Option<String>,
    // What happened by the clock, oldest first.
    pub night: Vec<NightEvent>,
}

// feature: the one it is about. look: it is about the search for more work.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct NightEvent {
    pub at: i64,
    pub text: String,
    pub feature: Option<String>,
    pub look: bool,
}

// kind: "check" for the check command, where the spec names `line` or none, "task" or "step" for a blocked one, or
// "request" for a permission or question in the chat's `pending`, under the id `request`.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct BuildAsk {
    pub kind: String,
    // The place of the task or step that asks.
    pub task: Option<u32>,
    pub line: Option<String>,
    pub request: Option<String>,
    pub needs: BuildNeeds,
}

// A feature. They are built one after the other.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildPart {
    pub id: String,
    pub name: String,
    // What it does.
    pub text: String,
    pub state: FeatureState,
    pub done: u32,
    pub tasks: Vec<u32>,
    // The ids of its screens.
    pub screens: Vec<String>,
    // What works now, as its tasks said.
    pub works: Vec<String>,
    // The build found it by itself, apart from what you asked for.
    pub found: Option<FoundWork>,
    // Part of it is not built.
    pub not_built: Option<NotBuilt>,
}

// plan: it stayed a plan, with this slug, and has no tasks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct FoundWork {
    pub why: String,
    pub plan: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeatureState {
    // Not started, or left when the build ended.
    Waiting,
    Running,
    // The build stops there until you press Resume.
    Paused,
    Done,
    #[default]
    #[serde(other)]
    Unknown,
}

// Why something was not built. from: when it can go on. out: you left it out. removed: it was built, and you had it taken
// out again. acts: "build_rest" and "set_aside".
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct NotBuilt {
    pub why: String,
    pub from: Option<f64>,
    pub out: bool,
    pub removed: bool,
    pub acts: Vec<String>,
}

// It mends what the check, the review or you found wrong. task: the one whose screen it mends.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BuildFix {
    pub task: Option<u32>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskState {
    Waiting,
    Building,
    // Its agent goes on after Resume.
    Paused,
    // Its agent is done, and it waits for its merge.
    Ready,
    Merging,
    Checking,
    Blocked,
    // You set it aside.
    Aside,
    Done,
    #[default]
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildTask {
    // Its place in the spec's list, from 1.
    pub n: u32,
    pub text: String,
    // What it does and how it is checked, in markdown, empty when the spec does not say.
    pub what: String,
    pub done: String,
    pub subtasks: Vec<PlanSubtask>,
    pub state: TaskState,
    // Why it waits, such as "It comes after task 2".
    pub why: Option<String>,
    pub after: Vec<u32>,
    pub files: Vec<String>,
    // Why it is blocked.
    pub needs: Option<BuildNeeds>,
    // What its agent says it did, and what you can do now.
    pub summary: Option<String>,
    pub works: Option<String>,
    pub commits: Vec<String>,
    pub tries: Vec<BuildTry>,
    // The id in the chat's `pending` of what its agent asks.
    pub request: Option<String>,
    pub fix: Option<BuildFix>,
    pub not_built: Option<NotBuilt>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct BuildNeeds {
    pub text: String,
    pub example: Option<String>,
    // What it wants to run, whole.
    pub command: Option<String>,
    // Without any you write one.
    pub answers: Vec<BuildAnswer>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BuildAnswer {
    pub text: String,
    pub result: String,
}

// One agent session of a task. Without `end` it is the one that works on it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BuildTry {
    pub n: u32,
    pub start: i64,
    pub end: Option<i64>,
    // done, lost, replaced or stopped.
    pub result: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct BuildStep {
    // Over 1000. It opens as a task does, apart from the check, which has no agent.
    pub n: u32,
    // check, review, compare, recap or look, a search for more work.
    pub kind: String,
    // The id of the feature a check or review is about.
    pub feature: Option<String>,
    // Such as "The review".
    pub name: String,
    // running, blocked or done.
    pub state: String,
    // Why it gave no result.
    pub problem: Option<String>,
    // Of a check that is done: passed, failed or none.
    pub result: Option<String>,
    pub needs: Option<BuildNeeds>,
    pub tries: Vec<BuildTry>,
    pub request: Option<String>,
}

// What the review could not get fixed, all of one screen together.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BuildProblem {
    pub id: String,
    // Each in one sentence.
    pub texts: Vec<String>,
    // The build tried to fix it. Without it, it is small and stayed as it was.
    pub serious: bool,
    pub feature: Option<String>,
    // The task whose screen it is.
    pub task: Option<u32>,
}

// from: when there is room again.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct BuildFull {
    pub from: Option<f64>,
}

// A screen the build changes, from its drawing to the real one.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct BuildScreen {
    pub id: String,
    pub name: String,
    pub app: String,
    pub change: String,
    // The id of its part.
    pub part: Option<String>,
    // The tasks that change it.
    pub tasks: Vec<u32>,
    pub drawing: Option<ScreenDrawing>,
    // From before the build, for a change without a drawing.
    pub before: Vec<BeforePicture>,
    pub real: Option<RealScreen>,
    pub compared: Option<ScreenCompared>,
    // You left it as it is.
    pub accepted: bool,
    pub back: Option<ScreenBack>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ScreenDrawing {
    pub version: u32,
    pub file: String,
    pub states: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct RealScreen {
    // A new picture keeps its file name, so it is read again when this changes.
    pub at: f64,
    pub pictures: Vec<BuiltPicture>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ScreenCompared {
    pub differences: Vec<DesignDifference>,
    // Why pictures are missing.
    pub problem: Option<String>,
}

// It is built again with this note and what the review found. task: once the build has it.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ScreenBack {
    pub text: String,
    pub differences: Vec<DesignDifference>,
    pub task: Option<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct BuildResult {
    pub parts: Vec<ResultPart>,
    pub left: Vec<ResultLeft>,
    pub unchecked: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct ResultPart {
    pub id: String,
    pub now: Option<String>,
    // How to try it.
    #[serde(rename = "try")]
    pub how: Option<String>,
}

// Left for you. task: one that is not done.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct ResultLeft {
    pub title: String,
    pub detail: Option<String>,
    pub task: Option<u32>,
}

// One line of the engine's history.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BuildDecision {
    pub at: i64,
    pub task: Option<u32>,
    pub did: String,
    pub why: String,
}

// What a task's agent did, paged as the chat's own events.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct BuildTranscript {
    pub events: Vec<ChatEvent>,
    pub earlier: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum BuildAct {
    // The answer to a blocked task.
    Answer {
        task: u32,
        text: String,
    },
    // Goes to the task's agent, in its own session.
    Message {
        task: u32,
        text: String,
    },
    // The answer about the check command. line: the one you were asked about.
    Check {
        #[serde(skip_serializing_if = "Option::is_none")]
        line: Option<String>,
        run: bool,
    },
    // A screen without a difference needs a note.
    SendBack {
        screen: String,
        text: String,
    },
    // Leave a problem as it is, or have it fixed again.
    Problem {
        id: String,
        again: bool,
    },
    // Leave a task or a feature out. Names one of the two.
    SetAside {
        #[serde(skip_serializing_if = "Option::is_none")]
        task: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        feature: Option<String>,
    },
    // Takes out what the build found by itself and has built.
    Remove {
        feature: String,
    },
    // Goes on with everything that was not built, also after the end.
    BuildRest,
    // A new agent for the task.
    StartOver {
        task: u32,
    },
    // now: stop the agents that work. Without it the build pauses after the tasks that run. With a feature its agents
    // always stop.
    Pause {
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        now: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        feature: Option<String>,
    },
    // Without a feature, where the build stopped.
    Resume {
        #[serde(skip_serializing_if = "Option::is_none")]
        feature: Option<String>,
    },
    Stop,
    // How many tasks run at once.
    Set {
        helpers: u32,
    },
}
