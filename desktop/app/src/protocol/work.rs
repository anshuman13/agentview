// All work of a chat: `WorkRow` and `WorkPage` of shared/protocol.ts.
use serde::Deserialize;

use super::ChatEvent;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkKind {
    Agent,
    Command,
    Side,
    Build,
    // The chat from before a /clear.
    Earlier,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkState {
    Needs,
    Running,
    Failed,
    Stopped,
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkRow {
    // The tool call of an agent or command, the session of the rest.
    pub id: String,
    pub kind: WorkKind,
    pub title: String,
    pub state: WorkState,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    // The live chat of a side chat or build.
    pub chat: Option<String>,
    // It can be stopped.
    #[serde(default)]
    pub stop: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkPage {
    pub row: WorkRow,
    // A command: what it ran and printed. `cut`: the text is only the first part.
    pub command: Option<String>,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub cut: bool,
    // An agent: what it was asked and what it said at the end.
    pub prompt: Option<String>,
    pub report: Option<String>,
    // The steps of an agent, or the transcript of an earlier part, and how many are before them.
    #[serde(default)]
    pub events: Vec<ChatEvent>,
    #[serde(default)]
    pub earlier: u64,
}
