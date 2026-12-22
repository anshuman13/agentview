// The window's state as a GPUI entity fed by the event stream; views observe it.
mod chats;
mod drafts;
mod rules;

pub use chats::Chats;
pub use drafts::{ASK, Drafts, read_list, restore_unsent, write_list};
pub use rules::{SeenMark, append_to, held_order, merge_seen, merge_tail, trim_held, with_new};

use crate::net::{Api, EventStream, NOT_CONNECTED, ROW_WINDOW, StreamEvent};
use crate::protocol::{ClientMessage, ServerMessage};
use gpui_kit::{App, AppContext, Context, Entity, Task};

fn ask_id(unheard: Option<&(String, String)>, text: &str) -> String {
    unheard
        .filter(|(sent, _)| sent == text)
        .map_or_else(|| uuid::Uuid::new_v4().to_string(), |(_, id)| id.clone())
}

// A stream that is back ends the "not connected" line; what the server refused stays until the next command.
fn relinked(failed: &mut Option<(String, String)>) {
    failed.take_if(|(_, line)| line == NOT_CONNECTED);
}

pub struct Store {
    pub chats: Chats,
    pub linked: bool,
    // A page of older events is on its way.
    pub paging: bool,
    // The chat whose page of older events failed to load, and why. Only Retry asks again.
    unpaged: Option<(String, String)>,
    // The chat whose last command failed, and why.
    failed: Option<(String, String)>,
    // The text and id of the last Ask that failed: the server may have it all the same.
    unheard: Option<(String, String)>,
    // Counts the switches to another chat, so a late failure does not undo a newer one.
    switches: u64,
    api: Api,
    stream: EventStream,
    _pump: Task<()>,
}

impl Store {
    // Opens the event stream for `chat` and applies its messages on the foreground thread.
    pub fn connect(api: Api, chat: &str, cx: &mut App) -> Entity<Self> {
        let (stream, rx) = EventStream::start(&api, chat);
        cx.new(|cx: &mut Context<Self>| {
            let pump = cx.spawn(async move |this, cx| {
                while let Ok(ev) = rx.recv().await {
                    let alive = this.update(cx, |store, cx| {
                        let changed = match ev {
                            StreamEvent::Link(up) => {
                                if up {
                                    relinked(&mut store.failed);
                                }
                                std::mem::replace(&mut store.linked, up) != up
                            }
                            StreamEvent::Message(msg) => match *msg {
                                ServerMessage::Error { text } => {
                                    store.refused(text);
                                    true
                                }
                                msg => store.chats.apply(msg),
                            },
                        };
                        if changed {
                            // A new_session switches this stream to the new chat, so a reconnect asks for that one.
                            if !store.chats.session.id.is_empty() {
                                store.stream.set_chat(&store.chats.session.id);
                            }
                            cx.notify();
                        }
                    });
                    if alive.is_err() {
                        break;
                    }
                }
            });
            Self {
                chats: Chats::new(),
                linked: false,
                paging: false,
                unpaged: None,
                failed: None,
                unheard: None,
                switches: 0,
                api,
                stream,
                _pump: pump,
            }
        })
    }

    pub fn api(&self) -> Api {
        self.api.clone()
    }

    // What the open chat's draft is kept under: its session, which a restart keeps, or its own id until it has one.
    pub fn draft_key(&self) -> &str {
        let session = &self.chats.session;
        session
            .session_id
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or(&session.id)
    }

    pub fn chat_id(&self) -> &str {
        &self.chats.session.id
    }

    // POST /api/cmd off the foreground thread; the stream shows what a command did.
    pub fn call(&self, msg: ClientMessage, cx: &App) -> Task<Result<(), String>> {
        let (api, cid, chat) = (self.api.clone(), self.stream.cid.clone(), self.chat_id().to_owned());
        cx.background_spawn(async move { api.cmd(&cid, &chat, &msg) })
    }

    // Sends for the open chat; a failure is the line under its box until the next command. True once the server has it.
    pub fn post(&mut self, msg: ClientMessage, cx: &mut Context<Self>) -> Task<bool> {
        self.clear_failure(cx);
        let (chat, reply) = (self.chat_id().to_owned(), self.call(msg, cx));
        cx.spawn(async move |this, cx| {
            let Err(e) = reply.await else { return true };
            let _ = this.update(cx, |store, cx| {
                store.failed = Some((chat, e));
                cx.notify();
            });
            false
        })
    }

    pub fn send(&mut self, msg: ClientMessage, cx: &mut Context<Self>) {
        self.post(msg, cx).detach();
    }

    pub fn clear_failure(&mut self, cx: &mut Context<Self>) {
        if self.failed.take().is_some() {
            cx.notify();
        }
    }

    // Why the open chat's last command failed.
    pub fn failure(&self) -> Option<&str> {
        self.failed
            .as_ref()
            .filter(|(chat, _)| chat == self.chat_id())
            .map(|(_, line)| line.as_str())
    }

    // Starts an Ask chat with the question; the server switches this stream to it. The same text sent again after a
    // failure keeps its id, so the server starts one chat.
    pub fn ask(
        &mut self,
        text: String,
        profile: &str,
        id: Option<String>,
        cx: &mut Context<Self>,
    ) -> Task<Result<(), String>> {
        let id = id.unwrap_or_else(|| ask_id(self.unheard.as_ref(), &text));
        let msg = ClientMessage::NewSession {
            profile: profile.to_owned(),
            provider: "claude",
            text: text.clone(),
            id: id.clone(),
        };
        let reply = self.call(msg, cx);
        cx.spawn(async move |this, cx| {
            let sent = reply.await;
            let _ = this.update(cx, |store, _| {
                if sent.is_err() {
                    store.unheard = Some((text, id));
                } else if store.unheard.as_ref().is_some_and(|(_, old)| *old == id) {
                    store.unheard = None;
                }
            });
            sent
        })
    }

    // Sends a command that shows another chat; when it fails the chat on screen stays the open one.
    fn switch(&mut self, msg: ClientMessage, cx: &mut Context<Self>) {
        self.chats.open();
        self.switches += 1;
        let (switch, sent) = (self.switches, self.post(msg, cx));
        cx.spawn(async move |this, cx| {
            if sent.await {
                return;
            }
            let _ = this.update(cx, |store, cx| {
                if store.switches == switch {
                    store.stay();
                    cx.notify();
                }
            });
        })
        .detach();
    }

    fn stay(&mut self) {
        if !self.chats.settled {
            self.stream.set_chat(&self.chats.session.id);
            self.chats.settled = true;
        }
    }

    // The server's word on the stream that a command failed after it had taken it.
    fn refused(&mut self, text: String) {
        self.failed = Some((self.chat_id().to_owned(), text));
        self.stay();
    }

    // Starts a chat in a folder; the server switches this stream to it.
    pub fn new_in(&mut self, cwd: &str, cx: &mut Context<Self>) {
        self.switch(ClientMessage::NewIn { cwd: cwd.to_owned() }, cx);
    }

    // Opens a saved chat as a live one; the stream follows its init.
    pub fn open_saved(&mut self, session: &str, cx: &mut Context<Self>) {
        let session_id = session.to_owned();
        self.switch(ClientMessage::OpenSession { session_id }, cx);
    }

    // Shows another chat: its init arrives on the stream, and a reconnect asks for it.
    pub fn open(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.stream.set_chat(chat);
        self.switch(ClientMessage::View { id: chat.to_owned() }, cx);
    }

    // Why the open chat's older events did not load.
    pub fn unpaged(&self) -> Option<&str> {
        self.unpaged
            .as_ref()
            .filter(|(chat, _)| chat == self.chat_id())
            .map(|(_, why)| why.as_str())
    }

    // Loads the page of events before the first held one.
    pub fn load_earlier(&mut self, cx: &mut Context<Self>) {
        let Some(first) = self.chats.events.first().and_then(|e| e.id()).map(str::to_owned) else {
            return;
        };
        if self.paging || self.chats.earlier == 0 {
            return;
        }
        self.paging = true;
        self.unpaged = None;
        cx.notify();
        let (api, chat) = (self.api.clone(), self.chat_id().to_owned());
        let of = chat.clone();
        let page = cx.background_spawn(async move { api.earlier(&chat, &first, ROW_WINDOW).map(|p| (first, p)) });
        cx.spawn(async move |this, cx| {
            let page = page.await;
            this.update(cx, |store, cx| {
                store.paging = false;
                match page {
                    Ok((first, page)) => {
                        store.chats.prepend(&first, page);
                    }
                    Err(e) => store.unpaged = Some((of, format!("Older messages not loaded: {e}"))),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

#[cfg(test)]
mod tests;
