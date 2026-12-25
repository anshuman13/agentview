// Text typed and not sent, per chat, in a file that outlives the app; the Ask bar keeps its own under `ASK`. The last
// prompts sent are kept beside it, and so are the answers to questions until they have arrived.
use std::path::{Path, PathBuf};
use std::time::Duration;

use gpui_kit::{Context, Task};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::chat::Reply;

const FILE: &str = "gpui-drafts.json";
const PROMPTS: &str = "gpui-prompts.json";
const ANSWERS: &str = "gpui-answers.json";
const MAX_PROMPTS: usize = 50;
// As `MAX_DRAFTS` on Android.
const MAX_DRAFTS: usize = 30;
const SAVE_AFTER: Duration = Duration::from_millis(500);
pub const ASK: &str = "ask";

// A prompt on its way or back in the box. Sent again unchanged it keeps its id, so the server runs it once.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Sent {
    id: String,
    text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Draft {
    chat: String,
    text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sent: Option<Sent>,
}

// What was answered of a request with questions, by `reply_key`, and the question that shows.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Half {
    pub key: String,
    pub step: usize,
    pub replies: Vec<Reply>,
}

pub struct Drafts {
    path: PathBuf,
    // Oldest first.
    held: Vec<Draft>,
    // Sent and not answered yet, by chat: a quit before the answer saves them as drafts.
    flying: Vec<(String, Sent)>,
    // Prompts sent from any chat, oldest first.
    prompts: Vec<String>,
    // Oldest first.
    halves: Vec<Half>,
    save: Option<Task<()>>,
}

// Android's `restoreUnsent`: a text that was not sent goes back in front of anything typed since.
pub fn restore_unsent(current: &str, sent: &str) -> String {
    if current.trim().is_empty() {
        sent.to_owned()
    } else {
        format!("{sent}\n{current}")
    }
}

// Android's `rememberPrompt`: a repeated prompt moves to the end.
fn remember(text: &str, stored: &mut Vec<String>) {
    if text.trim().is_empty() {
        return;
    }
    stored.retain(|t| t != text);
    stored.push(text.to_owned());
    stored.drain(..stored.len().saturating_sub(MAX_PROMPTS));
}

fn put(held: &mut Vec<Draft>, chat: &str, text: &str, sent: Option<Sent>) {
    held.retain(|d| d.chat != chat);
    if !text.is_empty() {
        held.push(Draft {
            chat: chat.to_owned(),
            text: text.to_owned(),
            sent,
        });
    }
    let over = held.len().saturating_sub(MAX_DRAFTS);
    held.drain(..over);
}

fn restore(held: &mut Vec<Draft>, chat: &str, sent: Sent) -> String {
    let current = held.iter().find(|d| d.chat == chat).map_or("", |d| &d.text);
    let text = restore_unsent(current, &sent.text);
    put(held, chat, &text, Some(sent));
    text
}

// A file this build cannot read is kept beside the new one.
pub fn read_list<T: DeserializeOwned>(path: &Path) -> Vec<T> {
    std::fs::read_to_string(path).map_or_else(
        |_| Vec::new(),
        |raw| {
            serde_json::from_str(&raw).unwrap_or_else(|_| {
                let bad = path.with_extension("bad");
                if !bad.exists() {
                    let _ = std::fs::copy(path, bad);
                }
                Vec::new()
            })
        },
    )
}

pub fn write_list<T: Serialize>(path: &Path, list: &[T]) {
    let tmp = path.with_extension("tmp");
    let text = serde_json::to_string(list).unwrap_or_default();
    if let Err(e) = std::fs::write(&tmp, text).and_then(|()| std::fs::rename(&tmp, path)) {
        log::warn!("{} not saved: {e}", path.display());
    }
}

impl Drafts {
    pub fn open(dir: &Path) -> Self {
        let path = dir.join(FILE);
        let held = read_list(&path);
        Self {
            path,
            held,
            flying: Vec::new(),
            prompts: read_list(&dir.join(PROMPTS)),
            halves: read_list(&dir.join(ANSWERS)),
            save: None,
        }
    }

    // A file of this app beside the drafts.
    pub fn beside(&self, name: &str) -> PathBuf {
        self.path.with_file_name(name)
    }

    pub fn prompts(&self) -> &[String] {
        &self.prompts
    }

    pub fn remember(&mut self, text: &str) {
        remember(text, &mut self.prompts);
        write_list(&self.path.with_file_name(PROMPTS), &self.prompts);
    }

    pub fn get(&self, chat: &str) -> &str {
        self.held.iter().find(|d| d.chat == chat).map_or("", |d| &d.text)
    }

    // False when the chat already holds this text.
    pub fn set(&mut self, chat: &str, text: &str) -> bool {
        if self.get(chat) == text {
            return false;
        }
        let sent = self
            .held
            .iter_mut()
            .find(|d| d.chat == chat)
            .and_then(|d| d.sent.take());
        put(&mut self.held, chat, text, sent);
        true
    }

    // A new chat's drafts move when it gets its session id.
    pub fn rename(&mut self, from: &str, to: &str) {
        for (chat, _) in self.flying.iter_mut().filter(|(chat, _)| chat == from) {
            to.clone_into(chat);
        }
        let Some(i) = self.held.iter().position(|d| d.chat == from) else {
            return;
        };
        let moved = self.held.remove(i);
        let text = match self.get(to) {
            "" => moved.text,
            kept => restore_unsent(&moved.text, kept),
        };
        put(&mut self.held, to, &text, moved.sent);
    }

    // The id to send `text` with.
    pub fn id_for(&self, chat: &str, text: &str) -> String {
        let sent = self
            .held
            .iter()
            .find(|d| d.chat == chat)
            .and_then(|d| d.sent.as_ref())
            .filter(|s| s.text == text);
        sent.map_or_else(|| uuid::Uuid::new_v4().to_string(), |s| s.id.clone())
    }

    // `text` leaves the chat's box for the server.
    pub fn send(&mut self, chat: &str, id: &str, text: &str) {
        let sent = Sent {
            id: id.to_owned(),
            text: text.to_owned(),
        };
        self.flying.push((chat.to_owned(), sent));
        put(&mut self.held, chat, "", None);
    }

    pub fn landed(&mut self, id: &str) {
        self.flying.retain(|(_, s)| s.id != id);
    }

    // Puts a text that was not sent back in its chat: the chat and its whole text now.
    pub fn failed(&mut self, id: &str) -> Option<(String, String)> {
        let i = self.flying.iter().position(|(_, s)| s.id == id)?;
        let (chat, sent) = self.flying.remove(i);
        let text = restore(&mut self.held, &chat, sent);
        Some((chat, text))
    }

    pub fn half(&self, key: &str) -> Option<&Half> {
        self.halves.iter().find(|h| h.key == key)
    }

    // False when it is kept so already.
    pub fn keep_half(&mut self, half: Half) -> bool {
        if self.half(&half.key) == Some(&half) {
            return false;
        }
        let held = self.forget_half(&half.key);
        if half.replies.iter().all(|r| *r == Reply::default()) {
            return held;
        }
        self.halves.push(half);
        let over = self.halves.len().saturating_sub(MAX_DRAFTS);
        self.halves.drain(..over);
        true
    }

    // False when there was none.
    pub fn forget_half(&mut self, key: &str) -> bool {
        let before = self.halves.len();
        self.halves.retain(|h| h.key != key);
        self.halves.len() < before
    }

    pub fn write(&self) {
        write_list(&self.path.with_file_name(ANSWERS), &self.halves);
        let mut held = self.held.clone();
        for (chat, sent) in self.flying.iter().rev() {
            restore(&mut held, chat, sent.clone());
        }
        write_list(&self.path, &held);
    }

    // Writes the file shortly after a change, once for all the keys pressed until then.
    pub fn save_soon(&mut self, cx: &mut Context<Self>) {
        if self.save.is_some() {
            return;
        }
        self.save = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SAVE_AFTER).await;
            let _ = this.update(cx, |d, _| {
                d.save = None;
                d.write();
            });
        }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        name: String,
        current: String,
        sent: String,
        expected: String,
    }

    #[test]
    fn restore_unsent_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/restore-unsent.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            assert_eq!(restore_unsent(&c.current, &c.sent), c.expected, "{}", c.name);
        }
    }

    #[test]
    fn prompt_history_cases() {
        #[derive(Deserialize)]
        struct Case {
            name: String,
            text: String,
            stored: Vec<String>,
            expected: Vec<String>,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/prompt-history.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for mut c in cases {
            remember(&c.text, &mut c.stored);
            assert_eq!(c.stored, c.expected, "{}", c.name);
        }
    }

    fn folder() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("drafts-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        dir
    }

    #[test]
    fn each_chat_keeps_its_own_text_over_a_restart() {
        let dir = folder();
        let mut d = Drafts::open(&dir);
        assert!(d.set("a", "for a"));
        assert!(!d.set("a", "for a"));
        d.set("b", "for b");
        d.set(ASK, "a question");
        d.set("b", "");
        d.write();
        let d = Drafts::open(&dir);
        assert_eq!([d.get("a"), d.get("b"), d.get(ASK)], ["for a", "", "a question"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_oldest_goes_first() {
        let mut d = Drafts::open(Path::new("/nowhere"));
        for i in 1..=30 {
            d.set(&format!("c{i}"), "text");
        }
        d.set("c1", "newer");
        d.set("c31", "text");
        assert_eq!([d.get("c1"), d.get("c2"), d.get("c31")], ["newer", "", "text"]);
    }

    #[test]
    fn an_unreadable_file_is_kept_aside() {
        let dir = folder();
        std::fs::write(dir.join(FILE), "not json").unwrap();
        let mut d = Drafts::open(&dir);
        d.set("a", "hi");
        d.write();
        assert_eq!(
            std::fs::read_to_string(dir.join("gpui-drafts.bad")).unwrap(),
            "not json"
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_send_goes_back_to_the_chat_it_left() {
        let mut d = Drafts::open(Path::new("/nowhere"));
        d.set("a", "Fix it");
        d.send("a", "1", "Fix it");
        assert_eq!(d.get("a"), "");
        d.set("a", "and push");
        d.set("b", "other");
        assert_eq!(d.failed("1"), Some(("a".into(), "Fix it\nand push".into())));
        assert_eq!([d.get("a"), d.get("b")], ["Fix it\nand push", "other"]);
        assert_eq!(d.failed("1"), None);
    }

    #[test]
    fn the_same_text_sent_again_keeps_its_id() {
        let mut d = Drafts::open(Path::new("/nowhere"));
        d.send("a", "1", "Fix it");
        d.failed("1");
        d.set("a", "Fix it now");
        assert_ne!(d.id_for("a", "Fix it now"), "1");
        d.set("a", "Fix it");
        assert_eq!(d.id_for("a", "Fix it"), "1");
        d.send("a", "1", "Fix it");
        d.landed("1");
        assert_ne!(d.id_for("a", "Fix it"), "1");
    }

    #[test]
    fn a_quit_before_the_answer_keeps_the_text() {
        let dir = folder();
        let mut d = Drafts::open(&dir);
        d.send("new", "1", "first");
        d.send("new", "2", "second");
        d.set("session", "kept");
        d.set("new", "typed");
        d.rename("new", "session");
        assert_eq!([d.get("new"), d.get("session")], ["", "kept\ntyped"]);
        d.write();
        let d = Drafts::open(&dir);
        assert_eq!(d.get("session"), "first\nsecond\nkept\ntyped");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
