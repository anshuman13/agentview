// What All chats and an archived chat tell each other over the store.
use gpui_kit::{Context, EventEmitter};

use super::{Changed, Store};

// The message a search found, for the chat that opens now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sought {
    pub session: String,
    pub query: String,
    pub at: Option<i64>,
}

// The session is archived no longer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Restored(pub String);

impl EventEmitter<Restored> for Store {}

// Back to All chats, which the open chat was opened from.
pub struct ToAllChats;

impl EventEmitter<ToAllChats> for Store {}

impl Store {
    // Right after All chats opened a chat, and where in it when a search found something that was said.
    pub fn opened_from_all(&mut self, sought: Option<Sought>, cx: &mut Context<Self>) {
        self.from_all = true;
        self.sought = sought;
        self.tell(Changed::link(), true, cx);
    }

    // A line over the box of the open chat, until the next command.
    pub fn say_failed(&mut self, text: &str, cx: &mut Context<Self>) {
        self.failed = Some((self.chat_id().to_owned(), text.to_owned()));
        self.tell(Changed::link(), true, cx);
    }
}
