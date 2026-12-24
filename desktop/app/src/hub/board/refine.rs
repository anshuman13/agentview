// What should change in a sketch: the field under it, the notes pinned on it in Larger, and what the task's chat does
// with them (`server/src/board/draw.ts`). The chat draws the next version, and what is asked meanwhile is for the one
// after it. The server keeps what a failed version was asked, and here it is put back where it was typed.
use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::body::with_line;
use super::sketch::sketch_line;
use super::task::{Got, Key, LOOK_AGAIN, Sketch, TaskEvent, TaskPage};
use crate::design::notes::{Acts, Notes};
use crate::design::pins::{Pin, Spot};
use crate::design::step::rules::{near, written};
use crate::held::Field;
use crate::protocol::{CardSketch, DesignNote, DrawState, SketchAct, SketchDrawing, VersionNotes};
use crate::shell::wake;
use crate::theme::kit::Tip as _;
use crate::theme::tokens::Colors;
use crate::theme::{kit, tokens};

// The state of the design that a task shows.
const STATE: &str = "filled";
// How often the server is asked for a task or link that Mordin gets in a moment.
const TRIES: usize = 20;
const LINES: usize = 6;

// The notes on the sketches of a task that were not sent yet.
pub type Pinned = HashMap<Key, Vec<VersionNotes>>;

// What is typed under one sketch.
struct Change {
    field: Field<TextareaState>,
    // The failed version whose words and notes were put back.
    failed: Option<SketchDrawing>,
    // An answer is on its way, and why the last one was a no.
    busy: bool,
    refused: Option<String>,
    _sub: Subscription,
}

// The note that is being written.
struct Draft {
    key: Key,
    version: u32,
    // Its place among the pinned ones, none for a new one.
    at: Option<usize>,
    note: DesignNote,
}

// Draw one: the line of text for a sketch that is not there yet.
struct First {
    field: Entity<InputState>,
    busy: bool,
    refused: Option<String>,
    _sub: Subscription,
}

pub struct Refine {
    changes: HashMap<Key, Change>,
    pinned: Pinned,
    draft: Option<Draft>,
    note: Entity<InputState>,
    // The pins that Larger shows.
    pub(super) pins: Vec<Pin>,
    first: Option<First>,
    // The page was closed while the server had something to answer.
    pub(super) left: bool,
    _sub: Subscription,
}

impl Refine {
    pub fn new(window: &mut Window, cx: &mut Context<TaskPage>) -> Self {
        let note = cx.new(|cx| InputState::new(window, cx).placeholder("What should change here?"));
        let sub = cx.subscribe_in(&note, window, |p: &mut TaskPage, _, ev: &InputEvent, window, cx| {
            if matches!(ev, InputEvent::PressEnter { .. }) {
                p.keep_note(window, cx);
            }
        });
        Self {
            changes: HashMap::new(),
            pinned: HashMap::new(),
            draft: None,
            note,
            pins: Vec::new(),
            first: None,
            left: false,
            _sub: sub,
        }
    }
}

// What the field holds once the words of a failed version are back in it. Cases in shared/fixtures/sketch-kept.json.
pub fn kept_text(failed: &str, typed: &str) -> String {
    if typed.trim().is_empty() {
        failed.to_owned()
    } else if typed.starts_with(failed) {
        typed.to_owned()
    } else {
        format!("{failed}\n{typed}")
    }
}

fn notes_of(pinned: &Pinned, key: &Key, version: u32) -> Vec<DesignNote> {
    let on = pinned.get(key).into_iter().flatten().find(|n| n.version == version);
    on.map(|n| n.notes.clone()).unwrap_or_default()
}

fn set_notes(pinned: &mut Pinned, key: &Key, version: u32, notes: Vec<DesignNote>) {
    let all = pinned.entry(key.clone()).or_default();
    all.retain(|n| n.version != version);
    if !notes.is_empty() {
        all.push(VersionNotes { version, notes });
    }
}

fn round_send(id: impl Into<ElementId>, on: bool, c: &Colors) -> Stateful<Div> {
    let hover = c.border_strong;
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(28.))
        .rounded_full()
        .bg(c.border)
        .child(kit::icon("arrow-up", px(14.), c.fg))
        .tip("Send (Enter)")
        .when(on, |d| d.cursor_pointer().hover(move |d| d.bg(hover)))
        .when(!on, |d| d.opacity(0.5))
}

impl TaskPage {
    pub(super) fn drawing(&self, key: &Key) -> Option<&SketchDrawing> {
        match &self.sketches.get(key)?.got {
            Got::Here(s) => s.drawing.as_ref(),
            _ => None,
        }
    }

    // The number of the version that a chat draws now.
    pub(super) fn drawn_now(&self, key: &Key) -> Option<u32> {
        self.drawing(key)
            .filter(|d| d.state == DrawState::Drawing)
            .map(|d| d.version)
    }

    fn version_on(&self, key: &Key) -> Option<u32> {
        self.sketches.get(key)?.shown().map(|(_, v)| v.version)
    }

    fn notes_on(&self, key: &Key) -> Vec<DesignNote> {
        let version = self.version_on(key);
        version.map_or_else(Vec::new, |v| notes_of(&self.refine.pinned, key, v))
    }

    // The Board keeps the notes while another task is open.
    pub fn set_pinned(&mut self, pinned: Pinned) {
        self.refine.pinned = pinned;
    }

    pub fn take_pinned(&mut self) -> Pinned {
        std::mem::take(&mut self.refine.pinned)
    }

    // A new task has no chat yet that could change a sketch, so it has no fields.
    pub(super) fn add_fields(&mut self, keys: &[Key], window: &mut Window, cx: &mut Context<Self>) {
        if self.is_new() {
            return;
        }
        for key in keys {
            if self.refine.changes.contains_key(key) {
                continue;
            }
            let input = cx.new(|cx| {
                TextareaState::new(window, cx)
                    .submit_on_enter(true)
                    .auto_grow(1, LINES)
                    .placeholder("What should change in this sketch?")
            });
            let of = key.clone();
            let sub = cx.subscribe_in(&input, window, move |p, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { shift: false, .. } => p.send_change(&of, window, cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            });
            let mut field = Field::new(input);
            field.fill(format!("card:{}:sketch:{}/{}", self.id(), key.0, key.1), "", window, cx);
            let change = Change {
                field,
                failed: None,
                busy: false,
                refused: None,
                _sub: sub,
            };
            self.refine.changes.insert(key.clone(), change);
        }
    }

    // Keeps what was typed and not sent for when the task opens again.
    pub(super) fn stash_changes(&self, cx: &mut Context<Self>) {
        for change in self.refine.changes.values() {
            change.field.stash(cx);
        }
    }

    // Puts what a failed version was asked back in the field and on the sketch, and takes it out once that is over.
    pub(super) fn follow_failures(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let keys: Vec<Key> = self.refine.changes.keys().cloned().collect();
        for key in keys {
            let failed = self.drawing(&key).filter(|d| d.state == DrawState::Failed).cloned();
            let (version, own) = (self.version_on(&key), self.notes_on(&key));
            let Some(change) = self.refine.changes.get_mut(&key).filter(|c| c.failed != failed) else {
                continue;
            };
            let was = std::mem::replace(&mut change.failed, failed.clone());
            let typed = change.field.text(cx);
            let (mut now, mut notes) = (typed.clone(), own);
            if let Some(was) = was {
                if typed.trim() == was.text {
                    now.clear();
                }
                notes.retain(|n| !was.notes.contains(n));
            }
            if let Some(failed) = failed {
                now = kept_text(&failed.text, &now);
                let others = notes.into_iter().filter(|n| !failed.notes.contains(n));
                notes = failed.notes.iter().cloned().chain(others).collect();
            }
            if now.is_empty() {
                change.field.clear(window, cx);
            } else if now != typed {
                change.field.input.update(cx, |i, cx| i.set_value(now, window, cx));
            }
            if let Some(version) = version {
                set_notes(&mut self.refine.pinned, &key, version, notes);
            }
            cx.notify();
        }
    }

    // Asks the server, and waits first while Mordin may not have the task or the link of its sketch yet.
    fn ask_server(
        &self,
        sketch: Option<Key>,
        act: SketchAct,
        window: &mut Window,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, Result<CardSketch, String>, &mut Window, &mut Context<Self>) + 'static,
    ) {
        let (api, card) = (self.hub.read(cx).api(), self.id().to_owned());
        let project = self.seen.project.clone().unwrap_or_default();
        let tries = if self.settling() { TRIES } else { 0 };
        // The answer counts also when the task was closed meanwhile.
        let page = cx.entity();
        cx.spawn_in(window, async move |this, cx| {
            for _ in 0..tries {
                let (api, card, project, sketch) = (api.clone(), card.clone(), project.clone(), sketch.clone());
                let known = cx.background_spawn(async move {
                    match sketch {
                        Some((slug, screen)) => matches!(api.card_sketch(&card, &slug, &screen), Ok(Some(_))),
                        None => api.card_designs(&card, &project).is_ok(),
                    }
                });
                if known.await {
                    break;
                }
                wake::tick(LOOK_AGAIN, cx).await;
            }
            let got = cx.background_spawn(async move { api.sketch_act(&card, &act) }).await;
            let _ = this.update_in(cx, |p, window, cx| done(p, got, window, cx));
            drop(page);
        })
        .detach();
    }

    // Sends the field and the notes on the version on show. As they came back from a failed version, or without any, it
    // tries that one again.
    fn send_change(&mut self, key: &Key, window: &mut Window, cx: &mut Context<Self>) {
        if self.refine.draft.is_some() {
            self.keep_note(window, cx);
        }
        let (version, notes) = (self.version_on(key), self.notes_on(key));
        let there = matches!(self.sketches.get(key).map(|s| &s.got), Some(Got::Here(_)));
        let Some(change) = self.refine.changes.get_mut(key).filter(|c| there && !c.busy) else {
            return;
        };
        let typed = change.field.text(cx).trim().to_owned();
        let none = typed.is_empty() && notes.is_empty();
        let failed = change.failed.as_ref();
        let again = failed.is_some_and(|f| none || (f.text == typed && f.notes == notes));
        if none && !again {
            return;
        }
        change.busy = true;
        change.refused = None;
        let act = SketchAct::Change {
            slug: key.0.clone(),
            screen: key.1.clone(),
            text: if again { String::new() } else { typed.clone() },
            version,
            notes: if again { Vec::new() } else { notes.clone() },
        };
        let of = key.clone();
        self.ask_server(Some(key.clone()), act, window, cx, move |p, got, window, cx| {
            let took = p.took_answer(&of, got, cx);
            let Some(change) = p.refine.changes.get_mut(&of).filter(|_| took) else {
                return;
            };
            change.failed = None;
            // What was typed since stays.
            if change.field.text(cx).trim() == typed {
                change.field.clear(window, cx);
            }
            if let Some(version) = version {
                let mut left = notes_of(&p.refine.pinned, &of, version);
                left.retain(|n| !notes.contains(n));
                set_notes(&mut p.refine.pinned, &of, version, left);
            }
        });
        cx.notify();
    }

    pub(super) fn make_newest(&mut self, key: &Key, version: u32, window: &mut Window, cx: &mut Context<Self>) {
        let Some(change) = self.refine.changes.get_mut(key).filter(|c| !c.busy) else {
            return;
        };
        change.busy = true;
        change.refused = None;
        let act = SketchAct::Newest {
            slug: key.0.clone(),
            screen: key.1.clone(),
            version,
        };
        let of = key.clone();
        self.ask_server(Some(key.clone()), act, window, cx, move |p, got, _, cx| {
            p.took_answer(&of, got, cx);
        });
        cx.notify();
    }

    // The sketch as the server answered it, or why it did not. True when it was taken.
    fn took_answer(&mut self, key: &Key, got: Result<CardSketch, String>, cx: &mut Context<Self>) -> bool {
        cx.notify();
        let (sketch, why) = match got {
            Ok(s) => (Some(s), None),
            Err(why) => (None, Some(why)),
        };
        if let Some(change) = self.refine.changes.get_mut(key) {
            change.busy = false;
            change.refused = why;
        }
        let took = sketch.is_some();
        if let (Some(s), Some(held)) = (sketch, self.sketches.get_mut(key)) {
            held.take(s);
        }
        took
    }

    // The pins of the notes on the version in Larger, with the one being written.
    pub(super) fn pins_now(&self) -> Vec<Pin> {
        let Some(key) = self.larger.as_ref().filter(|_| !self.is_new()) else {
            return Vec::new();
        };
        let own = self.notes_on(key);
        let new = self.draft_on(key).filter(|d| d.at.is_none()).map(|d| &d.note);
        let all = own.iter().chain(new).enumerate();
        all.map(|(i, n)| Pin {
            n: i + 1,
            x: n.x,
            y: n.y,
        })
        .collect()
    }

    // The note being written, when it is on the version on show.
    fn draft_on(&self, key: &Key) -> Option<&Draft> {
        let version = self.version_on(key);
        let draft = self.refine.draft.as_ref();
        draft.filter(|d| d.key == *key && Some(d.version) == version)
    }

    // A click on the sketch in Larger: a new note there, or the one whose pin it hits.
    pub(super) fn pin(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) {
        let Some(key) = self.larger.clone().filter(|_| !self.is_new()) else {
            return;
        };
        let own = self.notes_on(&key);
        if let Some(i) = near(&own, STATE, spot.x, spot.y) {
            return self.edit_note(&key, i, window, cx);
        }
        let note = DesignNote {
            state: STATE.into(),
            x: spot.x,
            y: spot.y,
            under: spot.under.clone(),
            text: String::new(),
        };
        self.write_note(key, None, note, window, cx);
    }

    fn edit_note(&mut self, key: &Key, at: usize, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(note) = self.notes_on(key).get(at).cloned() {
            self.write_note(key.clone(), Some(at), note, window, cx);
        }
    }

    fn write_note(
        &mut self,
        key: Key,
        at: Option<usize>,
        note: DesignNote,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(version) = self.version_on(&key) else { return };
        let text = note.text.clone();
        self.refine.note.update(cx, |i, cx| i.set_value(text, window, cx));
        self.refine.note.read(cx).focus_handle(cx).focus(window, cx);
        self.refine.draft = Some(Draft { key, version, at, note });
        cx.notify();
    }

    fn keep_note(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(d) = self.refine.draft.take() else { return };
        let text = self.refine.note.read(cx).value().trim().to_owned();
        let own = notes_of(&self.refine.pinned, &d.key, d.version);
        let notes = written(&own, d.at, DesignNote { text, ..d.note });
        set_notes(&mut self.refine.pinned, &d.key, d.version, notes);
        self.focus_page(window, cx);
        cx.notify();
    }

    fn remove_note(&mut self, key: &Key, at: usize, cx: &mut Context<Self>) {
        let mut notes = self.notes_on(key);
        if let Some(version) = self.version_on(key).filter(|_| at < notes.len()) {
            notes.remove(at);
            // The places of the others change.
            self.refine.draft = None;
            set_notes(&mut self.refine.pinned, key, version, notes);
            cx.notify();
        }
    }

    // Gives up the note or the line of Draw one that is being written. False when there is none.
    pub(super) fn drop_writing(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let first = self.refine.first.take_if(|f| !f.busy).is_some();
        let any = self.refine.draft.take().is_some() || first;
        if any {
            self.focus_page(window, cx);
            cx.notify();
        }
        any
    }

    // Under a sketch: what happened to its next version, the notes on it and the field.
    pub(super) fn change_el(&self, i: usize, key: &Key, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let change = self.refine.changes.get(key)?;
        let version = self.version_on(key);
        let drawing = self.drawing(key);
        if version.is_none() && drawing.is_none() {
            return None;
        }
        let failed = drawing.filter(|d| d.state == DrawState::Failed).map(|d| {
            let line = match &d.why {
                Some(why) => format!("Version {} was not drawn: {why}", d.version),
                None => format!("Version {} was not drawn", d.version),
            };
            let of = key.clone();
            let retry = kit::button(("sketch-retry", i), "Retry", c)
                .debug_selector(|| "sketch-retry".into())
                .when(change.busy, |b| b.opacity(0.5))
                .on_click(cx.listener(move |p, _, window, cx| p.send_change(&of, window, cx)));
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(div().flex_1().min_w_0().text_color(c.err).child(line))
                .child(retry)
        });
        let refused = change
            .refused
            .clone()
            .map(|why| div().text_color(c.err).child(format!("Not sent: {why}")));
        let next = drawing.and_then(|d| d.waiting.as_deref()).map(|text| {
            let text = if text.is_empty() { "your notes" } else { text };
            div()
                .truncate()
                .text_color(c.fg_muted)
                .child(format!("Next: {}", text.replace('\n', " ")))
        });
        let own = self.notes_on(key);
        let writes = self.draft_on(key).map(|d| d.at);
        let any = !own.is_empty() || writes.is_some();
        let lines = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .px(px(14.))
            .pt(tokens::SPACE_8)
            .children(failed)
            .children(refused)
            .children(next)
            .children(self.notes_el(i, key, &own, writes, c, cx));
        let has_lines = any || drawing.is_some_and(|d| d.state == DrawState::Failed || d.waiting.is_some());
        let has_lines = has_lines || change.refused.is_some();
        let on = !change.busy && (any || !change.field.text(cx).trim().is_empty());
        let of = key.clone();
        let send = round_send(("sketch-send", i), on, c)
            .debug_selector(|| "sketch-send".into())
            .when(on, |d| {
                d.on_click(cx.listener(move |p, _, window, cx| p.send_change(&of, window, cx)))
            });
        let field = Textarea::new(&change.field.input)
            .appearance(false)
            .text_size(tokens::TEXT_SMALL);
        Some(
            div()
                .flex()
                .flex_col()
                .flex_none()
                .border_t_1()
                .border_color(c.border)
                .bg(c.surf_bg)
                .text_size(tokens::TEXT_SMALL)
                .children(has_lines.then_some(lines))
                .child(
                    div()
                        .debug_selector(|| "sketch-change".into())
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_8)
                        .min_h(px(44.))
                        // The field has some room of its own.
                        .pl(tokens::SPACE_4)
                        .pr(tokens::SPACE_8)
                        .child(div().flex_1().min_w_0().child(field))
                        .child(send),
                ),
        )
    }

    fn notes_el(
        &self,
        i: usize,
        key: &Key,
        own: &[DesignNote],
        writes: Option<Option<usize>>,
        c: &Colors,
        cx: &mut Context<Self>,
    ) -> Option<Stateful<Div>> {
        let notes = Notes {
            all: own,
            state: STATE,
            writes,
            field: &self.refine.note,
        };
        let (edits, removes) = (key.clone(), key.clone());
        let acts = Acts {
            edit: Rc::new(cx.listener(move |p, at: &usize, window, cx| p.edit_note(&edits, *at, window, cx))),
            remove: Rc::new(cx.listener(move |p, at: &usize, _, cx| p.remove_note(&removes, *at, cx))),
            keep: Rc::new(cx.listener(|p, _: &ClickEvent, window, cx| p.keep_note(window, cx))),
            cancel: Rc::new(cx.listener(|p, _: &ClickEvent, window, cx| {
                p.drop_writing(window, cx);
            })),
        };
        notes.el(("sketch-notes", i), &acts, c)
    }
}

// Draw one.
impl TaskPage {
    pub(super) fn open_first(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.refine.first.is_none() {
            let field = cx.new(|cx| InputState::new(window, cx).placeholder("What should the sketch show?"));
            let sub = cx.subscribe_in(&field, window, |p, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => p.send_first(window, cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            });
            self.refine.first = Some(First {
                field,
                busy: false,
                refused: None,
                _sub: sub,
            });
        }
        if let Some(first) = &self.refine.first {
            first.field.read(cx).focus_handle(cx).focus(window, cx);
        }
        cx.notify();
    }

    // For the line typed in a new task, once that is made.
    pub fn draw(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.open_first(window, cx);
        if let Some(first) = &self.refine.first {
            first.field.update(cx, |i, cx| i.set_value(text, window, cx));
        }
        self.send_first(window, cx);
    }

    fn send_first(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (new, titled) = (self.is_new(), self.draft(cx).is_some());
        let Some(first) = self.refine.first.as_mut().filter(|f| !f.busy) else {
            return;
        };
        let text = first.field.read(cx).value().trim().to_owned();
        if text.is_empty() {
            return;
        }
        cx.notify();
        if new {
            first.refused = (!titled).then(|| "Give the task a title first".to_owned());
            if titled {
                cx.emit(TaskEvent::Draw(text));
            }
            return;
        }
        first.busy = true;
        first.refused = None;
        // The chat draws from the title and the description.
        self.save(cx);
        self.ask_server(None, SketchAct::Draw { text }, window, cx, Self::took_first);
    }

    // The sketch is being drawn: its line goes in the description.
    fn took_first(&mut self, got: Result<CardSketch, String>, window: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        let sketch = match got {
            Ok(sketch) => sketch,
            Err(why) => {
                if let Some(first) = &mut self.refine.first {
                    first.busy = false;
                    first.refused = Some(format!("Not drawn: {why}"));
                }
                return;
            }
        };
        self.refine.first = None;
        let line = sketch_line(&sketch.name, &sketch.slug, &sketch.screen);
        if self.refine.left {
            return self.link_closed(&line, cx);
        }
        let key = (sketch.slug.clone(), sketch.screen.clone());
        self.sketches.insert(key.clone(), Sketch::here(sketch));
        self.body.input.update(cx, |b, cx| b.insert(&line, window, cx));
        self.save(cx);
        self.read_later(key, cx);
    }

    // The task was closed meanwhile and may be open in another page, so the line goes under the text Mordin has now.
    fn link_closed(&self, line: &str, cx: &mut Context<Self>) {
        let row = self
            .hub
            .read(cx)
            .rows("items")
            .iter()
            .find(|r| text(r, "id") == self.id());
        let Some(row) = row.cloned() else { return };
        let was = text(&row, "text");
        let mut patch = Row::new();
        patch.insert("text".into(), json!(with_line(was, was.len(), line)));
        self.hub.update(cx, |h, cx| h.update(row, patch, cx));
    }

    pub(super) fn first_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let first = self.refine.first.as_ref()?;
        let on = !first.busy && !first.field.read(cx).value().trim().is_empty();
        let send = round_send("sketch-first-send", on, c)
            .debug_selector(|| "sketch-first-send".into())
            .when(on, |d| {
                d.on_click(cx.listener(|p, _, window, cx| p.send_first(window, cx)))
            });
        let input = Input::new(&first.field).appearance(false);
        let field = kit::field(c)
            .debug_selector(|| "sketch-first".into())
            .pr(tokens::SPACE_4)
            .gap(tokens::SPACE_4)
            .child(div().flex_1().min_w_0().child(input))
            .child(send);
        let busy = first.busy.then(|| kit::note_line("Starting the drawing…", c).px_0());
        let refused = first.refused.clone().map(|why| kit::error_line(why, c).px_0());
        Some(div().mt(tokens::SPACE_8).child(field).children(busy).children(refused))
    }

    // What the test bridge reads of one sketch, and of Draw one.
    pub(super) fn change_state(&self, key: &Key, cx: &App) -> Value {
        let change = self.refine.changes.get(key);
        let notes = self.notes_on(key);
        json!({
            "drawing": self.drawing(key).map(|d| json!([format!("{:?}", d.state), d.version])),
            "typed": change.map(|ch| ch.field.text(cx)),
            "refused": change.and_then(|ch| ch.refused.as_ref()),
            "notes": notes.iter().map(|n| &n.text).collect::<Vec<_>>(),
            "writes": self.draft_on(key).map(|_| self.refine.note.read(cx).value().to_string()),
        })
    }

    pub(super) fn first_state(&self, cx: &App) -> Value {
        let first = self.refine.first.as_ref();
        first.map_or(
            Value::Null,
            |f| json!({ "text": f.field.read(cx).value().to_string(), "busy": f.busy, "refused": f.refused }),
        )
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    fn note(text: &str) -> DesignNote {
        DesignNote {
            state: STATE.into(),
            text: text.into(),
            ..Default::default()
        }
    }

    #[test]
    fn a_note_belongs_to_the_version_it_is_pinned_on() {
        let key = ("refunds".to_owned(), "order".to_owned());
        let mut pinned = Pinned::new();
        set_notes(&mut pinned, &key, 1, vec![note("Wider")]);
        set_notes(&mut pinned, &key, 2, vec![note("Blue")]);
        assert_eq!(notes_of(&pinned, &key, 1), [note("Wider")]);
        set_notes(&mut pinned, &key, 1, Vec::new());
        assert!(notes_of(&pinned, &key, 1).is_empty());
        assert_eq!(notes_of(&pinned, &key, 2), [note("Blue")]);
    }
}
