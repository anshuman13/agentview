// The menu of a reply, and going back to before it: the question that names the files that change, and Undo. The rules
// are the phone's (`shared/fixtures/go-back.json`, `went-back.json`, `rewind-replies.json`).
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use crate::chat::transcript::rows::said;
use crate::chat::{Transcript, archived};
use crate::net::NetResult;
use crate::protocol::{ChatEvent, ClientMessage, RewindPreview, SessionInfo};
use crate::store::Store;
use crate::theme::menu::Entry;
use crate::theme::{Colors, dialog, kit};

const TITLE: &str = "Go back to before this answer?";
const BACK: &str = "Your message comes back into the box.";
const NO_LIST: &str = "It can’t be seen right now which files change.";
const NO_FILES: &str = "No files changed.";

// The question that is asked, and how far it is.
pub struct GoingBack {
    chat: String,
    prompt: String,
    text: String,
    state: State,
    _task: Task<()>,
}

enum State {
    Looking,
    // The files as the server told them, None when it could not be reached.
    Known(Option<RewindPreview>),
    Going,
    Failed(String),
}

// Whether you can go back with what is known of the files that change, and what is said in place of their list.
fn can_go(p: Option<&RewindPreview>) -> (bool, Option<&'static str>) {
    match p.filter(|p| p.error.is_none()).and_then(|p| p.files.as_ref()) {
        None => (false, Some(NO_LIST)),
        Some(files) if files.is_empty() => (true, Some(NO_FILES)),
        Some(_) => (true, None),
    }
}

// The message that the reply at `ix` answers, for the last reply to it.
pub fn answered(events: &[ChatEvent], ix: usize) -> Option<(&str, &str)> {
    let user = |e: &ChatEvent| matches!(e, ChatEvent::User { .. });
    let mut after = events[ix + 1..].iter().take_while(|e| !user(e));
    if after.any(|e| matches!(e, ChatEvent::Assistant { .. })) {
        return None;
    }
    match events[..ix].iter().rfind(|e| user(e))? {
        ChatEvent::User { id, text, .. } => Some((id, text)),
        _ => None,
    }
}

// The message the chat went back to before, and how many files changed back, while that can be undone.
fn went_back(s: &SessionInfo) -> Option<(&str, u64)> {
    let went = s.rest.get("wentBack")?;
    Some((went.get("text")?.as_str()?, went.get("files").and_then(Value::as_u64)?))
}

fn went_line(files: u64) -> String {
    match files {
        0 => NO_FILES.to_owned(),
        1 => "1 file changed back".to_owned(),
        n => format!("{n} files changed back"),
    }
}

// The box after Undo: without the message that going back put there, unless you changed it.
fn undone<'a>(text: &'a str, message: &str) -> &'a str {
    match text.strip_prefix(message) {
        Some("") => "",
        Some(rest) => rest.strip_prefix('\n').unwrap_or(text),
        None => text,
    }
}

pub fn can_go_back(s: &SessionInfo) -> bool {
    can(s, "rewind")
}

pub fn can_go_on(s: &SessionInfo) -> bool {
    can(s, "forkAt")
}

fn can(s: &SessionInfo, what: &str) -> bool {
    let can = s
        .rest
        .get("capabilities")
        .and_then(|c| c.get(what))
        .and_then(Value::as_bool);
    can != Some(false) && s.running != Some(true) && s.read_only != Some(true) && archived::archived(s).is_none()
}

impl Transcript {
    // The menu of the reply of event `ix`. None for one that has only Copy.
    pub(super) fn reply_menu(
        this: &Entity<Self>,
        store: &Store,
        ix: usize,
        id: &str,
        copy: &str,
    ) -> Option<Rc<Vec<Entry>>> {
        let menu = Self::reply_entries(this, &store.chats.session, (store.chats.shown(), ix), id, copy);
        (menu.len() > 1).then(|| Rc::new(menu))
    }

    // The same menu for the last reply of the chat, also while an older part shows. Empty before the first one.
    pub(in crate::chat) fn last_reply_menu(this: &Entity<Self>, store: &Store) -> Vec<Entry> {
        let events = &store.chats.events;
        let last = events.iter().enumerate().rev().find_map(|(ix, e)| match e {
            ChatEvent::Assistant {
                id, text, parent: None, ..
            } => Some((ix, id, said(text))).filter(|(_, _, text)| !text.trim().is_empty()),
            _ => None,
        });
        last.map_or_else(Vec::new, |(ix, id, text)| {
            Self::reply_entries(this, &store.chats.session, (events, ix), id, &text)
        })
    }

    fn reply_entries(
        this: &Entity<Self>,
        session: &SessionInfo,
        (events, ix): (&[ChatEvent], usize),
        id: &str,
        copy: &str,
    ) -> Vec<Entry> {
        let copy = copy.to_owned();
        let mut menu = vec![Entry::new("Copy", "", move |_, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(copy.clone()));
        })];
        let at = match events.get(ix) {
            Some(ChatEvent::Assistant { at, .. }) => *at,
            _ => 0,
        };
        if Self::knew(session, at) {
            let (this, id) = (this.clone(), id.to_owned());
            menu.push(Entry::new("What it remembered", "", move |window, cx| {
                this.update(cx, |t, cx| t.show_used(&id, window, cx));
            }));
        }
        if can_go_on(session) {
            let (this, id) = (this.clone(), id.to_owned());
            menu.push(Entry::new("Go on in a new chat", "", move |_, cx| {
                this.update(cx, |t, cx| t.new_from(&id, cx));
            }));
        }
        if let Some((prompt, text)) = answered(events, ix).filter(|_| can_go_back(session)) {
            let (this, prompt, text) = (this.clone(), prompt.to_owned(), text.to_owned());
            menu.push(Entry::new("Go back to before this", "", move |_, cx| {
                this.update(cx, |t, cx| t.ask_go_back(prompt.clone(), text.clone(), cx));
            }));
        }
        menu
    }

    // The box of the new chat has the cursor once it is here.
    fn new_from(&mut self, reply: &str, cx: &mut Context<Self>) {
        self.composer.update(cx, |c, cx| c.start_with(String::new(), cx));
        self.store.update(cx, |s, cx| s.go_on(reply, cx));
    }

    fn ask_go_back(&mut self, prompt: String, text: String, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let (api, chat) = (store.api(), store.chat_id().to_owned());
        let (of, id) = (chat.clone(), prompt.clone());
        let read = cx.background_spawn(async move { api.rewind_preview(&of, &id) });
        let task = cx.spawn(async move |this, cx| {
            let got: NetResult<RewindPreview> = read.await;
            let _ = this.update(cx, |t, cx| t.back_is(State::Known(got.ok()), cx));
        });
        self.going_back = Some(GoingBack {
            chat,
            prompt,
            text,
            state: State::Looking,
            _task: task,
        });
        cx.notify();
    }

    fn back_is(&mut self, state: State, cx: &mut Context<Self>) {
        if let Some(going) = &mut self.going_back {
            going.state = state;
        }
        cx.notify();
    }

    fn go_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(going) = &mut self.going_back else { return };
        going.state = State::Going;
        let (chat, text) = (going.chat.clone(), going.text.clone());
        let msg = ClientMessage::Rewind {
            id: going.prompt.clone(),
        };
        let done = self.store.update(cx, |s, cx| s.tell_chat(chat, msg, cx));
        let task = cx.spawn_in(window, async move |this, cx| {
            let done = done.await;
            let _ = this.update_in(cx, |t, window, cx| match done {
                Err(why) => t.back_is(State::Failed(why), cx),
                Ok(()) => {
                    t.going_back = None;
                    t.composer.update(cx, |c, cx| c.take_back(&text, window, cx));
                    t.to_latest(cx);
                }
            });
        });
        if let Some(going) = &mut self.going_back {
            going._task = task;
        }
        cx.notify();
    }

    pub(in crate::chat) fn back_question(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let here = self.store.read(cx).chat_id().to_owned();
        // While it goes back the answer still has to reach the box, and the question is of the chat it was asked in.
        self.going_back.take_if(|g| g.chat != here);
        let going = self.going_back.as_ref()?;
        let known = match &going.state {
            State::Known(p) => Some(p.as_ref()),
            _ => None,
        };
        let (can, line) = known.map_or((false, None), can_go);
        let text = match &going.state {
            State::Looking => "Looking up which files change".to_owned(),
            State::Going => "Going back".to_owned(),
            State::Failed(why) => why.clone(),
            State::Known(_) => match line {
                Some(line) if can => format!("{BACK} {line}"),
                Some(line) => line.to_owned(),
                None => format!("{BACK} These files get the text they had then:"),
            },
        };
        let act = match &going.state {
            State::Looking | State::Going => "",
            _ if can => "Go back",
            _ => "Retry",
        };
        let yes = cx.listener(move |t: &mut Self, _, window, cx| {
            if can {
                return t.go_back(window, cx);
            }
            if let Some(g) = t
                .going_back
                .take()
                .filter(|g| matches!(g.state, State::Known(_) | State::Failed(_)))
            {
                t.ask_go_back(g.prompt, g.text, cx);
            }
        });
        let no = cx.listener(|t: &mut Self, _, _, cx| {
            // What was sent to the server is no longer called off here.
            t.going_back.take_if(|g| !matches!(g.state, State::Going));
            cx.notify();
        });
        let mut dialog = dialog::dialog("go-back", TITLE, text, act, yes, no);
        if !can {
            dialog = dialog.off("Go back");
        }
        if let Some(p) = known.flatten().filter(|_| can) {
            dialog = dialog.files(p.files.clone().unwrap_or_default());
            if let Some(note) = &p.note {
                dialog = dialog.note(note.clone());
            }
        }
        Some(dialog.into_any_element())
    }

    pub(in crate::chat) fn undo_back(&self, c: &Colors, cx: &Context<Self>) -> Option<AnyElement> {
        let session = &self.store.read(cx).chats.session;
        let (_, files) = went_back(session)?;
        let undo = kit::button("back-undo", "Undo", c)
            .debug_selector(|| "back-undo".into())
            .on_click(cx.listener(|t, _, window, cx| t.undo_go_back(window, cx)));
        Some(kit::note(went_line(files), c.fg_strong, vec![undo], c).into_any_element())
    }

    fn undo_go_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let Some((text, _)) = went_back(&store.chats.session) else {
            return;
        };
        let (chat, text) = (store.chat_id().to_owned(), text.to_owned());
        let done = self
            .store
            .update(cx, |s, cx| s.post_in(chat.clone(), ClientMessage::UndoRewind, cx));
        cx.spawn_in(window, async move |this, cx| {
            if !done.await {
                return;
            }
            let _ = this.update_in(cx, |t, window, cx| {
                if t.store.read(cx).chat_id() == chat {
                    let kept = undone(&t.composer.read(cx).text(cx), &text).to_owned();
                    t.composer.update(cx, |c, cx| c.write(kept, window, cx));
                }
            });
        })
        .detach();
    }

    // For the tests over the bridge.
    pub fn back_state(&self, cx: &App) -> Value {
        let went = went_back(&self.store.read(cx).chats.session);
        serde_json::json!({
            "asks": self.going_back.as_ref().map(|g| match &g.state {
                State::Looking => "looking",
                State::Known(p) if can_go(p.as_ref()).0 => "ready",
                State::Known(_) => "no list",
                State::Going => "going",
                State::Failed(_) => "failed",
            }),
            "went": went.map(|(_, files)| went_line(files)),
        })
    }
}

#[cfg(test)]
mod tests;
