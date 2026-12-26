use serde::Serialize;
use std::collections::BTreeMap;

// The ClientMessage types the window sends to POST /api/cmd.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ClientMessage {
    Prompt {
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
    },
    Queue {
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
    },
    // Stops the running turn and sends.
    Steer {
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
    },
    SendNow {
        id: String,
    },
    Unqueue {
        id: String,
    },
    UnqueueAll {
        ids: Vec<String>,
    },
    Requeue {
        ids: Vec<String>,
    },
    ChangeQueued {
        id: String,
        text: String,
    },
    Answer {
        id: String,
        answers: BTreeMap<String, String>,
    },
    Permission {
        id: String,
        allow: bool,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        always: bool,
        // Why not, for the agent.
        #[serde(skip_serializing_if = "Option::is_none")]
        note: Option<String>,
        // It was read to its end, without which one that can't be undone is not allowed.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        read: bool,
        // Whether it changes files without asking after a plan.
        #[serde(skip_serializing_if = "Option::is_none")]
        changes: Option<bool>,
    },
    // Puts a request off until then.
    Later {
        id: String,
        until: i64,
    },
    // Stops a sub-agent or a command that runs in the background.
    // Takes the chat and its files back to before the prompt.
    Rewind {
        id: String,
    },
    UndoRewind,
    StopTask {
        tool_use_id: String,
    },
    AllowBlocked {
        id: String,
    },
    // Keeps or undoes the chat's changes: all of them, one file's, or one hunk of a file.
    Review {
        id: String,
        action: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        file: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        hunk: Option<usize>,
    },
    // Brings a review's undone changes back. over: the files changed since that may be written over.
    BringBack {
        id: String,
        over: Vec<String>,
    },
    // Pauses, resumes or stops a run.
    Run {
        run: String,
        op: &'static str,
    },
    // Sends the comments on the spec of a build that the server holds.
    Comments {
        run: String,
        send: bool,
    },
    Interrupt,
    // Sends the last prompt again after a failed turn.
    Retry,
    SetModel {
        model: String,
    },
    SetEffort {
        effort: String,
    },
    SetAccount {
        account: String,
    },
    SetPermissionMode {
        mode: String,
    },
    // Shows what each turn changed, to keep or undo.
    SetReview {
        on: bool,
    },
    SetOutputStyle {
        style: String,
    },
    View {
        id: String,
    },
    Close {
        id: String,
    },
    // Opens a saved chat; its init comes on the stream.
    OpenSession {
        session_id: String,
    },
    // A new chat in the profile's Ask folder that starts with `text`. Sent again with the same id it opens the chat the
    // first one started.
    NewSession {
        profile: String,
        provider: &'static str,
        text: String,
        id: String,
    },
    // A new chat in a folder that starts with `text`, as `StartHow` says. The id works as above.
    #[serde(rename = "new_session")]
    NewIn {
        cwd: String,
        text: String,
        id: String,
        how: serde_json::Value,
    },
    // A new chat with everything of the open one up to and with this reply.
    #[serde(rename = "new_session", rename_all = "camelCase")]
    NewFrom {
        up_to: String,
    },
    // Asks the chat's agent for its MCP servers; the reply comes as a session update.
    McpStatus,
    McpReconnect {
        name: String,
    },
    McpToggle {
        name: String,
        enabled: bool,
    },
    // The open page for a chat that asked: its name and text, or why there is none.
    LookAtPageResult {
        id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        page: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        // A PNG in base64, and what it lacks or why there is none.
        #[serde(skip_serializing_if = "Option::is_none")]
        picture: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        note: Option<&'static str>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<&'static str>,
    },
}
