// The page of a new chat. The chat starts with its first words; until then only this window knows of it, and the chat
// from before stays the open one behind it.
use gpui_kit::{AppContext, Context, Task};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{Changed, Store};
use crate::net::NOT_CONNECTED;
use crate::protocol::{ClientMessage, SessionInfo};

// What the draft of a new chat is kept under.
pub const NEW: &str = "new";

// Protocol `StartHow`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct How {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub place: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
}

impl How {
    // These choices, and the other's where nothing was chosen.
    fn over(self, other: &Self) -> Self {
        let other = other.clone();
        Self {
            place: self.place.or(other.place),
            start: self.start.or(other.start),
            mode: self.mode.or(other.mode),
            review: self.review.or(other.review),
            style: self.style.or(other.style),
            model: self.model.or(other.model),
            effort: self.effort.or(other.effort),
        }
    }
}

// GET /api/new-chat.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct NewChatInfo {
    pub provider: Option<String>,
    // The folder can have its own copy per chat.
    pub copies: bool,
    // As in the last chat there.
    pub how: How,
    pub models: Value,
    pub capabilities: Value,
}

#[derive(Debug, Default)]
pub struct Fresh {
    pub cwd: String,
    // What was chosen on this page, which stays when the project changes.
    picked: How,
    pub info: NewChatInfo,
    // As the box reads the session of a chat.
    pub session: SessionInfo,
    // The words on their way to the server.
    pub starting: Option<String>,
    // The server has them, and the chat is about to open.
    taken: bool,
    stop: bool,
    // Why it did not start.
    pub failed: Option<String>,
}

impl Fresh {
    pub fn how(&self) -> How {
        self.picked.clone().over(&self.info.how)
    }

    pub fn copy(&self) -> bool {
        self.info.copies && self.how().place.as_deref() != Some("project")
    }

    pub(crate) fn starts(&mut self, text: &str) {
        (self.starting, self.failed) = (Some(text.to_owned()), None);
        (self.taken, self.stop) = (false, false);
        self.fill();
    }

    // Fills in what the box shows.
    fn fill(&mut self) {
        let how = self.how();
        let s = &mut self.session;
        s.cwd = Some(self.cwd.clone());
        s.model = how.model;
        s.effort = Some(how.effort.unwrap_or_else(|| "medium".into()));
        s.permission_mode = Some(how.mode.unwrap_or_else(|| "auto".into()));
        s.running = Some(self.starting.is_some());
        s.provider.clone_from(&self.info.provider);
        s.rest.insert("models".into(), self.info.models.clone());
        s.rest.insert("capabilities".into(), self.info.capabilities.clone());
    }
}

fn reason(e: &str) -> String {
    let why = if e == NOT_CONNECTED {
        "Mekk can’t be reached"
    } else {
        e
    };
    why.trim_end_matches('.').to_owned()
}

impl Store {
    pub fn fresh(&self) -> Option<&Fresh> {
        self.fresh.as_ref()
    }

    #[cfg(test)]
    pub fn fresh_mut(&mut self) -> Option<&mut Fresh> {
        self.fresh.as_mut()
    }

    // The session the box writes in.
    pub fn box_session(&self) -> &SessionInfo {
        self.fresh.as_ref().map_or(&self.chats.session, |f| &f.session)
    }

    // The chat the page of a new chat became.
    pub fn born(&self) -> Option<&str> {
        self.born.as_deref()
    }

    // Opens the page of a new chat in a folder, or changes the project of the open one.
    pub fn new_in(&mut self, cwd: &str, cx: &mut Context<Self>) {
        if self.fresh.as_ref().is_some_and(|f| f.starting.is_some()) {
            return;
        }
        self.clear_failure(cx);
        (self.from_all, self.sought) = (false, None);
        // The commands are the agent's, and its files those of the folder.
        let open = &self.chats.session;
        let mut session = SessionInfo::default();
        if open.cwd.as_deref() == Some(cwd) {
            session.id.clone_from(&open.id);
        }
        if let Some(commands) = open.rest.get("commands") {
            session.rest.insert("commands".into(), commands.clone());
        }
        let picked = self.fresh.take().map(|f| f.picked).unwrap_or_default();
        let mut fresh = Fresh {
            cwd: cwd.to_owned(),
            picked,
            session,
            ..Fresh::default()
        };
        fresh.fill();
        self.fresh = Some(fresh);
        self.tell(Changed::all(), true, cx);
        let (api, folder) = (self.api(), cwd.to_owned());
        let info = cx.background_spawn(async move { (api.new_chat(&folder), folder) });
        cx.spawn(async move |this, cx| {
            // Without an answer the server fills in what was not chosen here.
            let (Ok(info), folder) = info.await else { return };
            let _ = this.update(cx, |s, cx| s.fill_in(&folder, info, cx));
        })
        .detach();
    }

    pub(crate) fn fill_in(&mut self, cwd: &str, info: NewChatInfo, cx: &mut Context<Self>) {
        let Some(f) = self.fresh.as_mut().filter(|f| f.cwd == cwd) else {
            return;
        };
        f.info = info;
        f.fill();
        self.tell(Changed::all(), true, cx);
    }

    pub fn choose(&mut self, picked: How, cx: &mut Context<Self>) {
        if let Some(f) = &mut self.fresh {
            f.picked = picked.over(&f.picked);
            f.fill();
            self.tell(Changed::all(), true, cx);
        }
    }

    // What the menus of the box say goes to the page while there is no chat yet. False for any other message.
    pub(super) fn chosen(&mut self, msg: &ClientMessage, cx: &mut Context<Self>) -> bool {
        if self.fresh.is_none() {
            return false;
        }
        let mut how = How::default();
        match msg {
            ClientMessage::SetModel { model } => how.model = Some(model.clone()),
            ClientMessage::SetEffort { effort } => how.effort = Some(effort.clone()),
            ClientMessage::SetPermissionMode { mode } => how.mode = Some(mode.clone()),
            ClientMessage::Interrupt => {
                // It is stopped as soon as it is there.
                if let Some(f) = &mut self.fresh {
                    f.stop = true;
                }
                return true;
            }
            _ => return false,
        }
        self.choose(how, cx);
        true
    }

    // Starts the chat. True once the server has the words; else the page is as it was, with the reason.
    pub fn start_chat(&mut self, text: &str, id: &str, cx: &mut Context<Self>) -> Task<bool> {
        let Some(f) = &mut self.fresh else {
            return Task::ready(false);
        };
        f.starts(text);
        let how = f.how();
        let msg = ClientMessage::NewIn {
            cwd: f.cwd.clone(),
            text: text.to_owned(),
            id: id.to_owned(),
            how: json!(how),
        };
        let sent = self.tell_chat(self.chat_id().to_owned(), msg, cx);
        self.tell(Changed::all(), true, cx);
        cx.spawn(async move |this, cx| {
            let sent = sent.await;
            let ok = sent.is_ok();
            let _ = this.update(cx, |s, cx| {
                let Some(f) = s.fresh.as_mut().filter(|f| f.starting.is_some()) else {
                    return;
                };
                match sent {
                    Ok(()) => f.taken = true,
                    Err(e) => {
                        (f.starting, f.failed) = (None, Some(reason(&e)));
                        f.fill();
                        s.tell(Changed::all(), true, cx);
                    }
                }
            });
            ok
        })
    }

    // An init came while `was` was the open chat: another chat is the one that was started.
    pub(super) fn opened(&mut self, was: &str, cx: &mut Context<Self>) {
        let Some(f) = self.fresh.take_if(|f| f.starting.is_some()) else {
            return;
        };
        if self.chat_id() != was {
            self.born = Some(self.chat_id().to_owned());
            if f.stop {
                self.send(ClientMessage::Interrupt, cx);
            }
        } else if !f.taken {
            self.fresh = Some(f);
        }
    }
}
