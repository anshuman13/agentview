use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ChatEvent {
    User {
        id: String,
        text: String,
        at: i64,
        #[serde(default)]
        stopping: bool,
        #[serde(default)]
        queued: bool,
        #[serde(default)]
        voice: bool,
        #[serde(default)]
        mid_turn: bool,
        #[serde(default)]
        removable: bool,
    },
    Assistant {
        id: String,
        text: String,
        #[serde(default)]
        streaming: bool,
        at: i64,
        parent: Option<String>,
    },
    ToolUse {
        id: String,
        name: String,
        #[serde(default)]
        input: Value,
        #[serde(default)]
        summary: String,
        at: i64,
        parent: Option<String>,
        agent: Option<String>,
    },
    ToolResult {
        id: String,
        tool_use_id: String,
        #[serde(default)]
        text: String,
        #[serde(default)]
        is_error: bool,
        at: i64,
        parent: Option<String>,
        #[serde(default)]
        stopped: bool,
    },
    Result {
        id: String,
        cost_usd: Option<f64>,
        #[serde(default)]
        text: String,
        tokens: Option<Value>,
        #[serde(default)]
        is_error: bool,
        at: i64,
        model: Option<String>,
    },
    System {
        id: String,
        text: String,
        at: i64,
        #[serde(default)]
        error: bool,
        reset: Option<i64>,
        from: Option<String>,
    },
    Status {
        id: String,
        text: String,
        at: i64,
        done: Option<String>,
        #[serde(default)]
        next: Vec<String>,
    },
    Review {
        id: String,
        files: Vec<ReviewFile>,
        result: Option<String>,
        at: i64,
    },
    Blocked {
        id: String,
        rule: String,
        reason: String,
        allowed: bool,
        at: i64,
    },
    Thinking {
        id: String,
        text: String,
        at: i64,
    },
    Agent(Box<AgentEvent>),
    #[serde(other)]
    Other,
}

impl ChatEvent {
    pub fn id(&self) -> Option<&str> {
        match self {
            Self::User { id, .. }
            | Self::Assistant { id, .. }
            | Self::ToolUse { id, .. }
            | Self::ToolResult { id, .. }
            | Self::Result { id, .. }
            | Self::System { id, .. }
            | Self::Status { id, .. }
            | Self::Review { id, .. }
            | Self::Blocked { id, .. }
            | Self::Thinking { id, .. } => Some(id),
            Self::Agent(a) => Some(&a.id),
            Self::Other => None,
        }
    }

    pub fn at(&self) -> i64 {
        match self {
            Self::User { at, .. }
            | Self::Assistant { at, .. }
            | Self::ToolUse { at, .. }
            | Self::ToolResult { at, .. }
            | Self::Result { at, .. }
            | Self::System { at, .. }
            | Self::Status { at, .. }
            | Self::Review { at, .. }
            | Self::Blocked { at, .. }
            | Self::Thinking { at, .. } => *at,
            Self::Agent(a) => a.at,
            Self::Other => 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub id: String,
    pub tool_use_id: String,
    pub description: String,
    pub subagent_type: String,
    pub model: Option<String>,
    #[serde(default)]
    pub background: bool,
    #[serde(default)]
    pub prompt: String,
    pub status: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub progress: Option<String>,
    pub usage: Option<Value>,
    pub at: i64,
    pub parent: Option<String>,
    pub group: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFile {
    pub path: String,
    #[serde(default)]
    pub hunks: Vec<ReviewHunk>,
    #[serde(default)]
    pub created: bool,
    #[serde(default)]
    pub binary: bool,
    #[serde(default)]
    pub large: bool,
    pub state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ReviewHunk {
    pub line: u32,
    pub del: Vec<String>,
    pub add: Vec<String>,
    pub state: Option<String>,
}
