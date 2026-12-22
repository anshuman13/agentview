use super::Changed;
use super::rules::{append_to, held_order, merge_tail, trim_held, with_new};
use super::sending::Outgoing;
use crate::net::ROW_WINDOW;
use crate::protocol::{BuildRun, ChatEvent, Earlier, LiveChat, PendingRequest, ServerMessage, SessionInfo};

// The window's chat state, fed by the server messages in the order the stream gives them.
#[derive(Debug, Default)]
pub struct Chats {
    pub session: SessionInfo,
    pub status: String,
    pub events: Vec<ChatEvent>,
    // Events before the first held one that are not loaded yet.
    pub earlier: u64,
    pub pending: Vec<PendingRequest>,
    pub live: Vec<LiveChat>,
    // The live list came, also an empty one.
    pub listed: bool,
    // The builds that have a spec, the newest last.
    pub builds: Vec<BuildRun>,
    // Live chat ids in the sidebar's order: a chat keeps its row, a new one goes first once.
    pub order: Vec<String>,
    // False from a chat switch until its init, while events may still belong to the chat left.
    pub settled: bool,
    // The transcript shows the latest event, so the held list may trim its oldest events.
    pub at_latest: bool,
    // Prompts the server's event is not here for. Those of the open chat are also the last of `events`.
    outgoing: Outgoing,
}

impl Chats {
    pub fn new() -> Self {
        Self {
            at_latest: true,
            ..Self::default()
        }
    }

    // Applies one message and says what it changed of what the window shows.
    pub fn apply(&mut self, msg: ServerMessage) -> Changed {
        self.apply_at(msg, jiff::Timestamp::now().as_millisecond())
    }

    pub fn apply_at(&mut self, msg: ServerMessage, now: i64) -> Changed {
        self.outgoing.heard(&msg, &self.session.id, now);
        self.lift();
        let changed = self.take(msg);
        self.draw();
        changed
    }

    // Draws a prompt that leaves for the server. One sent again that the server had shows already.
    pub fn send(&mut self, id: &str, text: &str, queued: bool, now: i64) {
        if self.find(id).is_some() {
            return;
        }
        self.lift();
        self.outgoing.add(&self.session.id, id, text, queued, now);
        self.draw();
    }

    // The server answered that it has the prompt.
    pub fn sent(&mut self, id: &str, now: i64) {
        self.outgoing.taken(id, now);
    }

    // The prompt did not reach the server. False when it was not drawn any more.
    pub fn unsend(&mut self, id: &str) -> bool {
        self.lift();
        let gone = self.outgoing.remove(id);
        self.draw();
        gone
    }

    // The prompt has waited a while. False when it is not on its way any more.
    pub fn late(&mut self, id: &str) -> bool {
        self.lift();
        let late = self.outgoing.late(id);
        self.draw();
        late
    }

    fn lift(&mut self) {
        while self.events.last().is_some_and(ChatEvent::sending) {
            self.events.pop();
        }
    }

    fn draw(&mut self) {
        self.events.extend(self.outgoing.of(&self.session.id).cloned());
    }

    fn take(&mut self, msg: ServerMessage) -> Changed {
        let mut changed = Changed::default();
        match msg {
            ServerMessage::Init { state, .. } => {
                let state = *state;
                let same = self.session.id == state.session.id;
                (self.events, self.earlier) = match state.earlier {
                    Some(earlier) if same => {
                        merge_tail(&std::mem::take(&mut self.events), self.earlier, state.events, earlier)
                    }
                    earlier => (state.events, earlier.unwrap_or(0)),
                };
                self.session = state.session;
                self.status = state.status;
                self.pending = state.pending;
                self.settled = true;
                changed.all = true;
            }
            ServerMessage::Event { event } => changed.events.extend(self.event(event)),
            ServerMessage::Append { id, offset, text } => {
                let Some(i) = self.find(&id) else { return changed };
                let Some(ev) = append_to(&self.events[i], offset, &text) else {
                    return changed;
                };
                self.events[i] = ev;
                changed.grown.push(id);
            }
            ServerMessage::Status { text } => self.status = text,
            ServerMessage::Pending { request } => {
                self.pending.retain(|p| p.id() != request.id());
                self.pending.push(request);
                changed.pending = true;
            }
            ServerMessage::Resolved { id } => {
                let held = self.pending.len();
                self.pending.retain(|p| p.id() != id);
                changed.pending = self.pending.len() != held;
            }
            ServerMessage::Session { session } => {
                let held = self.session.clone();
                self.session.merge(*session);
                changed.session = self.session != held;
            }
            ServerMessage::Live { chats } => {
                let ids: Vec<String> = chats.iter().map(|c| c.id.clone()).collect();
                with_new(&mut self.order, &ids);
                let order = held_order(&self.order, &ids);
                changed.live = !self.listed || order != self.order || !same_live(&self.live, &chats);
                self.order = order;
                (self.live, self.listed) = (chats, true);
            }
            ServerMessage::Runs { mut runs } => {
                runs.retain(|r| r.kind == "build" && r.spec.is_some());
                changed.runs = runs != self.builds;
                self.builds = runs;
            }
            _ => {}
        }
        changed
    }

    // The open chat has no messages yet.
    pub fn fresh(&self) -> bool {
        self.settled && self.events.is_empty() && self.session.running != Some(true)
    }

    pub fn get(&self, id: &str) -> Option<&ChatEvent> {
        self.find(id).map(|i| &self.events[i])
    }

    // The chat's newest build, once its spec is past approval.
    pub fn build(&self, chat: &str) -> Option<&BuildRun> {
        let run = self.builds.iter().rfind(|r| r.chat_id == chat)?;
        (run.phase.as_deref() != Some("spec")).then_some(run)
    }

    // The live chats in sidebar order.
    pub fn rows(&self) -> impl Iterator<Item = &LiveChat> {
        self.order
            .iter()
            .filter_map(|id| self.live.iter().find(|c| &c.id == id))
    }

    // Switching chats: events until the new chat's init are dropped.
    pub fn open(&mut self) {
        self.settled = false;
    }

    // An older page from GET /api/chat/events?before=<first>; dropped when the held list no longer starts there.
    pub fn prepend(&mut self, first: &str, page: Earlier) -> bool {
        if self.events.first().and_then(ChatEvent::id) != Some(first) {
            return false;
        }
        self.events.splice(0..0, page.events);
        self.earlier = page.earlier;
        true
    }

    fn find(&self, id: &str) -> Option<usize> {
        self.events.iter().rposition(|e| e.id() == Some(id))
    }

    // The id of the event when it was taken in.
    fn event(&mut self, event: ChatEvent) -> Option<String> {
        let id = event.id().filter(|_| self.settled)?.to_owned();
        if let Some(i) = self.find(&id) {
            self.events[i] = event;
            return Some(id);
        }
        // An event older than the first held one belongs to a page not loaded yet.
        if self.earlier > 0 && self.events.first().is_some_and(|first| event.at() < first.at()) {
            return None;
        }
        self.events.push(event);
        // At the latest event the held list trims back to two windows once past four, as on web.
        if self.at_latest {
            trim_held(&mut self.events, &mut self.earlier, 4 * ROW_WINDOW, 2 * ROW_WINDOW);
        }
        Some(id)
    }
}

// Whether the lists read the same; when a chat was last active is not shown and changes with every event.
fn same_live(a: &[LiveChat], b: &[LiveChat]) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|(a, b)| {
            let mut a = a.clone();
            a.last_active = b.last_active;
            a == *b
        })
}
