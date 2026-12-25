// What the Library and Memory do to a claim: approve, replace or reject a proposal, edit in place, confirm, retire and
// restore, with the note that takes the last one back, and the parts of a claim's row both pages draw.
use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::claims::{edited_claim_text, state};
use super::never_store::never_store;
use super::rules;
use crate::held::{Field, Pick};
use crate::hub::Hub;
use crate::hub::memo::Memo;
use crate::hub::rows::{key, written};
use crate::hub::undo::{Change, Note, obj};
use crate::theme::tokens;
use crate::theme::tokens::Colors;
use crate::time::now_ms;

// What a page calls its rows.
#[derive(Clone, Copy, PartialEq)]
pub enum Word {
    Claim,
    Memory,
}

pub struct Desk {
    hub: Entity<Hub>,
    word: Word,
    pub note: Note,
    pub edit: Field<InputState>,
    // The claim being edited or contested, by row key.
    pub editing: Option<String>,
    pub contesting: Option<String>,
    similar: Memo<u64, HashMap<String, Row>>,
}

impl Word {
    fn count(self, n: usize) -> String {
        match (self, n) {
            (Self::Claim, 1) => "1 claim".into(),
            (Self::Claim, n) => format!("{n} claims"),
            (Self::Memory, 1) => "1 memory".into(),
            (Self::Memory, n) => format!("{n} memories"),
        }
    }

    fn did(self, what: &str) -> String {
        format!("{} {what}", if self == Self::Claim { "Claim" } else { "Memory" })
    }
}

// A claim that another one replaces, struck through under it.
pub fn struck(t: &str, label: &str, c: &Colors) -> Div {
    beside(div().line_through().child(t.to_string()), label, c)
}

// A claim that another one is like. It stays, so it is not struck through.
pub fn alike(t: &str, label: &str, c: &Colors) -> Div {
    beside(div().child(t.to_string()), label, c)
}

fn beside(said: Div, label: &str, c: &Colors) -> Div {
    div()
        .flex()
        .gap(tokens::SPACE_6)
        .px(px(14.))
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(div().flex_none().child(label.to_string()))
        .child(said.flex_1().min_w_0())
}

impl Desk {
    pub fn new(hub: Entity<Hub>, word: Word, placeholder: &'static str, window: &mut Window, cx: &mut App) -> Self {
        let edit = cx.new(|cx| InputState::new(window, cx).placeholder(placeholder));
        Self {
            hub,
            word,
            note: Note::default(),
            edit: Field::new(edit),
            editing: None,
            contesting: None,
            similar: Memo::default(),
        }
    }

    fn rows<'a>(&self, table: &str, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows(table)
    }

    // By proposal, the live claim it repeats.
    pub fn similar(&self, cx: &App) -> Rc<HashMap<String, Row>> {
        self.similar.get(self.hub.read(cx).rev, || {
            let facts = self.rows("facts", cx);
            rules::similar_live(&rules::proposals(facts), facts)
        })
    }

    pub fn find(&self, k: &str, cx: &App) -> Option<Row> {
        self.rows("facts", cx).iter().find(|f| key(f) == k).cloned()
    }

    // Applies the changes and keeps their undo for the note's Undo.
    pub fn run(&mut self, changes: Vec<Change>, done: impl Into<String>, cx: &mut App) {
        self.hub.update(cx, |h, cx| h.apply(&changes, cx));
        self.note.say(done, changes);
    }

    pub fn edit_one(
        &mut self,
        table: &'static str,
        row: &Row,
        patch: Value,
        undo: Value,
        done: impl Into<String>,
        cx: &mut App,
    ) {
        let change = Change {
            table,
            row: row.clone(),
            patch: obj(patch),
            undo: obj(undo),
        };
        self.run(vec![change], done, cx);
    }

    pub fn close_note(&mut self, undo: bool, cx: &mut App) {
        self.note.close(undo, &self.hub, cx);
    }

    pub fn approve(&mut self, list: &[Row], cx: &mut App) {
        let changes = rules::approve_all_changes(list, self.rows("pages", cx), self.rows("facts", cx), now_ms());
        self.run(changes, format!("Approved {}", self.word.count(list.len())), cx);
    }

    pub fn replace(&mut self, fact: &Row, old: &Row, cx: &mut App) {
        let mut f = fact.clone();
        f.insert("replaces".into(), json!(text(old, "id")));
        let mut changes = rules::approve_changes(&f, self.rows("pages", cx), self.rows("facts", cx), now_ms());
        changes[0].patch.insert("replaces".into(), json!(text(old, "id")));
        changes[0].undo.insert("replaces".into(), Value::Null);
        self.run(
            changes,
            format!("Approved {}, replacing the old one", self.word.count(1)),
            cx,
        );
    }

    pub fn reject(&mut self, list: &[Row], reason: Option<&str>, cx: &mut App) {
        let changes = rules::reject_changes(list, self.rows("pages", cx), self.rows("facts", cx), reason, now_ms());
        self.run(changes, format!("Rejected {}", self.word.count(list.len())), cx);
    }

    pub fn confirm(&mut self, f: &Row, cx: &mut App) {
        let undo = json!({ "at": f.get("at").cloned().unwrap_or(Value::Null) });
        self.edit_one(
            "facts",
            f,
            json!({ "at": now_ms() }),
            undo,
            self.word.did("confirmed"),
            cx,
        );
    }

    pub fn set_state(&mut self, f: &Row, retire: bool, cx: &mut App) {
        let (to, from, done) = if retire {
            (json!("retired"), Value::Null, self.word.did("retired"))
        } else {
            (Value::Null, json!("retired"), self.word.did("restored"))
        };
        self.edit_one("facts", f, json!({ "state": to }), json!({ "state": from }), done, cx);
    }

    pub fn resolve(&mut self, f: &Row, cx: &mut App) {
        let undo = json!({ "contested": f.get("contested").cloned().unwrap_or(Value::Null) });
        self.edit_one("facts", f, json!({ "contested": null }), undo, "Marked as resolved", cx);
    }

    pub fn is_open(&self) -> bool {
        self.editing.is_some() || self.contesting.is_some()
    }

    pub fn close(&mut self) {
        self.editing = None;
        self.contesting = None;
    }

    // The claim that is edited or contested, with the text it has where the field writes.
    pub fn edited(&self, cx: &App) -> Option<(Row, String)> {
        let k = self.editing.as_ref().or(self.contesting.as_ref())?;
        let f = self.find(k, cx)?;
        let row = if self.editing.is_some() {
            text(&f, "text").to_string()
        } else {
            rules::contest_of(&f).map(|c| c.note).unwrap_or_default()
        };
        Some((f, row))
    }

    // An open field that was not typed in shows what its claim says now.
    pub fn follow(&mut self, window: &mut Window, cx: &mut App) {
        if let Some((_, row)) = self.edited(cx) {
            self.edit.follow(&row, window, cx);
        }
    }

    pub fn start_edit(&mut self, f: &Row, contest: bool, window: &mut Window, cx: &mut App) {
        self.close();
        if contest {
            self.contesting = Some(key(f));
        } else {
            self.editing = Some(key(f));
        }
        if let Some((_, row)) = self.edited(cx) {
            let field = if contest { "contest" } else { "text" };
            self.edit.fill(format!("claim:{}:{field}", key(f)), &row, window, cx);
        }
        self.edit.input.update(cx, |i, cx| i.focus(window, cx));
    }

    // The text wins or gives way in the open field; saving stays with Enter.
    pub fn settle(&mut self, pick: Pick, window: &mut Window, cx: &mut App) {
        if let Some((_, row)) = self.edited(cx) {
            self.edit.settle(&row, pick, window, cx);
        }
        self.edit.input.update(cx, |i, cx| i.focus(window, cx));
    }

    // True once the field is done with, so the page takes the keys back.
    pub fn save_edit(&mut self, window: &mut Window, cx: &mut App) -> bool {
        let Some((f, row)) = self.edited(cx) else {
            self.note.say(
                format!(
                    "Not saved: {} is gone",
                    if self.word == Word::Claim {
                        "this claim"
                    } else {
                        "this memory"
                    }
                ),
                Vec::new(),
            );
            return false;
        };
        self.edit.follow(&row, window, cx);
        if !self.edit.may_save(&row, cx) {
            return false;
        }
        let typed = self.edit.text(cx);
        if let Some(kind) = never_store(&typed) {
            self.note.say(format!("Not saved: it contains {kind}"), Vec::new());
            return false;
        }
        self.edit.clear(window, cx);
        if self.editing.take().is_some() {
            if let Some(next) = edited_claim_text(Some(&row), &typed) {
                let old = json!({ "text": row });
                self.edit_one("facts", &f, json!({ "text": next }), old, self.word.did("updated"), cx);
            }
        } else if self.contesting.take().is_some() && (row.is_empty() || typed.trim() != row) {
            let c = json!({ "by": "you", "at": now_ms(), "note": typed.trim() }).to_string();
            let undo = json!({ "contested": f.get("contested").cloned().unwrap_or(Value::Null) });
            self.edit_one(
                "facts",
                &f,
                json!({ "contested": c }),
                undo,
                self.word.did("contested"),
                cx,
            );
        }
        true
    }

    // The claim's text, or its field while it is edited.
    pub fn text_el(&self, f: &Row, c: &Colors) -> AnyElement {
        if self.editing.as_deref() == Some(key(f).as_str()) {
            return div().child(Input::new(&self.edit.input).small()).into_any_element();
        }
        let retired = state(f) == Some("retired");
        div()
            .text_color(if retired { c.fg_muted } else { c.fg_strong })
            .child(text(f, "text").to_string())
            .into_any_element()
    }

    // Under the claim: the field that contests it, the line for a claim another device changed, the claims it replaced
    // and the one it is similar to.
    pub fn under(
        &self,
        f: &Row,
        old: &[&Row],
        settle: impl Fn(&Pick, &mut Window, &mut App) + 'static,
        c: &Colors,
        cx: &App,
    ) -> Vec<Div> {
        let k = Some(key(f));
        let mut out: Vec<Div> = Vec::new();
        if self.contesting == k {
            out.push(div().px(px(14.)).child(Input::new(&self.edit.input).small()));
        }
        if (self.editing == k || self.contesting == k)
            && let Some((_, row)) = self.edited(cx)
        {
            let field = if self.contesting == k { "contested" } else { "text" };
            let from = written(f, field, now_ms());
            let line = self.edit.line("claim-line", &row, &from, settle, c, cx);
            out.extend(line.map(|l| l.px(px(14.))));
        }
        out.extend(old.iter().map(|o| struck(text(o, "text"), "Replaces", c)));
        if let Some(s) = self.similar(cx).get(&key(f)) {
            out.push(alike(text(s, "text"), "Similar to", c));
        }
        out
    }
}
