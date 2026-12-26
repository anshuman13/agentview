// shared/protocol.ts in Rust: the fields the window reads, with a catch-all where a shape is wide.
mod build;
mod client;
mod design;
mod events;
mod findings;
mod flow;
mod session;
mod work;

pub use build::{
    BuildAct, BuildAnswer, BuildAsk, BuildDecision, BuildFix, BuildNeeds, BuildPart, BuildPlan, BuildProblem,
    BuildScreen, BuildState, BuildStep, BuildSummary, BuildTask, BuildTranscript, BuildTry, BuildView, FeatureState,
    NightEvent, NightQuestion, NotBuilt, PlanAct, PlanDecision, PlanNight, PlanPart, PlanScreen, PlanSubtask, PlanTask,
    RealScreen, ScreenBack, ScreenCompared, ScreenDrawing, TaskState,
};
pub use client::ClientMessage;
pub use design::{
    BeforePicture, BuildDesign, BuiltPicture, CardSketch, DesignAct, DesignDifference, DesignNote, DesignScreen,
    DesignStage, DesignVersion, DrawState, LinkableSketch, RunDesign, ScreenVersion, SketchAct, SketchDrawing,
    VersionNotes,
};
pub use events::{AgentEvent, ChatEvent, ReviewFile, ReviewHunk, Sending};
pub use findings::{Finding, FoundCode, ReviewFindings};
pub use flow::{BuildFlow, BuildRun, FlowLane, FlowState, FlowStep, FlowTask, SpawnedBuild, TaskCommit};
pub use session::{
    DangerPart, LiveChat, PendingOption, PendingQuestion, PendingRequest, RestartWait, ServerState, SessionInfo,
};
pub use work::{WorkKind, WorkPage, WorkRow, WorkState};

use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::Mutex;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ServerMessage {
    Init {
        state: Box<ServerState>,
        boot: Option<i64>,
        protocol: Option<String>,
    },
    Findings {
        review: ReviewFindings,
    },
    Event {
        event: ChatEvent,
    },
    // Text added to a streaming assistant event that starts at `offset` (UTF-16 units, as JS counts) of its text.
    Append {
        id: String,
        offset: usize,
        text: String,
    },
    Status {
        text: String,
    },
    Pending {
        request: PendingRequest,
    },
    Resolved {
        id: String,
    },
    FileChanged {
        path: String,
        source: String,
    },
    OpenFile {
        path: String,
        line: Option<u32>,
    },
    // A merge into the held SessionInfo: fields left out are unchanged.
    Session {
        session: Box<SessionInfo>,
    },
    Live {
        chats: Vec<LiveChat>,
    },
    // A row's marks changed; `session_id` is the row, which may be a closed chat.
    Seen {
        session_id: String,
        unseen: bool,
        failed: bool,
    },
    // The sessions of every pinned and every muted chat, after one of them changed on some device.
    Pins {
        pins: Vec<String>,
        mutes: Vec<String>,
    },
    Runs {
        runs: Vec<BuildRun>,
    },
    Attention {
        items: Vec<Value>,
    },
    Restarting {
        #[serde(default)]
        waiting_on: Vec<RestartWait>,
    },
    RestartCancelled {
        text: String,
    },
    AppUpdate,
    // A version of a task's sketch is being drawn, was drawn or failed.
    Sketch {
        card: String,
        slug: String,
        screen: String,
    },
    PhoneAlarm {},
    // A chat asks which page is open beside it; the window answers with `LookAtPageResult`.
    LookAtPage {
        id: String,
        chat: String,
        #[serde(default)]
        picture: bool,
    },
    Error {
        text: String,
    },
    #[serde(other)]
    Unknown,
}

static LOGGED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

// One SSE data payload: None when it is not JSON or a known type has a bad shape. An unknown type is logged once.
pub fn parse_message(data: &str) -> Option<ServerMessage> {
    match serde_json::from_str::<ServerMessage>(data) {
        Ok(ServerMessage::Unknown) => {
            let kind = serde_json::from_str::<Value>(data)
                .ok()
                .and_then(|v| v.get("type").and_then(Value::as_str).map(str::to_owned))
                .unwrap_or_default();
            let mut logged = LOGGED.lock().unwrap_or_else(|e| e.into_inner());
            if logged.get_or_insert_with(HashSet::new).insert(kind.clone()) {
                log::warn!("unknown server message type {kind:?}");
            }
            None
        }
        Ok(m) => Some(m),
        Err(e) => {
            log::warn!("bad server message: {e}");
            None
        }
    }
}

// GET /api/chat/events: events before, around or after an id, and how many are still before and after them.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Earlier {
    #[serde(default)]
    pub events: Vec<ChatEvent>,
    #[serde(default)]
    pub earlier: u64,
    #[serde(default)]
    pub later: u64,
}

// GET /api/chat/find: a message of the whole chat with every word of a search, and a line of it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct FindHit {
    pub id: String,
    // "user" or "assistant".
    pub who: String,
    pub text: String,
    #[serde(default)]
    pub at: i64,
}

// GET /api/rewind/preview: the files that change when the chat goes back. No `files` means they are not known.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct RewindPreview {
    pub error: Option<String>,
    pub files: Option<Vec<String>>,
    pub note: Option<String>,
}

// GET /api/review/changed: the files that bringing undone changes back would write over.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ChangedSince {
    pub files: Vec<String>,
}

// GET /api/chat/days: the first message of a day.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ChatDay {
    pub id: String,
    #[serde(default)]
    pub at: i64,
}

#[cfg(test)]
mod tests;
