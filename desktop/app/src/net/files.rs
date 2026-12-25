// The chat folder's file routes: listing, reading and writing, search, and create, rename and delete.
use std::time::Duration;

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::api::{read, reply_text, wrote};
use super::{Api, NetResult};

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TreeEntry {
    pub name: String,
    pub dir: bool,
    #[serde(default)]
    pub hidden: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct FileText {
    #[serde(default)]
    pub content: String,
    // The text at HEAD, empty for a file git does not track.
    #[serde(default)]
    pub original: String,
    pub mtime: Option<f64>,
    #[serde(default)]
    pub binary: bool,
    #[serde(default)]
    pub image: bool,
}

// A save's outcome: written with the file's new mtime, or refused because the file changed on disk.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Saved {
    Done(Option<f64>),
    Conflict,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SearchHit {
    pub path: String,
    pub line: usize,
    pub text: String,
    #[serde(default)]
    pub ranges: Vec<[usize; 2]>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct SearchReply {
    pub hits: Vec<SearchHit>,
    #[serde(default)]
    pub more: bool,
    pub error: Option<String>,
}

// A file's matches: the lines that hold one, how many there are, and the file's mtime as it was searched.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Places {
    pub path: String,
    pub mtime: f64,
    pub lines: Vec<usize>,
    pub places: usize,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct PlacesReply {
    pub files: Vec<Places>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct SearchQuery {
    pub q: String,
    pub case: bool,
    pub word: bool,
    pub regex: bool,
    pub include: String,
    pub exclude: String,
}

impl Api {
    // GET /api/image: the file's bytes and its mime type.
    pub fn image_bytes(&self, chat: &str, path: &str) -> NetResult<(Vec<u8>, String)> {
        self.typed_bytes("/api/image", &[("chat", chat), ("path", path)])
    }

    // GET /api/board/image: the same for an image in a task.
    pub fn card_image(&self, card: &str, path: &str) -> NetResult<(Vec<u8>, String)> {
        self.typed_bytes("/api/board/image", &[("card", card), ("path", path)])
    }

    fn typed_bytes(&self, route: &str, query: &[(&str, &str)]) -> NetResult<(Vec<u8>, String)> {
        let url = self.url(route, query);
        let mut r = read(self.agent.get(&url).config().http_status_as_error(false).build().call())?;
        if r.status().as_u16() >= 400 {
            return reply_text(r).map(|_| Default::default());
        }
        let mime = r
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        Ok((r.body_mut().with_config().limit(64 << 20).read_to_vec()?, mime))
    }

    // POST /api/paste: the server saves the pasted bytes and answers with their path.
    pub fn paste(&self, name: &str, mime: &str, bytes: &[u8]) -> NetResult<String> {
        self.upload("/api/paste", name, mime, bytes)
    }

    // POST /api/board/image: the same for an image in a task, which the server keeps.
    pub fn paste_in_card(&self, name: &str, mime: &str, bytes: &[u8]) -> NetResult<String> {
        self.upload("/api/board/image", name, mime, bytes)
    }

    fn upload(&self, route: &str, name: &str, mime: &str, bytes: &[u8]) -> NetResult<String> {
        let url = self.url(route, &[("name", name)]);
        let sent = self
            .agent
            .post(&url)
            .config()
            .http_status_as_error(false)
            .build()
            .header("content-type", mime)
            .send(bytes);
        let v: Value = serde_json::from_str(&reply_text(wrote(sent)?)?)?;
        let path = v["path"].as_str().filter(|p| !p.is_empty());
        Ok(path.ok_or("the server did not save it")?.to_owned())
    }

    pub(super) fn get_text(&self, url: &str) -> NetResult<String> {
        let sent = self.agent.get(url).config().http_status_as_error(false).build().call();
        reply_text(read(sent)?)
    }

    fn post_fs(&self, chat: &str, route: &str, body: Value) -> NetResult<()> {
        let url = self.url(route, &[("chat", chat)]);
        let r = self
            .agent
            .post(&url)
            .config()
            .http_status_as_error(false)
            .build()
            .header("content-type", "application/json")
            .send(body.to_string());
        reply_text(wrote(r)?).map(|_| ())
    }

    // Every file of the chat's folder (git's tracked and untracked ones), sorted.
    pub fn files(&self, chat: &str) -> NetResult<Vec<String>> {
        Ok(serde_json::from_str(
            &self.get_text(&self.url("/api/files", &[("chat", chat)]))?,
        )?)
    }

    pub fn dir(&self, chat: &str, path: &str) -> NetResult<Vec<TreeEntry>> {
        let url = self.url("/api/dir", &[("chat", chat), ("path", path)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    pub fn read_file(&self, chat: &str, path: &str) -> NetResult<FileText> {
        let url = self.url("/api/file", &[("chat", chat), ("path", path)]);
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    // The title of the open chat whose tool wrote the file at `mtime`; none when a command or another program did.
    pub fn writer(&self, chat: &str, path: &str, mtime: f64) -> NetResult<Option<String>> {
        let mtime = mtime.to_string();
        let url = self.url("/api/file/writer", &[("chat", chat), ("path", path), ("mtime", &mtime)]);
        let r: Value = serde_json::from_str(&self.get_text(&url)?)?;
        Ok(r["title"].as_str().map(str::to_owned))
    }

    // PUT /api/file with the mtime of its read: a file changed on disk since answers 409.
    pub fn write_file(&self, chat: &str, path: &str, text: &str, mtime: Option<f64>) -> NetResult<Saved> {
        let mtime = mtime.map(|m| m.to_string()).unwrap_or_default();
        let url = self.url("/api/file", &[("chat", chat), ("path", path), ("mtime", &mtime)]);
        let r = self
            .agent
            .put(&url)
            .config()
            .http_status_as_error(false)
            .build()
            .send(text);
        let r = wrote(r)?;
        if r.status().as_u16() == 409 {
            return Ok(Saved::Conflict);
        }
        let body: Value = serde_json::from_str(&reply_text(r)?)?;
        Ok(Saved::Done(body["mtime"].as_f64()))
    }

    pub fn search(&self, chat: &str, s: &SearchQuery) -> NetResult<SearchReply> {
        self.searched("/api/search", chat, s)
    }

    // Every place of a search by file, for a replace.
    pub fn search_places(&self, chat: &str, s: &SearchQuery) -> NetResult<PlacesReply> {
        self.searched("/api/search/places", chat, s)
    }

    fn searched<T: DeserializeOwned>(&self, route: &str, chat: &str, s: &SearchQuery) -> NetResult<T> {
        let on = |b: bool| if b { "1" } else { "" };
        let url = self.url(
            route,
            &[
                ("chat", chat),
                ("q", &s.q),
                ("case", on(s.case)),
                ("word", on(s.word)),
                ("regex", on(s.regex)),
                ("include", s.include.trim()),
                ("exclude", s.exclude.trim()),
            ],
        );
        Ok(serde_json::from_str(&self.get_text(&url)?)?)
    }

    pub fn create(&self, chat: &str, path: &str, dir: bool) -> NetResult<()> {
        self.post_fs(chat, "/api/fs/create", json!({ "path": path, "dir": dir }))
    }

    pub fn rename(&self, chat: &str, from: &str, to: &str) -> NetResult<()> {
        self.post_fs(chat, "/api/fs/rename", json!({ "from": from, "to": to }))
    }

    pub fn delete(&self, chat: &str, path: &str) -> NetResult<()> {
        self.post_fs(chat, "/api/fs/delete", json!({ "path": path }))
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SketchFile {
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub mtime: f64,
}

impl Api {
    // The chat folder's sketches, newest first.
    pub fn sketches(&self, chat: &str) -> NetResult<Vec<SketchFile>> {
        Ok(serde_json::from_str(
            &self.get_text(&self.url("/api/sketches", &[("chat", chat)]))?,
        )?)
    }

    pub fn rename_sketch(&self, chat: &str, name: &str, to: &str) -> Result<(), String> {
        let q = [("chat", chat), ("name", name), ("to", to)];
        self.json_call(
            "POST",
            "/api/sketches/rename",
            &q,
            &Value::Null,
            Duration::from_secs(15),
        )
        .map(|_| ())
    }

    pub fn delete_sketch(&self, chat: &str, name: &str) -> Result<(), String> {
        let q = [("chat", chat), ("name", name)];
        self.json_call("DELETE", "/api/sketches", &q, &Value::Null, Duration::from_secs(15))
            .map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_files_mtime_goes_back_as_it_came() {
        for mtime in ["1797917169903.8167", "1797917184225.0015", "1797917184376.2498"] {
            let f: super::FileText = serde_json::from_str(&format!(r#"{{"mtime":{mtime}}}"#)).unwrap();
            assert_eq!(f.mtime.unwrap().to_string(), mtime);
        }
        // Many of these are one step off with the default parser.
        for i in 0..2000 {
            let mtime = 1_797_917_169_903.0 + f64::from(i) * 0.7310313;
            let read: f64 = serde_json::from_str(&mtime.to_string()).unwrap();
            assert_eq!(read, mtime);
        }
    }
}
