// The server's language routes: `/api/ts` (tsserver for TypeScript and JavaScript, pyright for Python) and
// `/api/format`. Offsets are 0-based UTF-16 units of the sent text; lines and columns are 1-based.
use serde::Deserialize;
use serde_json::{Value, json};

use super::api::read;
use super::{Api, NetResult};

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TsCompletion {
    pub name: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub sort: String,
    pub insert: Option<String>,
    #[serde(default)]
    pub snippet: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TsInfo {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub docs: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TsSpan {
    pub path: String,
    pub line: u32,
    pub col: u32,
    pub end_line: u32,
    pub end_col: u32,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TsDiagnostic {
    pub line: u32,
    pub col: u32,
    pub end_line: u32,
    pub end_col: u32,
    pub message: String,
    #[serde(default)]
    pub code: i64,
    pub rule: Option<String>,
    pub severity: String,
}

// The fields of a `TsReply` the editor reads; one is set per op.
#[derive(Debug, Default, Deserialize)]
pub struct TsReply {
    pub completions: Option<Vec<TsCompletion>>,
    pub info: Option<TsInfo>,
    pub spans: Option<Vec<TsSpan>>,
    pub diagnostics: Option<Vec<TsDiagnostic>>,
    pub symbols: Option<Vec<TsSymbol>>,
    pub error: Option<String>,
}

// A symbol of the file from navtree: 1-based line, depth from 0.
#[derive(Debug, Clone, Deserialize)]
pub struct TsSymbol {
    pub name: String,
    pub kind: String,
    pub line: usize,
    #[serde(default)]
    pub depth: usize,
}

// Files the server answers language requests for (`TS_FILE` and `PY_FILE` in server/src/workspace/language).
pub fn has_language(path: &str) -> bool {
    let ext = path.rsplit_once('.').map_or("", |(_, e)| e);
    matches!(
        ext,
        "ts" | "tsx" | "js" | "jsx" | "mts" | "cts" | "mjs" | "cjs" | "py" | "pyi"
    )
}

impl Api {
    fn post_json(&self, chat: &str, route: &str, body: Value) -> NetResult<String> {
        let url = self.url(route, &[("chat", chat)]);
        let sent = self
            .agent
            .post(&url)
            .header("content-type", "application/json")
            .send(body.to_string());
        Ok(read(sent)?.body_mut().with_config().limit(64 << 20).read_to_string()?)
    }

    pub fn ts(&self, chat: &str, path: &str, text: &str, op: &str, pos: usize) -> NetResult<TsReply> {
        let body = json!({ "path": path, "text": text, "op": op, "pos": pos });
        let reply: TsReply = serde_json::from_str(&self.post_json(chat, "/api/ts", body)?)?;
        match reply.error {
            Some(e) => Err(e.into()),
            None => Ok(reply),
        }
    }

    // The text after the project's formatter ran on it, or the formatter's error.
    pub fn format(&self, chat: &str, path: &str, text: &str) -> NetResult<String> {
        let body = json!({ "path": path, "text": text });
        let reply: Value = serde_json::from_str(&self.post_json(chat, "/api/format", body)?)?;
        match (reply["text"].as_str(), reply["error"].as_str()) {
            (Some(t), _) => Ok(t.to_owned()),
            (None, Some(e)) => Err(e.into()),
            _ => Err("no formatter reply".into()),
        }
    }
}
