// The line that adds a task: what is typed, what was read from it, and its words, which stay until the task is added or
// they are cleared. Mordin's box shows what it read with the same chips.
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::actions::{self, Deed, other_profile, profile_label};
use super::capture::{Capture, parse_capture};
use super::pages::View;
use super::{AddTask, Tasks};
use crate::held::Unsaved;
use crate::hub::Hub;
use crate::hub::ask::rules::guess_profile;
use crate::theme::Colors;
use crate::theme::kit::Tip;
use crate::theme::{Theme, kit, tokens};
use crate::time::{local, now_ms};
use tilework_gpui::Tag;

const NEW: &str = "task:new";
const OFF: &str = "task:new:off";
const SIDE: &str = "task:new:side";

// Work or personal by the words of a new task.
pub fn side_of(typed: &str, hub: &Hub) -> String {
    guess_profile(typed, hub.rows("meetings"), "work", now_ms())
}

// The time that was read, and a press takes it off.
pub fn when_chip(
    new: &Capture,
    on_off: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    c: &Colors,
) -> AnyElement {
    let when = new.when(now_ms());
    if new.words.is_none() {
        return Tag::new("new-when", when).into_any_element();
    }
    kit::chip("new-when", when, false, c)
        .gap(tokens::SPACE_4)
        .child(kit::icon("close", tokens::ICON_SMALL, c.fg_muted))
        .tip("Take off the time")
        .on_click(on_off)
        .into_any_element()
}

pub fn side_chip(
    profile: &str,
    on_side: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    c: &Colors,
) -> Stateful<Div> {
    kit::chip("new-side", profile_label(profile), false, c)
        .tip("Work or personal")
        .on_click(on_side)
}

impl Tasks {
    pub fn start_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.picked.is_some() {
            return;
        }
        self.adding = true;
        self.list.top();
        self.add.stash(cx);
        // Before the field is filled, as a change without words forgets them.
        (self.off, self.side) = (Unsaved::beside(OFF, cx), Unsaved::beside(SIDE, cx));
        self.add.fill(NEW.into(), "", window, cx);
        self.add_focus(window, cx);
        cx.notify();
    }

    // A press on a chip takes the keys to the list, where letters are shortcuts, so the field takes them back.
    fn add_focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.add.input.update(cx, |i, cx| i.focus(window, cx));
    }

    pub(super) fn add_key(&mut self, _: &AddTask, window: &mut Window, cx: &mut Context<Self>) {
        self.start_add(window, cx);
    }

    // The add field from another page, which an open task or a selection would hide.
    pub fn open_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.picked = None;
        self.leave_task(cx);
        self.start_add(window, cx);
    }

    // Closes the add field and keeps its words. False when there are none.
    pub fn leave_add(&mut self, cx: &mut Context<Self>) -> bool {
        if !std::mem::take(&mut self.adding) {
            return false;
        }
        self.add.stash(cx);
        cx.notify();
        !self.add.text(cx).trim().is_empty()
    }

    pub(super) fn stop_adding(&mut self, cx: &mut Context<Self>) {
        if self.leave_add(cx) {
            self.note.say_kept();
        }
    }

    fn read_as(&mut self, off: Option<String>, side: Option<String>, cx: &mut Context<Self>) {
        Unsaved::set_beside(OFF, off.as_deref(), cx);
        Unsaved::set_beside(SIDE, side.as_deref(), cx);
        (self.off, self.side) = (off, side);
        cx.notify();
    }

    // Nothing that was chosen for the last words holds for the next ones.
    pub(super) fn typing(&mut self, cx: &mut Context<Self>) {
        if self.adding && self.add.text(cx).trim().is_empty() {
            self.add.stash(cx);
            self.read_as(None, None, cx);
        }
        cx.notify();
    }

    // What the add field says so far.
    fn typed(&self, cx: &App) -> Option<Capture> {
        let typed = self.add.text(cx).trim().to_string();
        let read = || parse_capture(&typed, self.off.as_deref(), &local(now_ms()));
        let mut new = (self.adding && !typed.is_empty()).then(read)?;
        // On the page of a day it is for that day.
        if let View::Day(day) = self.view {
            new.at = new.at.or(Some(day));
        }
        Some(new)
    }

    // The profile a new task gets: the picked one, the one the page shows, else by its words.
    fn profile(&self, typed: &str, cx: &App) -> String {
        let shown = match self.view {
            View::All(show) => show.profile(),
            _ => None,
        };
        let picked = self.side.clone().or_else(|| shown.map(str::to_owned));
        picked.unwrap_or_else(|| side_of(typed, self.hub.read(cx)))
    }

    pub(super) fn capture(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(new) = self.typed(cx) else { return };
        let deed = actions::add(new, &self.profile(&self.add.text(cx), cx), now_ms());
        self.add.clear(window, cx);
        self.read_as(None, None, cx);
        self.adding = false;
        self.focus.focus(window, cx);
        self.run(deed, cx);
    }

    // What the command menu's typed line adds.
    pub fn new_task(&self, typed: &str, cx: &App) -> Deed {
        let now = now_ms();
        let profile = side_of(typed, self.hub.read(cx));
        actions::add(parse_capture(typed, None, &local(now)), &profile, now)
    }

    pub(super) fn add_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let new = self.typed(cx);
        let add = if new.is_some() {
            kit::primary("task-new-add", "Add", "", &c).on_click(cx.listener(|t, _, window, cx| t.capture(window, cx)))
        } else {
            kit::primary_off("task-new-add", "Add", "", &c)
        };
        let cancel = kit::action("task-new-cancel", "Cancel", "", &c)
            .on_click(cx.listener(|t, _, window, cx| t.cancel(window, cx)));
        let read = new.map(|new| {
            let profile = self.profile(&self.add.text(cx), cx);
            let (words, other) = (new.words.clone(), other_profile(&profile).to_owned());
            let off = cx.listener(move |t, _: &ClickEvent, window, cx| {
                t.read_as(words.clone(), t.side.clone(), cx);
                t.add_focus(window, cx);
            });
            let side = cx.listener(move |t, _: &ClickEvent, window, cx| {
                t.read_as(t.off.clone(), Some(other.clone()), cx);
                t.add_focus(window, cx);
            });
            div()
                .flex()
                .flex_wrap()
                .gap(tokens::SPACE_6)
                .px(tokens::SPACE_12)
                .child(when_chip(&new, off, &c))
                .child(side_chip(&profile, side, &c))
                .children(
                    new.more()
                        .into_iter()
                        .enumerate()
                        .map(|(i, m)| Tag::new(("new-more", i), m)),
                )
        });
        kit::card(&c)
            .my(tokens::SPACE_8)
            .py(tokens::SPACE_8)
            .gap(tokens::SPACE_4)
            .child(Input::new(&self.add.input).appearance(false))
            .children(read)
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_12)
                    .pt(tokens::SPACE_4)
                    .child(cancel)
                    .child(add),
            )
    }
}
