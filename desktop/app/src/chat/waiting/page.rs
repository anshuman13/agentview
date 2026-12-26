// Waiting messages: all of them in the order they are read, in the place of the conversation, which stands at the right.
// Each is read whole, changed or removed here, and what was removed comes back with Undo.
use std::time::Duration;

use gpui_kit::component::input::{Escape, InputEvent, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::{Message, waiting};
use crate::chat::composer::file_rules::{join_marks, mark_name, split_marks};
use crate::chat::composer::message;
use crate::chat::head;
use crate::protocol::{ChatEvent, ClientMessage, Sending};
use crate::shell::frames;
use crate::store::{Changed, Chats, Store};
use crate::theme::dialog::{CONTEXT, Dismiss};
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, Theme, kit, tokens};

const HEAD_H: Pixels = px(49.);
const UNDO_FOR: Duration = Duration::from_secs(8);

// What the agent has done with a message.
#[derive(PartialEq)]
enum Fate {
    Waits,
    Read,
    Gone,
}

fn fate(chats: &Chats, id: &str) -> Fate {
    match chats.get(id) {
        Some(ChatEvent::User { queued: true, .. }) => Fate::Waits,
        Some(_) => Fate::Read,
        None => Fate::Gone,
    }
}

// The message in the dialog. Its files stay as they are.
struct Changing {
    id: String,
    marks: Vec<String>,
    // The new text, once Save sent it.
    saving: Option<String>,
    // The agent has it already, with its old words.
    read: bool,
    failed: Option<String>,
}

// What was removed, for Undo, or that it came too late.
struct Note {
    text: String,
    ids: Vec<String>,
    _leaves: Task<()>,
}

pub fn removed(count: usize) -> String {
    match count {
        1 => "Message removed".to_owned(),
        n => format!("{n} messages removed"),
    }
}

pub struct WaitingPage {
    store: Entity<Store>,
    chat: String,
    open: bool,
    messages: Vec<Message>,
    changing: Option<Changing>,
    field: Entity<TextareaState>,
    // Being removed, until the server says which of them the agent had read.
    taking: Vec<String>,
    note: Option<Note>,
    _subs: [Subscription; 2],
}

impl WaitingPage {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field = cx.new(|cx| TextareaState::new(window, cx).submit_on_enter(true).auto_grow(4, 16));
        let subs = [
            cx.subscribe(&store, |p: &mut Self, _, changed: &Changed, cx| {
                if changed.chat() || changed.link || !changed.events.is_empty() {
                    p.follow(cx);
                }
            }),
            cx.subscribe(&field, |p: &mut Self, _, ev: &InputEvent, cx| match ev {
                InputEvent::PressEnter { shift: false, .. } => p.save(cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            }),
        ];
        Self {
            store,
            chat: String::new(),
            open: false,
            messages: Vec::new(),
            changing: None,
            field,
            taking: Vec::new(),
            note: None,
            _subs: subs,
        }
    }

    pub fn is_open(&self) -> bool {
        self.open
    }

    pub fn show(&mut self, cx: &mut Context<Self>) {
        self.open = true;
        self.follow(cx);
        cx.notify();
    }

    pub fn close(&mut self, cx: &mut Context<Self>) {
        (self.open, self.changing, self.note) = (false, None, None);
        cx.notify();
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let chats = &store.chats;
        if !chats.settled {
            return;
        }
        if self.chat != chats.session.id {
            self.chat.clone_from(&chats.session.id);
            self.taking.clear();
            self.close(cx);
            return self.follow(cx);
        }
        let mut anew = false;
        let failed = store.failure().map(str::to_owned);
        let messages = waiting(&chats.events);
        if messages != self.messages {
            self.messages = messages;
            anew = true;
        }
        let done = !self.taking.is_empty() && self.taking.iter().all(|id| fate(chats, id) != Fate::Waits);
        let gone: Vec<String> = (self.taking.iter())
            .filter(|id| fate(chats, id) == Fate::Gone)
            .cloned()
            .collect();
        if let Some(ch) = &mut self.changing {
            let now = match chats.get(&ch.id) {
                Some(ChatEvent::User { text, queued: true, .. }) => Some(text),
                _ => None,
            };
            if now.is_some() && now == ch.saving.as_ref() {
                self.changing = None;
                anew = true;
            } else if now.is_none() && !ch.read {
                (ch.read, ch.saving, ch.failed) = (true, None, None);
                anew = true;
            } else if ch.saving.is_some() && failed.is_some() {
                (ch.saving, ch.failed) = (None, failed.clone());
                anew = true;
            }
        }
        if anew {
            cx.notify();
        }
        if done || failed.is_some() {
            self.taking.clear();
        }
        if done {
            match gone.len() {
                0 => self.say("The chat had already read it".to_owned(), Vec::new(), cx),
                n => self.say(removed(n), gone, cx),
            }
        }
    }

    fn say(&mut self, text: String, ids: Vec<String>, cx: &mut Context<Self>) {
        let leaves = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(UNDO_FOR).await;
            let _ = this.update(cx, |p, cx| {
                p.note = None;
                cx.notify();
            });
        });
        self.note = Some(Note {
            text,
            ids,
            _leaves: leaves,
        });
        cx.notify();
    }

    fn send(&self, msg: ClientMessage, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| {
            s.clear_failure(cx);
            s.send(msg, cx);
        });
    }

    fn remove(&mut self, ids: Vec<String>, cx: &mut Context<Self>) {
        if ids.is_empty() || !self.taking.is_empty() {
            return;
        }
        (self.changing, self.note) = (None, None);
        self.taking.clone_from(&ids);
        self.send(ClientMessage::UnqueueAll { ids }, cx);
        cx.notify();
    }

    fn remove_all(&mut self, cx: &mut Context<Self>) {
        let ids = self.messages.iter().filter(|m| m.can_change()).map(|m| m.id.clone());
        self.remove(ids.collect(), cx);
    }

    // True when there was something to bring back.
    pub fn undo(&mut self, cx: &mut Context<Self>) -> bool {
        let Some(note) = self.note.take_if(|n| self.open && !n.ids.is_empty()) else {
            return false;
        };
        self.send(ClientMessage::Requeue { ids: note.ids }, cx);
        cx.notify();
        true
    }

    fn change(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(m) = self.messages.iter().find(|m| m.id == id) else {
            return;
        };
        let (words, marks) = split_marks(&m.sent);
        self.changing = Some(Changing {
            id: m.id.clone(),
            marks,
            saving: None,
            read: false,
            failed: None,
        });
        self.field.update(cx, |f, cx| {
            f.set_value(words, window, cx);
            f.focus(window, cx);
        });
        cx.notify();
    }

    fn cancel(&mut self, cx: &mut Context<Self>) {
        self.changing = None;
        cx.notify();
    }

    // The message as it is written now, None while it is empty.
    fn written(&self, cx: &App) -> Option<String> {
        let ch = self.changing.as_ref()?;
        let text = join_marks(self.field.read(cx).value().trim(), &ch.marks);
        (!text.trim().is_empty()).then(|| text.trim().to_owned())
    }

    // Save, or a new message once the old one was read.
    fn save(&mut self, cx: &mut Context<Self>) {
        let Some(text) = self.written(cx) else { return };
        let Some(ch) = self.changing.as_mut().filter(|ch| ch.saving.is_none()) else {
            return;
        };
        if ch.read {
            let running = self.store.read(cx).chats.session.running == Some(true);
            self.changing = None;
            if let Some(msg) = message(&text, running, false, uuid::Uuid::new_v4().to_string()) {
                self.send(msg, cx);
            }
            return cx.notify();
        }
        let words = split_marks(&text).0;
        let same = |m: &Message| m.id == ch.id && split_marks(&m.sent).0.trim() == words;
        if self.messages.iter().any(same) {
            return self.cancel(cx);
        }
        (ch.saving, ch.failed) = (Some(text.clone()), None);
        let id = ch.id.clone();
        self.send(ClientMessage::ChangeQueued { id, text }, cx);
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "open": self.open,
            "changing": self.changing.as_ref().map(|ch| json!({
                "text": self.field.read(cx).value().to_string(),
                "read": ch.read,
                "failed": ch.failed,
            })),
            "note": self.note.as_ref().map(|n| &n.text),
        })
    }

    fn header(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let any = self.messages.iter().any(Message::can_change);
        let all = any.then(|| {
            kit::button("waiting-remove-all", "Remove all", c)
                .debug_selector(|| "waiting-remove-all".into())
                .on_click(cx.listener(|p, _, _, cx| p.remove_all(cx)))
        });
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(HEAD_H)
            .pl(px(22.))
            .pr(tokens::SPACE_16)
            .text_size(tokens::TEXT_SMALL)
            .border_b_1()
            .border_color(c.border)
            .child(
                kit::crumb("waiting-back", head::title(self.store.read(cx)), c)
                    .on_click(cx.listener(|p, _, _, cx| p.close(cx))),
            )
            .child(kit::icon("chevron-right", px(12.), c.fg_muted))
            // A long title of the chat is cut, never the page's name.
            .child(
                div()
                    .debug_selector(|| "waiting-name".into())
                    .flex_none()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child("Waiting messages"),
            )
            .child(div().flex_1())
            .children(all)
    }

    fn row(&self, at: usize, m: &Message, c: &Colors, cx: &Context<Self>) -> Div {
        let text = div()
            .id(SharedString::from(format!("waiting-{}", m.id)))
            .flex_1()
            .min_w_0();
        let text = if m.can_change() {
            let id = m.id.clone();
            text.debug_selector(|| format!("waiting-open-{}", m.id))
                .truncate()
                .cursor_pointer()
                .child(m.text.clone())
                .on_click(cx.listener(move |p, _, window, cx| p.change(&id, window, cx)))
        } else {
            text.child(kit::cut(m.text.clone()))
        };
        let remove = m.can_change().then(|| {
            let id = m.id.clone();
            kit::icon_button(SharedString::from(format!("waiting-remove-{id}")), "Remove", "trash", c)
                .debug_selector(|| format!("waiting-remove-{}", m.id))
                .tip("Remove")
                .on_click(cx.listener(move |p, _, _, cx| p.remove(vec![id.clone()], cx)))
        });
        let late = (m.sending == Sending::Late).then(|| div().flex_none().text_color(c.fg_muted).child("Sending…"));
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_16)
            .min_h(px(42.))
            .px(tokens::SPACE_8)
            .border_b_1()
            .border_color(c.border)
            .child(
                div()
                    .flex_none()
                    .w(px(18.))
                    .text_color(c.fg_muted)
                    .child((at + 1).to_string()),
            )
            .child(text)
            .children(late)
            .children(remove)
    }

    fn dialog(&self, ch: &Changing, window: &Window, c: &Colors, cx: &Context<Self>) -> impl IntoElement + use<> {
        let line = |text: String, color: Hsla| {
            div()
                .pt(tokens::SPACE_8)
                .text_size(tokens::TEXT_SMALL)
                .text_color(color)
                .child(text)
        };
        let files: Vec<String> = ch.marks.iter().map(|m| mark_name(m)).collect();
        let files = (!files.is_empty()).then(|| line(files.join(", "), c.fg_muted));
        let read = ch.read.then(|| {
            line(
                "The chat read this message while you changed it.".to_owned(),
                c.fg_strong,
            )
        });
        let failed = ch.failed.clone().map(|why| line(why, c.err));
        let act = match (ch.read, ch.failed.is_some()) {
            (true, _) => "Send as a new message",
            (_, true) => "Retry",
            _ => "Save",
        };
        let save = if self.written(cx).is_some() && ch.saving.is_none() {
            kit::primary("waiting-save", act, "", c).on_click(cx.listener(|p, _, _, cx| p.save(cx)))
        } else {
            kit::primary_off("waiting-save", act, "", c)
        };
        let id = ch.id.clone();
        let remove = (!ch.read).then(|| {
            kit::button("waiting-drop", "Remove", c)
                .text_color(c.err)
                .debug_selector(|| "waiting-drop".into())
                .on_click(cx.listener(move |p, _, _, cx| p.remove(vec![id.clone()], cx)))
        });
        let cancel = kit::button("waiting-cancel", "Cancel", c)
            .debug_selector(|| "waiting-cancel".into())
            .on_click(cx.listener(|p, _, _, cx| p.cancel(cx)));
        let card = div()
            .key_context(CONTEXT)
            .on_action(cx.listener(|p, _: &Dismiss, _, cx| p.cancel(cx)))
            .capture_action(cx.listener(|p, _: &Escape, _, cx| p.cancel(cx)))
            .flex()
            .flex_col()
            .w(px(520.))
            .p(px(20.))
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_lg()
            .text_color(c.fg)
            .child(
                div()
                    .pb(tokens::SPACE_6)
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child("Change the message"),
            )
            .child(Textarea::new(&self.field))
            .children(files)
            .children(read)
            .children(failed)
            .child(
                div()
                    .flex()
                    .gap(tokens::SPACE_8)
                    .pt(tokens::SPACE_16)
                    .children(remove)
                    .child(div().flex_1())
                    .child(cancel)
                    .child(save.debug_selector(|| "waiting-save".into())),
            );
        let size = window.viewport_size();
        let layer = div()
            .occlude()
            .flex()
            .items_center()
            .justify_center()
            .w(size.width)
            .h(size.height)
            .bg(c.surf_bg.opacity(0.6))
            .child(card);
        deferred(anchored().position(point(px(0.), px(0.))).child(layer)).with_priority(2)
    }

    fn note_el(&self, window: &Window, c: &Colors, cx: &Context<Self>) -> Option<AnyElement> {
        let note = self.note.as_ref()?;
        if note.ids.is_empty() {
            return Some(kit::note(note.text.clone(), c.fg_strong, Vec::new(), c).into_any_element());
        }
        let undo = kit::toast_action("waiting-undo", "Undo")
            .debug_selector(|| "waiting-undo".into())
            .on_click(cx.listener(|p, _, _, cx| {
                p.undo(cx);
            }));
        Some(kit::toast(note.text.clone(), Some(undo), window, c).into_any_element())
    }
}

impl Render for WaitingPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("waiting page", cx);
        let c = Theme::of(cx).c;
        let says = "They are read one at a time, when it has finished what it does now.";
        let rows = self.messages.iter().enumerate().map(|(i, m)| self.row(i, m, &c, cx));
        let list = if self.messages.is_empty() {
            div().text_color(c.fg_muted).child("Nothing waits.")
        } else {
            div().border_t_1().border_color(c.border).children(rows)
        };
        let column = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .w_full()
            .max_w(px(640. + 48.))
            .mx_auto()
            .px(tokens::SPACE_24)
            .pt(px(32.))
            .pb(px(48.))
            .child(kit::title_bar("Waiting messages", Some(says.to_owned()), &c))
            .child(list);
        div()
            .relative()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .child(self.header(&c, cx))
            .child(
                div()
                    .id("waiting-page")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .child(column),
            )
            .children(self.changing.as_ref().map(|ch| self.dialog(ch, window, &c, cx)))
            .children(self.note_el(window, &c, cx))
    }
}

#[cfg(test)]
#[path = "page_tests.rs"]
mod tests;
