// The menu of a chat's row in Sessions, on a right click and from the button at its end: Rename, Pin, Mute, and Archive,
// which happens at once and shows Undo.
use std::time::Duration;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{ChatAct, chat_menu};
use super::{OpenSelected, SelectNext, SelectPrev, Sidebar};
use crate::theme::{Colors, icons, kit};

// How long Undo stands. All chats still has the chat after that.
const UNDO_FOR: Duration = Duration::from_secs(8);

#[derive(Clone)]
pub struct Menu {
    pub id: String,
    pub title: String,
    pub pinned: bool,
    pub muted: bool,
    // It or a chat it started runs or waits for you.
    pub busy: bool,
    // A chat another one started: Archive leaves the one that started it.
    pub build: bool,
}

impl Menu {
    pub fn build(
        self,
        bar: Entity<Sidebar>,
    ) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static {
        move |m, _, _| {
            chat_menu(self.pinned, self.muted).into_iter().fold(m, |m, act| {
                let (bar, chat) = (bar.clone(), self.clone());
                let item = PopupMenuItem::new(act.label())
                    .disabled(!act.works(self.busy, self.build))
                    .on_click(move |_, window, cx| bar.update(cx, |s, cx| s.act(act, &chat, window, cx)));
                let m = if act == ChatAct::Archive { m.separator() } else { m };
                m.item(item)
            })
        }
    }

    // The button at the row's end, over its age. It shows while the row is hovered or its menu is open.
    pub fn button(self, open: bool, bar: Entity<Sidebar>) -> impl IntoElement {
        let (id, at) = (self.id.clone(), bar.clone());
        div()
            .id(SharedString::from(format!("chat-more-{id}")))
            .absolute()
            .right_0()
            .when(!open, |d| d.opacity(0.).group_hover(kit::ROW_GROUP, |s| s.opacity(1.)))
            // A click on the button does not open the chat.
            .on_click(|_, _, cx| cx.stop_propagation())
            .child(
                Button::new(SharedString::from(format!("chat-menu-{id}")))
                    .icon(Icon::empty().path(icons::path("ellipsis")))
                    .ghost()
                    .xsmall()
                    .tooltip("More")
                    .dropdown_menu_with_anchor(Anchor::TopRight, self.build(bar))
                    .on_open_change(move |open, _, cx| {
                        at.update(cx, |s, cx| {
                            s.menu_of = open.then(|| id.clone());
                            cx.notify();
                        });
                    }),
            )
    }
}

pub struct Renaming {
    pub id: String,
    input: Entity<InputState>,
    _sub: Subscription,
}

impl Renaming {
    pub fn text(&self, cx: &App) -> String {
        self.input.read(cx).value().trim().to_owned()
    }
}

// What the last action did, or why it failed, with the chat Undo brings back.
pub struct Note {
    pub text: String,
    archived: Option<String>,
    // Takes a note with Undo away. One that says what failed stays until it is closed.
    _leaves: Option<Task<()>>,
}

impl Sidebar {
    // The saved or the archived chats changed here: a read that began before is asked for again.
    pub(super) fn edited(&mut self, cx: &mut Context<Self>) {
        self.edits += 1;
        self.poll.update(cx, |p, cx| p.due(cx));
        cx.notify();
    }

    pub fn say(&mut self, text: String, archived: Option<String>, cx: &mut Context<Self>) {
        let leaves = archived.is_some().then(|| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(UNDO_FOR).await;
                let _ = this.update(cx, |s, cx| {
                    s.note = None;
                    cx.notify();
                });
            })
        });
        self.note = Some(Note {
            text,
            archived,
            _leaves: leaves,
        });
        cx.notify();
    }

    fn act(&mut self, act: ChatAct, chat: &Menu, window: &mut Window, cx: &mut Context<Self>) {
        let id = chat.id.clone();
        match act {
            ChatAct::Rename => self.rename(id, &chat.title, window, cx),
            ChatAct::Pin | ChatAct::Unpin => {
                let on = act == ChatAct::Pin;
                Self::keep(&mut self.pins, &id, on);
                self.edits += 1;
                self.call(cx, move |api| api.pin(&id, on), "Not saved", Self::edited);
            }
            ChatAct::Mute | ChatAct::Unmute => {
                let on = act == ChatAct::Mute;
                Self::keep(&mut self.mutes, &id, on);
                self.edits += 1;
                self.call(cx, move |api| api.mute(&id, on), "Not saved", Self::edited);
            }
            ChatAct::Archive => self.archive(chat, cx),
        }
        cx.notify();
    }

    fn keep(list: &mut Vec<String>, id: &str, on: bool) {
        list.retain(|x| x != id);
        if on {
            list.push(id.to_owned());
        }
    }

    fn rename(&mut self, id: String, title: &str, window: &mut Window, cx: &mut Context<Self>) {
        let input = cx.new(|cx| InputState::new(window, cx).default_value(title.to_owned()));
        input.update(cx, |i, cx| i.select_all(window, cx));
        let _sub = cx.subscribe_in(&input, window, |s, _, e: &InputEvent, window, cx| {
            if matches!(e, InputEvent::PressEnter { .. }) {
                s.named(cx);
                s.focus.focus(window, cx);
            }
        });
        self.renaming = Some(Renaming { id, input, _sub });
        cx.notify();
    }

    // Asks for the new name over the window. The keys of the list do nothing meanwhile.
    pub(super) fn rename_el(&self, cx: &Context<Self>) -> Option<Div> {
        let r = self.renaming.as_ref()?;
        let ask = kit::dialog(
            "chat-rename",
            "Rename the chat",
            "",
            "Save",
            cx.listener(|s, _, _, cx| s.named(cx)),
            cx.listener(|s, _, _, cx| {
                s.renaming = None;
                cx.notify();
            }),
        );
        Some(
            div()
                .on_action(|_: &OpenSelected, _, _| {})
                .on_action(|_: &SelectPrev, _, _| {})
                .on_action(|_: &SelectNext, _, _| {})
                .child(ask.field(r.input.clone())),
        )
    }

    // Saves the typed name; an empty or unchanged one leaves the title.
    fn named(&mut self, cx: &mut Context<Self>) {
        let Some(r) = self.renaming.take() else { return };
        cx.notify();
        let title = r.text(cx);
        let Some(chat) = self.saved.iter_mut().find(|c| c.session_id == r.id) else {
            return;
        };
        if title.is_empty() || title == chat.title {
            return;
        }
        chat.title.clone_from(&title);
        self.edits += 1;
        self.call(
            cx,
            move |api| api.rename_chat(&r.id, &title),
            "Not renamed",
            Self::edited,
        );
    }

    // At once. Undo reads the list again, where the chat stands by when it was used.
    fn archive(&mut self, chat: &Menu, cx: &mut Context<Self>) {
        let (id, row, only) = (chat.id.clone(), chat.id.clone(), chat.build);
        let title = if chat.title.is_empty() { "New chat" } else { &chat.title };
        let said = format!("{title} is archived");
        self.saved
            .retain(|c| c.session_id != id && (only || c.spawned_by.as_ref() != Some(&id)));
        self.edits += 1;
        let done = move |s: &mut Self, cx: &mut Context<Self>| {
            s.say(said, Some(row), cx);
            s.edited(cx);
        };
        self.call(cx, move |api| api.archive(&id, only), "Not archived", done);
    }

    // Asks the server off the foreground thread; a refusal shows in the note and the list is read again.
    fn call(
        &self,
        cx: &mut Context<Self>,
        ask: impl FnOnce(crate::net::Api) -> Result<(), String> + Send + 'static,
        failed: &'static str,
        done: impl FnOnce(&mut Self, &mut Context<Self>) + 'static,
    ) {
        let api = self.store.read(cx).api();
        cx.spawn(async move |this, cx| {
            let answer = cx.background_spawn(async move { ask(api) }).await;
            let _ = this.update(cx, |s, cx| match answer {
                Ok(()) => done(s, cx),
                Err(e) => {
                    s.say(format!("{failed}: {e}"), None, cx);
                    s.edited(cx);
                }
            });
        })
        .detach();
    }

    // An archived chat has a dark note with Undo. A failure stands at the foot of the list until it is closed.
    pub(super) fn note_el(&self, window: &Window, c: &Colors, cx: &Context<Self>) -> Option<AnyElement> {
        let note = self.note.as_ref()?;
        if let Some(id) = note.archived.clone() {
            let undo = kit::toast_action("chat-undo", "Undo").on_click(cx.listener(move |s, _, _, cx| {
                s.note = None;
                s.undo_archive(id.clone(), cx);
                cx.notify();
            }));
            return Some(kit::toast(note.text.clone(), Some(undo), window, c).into_any_element());
        }
        let close = kit::icon_button("chat-note", "Close", "close", c).on_click(cx.listener(|s, _, _, cx| {
            s.note = None;
            cx.notify();
        }));
        Some(kit::note(note.text.clone(), c.err, vec![close], c).into_any_element())
    }
}
