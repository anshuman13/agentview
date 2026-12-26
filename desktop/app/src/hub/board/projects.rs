// The Projects page: the table of all projects, and one of them with its title, what it is for and its tasks. It shows
// the tasks, their page and Undo of the Board it is part of. A project is its cards' `group_name`; its row, made when
// something about it has to be kept, holds its summary and its place.
use std::rc::Rc;

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, new_capture, text};
use serde_json::{Value, json};

use super::rules::{Card, PROJECT, Project, name_of, project_of};
use super::task::one_line;
use super::view::mark_of;
use super::{Board, Shown};
use crate::held::Field;
use crate::hub::long::LongList;
use crate::hub::undo::Change;
use crate::shell::history::Top;
use crate::theme::Colors;
use crate::theme::menu::Entry;
use crate::theme::tokens;
use crate::time::now_ms;

pub(super) const ROW_H: Pixels = tokens::ROW_H;
const SUMMARY_LINES: usize = 4;
// The tasks of a project, the ones that are worked on first.
const ORDER: [&str; 4] = ["building", "planned", "ideas", "done"];

// A new chat with this in its box, not sent.
pub struct BuildProject(pub String);

impl EventEmitter<BuildProject> for Board {}

// What the menu of a task can do.
#[derive(Clone, Copy)]
pub enum Deed {
    Column(&'static str),
    Delete,
}

// The entries of a task's menu; `act` does one.
pub(super) fn task_menu(column: &str, c: &Colors, act: impl Fn(Deed, &mut App) + 'static) -> Vec<Entry> {
    let act = Rc::new(act);
    let mut entries: Vec<Entry> = super::COLUMNS
        .into_iter()
        .map(|col| {
            let act = act.clone();
            let (icon, color) = mark_of(col, c);
            Entry::toggle(super::rules::column_label(col), col == column, move |_, cx| {
                act(Deed::Column(col), cx);
            })
            .mark(icon, color)
        })
        .collect();
    entries.push(Entry::new("Delete", "trash", move |_, cx| act(Deed::Delete, cx)).danger());
    entries
}

// A project on its way to another place.
pub(super) struct ProjectDrag(pub String);

pub(super) struct Projects {
    // The page shows in place of the Board.
    pub on: bool,
    pub open: Option<String>,
    // The open one was read since it was opened or renamed, and its row then. One that is gone after that closes.
    read: bool,
    row: Option<String>,
    // The project the keys act on, by name.
    pub cursor: Option<String>,
    // The name of a new one, while it is typed.
    pub naming: Option<(Entity<InputState>, Subscription)>,
    pub title: Field<TextareaState>,
    pub summary: Field<TextareaState>,
    pub list: LongList,
    pub tasks: LongList,
    // Where a dragged project would land.
    pub over: Option<usize>,
    _subs: [Subscription; 2],
}

impl Projects {
    pub fn new(window: &mut Window, cx: &mut Context<Board>) -> Self {
        let mut field = |hint: &'static str| {
            let input = cx.new(|cx| {
                TextareaState::new(window, cx)
                    .auto_grow(1, SUMMARY_LINES)
                    .placeholder(hint)
            });
            let sub = cx.subscribe_in(&input, window, |b, _, ev: &InputEvent, window, cx| {
                if matches!(ev, InputEvent::Blur) {
                    b.left_field(window, cx);
                }
            });
            (Field::new(input), sub)
        };
        let ((title, a), (summary, b)) = (field("Name"), field("What it is for"));
        Self {
            on: false,
            open: None,
            read: false,
            row: None,
            cursor: None,
            naming: None,
            title,
            summary,
            list: LongList::with_bar(ROW_H),
            tasks: LongList::with_bar(ROW_H),
            over: None,
            _subs: [a, b],
        }
    }

    // The open project, while the page shows.
    pub fn shown_name(&self) -> Option<String> {
        self.open.clone().filter(|_| self.on)
    }

    fn table(&self) -> &LongList {
        if self.open.is_some() { &self.tasks } else { &self.list }
    }

    pub fn ask(&self) {
        self.table().ask();
    }

    pub fn at(&self) -> Top {
        self.table().at()
    }

    pub fn put(&self, top: Top) {
        self.table().put(top);
    }
}

// The tasks of the open project, as its table has them.
pub(super) fn table_tasks(shown: &Shown) -> impl Iterator<Item = &Card> {
    let of = |col: &'static str| shown.columns.iter().filter(move |(name, _)| *name == col);
    ORDER.into_iter().flat_map(of).flat_map(|(_, cards)| cards)
}

// What a chat is asked to build: the tasks that are not done, in the table's order.
fn build_text(name: &str, shown: &Shown) -> String {
    let left = table_tasks(shown).filter(|c| c.column != "done").enumerate();
    let tasks: Vec<String> = left
        .map(|(i, c)| format!("{}. {}", i + 1, one_line(&c.title)))
        .collect();
    format!(
        "Build the project \"{name}\" from the Board. Read its tasks, their subtasks and their sketches there first.\n\n{}",
        tasks.join("\n")
    )
}

impl Board {
    // From the window: Projects shows, or the Board. They share the page of a task, so an open one closes.
    pub fn show_projects(&mut self, on: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.projects.on == on {
            return;
        }
        self.save_project(cx);
        self.leave_task(cx);
        self.projects.on = on;
        self.projects.naming = None;
        self.cursor = None;
        self.unfolded = None;
        self.focus.focus(window, cx);
        cx.notify();
    }

    pub(super) fn project(&self, name: &str, cx: &App) -> Option<Project> {
        self.shown(cx).list.iter().find(|p| p.name == name).cloned()
    }

    // Shows a project in place of the table, or of another project beside its open task.
    pub(super) fn set_project(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        self.save_project(cx);
        let row = self.project(&name, cx).and_then(|p| p.row);
        let p = &mut self.projects;
        p.naming = None;
        p.read = false;
        p.row = row.as_ref().map(|r| text(r, "id").to_owned());
        p.title.fill(format!("project:{name}:title"), &name, window, cx);
        let summary = row.as_ref().map_or("", |r| text(r, "text"));
        p.summary.fill(format!("project:{name}:text"), summary, window, cx);
        p.tasks.top();
        p.cursor = Some(name.clone());
        p.open = Some(name);
        self.cursor = None;
        cx.notify();
    }

    pub(super) fn open_project(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        self.set_project(name, window, cx);
        self.focus.focus(window, cx);
    }

    pub(super) fn close_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.projects.open.is_none() {
            return;
        }
        self.save_project(cx);
        self.projects.open = None;
        self.projects.ask();
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Escape without a task open: leaves a field, then the project. False when there is neither.
    pub(super) fn leave_project(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let typing = !self.focus.is_focused(window) && self.focus.contains_focused(window, cx);
        if self.projects.naming.take().is_some() || typing {
            self.focus.focus(window, cx);
            cx.notify();
            return true;
        }
        let open = self.projects.open.is_some();
        self.close_project(window, cx);
        open
    }

    // The page's row was clicked again while it shows.
    pub fn to_top(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.projects.on && self.task.is_none() {
            self.close_project(window, cx);
        }
        self.focus.focus(window, cx);
    }

    // The rows changed under the open project. One that another device renamed keeps its page, and one that is gone closes.
    pub(super) fn follow_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(name) = self.projects.open.clone() else { return };
        if let Some(project) = self.project(&name, cx) {
            let p = &mut self.projects;
            p.read = true;
            p.title.follow(&name, window, cx);
            let summary = project.row.as_ref().map_or("", |r| text(r, "text"));
            p.summary.follow(summary, window, cx);
            p.row = project.row.as_ref().map(|r| text(r, "id").to_owned());
            return;
        }
        if !self.projects.read {
            return;
        }
        let id = self.projects.row.clone();
        let renamed = self
            .live(PROJECT, cx)
            .find(|r| Some(text(r, "id")) == id.as_deref())
            .and_then(name_of);
        self.projects.open = None;
        match renamed {
            Some(name) => self.set_project(name, window, cx),
            None => self.projects.ask(),
        }
    }

    // An edit of a project's row, which one that only its cards name gets now, after the others.
    fn project_change(&self, name: &str, row: Option<&Row>, patch: Value, cx: &App) -> Change {
        if let Some(row) = row {
            return Change::new("items", row, patch);
        }
        let last = self
            .live(PROJECT, cx)
            .filter_map(|r| r.get("board_order")?.as_f64())
            .fold(0.0, f64::max);
        let mut patch = patch;
        if patch.get("board_order").is_none() {
            patch["board_order"] = json!(last + 1.0);
        }
        let id = uuid::Uuid::new_v4().to_string();
        Change::added(
            "items",
            new_capture(id, name, PROJECT, "work", now_ms(), None, None),
            patch,
        )
    }

    fn say(&mut self, words: String, changes: Vec<Change>, cx: &mut Context<Self>) {
        self.hub.update(cx, |h, cx| h.apply(&changes, cx));
        self.note.say(words, changes);
        cx.notify();
    }

    // Every card of a project, also its subtasks, gets another one or none.
    fn regroup(&self, name: &str, to: Option<&str>, cx: &App) -> Vec<Change> {
        let of = |r: &&Row| project_of(r.get("group_name").and_then(Value::as_str)).as_deref() == Some(name);
        self.live(super::CARD, cx)
            .filter(of)
            .map(|r| Change::new("items", r, json!({ "group_name": to })))
            .collect()
    }

    // The typed name, when it is not one of another project.
    fn free_name(&self, now: &str, cx: &App) -> Option<String> {
        let typed = one_line(&self.projects.title.text(cx));
        let taken = typed != now && self.shown(cx).projects.contains(&typed);
        (!typed.is_empty() && !taken).then_some(typed)
    }

    // Writes the typed name and summary of the open project.
    pub(super) fn save_project(&mut self, cx: &mut Context<Self>) {
        let Some(name) = self.projects.open.clone() else { return };
        let row = self.project(&name, cx).and_then(|p| p.row);
        let was = row.as_ref().map_or("", |r| text(r, "text"));
        let mut patch = Row::new();
        if let Some(typed) = self.projects.summary.take(was, |t| t.trim().to_owned(), cx) {
            let typed = if typed.is_empty() { Value::Null } else { json!(typed) };
            patch.insert("text".into(), typed);
        }
        let to = self.free_name(&name, cx).filter(|to| *to != name);
        let to = to.and_then(|_| self.projects.title.take(&name, one_line, cx));
        // One without a row needs none for its name.
        let row_changes = row.is_some() || !patch.is_empty();
        if let Some(to) = &to {
            patch.insert("title".into(), json!(to));
        }
        if patch.is_empty() {
            return;
        }
        let mut changes = Vec::new();
        if row_changes {
            changes.push(self.project_change(&name, row.as_ref(), Value::Object(patch), cx));
        }
        let Some(to) = to else {
            self.hub.update(cx, |h, cx| h.apply(&changes, cx));
            return;
        };
        changes.extend(self.regroup(&name, Some(&to), cx));
        self.projects.open = Some(to.clone());
        self.projects.cursor = Some(to.clone());
        self.projects.read = false;
        self.say(format!("Renamed to {to}"), changes, cx);
    }

    pub(super) fn left_field(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(name) = self.projects.open.clone() else { return };
        if self.free_name(&name, cx).is_none() {
            let typed = one_line(&self.projects.title.text(cx));
            self.projects.title.reset(&name, window, cx);
            if !typed.is_empty() {
                self.note.say(format!("There is already a project {typed}"), Vec::new());
            }
            cx.notify();
        }
        self.save_project(cx);
    }

    // A field for the name on top of the table. Enter opens the new project.
    pub(super) fn name_new(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Project name"));
        input.update(cx, |i, cx| i.focus(window, cx));
        let sub = cx.subscribe_in(&input, window, |b, _, ev: &InputEvent, window, cx| match ev {
            InputEvent::PressEnter { .. } => b.make_project(window, cx),
            InputEvent::Blur => {
                b.projects.naming = None;
                cx.notify();
            }
            _ => {}
        });
        self.projects.naming = Some((input, sub));
        self.projects.list.top();
        cx.notify();
    }

    fn make_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some((input, _)) = &self.projects.naming else {
            return;
        };
        let name = one_line(&input.read(cx).value());
        if name.is_empty() {
            return;
        }
        if self.project(&name, cx).is_none() {
            let change = self.project_change(&name, None, json!({}), cx);
            self.hub.update(cx, |h, cx| h.apply(&[change], cx));
        }
        self.open_project(name, window, cx);
    }

    // Takes the project away and leaves its tasks on the Board, without one.
    fn delete_project(&mut self, name: &str, cx: &mut Context<Self>) {
        let row = self.project(name, cx).and_then(|p| p.row);
        let mut changes: Vec<Change> = row
            .iter()
            .map(|r| Change::new("items", r, json!({ "deleted": 1 })))
            .collect();
        changes.extend(self.regroup(name, None, cx));
        self.say("Project deleted, its tasks are on the Board".into(), changes, cx);
    }

    pub(super) fn project_menu(&self, name: &str, cx: &Context<Self>) -> Vec<Entry> {
        let entry =
            |label: &'static str, icon: &'static str, act: fn(&mut Self, String, &mut Window, &mut Context<Self>)| {
                let (me, name) = (cx.entity().downgrade(), name.to_owned());
                Entry::new(label, icon, move |window, cx| {
                    let _ = me.update(cx, |b, cx| act(b, name.clone(), window, cx));
                })
            };
        vec![
            entry("Rename", "edit", |b, name, window, cx| {
                b.set_project(name, window, cx);
                b.projects.title.input.update(cx, |i, cx| i.focus(window, cx));
            }),
            entry("Delete", "trash", |b, name, _, cx| b.delete_project(&name, cx)).danger(),
        ]
    }

    pub(super) fn card_menu(&self, card: &Card, c: &Colors, cx: &Context<Self>) -> Vec<Entry> {
        let (me, card) = (cx.entity().downgrade(), card.clone());
        task_menu(card.column, c, move |deed, cx| {
            let _ = me.update(cx, |b, cx| b.do_deed(&card, deed, cx));
        })
    }

    pub(super) fn do_deed(&mut self, card: &Card, deed: Deed, cx: &mut Context<Self>) {
        match deed {
            Deed::Column(to) => self.move_to(card, to, cx),
            Deed::Delete => self.remove(card, cx),
        }
    }

    // Puts a project at `index` among the others, and writes the places that change.
    fn place_project(&mut self, name: &str, index: usize, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let Some(from) = shown.list.iter().position(|p| p.name == name) else {
            return;
        };
        let mut list = shown.list.clone();
        let project = list.remove(from);
        let index = index.min(list.len());
        if index == from {
            return;
        }
        list.insert(index, project);
        let at = |p: &Project| p.row.as_ref()?.get("board_order")?.as_f64();
        let changes = list
            .iter()
            .enumerate()
            .filter(|(i, p)| at(p) != Some(*i as f64))
            .map(|(i, p)| self.project_change(&p.name, p.row.as_ref(), json!({ "board_order": i }), cx))
            .collect();
        self.moved = Some(self.hub.read(cx).rev);
        self.projects.cursor = Some(name.to_owned());
        self.say(format!("Moved {name}"), changes, cx);
    }

    pub(super) fn drop_project(&mut self, drag: &ProjectDrag, cx: &mut Context<Self>) {
        let Some(at) = self.projects.over.take() else { return };
        cx.notify();
        let from = self.shown(cx).list.iter().position(|p| p.name == drag.0);
        // The places are counted with the project itself still in its old one.
        let before = usize::from(from.is_some_and(|i| i < at));
        self.place_project(&drag.0, at - before, cx);
    }

    // Alt with up or down.
    pub(super) fn shift_project(&mut self, dy: i32, cx: &mut Context<Self>) {
        let (None, Some(name)) = (&self.projects.open, self.projects.cursor.clone()) else {
            return;
        };
        let from = self.shown(cx).list.iter().position(|p| p.name == name);
        if let Some(to) = from.and_then(|i| i.checked_add_signed(dy as isize)) {
            self.place_project(&name, to, cx);
        }
    }

    pub(super) fn step_table(&mut self, dy: i32, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let next = |ids: Vec<&str>, at: Option<&str>| {
            let to = match at.and_then(|id| ids.iter().position(|i| *i == id)) {
                Some(i) => i.checked_add_signed(dy as isize)?,
                None => 0,
            };
            ids.get(to).map(|id| (*id).to_owned())
        };
        if self.projects.open.is_some() {
            let ids = table_tasks(&shown).map(|c| c.id.as_str()).collect();
            if let Some(id) = next(ids, self.cursor.as_deref()) {
                self.cursor = Some(id);
            }
        } else {
            let names = shown.list.iter().map(|p| p.name.as_str()).collect();
            if let Some(name) = next(names, self.projects.cursor.as_deref()) {
                self.projects.cursor = Some(name);
            }
        }
        self.projects.ask();
        cx.notify();
    }

    // Enter on the card or row the keys act on.
    pub(super) fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.projects.on && self.projects.open.is_none() {
            let name = self.projects.cursor.clone();
            if let Some(name) = name.filter(|n| self.project(n, cx).is_some()) {
                self.open_project(name, window, cx);
            }
        } else if let Some(id) = self.cursor.clone() {
            self.open(&id, window, cx);
        }
    }

    pub(super) fn build(&mut self, cx: &mut Context<Self>) {
        self.save_project(cx);
        if let Some(name) = &self.projects.open {
            let text = build_text(name, &self.shown(cx));
            cx.emit(BuildProject(text));
        }
    }

    pub(super) fn projects_state(&self, shown: &Shown) -> Value {
        let list = shown
            .list
            .iter()
            .map(|p| json!({ "name": p.name, "tasks": p.progress.total, "percent": p.progress.percent() }));
        json!({
            "open": self.projects.open,
            "cursor": self.projects.cursor,
            "naming": self.projects.naming.is_some(),
            "list": list.collect::<Vec<_>>(),
        })
    }
}
