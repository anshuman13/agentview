// Which setup rows show, when they are read again, and the steps of a sign-in.
use std::time::{Duration, Instant};

use serde::Deserialize;

const EVERY: Duration = Duration::from_secs(60);

// `SetupRow` and `SetupAction` in shared/workspace/setup.ts. A kind this app does not know has no button.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SetupRow {
    pub id: String,
    pub state: String,
    pub text: String,
    pub action: Option<SetupAction>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SetupAction {
    pub label: String,
    pub kind: Kind,
    #[serde(default)]
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    SignIn,
    Terminal,
    Post,
    Connectors,
    Page,
    Recheck,
    #[serde(other)]
    Unknown,
}

pub fn shown(rows: Vec<SetupRow>) -> Vec<SetupRow> {
    rows.into_iter().filter(|r| r.state != "ok").collect()
}

// The Settings group a row's Page action opens.
pub fn settings_group(page: &str) -> &'static str {
    if page == "models" { "Models" } else { "Macs" }
}

pub fn due(last: Option<Instant>, now: Instant) -> bool {
    last.is_none_or(|l| now.saturating_duration_since(l) >= EVERY)
}

// `SignIn` in shared/workspace/setup.ts.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SignIn {
    // The Claude account it signs in, such as Work.
    pub slot: Option<String>,
    pub state: String,
    pub paste: bool,
    pub url: Option<String>,
    pub user_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Starting,
    // The page shows a code to paste here.
    Paste { url: String, slot: Option<String> },
    // The page asks for this code.
    Type { url: String, code: String },
    Checking,
    Done,
    Failed(String),
}

impl Step {
    pub fn waits(&self) -> bool {
        matches!(self, Self::Paste { .. } | Self::Type { .. })
    }

    pub fn name(&self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Paste { .. } => "paste",
            Self::Type { .. } => "type",
            Self::Checking => "checking",
            Self::Done => "done",
            Self::Failed(_) => "failed",
        }
    }
}

// Where to open a Claude sign-in: a browser approves the account it is already signed in to.
pub fn where_to_open(slot: Option<&str>) -> String {
    let account = slot.map_or("this account".into(), |s| format!("your {s} account"));
    format!("Open it in the browser or private window that has {account}")
}

pub fn started(reply: Result<SignIn, String>) -> Step {
    let s = match reply {
        Ok(s) => s,
        Err(e) => return Step::Failed(e),
    };
    match (s.state.as_str(), s.url.filter(|u| u.starts_with("https://"))) {
        ("done", _) => Step::Done,
        ("waiting", Some(url)) if s.paste => Step::Paste { url, slot: s.slot },
        ("waiting", Some(url)) => match s.user_code {
            Some(code) => Step::Type { url, code },
            None => Step::Failed("The sign-in gave no code to type".into()),
        },
        ("waiting", None) => Step::Failed("The sign-in gave no link".into()),
        _ => Step::Failed(s.error.unwrap_or_else(|| "The sign-in failed".into())),
    }
}

// A sign-in that still waits after its code did not take it. Try again goes on with the same one.
pub fn after_code(reply: Result<SignIn, String>) -> Step {
    match started(reply) {
        s if s.waits() => Step::Failed("The code was not accepted".into()),
        s => s,
    }
}

// What a look at a waiting sign-in changes. None keeps the step: it still waits, or the server did not answer.
pub fn looked(reply: Result<SignIn, String>) -> Option<Step> {
    match reply {
        // The server's 404: it restarted, or the sign-in was cancelled elsewhere.
        Err(e) if e == "No sign-in" => Some(Step::Failed("This sign-in is over".into())),
        Err(_) => None,
        ok => Some(started(ok)).filter(|s| !s.waits()),
    }
}
