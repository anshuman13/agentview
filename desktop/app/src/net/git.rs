// The `/api/git/` routes: blame for the editor, and status, stage, commit, the graph and compare for Source Control.
use std::collections::HashMap;

use serde::Deserialize;
use serde_json::{Value, json};

use super::api::{reply_text, wrote};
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

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct GitFile {
    pub path: String,
    pub status: String,
    pub staged: bool,
    #[serde(default)]
    pub conflict: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct GitStatus {
    pub branch: String,
    #[serde(default)]
    pub ahead: i64,
    #[serde(default)]
    pub behind: i64,
    pub files: Vec<GitFile>,
    pub prepared: Option<String>,
    #[serde(default)]
    pub outside: GitOutside,
}

// Files outside the chat's folder that are staged or in conflict, named from the folder (`../a.ts`).
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct GitOutside {
    #[serde(default)]
    pub staged: Vec<String>,
    #[serde(default)]
    pub conflicts: Vec<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct GitRevFile {
    pub exists: bool,
    #[serde(default)]
    pub binary: bool,
    #[serde(default)]
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct GraphRef {
    pub name: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct GraphCommit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub at: f64,
    pub subject: String,
    #[serde(default)]
    pub refs: Vec<GraphRef>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct GraphPage {
    pub commits: Vec<GraphCommit>,
    // Older ones follow.
    #[serde(default)]
    pub more: bool,
    #[serde(default)]
    pub head: String,
    #[serde(default)]
    pub upstream: Option<String>,
    #[serde(default, rename = "lastFetch")]
    pub last_fetch: Option<f64>,
    // The address of the remote `origin`.
    #[serde(default)]
    pub origin: Option<String>,
    // The current branch's commits that no remote branch has.
    #[serde(default)]
    pub local: Vec<String>,
    // A merge, rebase, cherry-pick or revert that stopped halfway, under git's name for it.
    #[serde(default)]
    pub operation: Option<String>,
}

// A file of a commit against its first parent.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CommitFile {
    pub path: String,
    // Its old name when the commit renamed it.
    pub from: Option<String>,
    // Git's letter, and `?` for a file a stash holds that git did not track.
    pub status: String,
    pub add: usize,
    pub del: usize,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CommitDetails {
    // The whole message, its title included.
    pub message: String,
    #[serde(default)]
    pub parents: Vec<String>,
    pub files: Vec<CommitFile>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct DiffFile {
    pub path: String,
    pub additions: usize,
    pub deletions: usize,
    // The older side does not have it.
    #[serde(default)]
    pub new: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ComparedCommit {
    pub subject: String,
    pub at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Compared {
    pub files: Vec<DiffFile>,
    // What `b` has and `a` has not, newest first and at most 50.
    #[serde(default)]
    pub commits: Vec<ComparedCommit>,
    // The merge base a three-dot compare started from.
    pub from: Option<String>,
    // The commit `b` names; none for the files on disk.
    pub to: Option<String>,
}

// The user's own changes that git set aside for a pull and could not put back without conflicts.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Clash {
    // What git said.
    #[serde(rename = "clash")]
    pub said: String,
    // The hash of the stash entry that still has them, when the files have them too.
    pub kept: Option<String>,
}

// A copy the server kept before an undo, and the files in it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Undone {
    pub id: String,
    pub files: Vec<String>,
}

// What an undo, or bringing one back, answers. `undone` is missing when no file changed. `changed` names the files that
// have other text by now, and then nothing was written.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct UndoReply {
    pub undone: Option<Undone>,
    pub changed: Vec<String>,
}

impl Api {
    fn git_get<T: for<'de> Deserialize<'de>>(&self, chat: &str, route: &str, query: &[(&str, &str)]) -> NetResult<T> {
        let mut q = vec![("chat", chat)];
        q.extend_from_slice(query);
        let url = self.url(&format!("/api/git/{route}"), &q);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // A git write; a refusal answers with the server's error text.
    pub fn git_post(&self, chat: &str, route: &str, body: Value) -> NetResult<()> {
        self.git_post_value(chat, route, body).map(|_| ())
    }

    // A pull, with how many commits came in. A server from before 23 Dec 2026 does not say.
    pub fn pull(&self, chat: &str, route: &str, body: Value) -> NetResult<(Option<Clash>, Option<i64>)> {
        let said = self.git_post_value(chat, route, body)?;
        let count = said["pulled"].as_i64();
        Ok((serde_json::from_value(said).ok(), count))
    }

    // The end of a merge.
    pub fn git_post_back(&self, chat: &str, route: &str, body: Value) -> NetResult<Option<Clash>> {
        Ok(serde_json::from_value(self.git_post_value(chat, route, body)?).ok())
    }

    fn git_post_value(&self, chat: &str, route: &str, body: Value) -> NetResult<Value> {
        let url = self.url(&format!("/api/git/{route}"), &[("chat", chat)]);
        let sent = self
            .agent
            .post(&url)
            .config()
            .http_status_as_error(false)
            .build()
            .header("content-type", "application/json")
            .send(body.to_string());
        let text = reply_text(wrote(sent)?)?;
        Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    // Undoes the changes of these files. The server keeps a copy first.
    pub fn undo_changes(&self, chat: &str, paths: &[String]) -> NetResult<UndoReply> {
        let said = self.git_post_value(chat, "discard", json!({ "paths": paths }))?;
        Ok(serde_json::from_value(said)?)
    }

    pub fn bring_back(&self, chat: &str, id: &str, force: bool) -> NetResult<UndoReply> {
        let said = self.git_post_value(chat, "bring-back", json!({ "id": id, "force": force }))?;
        Ok(serde_json::from_value(said)?)
    }

    pub fn git_status(&self, chat: &str) -> NetResult<GitStatus> {
        self.git_get(chat, "status", &[])
    }

    // Drops the stash entry with this hash, and never another one.
    pub fn drop_stash(&self, chat: &str, hash: &str) -> NetResult<()> {
        self.git_post(chat, "stash-drop", json!({ "hash": hash }))
    }

    // The file at a commit, or at `INDEX` for its staged text.
    pub fn rev_file(&self, chat: &str, rev: &str, path: &str) -> NetResult<GitRevFile> {
        self.git_get(chat, "file", &[("rev", rev), ("path", path)])
    }

    // The file's commits, newest first, following renames.
    pub fn file_log(&self, chat: &str, path: &str, limit: usize) -> NetResult<GraphPage> {
        let limit = limit.to_string();
        self.git_get(chat, "log", &[("path", path), ("limit", &limit)])
    }

    pub fn graph(&self, chat: &str, skip: usize, limit: usize) -> NetResult<GraphPage> {
        let (skip, limit) = (skip.to_string(), limit.to_string());
        self.git_get(chat, "graph", &[("skip", &skip), ("limit", &limit)])
    }

    // The commits whose message has the words, newest first; `author:`, `file:` and `sha:` look elsewhere.
    pub fn search_commits(&self, chat: &str, words: &str, skip: usize, limit: usize) -> NetResult<GraphPage> {
        let (skip, limit) = (skip.to_string(), limit.to_string());
        self.git_get(chat, "search", &[("q", words), ("skip", &skip), ("limit", &limit)])
    }

    // A commit's whole message and its files. `rev` is a hash, of four letters or more.
    pub fn commit_details(&self, chat: &str, rev: &str) -> NetResult<CommitDetails> {
        self.git_get(chat, "details", &[("hash", rev)])
    }

    // The files changed from `a` to `b`; `three` compares from their merge base.
    pub fn compare(&self, chat: &str, a: &str, b: &str, three: bool) -> NetResult<Compared> {
        let mode = if three { "3" } else { "2" };
        self.git_get(chat, "compare", &[("a", a), ("b", b), ("mode", mode)])
    }

    pub fn stage(&self, chat: &str, paths: &[String], on: bool) -> NetResult<()> {
        self.git_post(chat, if on { "stage" } else { "unstage" }, json!({ "paths": paths }))
    }

    // Takes one side of a file in conflict, `ours` or `theirs`, and stages it.
    pub fn resolve_file(&self, chat: &str, path: &str, side: &str, force: bool) -> NetResult<()> {
        self.git_post(
            chat,
            "resolve-file",
            json!({ "path": path, "side": side, "force": force }),
        )
    }

    pub fn commit(&self, chat: &str, message: &str, amend: bool, force: bool) -> NetResult<()> {
        let body = json!({ "message": message, "amend": amend, "force": force });
        self.git_post(chat, "commit", body)
    }

    // A commit message the server writes for the staged changes, or for the last commit with `amend`.
    pub fn commit_message(&self, chat: &str, amend: bool) -> NetResult<String> {
        let body = if amend { json!({ "amend": true }) } else { json!({}) };
        let v = self.git_post_value(chat, "commit-message", body)?;
        Ok(v["message"].as_str().unwrap_or_default().to_owned())
    }

    // Writes `content` as the file's staged text.
    pub fn stage_hunk(&self, chat: &str, path: &str, content: &str, stage: bool) -> NetResult<()> {
        let route = if stage { "stage-hunk" } else { "unstage-hunk" };
        self.git_post(chat, route, json!({ "path": path, "content": content }))
    }

    pub fn blame(&self, chat: &str, path: &str) -> NetResult<GitBlame> {
        let url = self.url("/api/git/blame", &[("chat", chat), ("path", path)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }
}
