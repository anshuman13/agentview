// The server's memory routes for a folder a chat ran in: its rule and memory files, saving and forgetting one, and
// putting a forgotten one back.
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};

use super::Api;
use crate::hub::memory::groups::Folder;

const WAIT: Duration = Duration::from_secs(30);

// `MemoryFile` in shared/protocol.ts.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct MemoryFile {
    pub path: String,
    pub name: String,
    pub description: String,
    pub text: String,
    pub editable: bool,
    pub at: i64,
    // The folder's own CLAUDE.md or AGENTS.md, which can be edited and never forgotten.
    pub rules: bool,
}

// A forgotten file: what it held and its lines in MEMORY.md.
#[derive(Debug, Clone, Deserialize)]
pub struct Forgotten {
    pub raw: String,
    pub lines: Vec<String>,
}

impl Api {
    pub fn memory_folders(&self) -> Result<Vec<Folder>, String> {
        let v = self.json_call("GET", "/api/memory/folders", &[], &Value::Null, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    pub fn memory_files(&self, folder: &str) -> Result<Vec<MemoryFile>, String> {
        let v = self.json_call("GET", "/api/memory", &[("folder", folder)], &Value::Null, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    // Gives the text the file had.
    pub fn memory_save(&self, folder: &str, path: &str, text: &str) -> Result<String, String> {
        let body = json!({ "path": path, "text": text });
        let v = self.json_call("POST", "/api/memory/save", &[("folder", folder)], &body, WAIT)?;
        Ok(v["previous"].as_str().unwrap_or_default().to_owned())
    }

    pub fn memory_remove(&self, folder: &str, path: &str) -> Result<Forgotten, String> {
        let body = json!({ "path": path });
        let v = self.json_call("POST", "/api/memory/remove", &[("folder", folder)], &body, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    pub fn memory_restore(&self, folder: &str, path: &str, was: &Forgotten) -> Result<(), String> {
        let body = json!({ "path": path, "raw": was.raw, "lines": was.lines });
        self.json_call("POST", "/api/memory/restore", &[("folder", folder)], &body, WAIT)
            .map(|_| ())
    }
}
