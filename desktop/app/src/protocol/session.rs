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
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    #[serde(default)]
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

impl SessionInfo {
    // A `session` message over the held info: fields it carries replace, the rest stay.
    pub fn merge(&mut self, update: SessionInfo) {
        fn take<T>(held: &mut Option<T>, new: Option<T>) {
            if new.is_some() {
                *held = new;
            }
        }
        if !update.id.is_empty() {
            self.id = update.id;
        }
        take(&mut self.session_id, update.session_id);
        take(&mut self.model, update.model);
        take(&mut self.effort, update.effort);
        take(&mut self.cwd, update.cwd);
        take(&mut self.running, update.running);
        take(&mut self.compacting, update.compacting);
        take(&mut self.stopping, update.stopping);
        take(&mut self.permission_mode, update.permission_mode);
        take(&mut self.provider, update.provider);
        take(&mut self.read_only, update.read_only);
        self.rest.extend(update.rest);
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum PendingRequest {
    Question {
        id: String,
        questions: Vec<PendingQuestion>,
        until: Option<i64>,
        deadline: Option<i64>,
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
        cant_undo: Option<CantUndo>,
        // For a plan: the chat changed files without asking before it planned.
        changes: Option<bool>,
        until: Option<i64>,
        deadline: Option<i64>,
    },
}

/// What can't be undone in the command of a permission. `at` counts UTF-16 units of the command.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CantUndo {
    pub parts: Vec<DangerPart>,
    pub says: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct DangerPart {
    pub at: usize,
    pub text: String,
}

impl PendingRequest {
    pub fn id(&self) -> &str {
        match self {
            Self::Question { id, .. } | Self::Permission { id, .. } => id,
        }
    }

    // No later time to answer it is any use.
    pub fn deadline(&self) -> Option<i64> {
        match self {
            Self::Question { deadline, .. } | Self::Permission { deadline, .. } => *deadline,
        }
    }

    // Takes out until when you put it off, so that it reads the same once it asks again.
    pub fn take_until(&mut self) -> Option<i64> {
        match self {
            Self::Question { until, .. } | Self::Permission { until, .. } => until.take(),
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

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveChat {
    pub id: String,
    pub session_id: Option<String>,
    pub first_session: Option<String>,
    pub spawned_by: Option<String>,
    // It is archived and open to read.
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub cwd: String,
    // The chat's own worktree; the file and git routes use it.
    pub work_dir: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub running: bool,
    #[serde(default)]
    pub agents: u32,
    // Commands left running in the background that the chat waits for.
    #[serde(default)]
    pub commands: u32,
    #[serde(default)]
    pub pending: u32,
    // It has a request you put off until then.
    pub later: Option<i64>,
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
    // A turn ended since the chat was last on a screen, or it was marked as unread.
    #[serde(default)]
    pub unseen: bool,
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
