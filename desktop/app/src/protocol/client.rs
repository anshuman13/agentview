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
    SendNow {
        id: String,
    },
    Unqueue {
        id: String,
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
    },
    AllowBlocked {
        id: String,
    },
    Interrupt,
    View {
        id: String,
    },
    Close {
        id: String,
    },
}
