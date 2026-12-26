// The server's language routes: `/api/ts` (tsserver for TypeScript and JavaScript, pyright for Python) and
// `/api/format`. Offsets are 0-based UTF-16 units of the sent text; lines and columns are 1-based.
use serde::Deserialize;
use serde_json::{Value, json};

use super::api::{read, reply_text};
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
    // Where an auto-import comes from: tsserver's name for it, and the one an import would use.
    pub source: Option<String>,
    pub module: Option<String>,
    pub data: Option<Value>,
    // Taking it also edits the file, to add its import.
    #[serde(default)]
    pub action: bool,
}

impl TsCompletion {
    // What the server needs back to find the entry's details.
    pub fn entry(&self) -> Value {
        let mut entry = json!({ "name": self.name });
        if let Some(source) = &self.source {
            entry["source"] = json!(source);
        }
        if let Some(data) = &self.data {
            entry["data"] = data.clone();
        }
        entry
    }
}

// An edit at UTF-16 offsets of the sent text.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TsEdit {
    pub from: usize,
    pub to: usize,
    pub insert: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TsDetails {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub docs: String,
    #[serde(default)]
    pub edits: Vec<TsEdit>,
}

// A call's signature, the parameter the caret is in at UTF-16 `from` to `to` of its text, and the docs of both.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TsSignature {
    pub text: String,
    #[serde(default)]
    from: usize,
    #[serde(default)]
    to: usize,
    #[serde(default)]
    pub param: String,
    #[serde(default)]
    pub docs: String,
}

impl TsSignature {
    // The bytes of the parameter the caret is in.
    pub fn active(&self) -> Option<std::ops::Range<usize>> {
        let byte = |units: usize| {
            let mut at = 0;
            let mut chars = self.text.char_indices();
            chars.find_map(|(i, c)| {
                let here = at >= units;
                at += c.len_utf16();
                here.then_some(i)
            })
        };
        (self.from < self.to)
            .then(|| byte(self.from).unwrap_or(self.text.len())..byte(self.to).unwrap_or(self.text.len()))
    }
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
    pub details: Option<TsDetails>,
    pub signature: Option<TsSignature>,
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
    pub(super) fn post_json(&self, chat: &str, route: &str, body: Value) -> NetResult<String> {
        let url = self.url(route, &[("chat", chat)]);
        let sent = self
            .agent
            .post(&url)
            .config()
            .http_status_as_error(false)
            .build()
            .header("content-type", "application/json")
            .send(body.to_string());
        reply_text(read(sent)?)
    }

    pub fn ts(&self, chat: &str, path: &str, text: &str, op: &str, pos: usize) -> NetResult<TsReply> {
        self.ts_send(chat, json!({ "path": path, "text": text, "op": op, "pos": pos }))
    }

    // A completion's text, docs and import edits; `text` and `pos` are the ones its list was read for.
    pub fn ts_details(
        &self,
        chat: &str,
        path: &str,
        text: &str,
        pos: usize,
        entry: Value,
    ) -> NetResult<Option<TsDetails>> {
        let body = json!({ "path": path, "text": text, "op": "completionDetails", "pos": pos, "entry": entry });
        Ok(self.ts_send(chat, body)?.details)
    }

    fn ts_send(&self, chat: &str, body: Value) -> NetResult<TsReply> {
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
