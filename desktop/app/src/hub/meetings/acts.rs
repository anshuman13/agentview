// The parts of the Meetings pages that change something: action rows and the field that adds one, the menus of what was
// said (Make task, Raise with a person), points to raise, and the menu of a meeting's row.
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::deeds;
use super::list::{header, line};
use super::rules::{actions_of, display_name, first_name, people_of, same_name, starts};
use super::text::to_markdown;
use super::{Meetings, View};
use crate::hub::home::OpenTask;
use crate::hub::menu::{self, Entry};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::tasks::actions::{self, Deed};
use crate::hub::time::{at_time, week_day, when};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// More people than this in a menu hide its other items.
const MENU_PEOPLE: usize = 8;

pub(super) fn with_menu(id: &str, row: Stateful<Div>, entries: Rc<Vec<Entry>>) -> AnyElement {
    let row = row.group(kit::ROW_GROUP).child(menu::button(id, entries.clone()));
    menu::on_right_click(id, row, entries)
}

// The last line of a card or section: a field that adds a row on Enter.
fn add_line(icon: &str, input: &Entity<InputState>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(px(36.))
        .px(tokens::SPACE_8)
        .child(kit::icon(icon, px(14.), c.fg_muted))
        .child(div().flex_1().child(Input::new(input).appearance(false)))
}

impl Meetings {
    // Writes the edits and says what happened, with an Undo.
    pub(super) fn run(&mut self, deed: Deed, cx: &mut Context<Self>) {
        self.hub.update(cx, |h, cx| h.apply(&deed.changes, cx));
        self.note.say(deed.said, deed.changes);
        cx.notify();
    }

    pub(super) fn close_note(&mut self, undo: bool, cx: &mut Context<Self>) {
        self.note.close(undo, &self.hub, cx);
        cx.notify();
    }

    // A menu item that acts on this page.
    pub(super) fn entry(
        &self,
        label: impl Into<SharedString>,
        icon: &'static str,
        act: impl Fn(&mut Self, &mut Window, &mut Context<Self>) + 'static,
        cx: &Context<Self>,
    ) -> Entry {
        let me = cx.entity().downgrade();
        Entry::new(label, icon, move |window, cx| {
            let _ = me.update(cx, |p, cx| act(p, window, cx));
        })
    }

    pub(super) fn action_row(&self, r: &Row, m: &Row, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let k = key(r);
        let done = text(r, "status") == "done";
        let row = r.clone();
        let who = text(r, "assignee").trim();
        let due = at_time(r.get("at")).filter(|_| !done).map(|a| when(a, now));
        let meta: Vec<String> = due
            .into_iter()
            .chain((!who.is_empty()).then(|| first_name(&display_name(who))))
            .collect();
        let el = line(
            SharedString::from(format!("action-{k}")),
            shown_title(r),
            Some(meta.join(" \u{b7} ")),
            &c,
        )
        .child(
            div()
                .id(SharedString::from(format!("action-done-{k}")))
                .flex_none()
                .cursor_pointer()
                .child(kit::check(done, &c))
                .on_click(cx.listener(move |p, _, _, cx| {
                    let deed = if text(&row, "status") == "done" {
                        actions::reopen(&row)
                    } else {
                        actions::done(&row, p.items(cx), now_ms())
                    };
                    p.run(deed, cx);
                })),
        );
        with_menu(&format!("action-{k}"), el, self.action_menu(r, m, cx))
    }

    pub(super) fn action_menu(&self, r: &Row, m: &Row, cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let act = |label: String, icon, f: fn(&Row) -> Deed| {
            let row = r.clone();
            self.entry(label, icon, move |p, _, cx| p.run(f(&row), cx), cx)
        };
        let task = r.clone();
        let mut out = vec![self.entry("Edit", "edit", move |_, _, cx| cx.emit(OpenTask(task.clone())), cx)];
        if matches!(text(r, "status"), "open" | "suggested") {
            out.push(act("Snooze".into(), "history", |r| actions::snooze(r, now_ms())));
            out.push(act("Not mine".into(), "circle-slash", deeds::not_mine));
        }
        if text(r, "status") == "open" {
            let now_with = text(r, "assignee");
            if !now_with.is_empty() {
                out.push(act("Assign to me".into(), "person", |r| deeds::assign(r, None)));
            }
            for p in people_of(m)
                .into_iter()
                .filter(|p| !same_name(p, now_with))
                .take(MENU_PEOPLE)
            {
                let (row, label) = (r.clone(), format!("Assign to {}", display_name(&p)));
                let give = move |pg: &mut Self, _: &mut Window, cx: &mut Context<Self>| {
                    pg.run(deeds::assign(&row, Some(&p)), cx);
                };
                out.push(self.entry(label, "person", give, cx));
            }
            let url = deeds::linear_issue(r, m);
            out.push(self.entry("New Linear issue", "globe", move |_, _, cx| cx.open_url(&url), cx));
        }
        let draft = deeds::draft(r, m);
        out.push(self.entry(
            "Copy as message",
            "copy",
            move |p, _, cx| p.copy(draft.clone(), "Message", cx),
            cx,
        ));
        out.push(act("Delete".into(), "trash", actions::remove).danger());
        Rc::new(out)
    }

    pub(super) fn review_row(&self, r: &Row, m: &Row, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let k = key(r);
        let (yes, no) = (r.clone(), r.clone());
        let due = at_time(r.get("at")).map(|a| when(a, now_ms()));
        let el = line(SharedString::from(format!("review-{k}")), shown_title(r), due, &c)
            .child(
                Button::new(SharedString::from(format!("accept-{k}")))
                    .label("Accept")
                    .xsmall()
                    .on_click(cx.listener(move |p, _, _, cx| p.run(deeds::accept(&yes), cx))),
            )
            .child(
                Button::new(SharedString::from(format!("dismiss-{k}")))
                    .label("Not mine")
                    .xsmall()
                    .ghost()
                    .on_click(cx.listener(move |p, _, _, cx| p.run(deeds::not_mine(&no), cx))),
            );
        with_menu(&format!("review-{k}"), el, self.action_menu(r, m, cx))
    }

    pub(super) fn add_action(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let View::Meeting(k) = &self.view else { return };
        let Some(m) = self.find(k, cx) else { return };
        let Some(deed) = deeds::add_action(&self.action.text(cx), &m, now_ms()) else {
            return;
        };
        self.action.clear(window, cx);
        self.run(deed, cx);
    }

    pub(super) fn add_action_el(&self, c: &Colors) -> Div {
        add_line("add", &self.action.input, c)
    }

    // Adds the unticked lines of the notes that are no action yet.
    pub(super) fn unmade_el(&self, m: &Row, cx: &mut Context<Self>) -> Option<Button> {
        let lines = deeds::unmade(text(m, "notes"), &actions_of(self.items(cx), m), now_ms());
        let label = match lines.len() {
            0 => return None,
            1 => "Add 1 action".to_string(),
            n => format!("Add {n} actions"),
        };
        let m = m.clone();
        Some(
            Button::new("notes-actions")
                .label(label)
                .xsmall()
                .on_click(cx.listener(move |p, _, _, cx| p.run(deeds::add_unmade(&lines, &m, now_ms()), cx))),
        )
    }

    // Who a point of this meeting can be raised with, `first` before the others.
    pub(super) fn raise_to(&self, m: &Row, first: Option<&str>, cx: &App) -> Vec<String> {
        let near = self.near.get((self.hub.read(cx).stamp(), key(m)), || {
            deeds::raise_to(m, self.meetings(cx), now_ms())
        });
        let rest = near.iter().filter(|p| !first.is_some_and(|f| same_name(p, f)));
        first.map(str::to_string).into_iter().chain(rest.cloned()).collect()
    }

    // The menu of something said in a meeting: a decision, a question or what someone took on. `m` gets the task.
    pub(super) fn said_menu(&self, said: &str, m: &Row, to: &[String], cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let (words, of) = (said.to_string(), m.clone());
        let task = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| {
            p.run(deeds::make_task(&words, &of, now_ms()), cx);
        };
        let mut out = vec![self.entry("Make task", "add", task, cx)];
        for who in to {
            let label = format!("Raise with {}", display_name(who));
            let (words, who, profile) = (said.to_string(), who.clone(), text(m, "profile").to_string());
            let raise = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| {
                p.raise(&words, &who, &profile, cx);
            };
            out.push(self.entry(label, "comment", raise, cx));
        }
        let words = said.to_string();
        out.push(self.entry("Copy", "copy", move |p, _, cx| p.copy(words.clone(), "Text", cx), cx));
        Rc::new(out)
    }

    pub(super) fn said_row(
        &self,
        id: &str,
        row: Stateful<Div>,
        said: &str,
        m: &Row,
        to: &[String],
        cx: &Context<Self>,
    ) -> AnyElement {
        with_menu(id, row, self.said_menu(said, m, to, cx))
    }

    pub(super) fn pin_row(&self, r: &Row, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let id = format!("pin-{}", key(r));
        let act = |label: &'static str, icon, f: fn(&Row) -> Deed| {
            let row = r.clone();
            self.entry(label, icon, move |p, _, cx| p.run(f(&row), cx), cx)
        };
        let entries = vec![
            act("Make task", "add", deeds::pin_to_task),
            act("Unpin", "close", deeds::unpin),
        ];
        let row = line(SharedString::from(id.clone()), shown_title(r), None, c);
        with_menu(&id, row, Rc::new(entries))
    }

    fn raise(&mut self, said: &str, who: &str, profile: &str, cx: &mut Context<Self>) -> bool {
        let deed = deeds::raise(said, who, profile, self.items(cx), now_ms());
        let some = deed.is_some();
        if let Some(deed) = deed {
            self.run(deed, cx);
        }
        some
    }

    pub(super) fn add_point(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let View::Person(who) = self.view.clone() else { return };
        let profile = self.person_profile(&who, cx);
        let typed = self.point.text(cx);
        if self.raise(&typed, &who, &profile, cx) {
            self.point.clear(window, cx);
        }
    }

    // A point to raise with Raised at its end. On a person's page it names the meeting it waits for, on a meeting's the
    // person.
    fn point_row(&self, r: &Row, on_person: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let k = key(r);
        let meta = if on_person {
            deeds::point_meeting(r, self.meetings(cx)).map(|m| {
                let day = starts(m).map(|s| week_day(s, now_ms())).unwrap_or_default();
                format!("{} \u{b7} {day}", meeting_title(m))
            })
        } else {
            Some(display_name(text(r, "people")))
        };
        let row = r.clone();
        line(SharedString::from(format!("point-{k}")), shown_title(r), meta, &c).child(
            Button::new(SharedString::from(format!("raised-{k}")))
                .label("Raised")
                .ghost()
                .xsmall()
                .on_click(cx.listener(move |p, _, _, cx| p.run(deeds::raised(&row), cx))),
        )
    }

    pub(super) fn point_rows(&self, points: &[Row], on_person: bool, cx: &mut Context<Self>) -> Vec<Stateful<Div>> {
        points.iter().map(|r| self.point_row(r, on_person, cx)).collect()
    }

    // The points that wait for this person, and the field that adds one.
    pub(super) fn raise_el(&self, shown: &str, points: &[Row], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut label = format!("Raise with {}", first_name(shown));
        if !points.is_empty() {
            label = format!("{label} ({})", points.len());
        }
        div()
            .child(header(label, &c))
            .children(self.point_rows(points, true, cx))
            .child(add_line("comment", &self.point.input, &c))
    }

    // Points whose meeting has ended count as raised, without a word.
    pub(super) fn mark_raised(&mut self, cx: &mut Context<Self>) {
        let past = deeds::mark_raised(self.items(cx), self.meetings(cx), now_ms());
        if !past.is_empty() {
            self.hub.update(cx, |h, cx| h.apply(&past, cx));
        }
    }

    pub(super) fn meeting_menu(&self, m: &Row, cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let open = m.clone();
        let mut out = vec![self.entry(
            "Open",
            "arrow-right",
            move |p, window, cx| p.open_found(&open, window, cx),
            cx,
        )];
        let url = text(m, "calendar_url").to_string();
        if url.starts_with("https://") {
            out.push(self.entry("Open calendar", "calendar", move |_, _, cx| cx.open_url(&url), cx));
        }
        if self.is_series(m, cx) {
            let of = m.clone();
            let series =
                move |p: &mut Self, window: &mut Window, cx: &mut Context<Self>| p.open_series(&of, window, cx);
            out.push(self.entry("Open series", "history", series, cx));
        }
        let of = m.clone();
        let copy = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| {
            let md = to_markdown(&of, &actions_of(p.items(cx), &of));
            p.copy(md, "Meeting", cx);
        };
        out.push(self.entry("Copy as Markdown", "copy", copy, cx));
        Rc::new(out)
    }
}
