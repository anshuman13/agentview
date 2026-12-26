// The page of one task: what is typed in it and what was done here. task_view.rs draws it. It opens with no field
// focused: d, s and Delete act on the task, Enter goes to the title, Tab to the next field and Escape out of one, then back
// to the list. Title and note save when a field loses focus, when the page is left and when the app quits; the row's own
// title and text also hold the estimate, the repeat rule and the steps (`parts.rs`).
use gpui_kit::component::input::{Escape, InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Map, Value, json};

use super::EditTitle;
use super::actions::{self, Deed};
use super::answer::{Answers, draft_key};
use super::from::chat_prompt;
use super::moves::first_due;
use super::pages::View;
use super::parts::{LENGTHS, Sent, has_parts, join_note, join_title, length_words, note_of, plain_title, with_minutes};
use super::repeat::{Cadence, REPEATS, cadence_line, cadence_of, cadence_words, skip_target, with_rule};
use super::rules::add_check;
use crate::held::{Field, Pick};
use crate::hub::Hub;
use crate::hub::home::{can_reply, draft_of};
use crate::hub::plan::estimate_min;
use crate::hub::rows::key;
use crate::hub::undo::Change;
use crate::hub::wiki::AskChat;
use crate::page_text::{self, PageText};
use crate::theme::menu::Entry;
use crate::time::{at_time, local, now_ms};

// What the page asks of Tasks, which holds the list, the line with Undo and the choices over the page.
pub enum TaskEvent {
    // Back to the page it was opened from, or to one over that.
    To(View),
    // Something was done to the task. `leaves` when the page has nothing more to show then.
    Did { deed: Deed, leaves: bool },
    // The task is another row now.
    Became(Deed),
    Move,
    Length,
    Repeat,
    // The meeting with this key.
    Meeting(String),
    // The saved chat with this id.
    Chat(String),
    // Gives it to Mordin, in a chat beside the page.
    Give(AskChat),
    // The answer to who asked.
    Send(Row, String),
}

pub struct TaskPage {
    pub(super) hub: Entity<Hub>,
    pub(super) answers: Entity<Answers>,
    // Has the keys while no field does.
    pub focus: FocusHandle,
    pub key: String,
    // The pages over this one, the list last.
    pub(super) over: Vec<(String, View)>,
    pub(super) title: Field<TextareaState>,
    pub(super) notes: Field<TextareaState>,
    pub(super) check: Field<InputState>,
    pub(super) answer: Field<TextareaState>,
    // The row's title and text as this page wrote them, until the row has them.
    pub(super) titles: Sent,
    pub(super) texts: Sent,
    // The note that went into the last of those texts.
    joined: Option<String>,
    // The note is written, not read, and the field for a new step shows.
    pub(super) notes_open: bool,
    pub(super) check_open: bool,
    // The page of how it moved shows.
    pub(super) moved: bool,
    // The row was in the copy, so it is gone when it is not.
    seen: bool,
    pub(super) scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl EventEmitter<TaskEvent> for TaskPage {}

// Shows a field's text as the row will have it, once it is saved: without an estimate or steps that were typed. `parts`
// says it holds those, and then it also changes under the caret.
fn tidy(
    field: &mut Field<TextareaState>,
    row: &str,
    now: &str,
    parts: bool,
    window: &mut Window,
    cx: &mut Context<TaskPage>,
) {
    let typing = field.input.focus_handle(cx).is_focused(window) && !parts;
    if typing || field.text(cx) == now || field.clash(row, cx) {
        return;
    }
    if row == now {
        field.reset(row, window, cx);
    } else {
        field.put(now, row, window, cx);
    }
}

impl TaskPage {
    pub fn new(
        (hub, answers): (Entity<Hub>, Entity<Answers>),
        row: &Row,
        over: Vec<(String, View)>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let k = key(row);
        // Enter saves the title; a long one wraps.
        let title = cx.new(|cx| {
            TextareaState::new(window, cx)
                .submit_on_enter(true)
                .auto_grow(1, 4)
                .placeholder("Title")
        });
        let notes = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 16)
                .placeholder("Add a note")
        });
        let answer = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(2, 12)
                .placeholder("Your answer")
        });
        let check = cx.new(|cx| InputState::new(window, cx).placeholder("Step"));
        let subs = vec![
            cx.subscribe_in(&title, window, |s, _, ev: &InputEvent, window, cx| {
                if matches!(ev, InputEvent::Blur | InputEvent::PressEnter { .. }) {
                    s.save(cx);
                    s.tidy(window, cx);
                }
                if matches!(ev, InputEvent::PressEnter { .. }) {
                    s.focus.focus(window, cx);
                }
            }),
            cx.subscribe_in(&notes, window, |s, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::Focus => {
                    s.notes_open = true;
                    cx.notify();
                }
                InputEvent::Blur => {
                    s.notes_open = false;
                    s.save(cx);
                    s.tidy(window, cx);
                    cx.notify();
                }
                _ => {}
            }),
            cx.subscribe_in(&check, window, |s, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => {
                    let step = s.check.text(cx);
                    s.check.clear(window, cx);
                    s.edit_text(|t| add_check(t, &step), window, cx);
                }
                InputEvent::Focus => {
                    s.check_open = true;
                    cx.notify();
                }
                InputEvent::Blur => {
                    s.check.stash(cx);
                    s.check_open = false;
                    cx.notify();
                }
                _ => {}
            }),
            cx.subscribe(&answer, |s, _, ev: &InputEvent, cx| match ev {
                InputEvent::Blur => s.answer.stash(cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            }),
            cx.observe(&answers, |_, _, cx| cx.notify()),
            cx.observe_in(&hub, window, |s, _, window, cx| {
                if let Some(row) = s.row(cx) {
                    s.seen = true;
                    let (title, notes) = (text(&row, "title"), text(&row, "text"));
                    s.titles.settle(title);
                    s.texts.settle(notes);
                    if !s.texts.waiting() {
                        s.joined = None;
                    }
                    let (title, notes) = (plain_title(title), note_of(notes));
                    s.title.follow(&title, window, cx);
                    s.notes.follow(&notes, window, cx);
                    s.answer.follow(&draft_of(&row).unwrap_or_default(), window, cx);
                    if !s.title.typed(&title, cx) && !s.notes.typed(&notes, cx) {
                        s.tidy(window, cx);
                    }
                }
                cx.notify();
            }),
        ];
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        let (mut title, mut notes) = (Field::new(title), Field::new(notes));
        let (mut check, mut answer) = (Field::new(check), Field::new(answer));
        title.fill(format!("task:{k}:title"), &plain_title(text(row, "title")), window, cx);
        notes.fill(format!("task:{k}:note"), &note_of(text(row, "text")), window, cx);
        check.fill(format!("task:{k}:check"), "", window, cx);
        let draft = draft_of(row).unwrap_or_default();
        let seen = hub.read(cx).rows("items").iter().any(|r| key(r) == k);
        answer.fill(draft_key(&k), &draft, window, cx);
        Self {
            hub,
            answers,
            focus,
            key: k,
            over,
            title,
            notes,
            check,
            answer,
            titles: Sent::default(),
            texts: Sent::default(),
            joined: None,
            notes_open: false,
            check_open: false,
            moved: false,
            seen,
            scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    pub fn row(&self, cx: &App) -> Option<Row> {
        self.hub
            .read(cx)
            .rows("items")
            .iter()
            .find(|r| key(r) == self.key)
            .cloned()
    }

    fn patch(&self, patch: Map<String, Value>, cx: &mut Context<Self>) {
        if let Some(row) = self.row(cx) {
            self.hub.update(cx, |h, cx| h.update(row, patch, cx));
        }
    }

    // Whether the row was here and is not any more, as after an Undo of what made it.
    pub fn gone(&self, cx: &App) -> bool {
        self.seen && self.row(cx).is_none()
    }

    // Escape gives up a step that is being typed; the title and note are saved.
    pub fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.check.escape(window, cx);
        self.save(cx);
    }

    // Out of a field, and the keys act on the task again.
    pub(super) fn leave_field(&mut self, _: &Escape, window: &mut Window, cx: &mut Context<Self>) {
        self.escape(window, cx);
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Enter puts the caret at the end of the title; on a button it presses that.
    pub(super) fn edit_title(&mut self, _: &EditTitle, window: &mut Window, cx: &mut Context<Self>) {
        if !self.focus.is_focused(window) {
            return cx.propagate();
        }
        self.title.input.update(cx, |i, cx| {
            let end = i.value().len();
            i.set_selected_range(end..end, cx);
            i.focus(window, cx);
        });
    }

    // Tab goes round the title, the description and a new step, also those that show as a button until then.
    pub(super) fn next_field(&mut self, forward: bool, window: &mut Window, cx: &mut Context<Self>) {
        cx.stop_propagation();
        let fields = [
            self.title.input.focus_handle(cx),
            self.notes.input.focus_handle(cx),
            self.check.input.focus_handle(cx),
        ];
        let to = match fields.iter().position(|f| f.is_focused(window)) {
            Some(i) if forward => (i + 1) % 3,
            Some(i) => (i + 2) % 3,
            None if forward => 0,
            None => 2,
        };
        self.notes_open = to == 1;
        self.check_open = to == 2;
        fields[to].focus(window, cx);
        cx.notify();
    }

    // Writes the title and note that were typed in here, and keeps a step or an answer that is not finished.
    pub fn save(&mut self, cx: &mut Context<Self>) {
        self.saved(cx);
    }

    // The row as it is once the save is written.
    pub fn saved(&mut self, cx: &mut Context<Self>) -> Option<Row> {
        self.check.stash(cx);
        // One that is on its way is no draft any more.
        if self.answers.read(cx).of(&self.key).is_none() {
            self.answer.stash(cx);
        }
        let mut row = self.row(cx)?;
        let (old_title, old_text) = (text(&row, "title").to_string(), text(&row, "text").to_string());
        let now = self.titles.now(&old_title);
        let write = |t: &str| plain_title(&join_title(&now, t));
        if self.title.take(&plain_title(&old_title), write, cx).is_some() {
            let new = join_title(&now, &self.title.text(cx));
            self.titles.put(&old_title, new);
        }
        let now = self.texts.now(&old_text);
        let typed = self.notes.text(cx);
        // Steps typed in the note go in once, also when it is saved again before the row has them.
        let new = if self.texts.waiting() && self.joined.as_ref() == Some(&typed) {
            now
        } else {
            join_note(&now, &typed)
        };
        if self.notes.take(&note_of(&old_text), |_| note_of(&new), cx).is_some() {
            self.texts.put(&old_text, new);
            self.joined = Some(typed);
        }

        let mut p = Map::new();
        let title = self.titles.now(&old_title);
        if title != old_title {
            p.insert("title".into(), json!(title));
        }
        let notes = self.texts.now(&old_text);
        if notes != old_text {
            p.insert("text".into(), if notes.is_empty() { Value::Null } else { json!(notes) });
        }
        if !p.is_empty() {
            self.patch(p.clone(), cx);
            row.extend(p);
        }
        Some(row)
    }

    fn tidy(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(row) = self.row(cx) else { return };
        let old = text(&row, "title");
        let now = plain_title(&self.titles.now(old));
        let parts = estimate_min(&self.title.text(cx)).is_some();
        tidy(&mut self.title, &plain_title(old), &now, parts, window, cx);
        let old = text(&row, "text");
        let now = note_of(&self.texts.now(old));
        let parts = has_parts(&self.notes.text(cx));
        tidy(&mut self.notes, &note_of(old), &now, parts, window, cx);
    }

    // Changes the steps or the rule in the row's text, and saves that with what was typed.
    pub(super) fn edit_text(
        &mut self,
        change: impl FnOnce(&str) -> String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(row) = self.row(cx) {
            let old = text(&row, "text");
            let new = change(&self.texts.now(old));
            self.texts.put(old, new);
        }
        self.save(cx);
        self.tidy(window, cx);
        cx.notify();
    }

    pub(super) fn settle(&mut self, notes: bool, pick: Pick, window: &mut Window, cx: &mut Context<Self>) {
        let Some(row) = self.row(cx) else {
            return;
        };
        if notes {
            self.notes.settle(&note_of(text(&row, "text")), pick, window, cx);
        } else {
            self.title.settle(&plain_title(text(&row, "title")), pick, window, cx);
        }
        self.save(cx);
        self.tidy(window, cx);
        cx.notify();
    }

    fn did(&self, deed: Deed, cx: &mut Context<Self>) {
        cx.emit(TaskEvent::Did { deed, leaves: false });
    }

    // Does something to the task as it is with what was typed, which leaves the page with nothing to show.
    pub(super) fn finish(&mut self, act: impl FnOnce(&Row, &[Row]) -> Deed, cx: &mut Context<Self>) {
        if let Some(row) = self.saved(cx) {
            let deed = act(&row, self.hub.read(cx).rows("items"));
            cx.emit(TaskEvent::Did { deed, leaves: true });
        }
    }

    pub fn remove(&mut self, cx: &mut Context<Self>) {
        self.finish(|r, _| actions::remove(r), cx);
    }

    // The same while the page stays.
    pub(super) fn act(&mut self, act: impl FnOnce(&Row) -> Deed, cx: &mut Context<Self>) {
        if let Some(row) = self.saved(cx) {
            self.did(act(&row), cx);
        }
    }

    pub(super) fn become_other(&mut self, cx: &mut Context<Self>) {
        if let Some(row) = self.saved(cx) {
            cx.emit(TaskEvent::Became(actions::move_profile(&row)));
        }
    }

    pub(super) fn start_step(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.check_open = true;
        self.check.input.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    pub(super) fn write_note(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.notes_open = true;
        self.notes.input.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    // Writes one text of the row, after what was typed, with a line that takes only this back.
    fn rewrite(&mut self, title: bool, change: impl FnOnce(&str) -> String, said: String, cx: &mut Context<Self>) {
        let Some(row) = self.saved(cx) else { return };
        let field = if title { "title" } else { "text" };
        let new = change(text(&row, field));
        let there = self.row(cx).map_or_else(String::new, |r| text(&r, field).to_owned());
        let sent = if title { &mut self.titles } else { &mut self.texts };
        sent.put(&there, new.clone());
        let changes = vec![Change::new("items", &row, json!({ field: new }))];
        self.did(Deed { said, changes }, cx);
    }

    fn length(&mut self, minutes: Option<i64>, cx: &mut Context<Self>) {
        let said = minutes.map_or_else(
            || "Has no length now".to_owned(),
            |m| format!("Takes {}", length_words(m).to_lowercase()),
        );
        self.rewrite(true, |t| with_minutes(t, minutes), said, cx);
    }

    fn repeat(&mut self, c: Cadence, cx: &mut Context<Self>) {
        let Some(row) = self.row(cx) else { return };
        let (due, now) = (at_time(row.get("at")).map(local), local(now_ms()));
        let line = cadence_line(c, due.as_ref(), &now);
        let said = match c {
            Cadence::Never => "Does not repeat now".to_owned(),
            c => format!("Repeats {}", cadence_words(c, due.as_ref(), &now).replacen('E', "e", 1)),
        };
        self.rewrite(false, |t| with_rule(t, line.as_deref()), said, cx);
    }

    // How long it takes, with the length it has marked.
    pub fn lengths(me: &Entity<Self>, cx: &App) -> Vec<Entry> {
        let now = me.read(cx).minutes(cx);
        let entry = |label: String, to: Option<i64>| {
            let me = me.clone();
            Entry::toggle(label, now.is_some() && now == to, move |_, cx| {
                me.update(cx, |t, cx| t.length(to, cx));
            })
        };
        let mut out: Vec<Entry> = LENGTHS.map(|m| entry(length_words(m), Some(m))).into();
        if now.is_some() {
            out.push(entry("No length".into(), None).apart());
        }
        out
    }

    pub fn repeats(me: &Entity<Self>, cx: &App) -> Vec<Entry> {
        let Some(row) = me.read(cx).row(cx) else {
            return Vec::new();
        };
        let now = now_ms();
        let due = at_time(row.get("at")).map(local);
        let set = cadence_of(text(&row, "text"), due.as_ref(), &local(now));
        let entry = |label: String, to: Cadence| {
            let me = me.clone();
            Entry::toggle(label, set == to, move |_, cx| me.update(cx, |t, cx| t.repeat(to, cx)))
        };
        let label = |c| cadence_words(c, due.as_ref(), &local(now));
        let mut out: Vec<Entry> = REPEATS.map(|c| entry(label(c), c)).into();
        if set == Cadence::Never {
            return out;
        }
        let mut never = entry("Does not repeat".into(), Cadence::Never).apart();
        never.on = false;
        out.push(never);
        // Done makes the next copy of an open task; this moves the task itself on.
        if let Some(to) = skip_target(&row, now).filter(|_| due.is_some() && text(&row, "status") == "open") {
            let me = me.clone();
            let label = format!(
                "Skip to {}",
                super::moves::when_words(Some(to), now).replace("To", "to")
            );
            out.push(Entry::toggle(label, false, move |_, cx| {
                me.update(cx, |t, cx| t.act(|r| actions::skip(r, to, now_ms()), cx));
            }));
        }
        out
    }

    pub(super) fn minutes(&self, cx: &App) -> Option<i64> {
        estimate_min(&self.titles.now(text(&self.row(cx)?, "title")))
    }

    pub(super) fn give(&mut self, cx: &mut Context<Self>) {
        let Some(row) = self.saved(cx) else { return };
        let note = note_of(text(&row, "text"));
        let ask = chat_prompt(
            Some(text(&row, "id")),
            &plain_title(text(&row, "title")),
            &note,
            text(&row, "source_url"),
        );
        cx.emit(TaskEvent::Give(AskChat {
            text: ask,
            profile: text(&row, "profile").to_owned(),
            id: None,
        }));
    }

    // Whether the page answers a question of a person.
    pub(super) fn answers_it(&self, row: &Row) -> bool {
        can_reply(row) && crate::hub::rows::asked(row)
    }

    pub(super) fn send(&mut self, cx: &mut Context<Self>) {
        let typed = self.answer.text(cx).trim().to_owned();
        if typed.is_empty() {
            return;
        }
        if let Some(row) = self.saved(cx) {
            self.answer.stash(cx);
            cx.emit(TaskEvent::Send(row, typed));
        }
    }

    pub(super) fn show_moves(&mut self, on: bool, cx: &mut Context<Self>) {
        self.moved = on && self.row(cx).is_some_and(|r| first_due(&r).is_some());
        self.scroll.set_offset(point(px(0.), px(0.)));
        cx.notify();
    }

    // Escape on the page of how it moved goes back to the task.
    pub fn step_back(&mut self, cx: &mut Context<Self>) -> bool {
        let back = self.moved;
        self.moved = false;
        cx.notify();
        back
    }

    // What a chat reads of the open task; none when it is gone.
    pub fn page_text(&self, cx: &App) -> Option<PageText> {
        let row = self.row(cx)?;
        // The row's text holds the note too, until more is typed.
        let typed = self.notes.text(cx);
        let typed = if text(&row, "text").contains(typed.trim()) {
            ""
        } else {
            typed.trim()
        };
        Some(
            PageText::new("Task")
                .fact("Task", self.title.text(cx))
                .line(page_text::ids(&row))
                .fact("Status", text(&row, "status"))
                .fact("Due", page_text::date(at_time(row.get("at"))))
                .fact("People", text(&row, "people"))
                .fact("Tags", text(&row, "tags"))
                .fact("Link", text(&row, "source_url"))
                .fact("Text", text(&row, "text"))
                .fact("Notes, not saved yet", typed)
                .fact("Answer, not sent yet", self.answer.text(cx).trim()),
        )
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "key": self.key,
            "title": self.title.text(cx),
            "notes": self.notes.text(cx),
            "check": self.check.text(cx),
            "answer": self.answer.text(cx),
            "moved": self.moved,
            "sent": self.answers.read(cx).of(&self.key).map(|o| &o.text),
        })
    }
}
