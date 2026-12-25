// The menu of a chat's row in Sessions, on a right click and from the button at its end: Mark as unread or read, Rename
// in place, and Delete, which moves the chat to the Bin and shows Undo.
use std::time::Duration;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::Mark;
use super::{OpenSelected, RowState, SelectNext, SelectPrev, Sidebar};
use crate::theme::{Colors, icons, kit, tokens};

// How long Undo stands. The Bin still has the chat after that.
const UNDO_FOR: Duration = Duration::from_secs(8);

type Act = Box<dyn Fn(&mut Sidebar, &mut Window, &mut Context<Sidebar>)>;

#[derive(Clone)]
pub struct Menu {
    pub id: String,
    pub title: String,
    pub mark: Mark,
    // A chat another one started: Delete leaves the one that started it.
    pub alone: bool,
    // `projects::deletable`
    pub deletable: bool,
}

impl Menu {
    pub fn build(
        self,
        bar: Entity<Sidebar>,
    ) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static {
        move |m, _, _| {
            let item = |label: &'static str, f: Act| {
                let bar = bar.clone();
                PopupMenuItem::new(label).on_click(move |_, window, cx| bar.update(cx, |s, cx| f(s, window, cx)))
            };
            let (id, unread) = (self.id.clone(), !self.mark.unseen);
            let label = if unread { "Mark as unread" } else { "Mark as read" };
            // Its mark shows only once it is at rest.
            let working = matches!(
                self.mark.state,
                Some(RowState::Needs | RowState::Later | RowState::Running)
            );
            let mark = item(label, Box::new(move |s, _, cx| s.mark_seen(id.clone(), unread, cx))).disabled(working);
            let (id, title) = (self.id.clone(), self.title.clone());
            let rename = item("Rename", Box::new(move |s, w, cx| s.rename(id.clone(), &title, w, cx)));
            let (id, alone) = (self.id.clone(), self.alone);
            let delete = item("Delete", Box::new(move |s, _, cx| s.delete(id.clone(), alone, cx)));
            m.item(mark)
                .item(rename)
                .separator()
                .item(delete.danger().disabled(!self.deletable))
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

    // The keys of the list do nothing while a name is typed.
    pub fn field(&self, cx: &Context<Sidebar>) -> Div {
        div()
            .on_action(|_: &OpenSelected, _, _| {})
            .on_action(|_: &SelectPrev, _, _| {})
            .on_action(|_: &SelectNext, _, _| {})
            .capture_action(cx.listener(|s, _: &Escape, window, cx| {
                s.renaming = None;
                s.focus.focus(window, cx);
                cx.notify();
            }))
            .child(Input::new(&self.input).xsmall().text_size(tokens::TEXT_BODY))
    }
}

// What the last action did, or why it failed, with the chat Undo brings back.
pub struct Note {
    pub text: String,
    deleted: Option<String>,
    // Takes a note with Undo away. One that says what failed stays until it is closed.
    _leaves: Option<Task<()>>,
}

impl Sidebar {
    // `saved` or the bin changed here: a read that began before is asked for again.
    pub(super) fn edited(&mut self, cx: &mut Context<Self>) {
        self.edits += 1;
        self.poll.update(cx, |p, cx| p.due(cx));
        cx.notify();
    }

    pub fn say(&mut self, text: String, deleted: Option<String>, cx: &mut Context<Self>) {
        let leaves = deleted.is_some().then(|| {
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
            deleted,
            _leaves: leaves,
        });
        cx.notify();
    }

    // The server tells every client the new mark.
    fn mark_seen(&mut self, id: String, unread: bool, cx: &mut Context<Self>) {
        self.call(cx, move |api| api.mark_seen(&id, unread), "Not marked", |_, _| {});
    }

    fn rename(&mut self, id: String, title: &str, window: &mut Window, cx: &mut Context<Self>) {
        let input = cx.new(|cx| InputState::new(window, cx).default_value(title.to_owned()));
        input.update(cx, |i, cx| {
            i.focus(window, cx);
            i.select_all(window, cx);
        });
        let _sub = cx.subscribe_in(&input, window, |s, _, e: &InputEvent, window, cx| match e {
            InputEvent::PressEnter { .. } => {
                s.named(cx);
                s.focus.focus(window, cx);
            }
            InputEvent::Blur => s.named(cx),
            _ => {}
        });
        self.renaming = Some(Renaming { id, input, _sub });
        cx.notify();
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

    fn delete(&mut self, id: String, alone: bool, cx: &mut Context<Self>) {
        let row = id.clone();
        let done = move |s: &mut Self, cx: &mut Context<Self>| {
            s.saved
                .retain(|c| c.session_id != row && (alone || c.spawned_by.as_ref() != Some(&row)));
            s.say("Chat moved to the Bin".into(), Some(row.clone()), cx);
            s.edited(cx);
        };
        self.call(cx, move |api| api.archive(&id, alone), "Not deleted", done);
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

    pub(super) fn note_el(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let note = self.note.as_ref()?;
        let undo = note.deleted.clone().map(|id| {
            kit::action("chat-undo", "Undo", "history", c).on_click(cx.listener(move |s, _, _, cx| {
                s.note = None;
                s.restore(id.clone(), cx);
                cx.notify();
            }))
        });
        let close = kit::icon_button("chat-note", "close", c).on_click(cx.listener(|s, _, _, cx| {
            s.note = None;
            cx.notify();
        }));
        let tone = if note.deleted.is_some() { c.fg_strong } else { c.err };
        let end = undo.into_iter().chain([close]).collect();
        Some(kit::note(note.text.clone(), tone, end, c))
    }
}
