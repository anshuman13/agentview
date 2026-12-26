// A build run and its tasks as lanes: the `ChatRun` fields the window reads, and `BuildFlow` of shared/build/flow.ts.
use serde::Deserialize;

use super::RunDesign;

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildRun {
    pub id: String,
    pub kind: String,
    pub chat_id: String,
    // "Build: Refunds".
    pub title: String,
    pub state: String,
    pub why: String,
    pub phase: Option<String>,
    pub progress: Option<String>,
    // The first open task.
    pub task: Option<String>,
    pub spec: Option<String>,
    // When the spec file last changed.
    pub spec_at: Option<f64>,
    pub set_helpers: Option<u32>,
    pub cwd: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    // When a pause that ends by itself does.
    pub next_at: Option<i64>,
    // The waits since the last turn that went well.
    pub retries: u32,
    // It pauses after this task.
    pub pausing: bool,
    // The commit it started from.
    pub base: Option<String>,
    pub check: Option<BuildCheck>,
    // Its screens are designed or were asked about, from before it has a spec.
    pub design: Option<RunDesign>,
    // It runs on the engine, so its page is GET /api/build/run.
    pub engine: bool,
    // Your comments on its spec that are not sent, and why Build all waits for them.
    pub comments: Vec<SpecComment>,
    pub waits: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct SpecComment {
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BuildCheck {
    // passed, failed or none.
    pub result: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FlowStep {
    Build,
    Test,
    Evaluate,
    Merge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FlowState {
    Merged,
    Working,
    // Marked in progress, but no agent is on it now.
    Started,
    // Waits for its test.
    Built,
    Blocked,
    Waiting,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FlowTask {
    pub n: u32,
    pub text: String,
    pub state: FlowState,
    pub agent: Option<String>,
    // The tool call of the helper that works on it.
    #[serde(rename = "agentId")]
    pub agent_id: Option<String>,
    // Only when the spec names it.
    pub step: Option<FlowStep>,
    // "Round 2 of 3: 2 of 9 checks failed".
    #[serde(rename = "loop")]
    pub round: Option<String>,
    pub why: Option<String>,
    // Blocked until the user answers or resumes.
    #[serde(default)]
    pub needs: bool,
    // What a merged task has to show: its commits, or why there are none.
    #[serde(default)]
    pub commits: Vec<TaskCommit>,
    #[serde(rename = "noCommit")]
    pub no_commit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TaskCommit {
    pub hash: String,
    pub subject: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FlowLane {
    // Empty for a spec without headings.
    pub title: String,
    // Starts when the other lanes are done.
    #[serde(default)]
    pub alone: bool,
    pub tasks: Vec<FlowTask>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BuildFlow {
    pub lanes: Vec<FlowLane>,
    pub merged: u32,
    pub total: u32,
}

// One build this chat started, as GET /api/chat/spawned gives it.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SpawnedBuild {
    pub chat_id: Option<String>,
    pub run_id: Option<String>,
    pub session_id: String,
    pub title: String,
    pub state: String,
    pub done: u32,
    pub total: u32,
    pub round: Option<String>,
    // Why Build all has to wait.
    pub waits: Option<String>,
    // The spec's full path.
    pub spec: Option<String>,
}
