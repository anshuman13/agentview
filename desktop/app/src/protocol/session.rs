use super::ChatEvent;
use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerState {
    pub session: SessionInfo,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub events: Vec<ChatEvent>,
    #[serde(default)]
    pub pending: Vec<PendingRequest>,
    #[serde(default)]
    pub recent_files: Vec<String>,
    // Events left out of a tail init; absent when the state is full.
    pub earlier: Option<u64>,
}

// SessionInfo, and the SessionUpdate merge: a field left out stays as held.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub session_id: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub cwd: Option<String>,
    pub running: Option<bool>,
    pub compacting: Option<bool>,
    pub stopping: Option<bool>,
    pub permission_mode: Option<String>,
    pub provider: Option<String>,
    pub read_only: Option<bool>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum PendingRequest {
    Question {
        id: String,
        questions: Vec<PendingQuestion>,
    },
    Permission {
        id: String,
        tool_name: String,
        title: String,
        detail: Option<String>,
        #[serde(default)]
        input: Value,
        #[serde(default)]
        can_always_allow: bool,
        #[serde(default)]
        confirm_first: bool,
    },
}

impl PendingRequest {
    pub fn id(&self) -> &str {
        match self {
            Self::Question { id, .. } | Self::Permission { id, .. } => id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingQuestion {
    pub question: String,
    #[serde(default)]
    pub header: String,
    #[serde(default)]
    pub multi_select: bool,
    pub options: Vec<PendingOption>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct PendingOption {
    pub label: String,
    #[serde(default)]
    pub description: String,
    pub preview: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveChat {
    pub id: String,
    pub session_id: Option<String>,
    pub first_session: Option<String>,
    pub spawned_by: Option<String>,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub running: bool,
    #[serde(default)]
    pub agents: u32,
    #[serde(default)]
    pub pending: u32,
    pub ask: Option<String>,
    pub request: Option<PendingRequest>,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub last_active: i64,
    #[serde(default)]
    pub stalled: bool,
    #[serde(default)]
    pub failed: bool,
    pub model: Option<String>,
    pub provider: Option<String>,
    pub last: Option<String>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RestartWait {
    pub id: String,
    pub title: String,
    pub why: String,
}
