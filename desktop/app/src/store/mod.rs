// The window's state as a GPUI entity fed by the event stream; views observe it.
mod chats;
mod rules;

pub use chats::Chats;
pub use rules::{SeenMark, append_to, held_order, merge_seen, merge_tail, trim_held, with_new};

use crate::net::{Api, EventStream, ROW_WINDOW, StreamEvent};
use crate::protocol::ClientMessage;
use gpui_kit::{App, AppContext, Context, Entity, Task};

pub struct Store {
    pub chats: Chats,
    pub linked: bool,
    // A page of older events is on its way.
    pub paging: bool,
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
                            StreamEvent::Link(up) => std::mem::replace(&mut store.linked, up) != up,
                            StreamEvent::Message(msg) => store.chats.apply(*msg),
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
                api,
                stream,
                _pump: pump,
            }
        })
    }

    pub fn api(&self) -> Api {
        self.api.clone()
    }

    pub fn chat_id(&self) -> &str {
        &self.chats.session.id
    }

    // POST /api/cmd off the foreground thread; a failure is logged, the stream shows the outcome.
    pub fn send(&self, msg: ClientMessage, cx: &mut Context<Self>) {
        let (api, cid, chat) = (self.api.clone(), self.stream.cid.clone(), self.chat_id().to_owned());
        cx.background_spawn(async move {
            if let Err(e) = api.cmd(&cid, &chat, &msg) {
                log::warn!("command failed: {e}");
            }
        })
        .detach();
    }

    // Starts an Ask chat with the question; the server switches this stream to it.
    pub fn ask(&self, text: String, profile: &str, cx: &mut Context<Self>) {
        let msg = ClientMessage::NewSession {
            profile: profile.to_owned(),
            provider: "claude",
            text,
        };
        self.send(msg, cx);
    }

    // Starts a chat in a folder; the server switches this stream to it.
    pub fn new_in(&mut self, cwd: &str, cx: &mut Context<Self>) {
        self.chats.open();
        self.send(ClientMessage::NewIn { cwd: cwd.to_owned() }, cx);
    }

    // Opens a saved chat as a live one; the stream follows its init.
    pub fn open_saved(&mut self, session: &str, cx: &mut Context<Self>) {
        self.chats.open();
        self.send(
            ClientMessage::OpenSession {
                session_id: session.to_owned(),
            },
            cx,
        );
    }

    // Shows another chat: its init arrives on the stream, and a reconnect asks for it.
    pub fn open(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.stream.set_chat(chat);
        self.chats.open();
        self.send(ClientMessage::View { id: chat.to_owned() }, cx);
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
        let (api, chat) = (self.api.clone(), self.chat_id().to_owned());
        let page = cx.background_spawn(async move { api.earlier(&chat, &first, ROW_WINDOW).map(|p| (first, p)) });
        cx.spawn(async move |this, cx| {
            let page = page.await;
            this.update(cx, |store, cx| {
                store.paging = false;
                match page {
                    Ok((first, page)) => {
                        store.chats.prepend(&first, page);
                    }
                    Err(e) => log::warn!("earlier events failed: {e}"),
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
