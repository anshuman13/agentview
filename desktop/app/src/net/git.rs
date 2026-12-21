// The Source Control history routes the editor reads: `/api/git/blame` for the file as it is on disk.
use std::collections::HashMap;

use serde::Deserialize;

use super::{Api, NetResult};

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BlameHunk {
    pub hash: String,
    pub start: usize,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BlameCommit {
    pub author: String,
    #[serde(default)]
    pub email: String,
    pub at: f64,
    #[serde(default)]
    pub subject: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct GitBlame {
    pub hunks: Vec<BlameHunk>,
    pub commits: HashMap<String, BlameCommit>,
    pub me: Option<String>,
}

impl Api {
    pub fn blame(&self, chat: &str, path: &str) -> NetResult<GitBlame> {
        let url = self.url("/api/git/blame", &[("chat", chat), ("path", path)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }
}
