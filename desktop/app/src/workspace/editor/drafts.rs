// Hot exit: each chat's editor groups and the unsaved text of its files, kept in `gpui-editor.json` in the app data
// folder, so a restart brings back every tab and every dirty buffer with the mtime its edit started from.
use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub const FILE: &str = "gpui-editor.json";
// Chats kept, the most recently touched first, as web's hot exit.
const KEEP: usize = 20;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Draft {
    pub text: String,
    pub mtime: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ChatEditor {
    // Per group: its tabs and the shown one.
    pub groups: Vec<(Vec<String>, Option<usize>)>,
    pub drafts: BTreeMap<String, Draft>,
    #[serde(default)]
    pub touched: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct HotExit {
    pub chats: BTreeMap<String, ChatEditor>,
}

impl HotExit {
    pub fn load(dir: &Path) -> Self {
        std::fs::read_to_string(dir.join(FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    // Puts the chat's state in, dropping the oldest chats over the limit and chats with nothing to keep.
    pub fn put(&mut self, chat: &str, mut state: ChatEditor, now: u64) {
        state.touched = now;
        if state.groups.iter().all(|g| g.0.is_empty()) && state.drafts.is_empty() {
            self.chats.remove(chat);
        } else {
            self.chats.insert(chat.to_owned(), state);
        }
        while self.chats.len() > KEEP {
            let oldest = self.chats.iter().min_by_key(|(_, c)| c.touched).map(|(k, _)| k.clone());
            if let Some(k) = oldest {
                self.chats.remove(&k);
            }
        }
    }

    pub fn save(&self, dir: &Path) {
        let path = dir.join(FILE);
        let tmp = path.with_extension("tmp");
        if let Ok(text) = serde_json::to_string(self)
            && std::fs::write(&tmp, text).is_ok()
        {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}
