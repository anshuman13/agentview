// What a hub page's last action did: its line over the foot of the page and the changes its Undo takes back.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::{App, Context, Div, Entity, Task, Window};
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::Hub;
use crate::theme::kit;
use crate::theme::tokens::Colors;
use crate::time::now_ms;

// One row's edit and the values its Undo writes. A row the hub copy does not have yet is added with the edit.
#[derive(Clone, Debug)]
pub struct Change {
    pub table: &'static str,
    pub row: Row,
    pub patch: Row,
    pub undo: Row,
}

pub fn obj(v: Value) -> Row {
    v.as_object().cloned().unwrap_or_default()
}

impl Change {
    // An edit whose Undo writes back what the row had.
    pub fn new(table: &'static str, row: &Row, patch: Value) -> Self {
        let patch = obj(patch);
        let had = |k: &String| (k.clone(), row.get(k).cloned().unwrap_or(Value::Null));
        Self {
            table,
            row: row.clone(),
            undo: patch.keys().map(had).collect(),
            patch,
        }
    }

    // A new row, which its Undo deletes.
    pub fn added(table: &'static str, row: Row, patch: Value) -> Self {
        Self {
            table,
            row,
            patch: obj(patch),
            undo: obj(json!({ "deleted": 1 })),
        }
    }
}

fn same(a: &Value, b: &Value) -> bool {
    a == b || (a.is_number() && a.as_f64() == b.as_f64())
}

// The changes an Undo may still take back, last first. A row that was edited again since keeps that edit, along with
// what the same action did to its other copies.
fn still_there<'a>(changes: Vec<Change>, rows: impl Fn(&str) -> &'a [Row]) -> Vec<Change> {
    let at = |c: &Change| {
        (
            c.table,
            text(&c.row, "profile").to_string(),
            text(&c.row, "id").to_string(),
        )
    };
    let edited = |c: &Change| {
        // A deleted row is not in the copy, and no other edit reaches it.
        let Some(now) = rows(c.table)
            .iter()
            .find(|r| text(r, "id") == text(&c.row, "id") && text(r, "profile") == text(&c.row, "profile"))
        else {
            return false;
        };
        let ours = |k: &String, v: &Value| {
            let wrote = changes.iter().filter(|x| at(x) == at(c)).filter_map(|x| x.patch.get(k));
            // The old value means the edit is not read back yet.
            wrote.chain(c.undo.get(k)).any(|w| same(w, v))
        };
        c.patch.keys().any(|k| !ours(k, now.get(k).unwrap_or(&Value::Null)))
    };
    let kept: HashSet<String> = changes
        .iter()
        .filter(|c| edited(c))
        .map(|c| text(&c.row, "id").to_string())
        .collect();
    changes
        .into_iter()
        .rev()
        .filter(|c| !kept.contains(text(&c.row, "id")))
        .collect()
}

// Takes back what is no edit of a row.
pub type Back = Rc<dyn Fn(&mut App)>;

#[derive(Default)]
pub struct Note {
    pub text: Option<String>,
    changes: Vec<Change>,
    back: Option<Back>,
    // It offers Go on in place of Undo.
    goes_on: bool,
}

impl Note {
    // `changes` are written already, by `Hub::apply`.
    pub fn say(&mut self, text: impl Into<String>, changes: Vec<Change>) {
        self.text = Some(text.into());
        self.changes = changes;
        self.back = None;
        self.goes_on = false;
    }

    // What was typed is kept, and Go on opens it again.
    pub fn say_kept(&mut self) {
        self.say("Your words are kept", Vec::new());
        self.goes_on = true;
    }

    pub fn say_back(&mut self, text: impl Into<String>, back: Option<Back>) {
        self.say(text, Vec::new());
        self.back = back;
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }

    pub fn can_undo(&self) -> bool {
        !self.changes.is_empty() || self.back.is_some()
    }

    // Closes the note, after a press on its Undo or Go on when `yes`. True for Go on.
    pub fn close(&mut self, yes: bool, hub: &Entity<Hub>, cx: &mut App) -> bool {
        let Self {
            changes, back, goes_on, ..
        } = std::mem::take(self);
        if !yes || goes_on {
            return yes && goes_on;
        }
        match back {
            Some(back) => back(cx),
            None => hub.update(cx, |h, cx| h.take_back(changes, cx)),
        }
        false
    }

    // `on_close` gets whether Undo or Go on was clicked.
    pub fn el(
        &self,
        page: &'static str,
        on_close: impl Fn(&bool, &mut Window, &mut App) + 'static,
        c: &Colors,
    ) -> Option<Div> {
        let text = self.text.clone()?;
        let undone = Rc::new(on_close);
        let (close, going) = (undone.clone(), undone.clone());
        let undo = self.can_undo().then(|| {
            kit::action((page, 0usize), "Undo", "history", c).on_click(move |_, window, cx| undone(&true, window, cx))
        });
        let go_on = self
            .goes_on
            .then(|| kit::button((page, 0usize), "Go on", c).on_click(move |_, window, cx| going(&true, window, cx)));
        let close = kit::icon_button((page, 1usize), "Close", "close", c)
            .on_click(move |_, window, cx| close(&false, window, cx));
        Some(kit::note(
            text,
            c.fg_strong,
            undo.into_iter().chain(go_on).chain([close]).collect(),
            c,
        ))
    }
}

impl Hub {
    pub fn take_back(&mut self, changes: Vec<Change>, cx: &mut Context<Self>) {
        let back = still_there(changes, |t| self.rows(t));
        self.edit_rows(back.into_iter().map(|c| (c.table, c.row, c.undo)).collect(), cx);
    }

    // Writes each change by itself, and gives those that are saved and those that are not.
    pub fn apply_each(&mut self, changes: Vec<Change>, cx: &mut Context<Self>) -> Task<(Vec<Change>, Vec<Change>)> {
        if !self.ready {
            return Task::ready((Vec::new(), changes));
        }
        let store = self.store.clone();
        cx.spawn(async move |this, cx| {
            let write = async move {
                let now = now_ms();
                let saved = |c: &Change| {
                    let done = store.edit_row(c.table, &c.row, &c.patch, now);
                    done.inspect_err(|e| log::error!("not saved: {e}")).is_ok()
                };
                changes.into_iter().partition(saved)
            };
            let done = cx.background_spawn(write).await;
            let _ = this.update(cx, |hub, cx| {
                hub.refresh(&["items"], cx);
                hub.sync(cx);
            });
            done
        })
    }

    pub fn apply(&mut self, changes: &[Change], cx: &mut Context<Self>) {
        let edits = changes.iter().map(|c| (c.table, c.row.clone(), c.patch.clone()));
        self.edit_rows(edits.collect(), cx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, at: i64) -> Row {
        obj(json!({ "id": id, "profile": "work", "at": at, "rank": 1.0, "status": "open" }))
    }

    fn undone(changes: Vec<Change>, now: &[Row]) -> Vec<(String, Row)> {
        let left = still_there(changes, |_| now);
        left.into_iter().map(|c| (text(&c.row, "id").into(), c.undo)).collect()
    }

    #[test]
    fn undo_writes_back_what_the_row_had() {
        let c = Change::new("items", &row("a", 1), json!({ "at": 5, "rolls": null }));
        let now = row("a", 5);
        assert_eq!(
            undone(vec![c], &[now]),
            [("a".into(), obj(json!({ "at": 1, "rolls": null })))]
        );
    }

    #[test]
    fn undo_leaves_a_row_that_was_edited_since() {
        let moved = |id| Change::new("items", &row(id, 1), json!({ "at": 5 }));
        let left = undone(vec![moved("a"), moved("b")], &[row("a", 5), row("b", 9)]);
        assert_eq!(left, [("a".into(), obj(json!({ "at": 1 })))]);
        // The edit itself may not be read back yet, and a deleted row is not in the copy.
        assert_eq!(undone(vec![moved("a"), moved("b")], &[row("a", 1)]).len(), 2);
    }

    #[test]
    fn a_task_moved_to_the_other_profile_comes_back_only_as_one() {
        let copy = obj(json!({ "id": "a", "profile": "personal" }));
        let changes = vec![
            Change::added("items", copy, json!({ "title": "Call" })),
            Change::new("items", &row("a", 1), json!({ "deleted": 1 })),
        ];
        let edited = obj(json!({ "id": "a", "profile": "personal", "title": "Call Ann" }));
        assert_eq!(undone(changes.clone(), &[edited]).len(), 0);
        let same = obj(json!({ "id": "a", "profile": "personal", "title": "Call" }));
        assert_eq!(undone(changes, &[same]).len(), 2);
    }
}
