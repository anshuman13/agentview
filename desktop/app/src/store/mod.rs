// The window's state as a GPUI entity fed by the event stream. It says what changed as a `Changed` event and never
// notifies: a view draws again only when a part it shows changed.
mod changed;
mod chats;
mod drafts;
mod fresh;
mod held;
mod old;
mod rules;
mod seen;
mod sending;

pub use changed::Changed;
pub use chats::Chats;
pub use drafts::{ASK, Drafts, Half, read_list, restore_unsent, write_list};
pub use fresh::{Fresh, How, NEW, NewChatInfo};
pub use held::{Go, Held, Stage, UNDO};
pub use old::{Restored, Sought, ToAllChats};
pub use rules::{append_to, held_order, merge_tail, trim_held, with_new};
pub use seen::{Kept, Marked};

use crate::net::{Api, EventStream, NOT_CONNECTED, Part, ROW_WINDOW, StreamEvent};
use crate::protocol::{ClientMessage, ReviewFindings, ServerMessage};
use crate::shell::wake::{self, Hold};
use std::collections::HashMap;
use std::time::Duration;

use gpui_kit::{App, AppContext, Context, Entity, EventEmitter, Subscription, Task};

// How long a prompt waits for the server before its row says so.
const LATE_AFTER: Duration = Duration::from_secs(2);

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
    // The same for the page after an older part.
    unpaged_later: Option<(String, String)>,
    // The chat whose last command failed, and why.
    failed: Option<(String, String)>,
    // The chats where you denied a request and have not said why yet, with the requests that were open then.
    denied: HashMap<String, Vec<String>>,
    // The chat you last answered while it was open.
    answered: Option<String>,
    // The text and id of the last Ask that failed: the server may have it all the same.
    unheard: Option<(String, String)>,
    // The open chat was opened from All chats, and what a search found in it.
    pub from_all: bool,
    pub sought: Option<Sought>,
    // The page of a new chat stands in the chat's place, and the last chat that was started there.
    fresh: Option<Fresh>,
    born: Option<String>,
    // Counts the switches to another chat, so a late failure does not undo a newer one.
    switches: u64,
    // What changed since the views last heard, and what holds back the next word to them.
    changed: Changed,
    hold: Option<Hold>,
    // The user's last command has no answer yet, which shows at once.
    asked: bool,
    // The session last reported as seen.
    looked: Option<String>,
    // The answers that can be undone or are on their way, oldest first.
    held: Vec<Held>,
    // What was sent to a chat, for the tests.
    #[cfg(test)]
    pub sent: Vec<ClientMessage>,
    api: Api,
    stream: EventStream,
    _pump: Task<()>,
    _sight: [Subscription; 2],
}

impl EventEmitter<Changed> for Store {}

// The open chat's agent shows the user a file, at a line when it named one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShowFile {
    pub path: String,
    pub line: Option<usize>,
}

impl EventEmitter<ShowFile> for Store {}

// The agent of a chat asks which page is open beside it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LookAtPage {
    pub id: String,
    pub chat: String,
    pub picture: bool,
}

impl EventEmitter<LookAtPage> for Store {}

// The changes of the open chat's folder from one commit to another, on the Changes page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShowRange {
    pub from: String,
    pub to: String,
}

impl EventEmitter<ShowRange> for Store {}

// The drawing of a task's sketch began, ended or failed, so the sketch is read again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SketchDrawn {
    pub card: String,
    pub slug: String,
    pub screen: String,
}

impl EventEmitter<SketchDrawn> for Store {}

// What a review found, as it is after the review or an answer.
pub struct Found(pub ReviewFindings);

impl EventEmitter<Found> for Store {}

impl Store {
    // Opens the event stream for `chat` and applies its messages on the foreground thread.
    pub fn connect(api: Api, chat: &str, cx: &mut App) -> Entity<Self> {
        let (stream, rx) = EventStream::start(&api, chat);
        cx.new(|cx: &mut Context<Self>| {
            let pump = cx.spawn(async move |this, cx| {
                while let Ok(ev) = rx.recv().await {
                    let alive = this.update(cx, |store, cx| store.take(ev, cx));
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
                unpaged_later: None,
                failed: None,
                denied: HashMap::new(),
                answered: None,
                unheard: None,
                from_all: false,
                sought: None,
                fresh: None,
                born: None,
                switches: 0,
                changed: Changed::default(),
                hold: None,
                asked: false,
                looked: None,
                held: Vec::new(),
                #[cfg(test)]
                sent: Vec::new(),
                api,
                stream,
                _pump: pump,
                _sight: [wake::on_sight(cx, Self::flush), wake::on_watch(cx, Self::look_again)],
            }
        })
    }

    pub(crate) fn take(&mut self, ev: StreamEvent, cx: &mut Context<Self>) {
        let mut answers = true;
        let ran = self.chats.session.running == Some(true);
        let was = self.chat_id().to_owned();
        let mut init = false;
        let changed = match ev {
            StreamEvent::Link(up) => {
                if up {
                    relinked(&mut self.failed);
                }
                if std::mem::replace(&mut self.linked, up) == up {
                    return;
                }
                Changed::link()
            }
            StreamEvent::Message(msg) => match *msg {
                ServerMessage::Error { text } => {
                    self.refused(text);
                    Changed::link()
                }
                // Until the init of the chat being opened, the message is the old chat's.
                ServerMessage::OpenFile { path, line } => {
                    if self.chats.settled {
                        let line = line.filter(|l| *l > 0).map(|l| l as usize);
                        cx.emit(ShowFile { path, line });
                    }
                    return;
                }
                ServerMessage::LookAtPage { id, chat, picture } => {
                    cx.emit(LookAtPage { id, chat, picture });
                    return;
                }
                ServerMessage::Seen {
                    session_id: row,
                    unseen,
                    failed,
                } => {
                    cx.emit(Marked { row, unseen, failed });
                    return;
                }
                ServerMessage::Pins { pins, mutes } => {
                    cx.emit(Kept { pins, mutes });
                    return;
                }
                ServerMessage::Findings { review } => {
                    cx.emit(Found(review));
                    return;
                }
                ServerMessage::Sketch { card, slug, screen } => {
                    cx.emit(SketchDrawn { card, slug, screen });
                    return;
                }
                msg => {
                    init = matches!(msg, ServerMessage::Init { .. });
                    answers = !matches!(msg, ServerMessage::Append { .. } | ServerMessage::Live { .. });
                    self.chats.apply(msg)
                }
            },
        };
        if init {
            self.opened(&was, cx);
        }
        // A new_session switches this stream to the new chat, so a reconnect asks for that one.
        if changed.any() && !self.chats.session.id.is_empty() {
            self.stream.set_chat(&self.chats.session.id);
        }
        if changed.all || (ran && self.chats.session.running != Some(true)) {
            self.look(cx);
        }
        let now = answers && changed.any() && std::mem::take(&mut self.asked);
        self.tell(changed, now, cx);
    }

    // Says what changed: at once with `now` or after a quiet spell, else with what follows shortly. A hidden window
    // hears it when it shows.
    fn tell(&mut self, changed: Changed, now: bool, cx: &mut Context<Self>) {
        self.changed.merge(changed);
        if now || self.hold.is_none() {
            self.flush(cx);
        }
    }

    fn flush(&mut self, cx: &mut Context<Self>) {
        if !wake::visible(cx) || !self.changed.any() {
            self.hold = None;
            return;
        }
        cx.emit(std::mem::take(&mut self.changed));
        self.hold = Some(wake::hold(cx, Self::flush));
    }

    pub fn api(&self) -> Api {
        self.api.clone()
    }

    // What the open chat's draft is kept under: its session, which a restart keeps, or its own id until it has one.
    pub fn draft_key(&self) -> &str {
        if self.fresh.is_some() {
            return NEW;
        }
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
        self.call_in(self.chat_id().to_owned(), msg, cx)
    }

    fn call_in(&self, chat: String, msg: ClientMessage, cx: &App) -> Task<Result<(), String>> {
        let (api, cid) = (self.api.clone(), self.stream.cid.clone());
        cx.background_spawn(async move { api.cmd(&cid, &chat, &msg) })
    }

    // Sends for the open chat; a failure is the line under its box until the next command. True once the server has it.
    pub fn post(&mut self, msg: ClientMessage, cx: &mut Context<Self>) -> Task<bool> {
        self.post_in(self.chat_id().to_owned(), msg, cx)
    }

    // `post` for the prompt in `msg`, which shows at once.
    pub fn say(&mut self, id: &str, text: &str, msg: ClientMessage, cx: &mut Context<Self>) -> Task<bool> {
        let now = || jiff::Timestamp::now().as_millisecond();
        let queued = matches!(msg, ClientMessage::Queue { .. });
        self.denied.remove(&self.chats.session.id);
        let sent = self.post(msg, cx);
        self.chats.send(id, text, queued, now());
        self.tell(Changed::event(id), true, cx);
        let late = id.to_owned();
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(LATE_AFTER).await;
            let _ = this.update(cx, |store, cx| {
                if store.chats.late(&late) {
                    store.tell(Changed::event(&late), true, cx);
                }
            });
        })
        .detach();
        let id = id.to_owned();
        cx.spawn(async move |this, cx| {
            let ok = sent.await;
            let _ = this.update(cx, |store, cx| {
                if ok {
                    store.chats.sent(&id, now());
                } else if store.chats.unsend(&id) {
                    store.tell(Changed::event(&id), true, cx);
                }
            });
            ok
        })
    }

    // Sends for any chat; the caller shows why it failed. An answer that waits for its Undo goes first.
    pub fn tell_chat(&mut self, chat: String, msg: ClientMessage, cx: &mut Context<Self>) -> Task<Result<(), String>> {
        let first = match msg {
            ClientMessage::Interrupt => {
                self.drop_held(&chat, cx);
                Vec::new()
            }
            // Only another chat shows.
            ClientMessage::View { .. } | ClientMessage::OpenSession { .. } | ClientMessage::NewIn { .. } => Vec::new(),
            _ => self.deliver_all(Some(&chat), cx),
        };
        self.asked = true;
        #[cfg(test)]
        self.sent.push(msg.clone());
        self.note_answer(&chat, &msg);
        if first.is_empty() {
            return self.call_in(chat, msg, cx);
        }
        let (api, cid) = (self.api.clone(), self.stream.cid.clone());
        cx.background_spawn(async move {
            for answer in first {
                answer.await;
            }
            api.cmd(&cid, &chat, &msg)
        })
    }

    // Shows what you put off in `chat` as open in this window alone. None makes it quiet again.
    pub fn answer_now(&mut self, chat: Option<&str>, cx: &mut Context<Self>) {
        if self.chats.answer_now(chat) {
            let changed = Changed {
                pending: true,
                ..Changed::default()
            };
            self.tell(changed, true, cx);
        }
    }

    // Shows a file as when the chat's agent opens it.
    pub fn show_file(&self, path: String, cx: &mut Context<Self>) {
        cx.emit(ShowFile { path, line: None });
    }

    pub fn show_range(&self, from: String, to: String, cx: &mut Context<Self>) {
        cx.emit(ShowRange { from, to });
    }

    // `post` for a chat that may no longer be the open one.
    pub fn post_in(&mut self, chat: String, msg: ClientMessage, cx: &mut Context<Self>) -> Task<bool> {
        self.clear_failure(cx);
        let reply = self.tell_chat(chat.clone(), msg, cx);
        cx.spawn(async move |this, cx| {
            let Err(e) = reply.await else { return true };
            let _ = this.update(cx, |store, cx| {
                store.failed = Some((chat, e));
                store.tell(Changed::link(), true, cx);
            });
            false
        })
    }

    pub fn send(&mut self, msg: ClientMessage, cx: &mut Context<Self>) {
        if !self.chosen(&msg, cx) {
            self.post(msg, cx).detach();
        }
    }

    pub fn clear_failure(&mut self, cx: &mut Context<Self>) {
        if self.failed.take().is_some() {
            self.tell(Changed::link(), true, cx);
        }
    }

    // The box of `chat` asks why you denied, or no longer does.
    pub fn ask_why(&mut self, chat: &str, asks: bool, cx: &mut Context<Self>) {
        let was = self.denied.remove(chat).is_some();
        if asks {
            let open = self.chats.pending.iter().filter(|_| self.chat_id() == chat);
            let ids = open.map(|p| p.id().to_owned()).collect();
            self.denied.insert(chat.to_owned(), ids);
        }
        if was || asks {
            self.tell(Changed::link(), true, cx);
        }
    }

    // The requests that were open when you denied one in the open chat. None when its box has nothing to ask.
    pub fn denied(&self) -> Option<&[String]> {
        self.denied.get(self.chat_id()).map(Vec::as_slice)
    }

    fn note_answer(&mut self, chat: &str, msg: &ClientMessage) {
        let answers = matches!(msg, ClientMessage::Answer { .. } | ClientMessage::Permission { .. });
        if answers && chat == self.chat_id() {
            self.answered = Some(chat.to_owned());
        }
    }

    // The open chat, once you answered something in it.
    pub fn answered(&self) -> Option<&str> {
        self.answered.as_deref().filter(|chat| *chat == self.chat_id())
    }

    // Why the open chat's last command failed.
    pub fn failure(&self) -> Option<&str> {
        self.failed
            .as_ref()
            .filter(|(chat, _)| self.fresh.is_none() && chat == self.chat_id())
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
        self.asked = true;
        self.fresh = None;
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
        self.fresh = None;
        (self.from_all, self.sought) = (false, None);
        self.switches += 1;
        let (switch, sent) = (self.switches, self.post(msg, cx));
        cx.spawn(async move |this, cx| {
            if sent.await {
                return;
            }
            let _ = this.update(cx, |store, cx| {
                if store.switches == switch {
                    store.stay();
                    store.tell(Changed::link(), true, cx);
                }
            });
        })
        .detach();
    }

    fn stay(&mut self) {
        if !self.chats.settled {
            self.stream.set_chat(&self.chats.session.id);
            self.chats.settled = true;
            self.sought = None;
        }
    }

    // The server's word on the stream that a command failed after it had taken it.
    fn refused(&mut self, text: String) {
        self.failed = Some((self.chat_id().to_owned(), text));
        self.stay();
    }

    // Opens a saved chat as a live one; the stream follows its init.
    pub fn open_saved(&mut self, session: &str, cx: &mut Context<Self>) {
        let session_id = session.to_owned();
        self.switch(ClientMessage::OpenSession { session_id }, cx);
    }

    // Goes on from a reply in a new chat; the stream follows its init.
    pub fn go_on(&mut self, reply: &str, cx: &mut Context<Self>) {
        let up_to = reply.to_owned();
        self.switch(ClientMessage::NewFrom { up_to }, cx);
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

    // Why what comes after the older part that shows did not load.
    pub fn unpaged_later(&self) -> Option<&str> {
        self.unpaged_later
            .as_ref()
            .filter(|(chat, _)| chat == self.chat_id() && self.chats.part.is_some())
            .map(|(_, why)| why.as_str())
    }

    // Loads the page of events before the first held one.
    pub fn load_earlier(&mut self, cx: &mut Context<Self>) {
        let Some(first) = self.chats.shown().first().and_then(|e| e.id()).map(str::to_owned) else {
            return;
        };
        if self.paging || self.chats.before() == 0 {
            return;
        }
        self.paging = true;
        self.unpaged = None;
        self.tell(Changed::link(), true, cx);
        let (api, chat) = (self.api.clone(), self.chat_id().to_owned());
        let of = chat.clone();
        let page = cx.background_spawn(async move { api.earlier(&chat, &first, ROW_WINDOW).map(|p| (first, p)) });
        cx.spawn(async move |this, cx| {
            let page = page.await;
            this.update(cx, |store, cx| {
                store.paging = false;
                let mut changed = Changed::link();
                match page {
                    Ok((first, page)) => changed.all = store.chats.prepend(&first, page),
                    Err(e) => store.unpaged = Some((of, format!("Older messages not loaded: {e}"))),
                }
                store.tell(changed, true, cx);
            })
            .ok();
        })
        .detach();
    }

    // Shows the part of the chat with this message, which loads alone when it is not there. False when it did not load.
    pub fn turn_to(&mut self, id: &str, cx: &mut Context<Self>) -> Task<bool> {
        let part = self.chats.part.is_some();
        if self.chats.turn_to(id) {
            if part && self.chats.part.is_none() {
                self.tell(Changed::all(), true, cx);
            }
            return Task::ready(true);
        }
        let (api, chat, id) = (self.api.clone(), self.chat_id().to_owned(), id.to_owned());
        let of = chat.clone();
        let page = cx.background_spawn(async move { api.part(&chat, Part::Around, &id) });
        cx.spawn(async move |this, cx| {
            let Ok(page) = page.await else { return false };
            let shown = this.update(cx, |store, cx| {
                let here = store.chats.settled && store.chat_id() == of;
                if here {
                    (store.unpaged, store.unpaged_later) = (None, None);
                    store.chats.show_part(page);
                    store.tell(Changed::all(), true, cx);
                }
                here
            });
            shown.unwrap_or(false)
        })
    }

    // Loads what comes after the older part that shows.
    pub fn load_later(&mut self, cx: &mut Context<Self>) {
        let part = self.chats.part.as_ref();
        let Some(last) = part.and_then(|p| p.events.last()?.id()).map(str::to_owned) else {
            return;
        };
        if self.paging {
            return;
        }
        self.paging = true;
        self.unpaged_later = None;
        self.tell(Changed::link(), true, cx);
        let (api, chat) = (self.api.clone(), self.chat_id().to_owned());
        let of = chat.clone();
        let page = cx.background_spawn(async move { api.part(&chat, Part::After, &last).map(|p| (last, p)) });
        cx.spawn(async move |this, cx| {
            let page = page.await;
            this.update(cx, |store, cx| {
                store.paging = false;
                let mut changed = Changed::link();
                match page {
                    Ok((last, page)) => changed.all = store.chats.append(&last, page),
                    Err(e) => store.unpaged_later = Some((of, format!("Newer messages not loaded: {e}"))),
                }
                store.tell(changed, true, cx);
            })
            .ok();
        })
        .detach();
    }

    // Back to the newest messages.
    pub fn leave_part(&mut self, cx: &mut Context<Self>) {
        if self.chats.part.take().is_some() {
            self.tell(Changed::all(), true, cx);
        }
    }
}

#[cfg(test)]
mod tests;
