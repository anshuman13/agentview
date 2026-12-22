// Prompts drawn before the server has them. They stand after the held events of their chat until the server's event
// with the same id comes; the phone's `SendingLogic.kt` runs the same cases (`shared/fixtures/sent-message.json`).
use crate::protocol::{ChatEvent, Sending, ServerMessage};

// A chat read again this long after the server took a prompt has it, unless the prompt was lost.
const LOST_AFTER_MS: i64 = 2000;

#[derive(Debug)]
struct Sent {
    chat: String,
    event: ChatEvent,
    // When the server answered that it has the prompt.
    taken: Option<i64>,
}

#[derive(Debug, Default)]
pub struct Outgoing(Vec<Sent>);

impl Outgoing {
    // `queued` when it waits for the running turn.
    pub fn add(&mut self, chat: &str, id: &str, text: &str, queued: bool, at: i64) {
        self.0.push(Sent {
            chat: chat.to_owned(),
            event: ChatEvent::User {
                id: id.to_owned(),
                text: text.to_owned(),
                at,
                stopping: false,
                queued,
                voice: false,
                mid_turn: false,
                removable: false,
                already_read: false,
                sending: Sending::Now,
            },
            taken: None,
        });
    }

    pub fn remove(&mut self, id: &str) -> bool {
        let held = self.0.len();
        self.0.retain(|s| s.event.id() != Some(id));
        self.0.len() != held
    }

    pub fn taken(&mut self, id: &str, now: i64) {
        if let Some(s) = self.0.iter_mut().find(|s| s.event.id() == Some(id)) {
            s.taken = Some(now);
        }
    }

    // False when the prompt is not on its way any more.
    pub fn late(&mut self, id: &str) -> bool {
        let Some(s) = self.0.iter_mut().find(|s| s.event.id() == Some(id)) else {
            return false;
        };
        if let ChatEvent::User { sending, .. } = &mut s.event {
            *sending = Sending::Late;
        }
        true
    }

    // Lets go of what the server's message settles, which `shown` is the open chat for.
    pub fn heard(&mut self, msg: &ServerMessage, shown: &str, now: i64) {
        if self.0.is_empty() {
            return;
        }
        match msg {
            ServerMessage::Event { event } => {
                let unsent = match event {
                    ChatEvent::System { unsent, .. } => unsent.as_deref(),
                    _ => None,
                };
                self.0
                    .retain(|s| s.chat != shown || (s.event.id() != event.id() && s.event.id() != unsent));
            }
            ServerMessage::Init { state, .. } => self.0.retain(|s| {
                s.chat != state.session.id
                    || !(state.events.iter().any(|e| e.id() == s.event.id())
                        || s.taken.is_some_and(|at| now - at > LOST_AFTER_MS))
            }),
            _ => {}
        }
    }

    // The ones of `chat`, oldest first.
    pub fn of<'a>(&'a self, chat: &'a str) -> impl Iterator<Item = &'a ChatEvent> {
        self.0.iter().filter(move |s| s.chat == chat).map(|s| &s.event)
    }
}
