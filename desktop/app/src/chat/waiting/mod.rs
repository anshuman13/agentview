// The messages the agent has not read yet: the next one as a line above the box, and all of them on a page of their own
// (`page.rs`). The phone runs the same cases (`shared/fixtures/queue-strip.json`).
pub mod page;

use crate::theme::kit::Tip as _;
use std::sync::LazyLock;

use gpui_kit::prelude::*;
use gpui_kit::*;
use regex::Regex;
use serde_json::{Value, json};

use crate::protocol::{ChatEvent, ClientMessage, Sending, SessionInfo};
use crate::shell::frames;
use crate::store::{Changed, Chats, Store};
use crate::theme::{Theme, kit, tokens};
use crate::time::{meeting_when, now_ms};

static MARK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[(?:Image|File): ([^\]]+)\]").expect("pattern"));

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub id: String,
    // As it was sent.
    pub sent: String,
    // One line without the marks of its files, or the first file's name when it is only files.
    pub text: String,
    pub files: bool,
    pub removable: bool,
    pub sending: Sending,
}

impl Message {
    // It can still be taken from the agent.
    pub fn can_change(&self) -> bool {
        self.removable && self.sending == Sending::Taken
    }

    // Its buttons, by what they send. One on its way has none yet. While the chat compacts there is no turn to stop, so
    // Send now would do nothing.
    pub fn actions(&self, compacting: bool) -> &'static [&'static str] {
        match (self.sending, self.removable, compacting) {
            (Sending::Taken, true, false) => &["remove", "send_now"],
            (Sending::Taken, true, true) => &["remove"],
            (Sending::Taken, false, false) => &["send_now"],
            _ => &[],
        }
    }
}

pub fn waiting(events: &[ChatEvent]) -> Vec<Message> {
    let queued = events.iter().filter_map(|e| match e {
        ChatEvent::User {
            id,
            text,
            queued: true,
            removable,
            sending,
            ..
        } => Some((id, text, *removable, *sending)),
        _ => None,
    });
    queued
        .map(|(id, text, removable, sending)| {
            let file = MARK.captures(text).map(|m| m[1].to_owned());
            let bare = MARK.replace_all(text, " ");
            let mut line = bare.split_whitespace().collect::<Vec<_>>().join(" ");
            if let Some(path) = file.as_ref().filter(|_| line.is_empty()) {
                path.rsplit('/').next().unwrap_or(path).clone_into(&mut line);
            }
            Message {
                id: id.clone(),
                sent: text.clone(),
                text: line,
                files: file.is_some(),
                removable,
                sending,
            }
        })
        .collect()
}

// The message a key acts on: Up takes back the newest that can be, ⌘Enter sends the first.
pub fn acted(events: &[ChatEvent], name: &str, compacting: bool) -> Option<String> {
    let mut all = waiting(events)
        .into_iter()
        .filter(|m| m.actions(compacting).contains(&name));
    let found = if name == "remove" { all.next_back() } else { all.next() };
    found.map(|m| m.id)
}

// What holds the messages back: Send now, or a usage limit until the time in words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Held {
    No,
    Yes,
    Until(String),
}

impl Held {
    fn of(session: &SessionInfo) -> Self {
        match session.rest.get("queueHeld").filter(|h| !h.is_null()) {
            None => Self::No,
            Some(h) => match h.get("until").and_then(Value::as_i64) {
                Some(at) => Self::Until(meeting_when(at, now_ms())),
                None => Self::Yes,
            },
        }
    }
}

// What they wait for, with their number when there are several.
pub fn line(count: usize, held: &Held, compacting: bool) -> String {
    let what = match count {
        0 => return String::new(),
        1 => "Waiting".to_owned(),
        n => format!("{n} waiting"),
    };
    match held {
        Held::Until(time) => format!("{what} until {time}"),
        Held::Yes => format!("{what} for Send now"),
        Held::No if compacting => format!("{what} for compacting to finish"),
        // One that goes by itself needs no words.
        Held::No if count == 1 => String::new(),
        Held::No => what,
    }
}

// The line above the box.
pub fn next(messages: &[Message]) -> Option<String> {
    messages.first().map(|m| format!("Next: {}", m.text))
}

// The text of a message that was taken back, for the box.
pub struct TakenBack(pub String);

// The line was clicked: all of them are to show.
pub struct ShowAll;

// A key in the box for the message `id`: `name` as in `Message::actions`.
pub struct Ask {
    pub name: &'static str,
    pub id: String,
}

pub struct Waiting {
    store: Entity<Store>,
    chat: String,
    messages: Vec<Message>,
    line: String,
    compacting: bool,
    // The message Up took back, until the server says whether the agent had read it.
    taking: Option<(String, String)>,
    _sub: Subscription,
}

impl EventEmitter<TakenBack> for Waiting {}
impl EventEmitter<ShowAll> for Waiting {}

impl Waiting {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        let sub = cx.subscribe(&store, |w: &mut Self, _, changed: &Changed, cx| {
            if changed.chat() || changed.link || !changed.events.is_empty() {
                w.follow(cx);
            }
        });
        Self {
            store,
            chat: String::new(),
            messages: Vec::new(),
            line: String::new(),
            compacting: false,
            taking: None,
            _sub: sub,
        }
    }

    pub fn shows(&self) -> bool {
        !self.messages.is_empty()
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let chats = &store.chats;
        if !chats.settled {
            return;
        }
        if self.chat != chats.session.id {
            self.chat.clone_from(&chats.session.id);
            self.taking = None;
        }
        let back = self.taken(chats, store.failure().is_some());
        let session = &chats.session;
        let messages = waiting(&chats.events);
        let compacting = session.compacting == Some(true);
        let held = Held::of(session);
        let line = line(messages.len(), &held, compacting);
        if let Some(text) = back {
            cx.emit(TakenBack(text));
        }
        if messages != self.messages || line != self.line || compacting != self.compacting {
            (self.messages, self.line, self.compacting) = (messages, line, compacting);
            cx.notify();
        }
    }

    // Lets go of the message being taken back once its fate is known, with its text when it is gone.
    fn taken(&mut self, chats: &Chats, failed: bool) -> Option<String> {
        let (id, _) = self.taking.as_ref()?;
        match chats.get(id) {
            Some(ChatEvent::User { queued: true, .. }) if !failed => None,
            Some(_) => {
                self.taking = None;
                None
            }
            None => self.taking.take().map(|(_, text)| text),
        }
    }

    pub fn act(&mut self, name: &str, id: &str, cx: &mut Context<Self>) {
        match name {
            "remove" => self.remove(id, cx),
            _ => self.send_now(id, cx),
        }
    }

    fn remove(&mut self, id: &str, cx: &mut Context<Self>) {
        if let Some(ChatEvent::User { text, .. }) = self.store.read(cx).chats.get(id) {
            self.taking = Some((id.to_owned(), text.clone()));
        }
        let msg = ClientMessage::Unqueue { id: id.to_owned() };
        self.store.update(cx, |s, cx| s.send(msg, cx));
    }

    fn send_now(&mut self, id: &str, cx: &mut Context<Self>) {
        let msg = ClientMessage::SendNow { id: id.to_owned() };
        self.store.update(cx, |s, cx| s.send(msg, cx));
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "next": next(&self.messages),
            "line": self.line,
            "messages": self.messages.iter().map(|m| &m.text).collect::<Vec<_>>(),
        })
    }
}

impl Render for Waiting {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("waiting", cx);
        let c = Theme::of(cx).c;
        let Some((first, next)) = self.messages.first().zip(next(&self.messages)) else {
            return div();
        };
        let says = match first.sending {
            Sending::Late => "Sending…".to_owned(),
            _ => self.line.clone(),
        };
        let send = first.actions(self.compacting).contains(&"send_now").then(|| {
            let id = first.id.clone();
            kit::icon_button("waiting-send-now", "Send now", "send", &c)
                .debug_selector(|| "waiting-send-now".into())
                .tip("Send now")
                .on_click(cx.listener(move |w, _, _, cx| {
                    cx.stop_propagation();
                    w.send_now(&id, cx);
                }))
        });
        let strong = c.fg_strong;
        let line = super::above::row()
            .id("waiting-next")
            .debug_selector(|| "waiting-next".into())
            .w_full()
            .px(tokens::SPACE_16)
            .text_size(tokens::TEXT_BODY)
            .text_color(c.fg_muted)
            .cursor_pointer()
            .hover(move |d| d.text_color(strong))
            .child(kit::icon("history", tokens::ICON_ROW, c.fg_muted))
            .child(div().flex_1().min_w_0().truncate().child(next))
            .children((!says.is_empty()).then(|| div().flex_none().child(says)))
            .children(send)
            .on_click(cx.listener(|_, _, _, cx| cx.emit(ShowAll)));
        div().child(line)
    }
}
