// The task editor sheet beside the list: the check and the title, Accept and Dismiss for a review task, the note, Due,
// Estimate and Repeat, which open their choices on a click, and the steps. Repeat is in the menu until it is set, with
// Delete. It opens with no field focused: d, s and Delete act on the task, Enter goes to the title, Tab to the next field
// and Escape out of one, then out of the sheet. Title and note save when a field loses focus, when the sheet closes and when the app quits; the row's own title
// and text also hold the estimate, the repeat rule and the steps (`parts.rs`).
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{
    Escape, IndentInline, Input, InputEvent, InputState, OutdentInline, Textarea, TextareaState,
};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Map, Value, json};

use super::actions::{self, Deed, due_patch, due_today};
use super::parts::{Sent, has_parts, join_note, join_title, note_of, plain_title, with_minutes};
use super::repeat::{Cadence, REPEATS, cadence_line, cadence_of, move_rule, skip_target, with_rule};
use super::rules::{add_check, check_items, late_days, next_nine, toggle_check};
use super::when::due_when;
use super::{EditTitle, NextField, PrevField, SHEET, pickable};
use crate::format::capital;
use crate::held::Field;
use crate::hub::Hub;
use crate::hub::plan::{estimate_min, minutes_text};
use crate::hub::rows::key;
use crate::hub::undo::obj;
use crate::page_text::{self, PageText};
use crate::theme::kit::Tip;
use crate::theme::{Theme, icons, kit, tokens};
use crate::time::{at_hour, at_time, local, now_ms};

// Carries what was done to the task when that takes it out of the list.
pub struct CloseSheet(pub Option<Deed>);

// A row whose choices show under it after a click.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Part {
    Due,
    Estimate,
    Repeat,
}

// The lengths the Estimate row offers, in minutes.
const ESTIMATES: [i64; 6] = [15, 30, 60, 120, 240, 480];

pub struct Sheet {
    hub: Entity<Hub>,
    // Has the keys while no field does.
    pub focus: FocusHandle,
    pub key: String,
    title: Field<TextareaState>,
    notes: Field<TextareaState>,
    check: Field<InputState>,
    // The row's title and text as this sheet wrote them, until the row has them.
    titles: Sent,
    texts: Sent,
    // The note that went into the last of those texts.
    joined: Option<String>,
    open: Option<Part>,
    // Whether the note and the step field show although there is nothing in them.
    notes_open: bool,
    check_open: bool,
    _subs: Vec<Subscription>,
}

impl EventEmitter<CloseSheet> for Sheet {}

// Shows a field's text as the row will have it, once it is saved: without an estimate or steps that were typed. `parts`
// says it holds those, and then it also changes under the caret.
fn tidy(
    field: &mut Field<TextareaState>,
    row: &str,
    now: &str,
    parts: bool,
    window: &mut Window,
    cx: &mut Context<Sheet>,
) {
    let typing = field.input.focus_handle(cx).is_focused(window) && !parts;
    if typing || field.text(cx) == now || field.clash(row, cx) {
        return;
    }
    if row == now {
        field.settle(row, false, window, cx);
    } else {
        field.put(now, row, window, cx);
    }
}

fn next_week(now: i64) -> i64 {
    let wd = i64::from(local(now).weekday().to_sunday_zero_offset());
    let days = match (8 - wd) % 7 {
        0 => 7,
        d => d,
    };
    at_hour(now, days, 9)
}

impl Sheet {
    pub fn new(hub: Entity<Hub>, row: &Row, window: &mut Window, cx: &mut Context<Self>) -> Self {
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
                .placeholder("Description")
        });
        let check = cx.new(|cx| InputState::new(window, cx).placeholder("Step"));
        let subs = vec![
            cx.subscribe_in(&title, window, |s, _, ev: &InputEvent, window, cx| {
                if matches!(ev, InputEvent::Blur | InputEvent::PressEnter { .. }) {
                    s.save(cx);
                    s.tidy(window, cx);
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
            cx.observe_in(&hub, window, |s, _, window, cx| {
                if let Some(row) = s.row(cx) {
                    let (title, notes) = (text(&row, "title"), text(&row, "text"));
                    s.titles.settle(title);
                    s.texts.settle(notes);
                    if !s.texts.waiting() {
                        s.joined = None;
                    }
                    let (title, notes) = (plain_title(title), note_of(notes));
                    s.title.follow(&title, window, cx);
                    s.notes.follow(&notes, window, cx);
                    if !s.title.typed(&title, cx) && !s.notes.typed(&notes, cx) {
                        s.tidy(window, cx);
                    }
                }
                cx.notify();
            }),
        ];
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        let (mut title, mut notes, mut check) = (Field::new(title), Field::new(notes), Field::new(check));
        title.fill(format!("task:{k}:title"), &plain_title(text(row, "title")), window, cx);
        notes.fill(format!("task:{k}:note"), &note_of(text(row, "text")), window, cx);
        check.fill(format!("task:{k}:check"), "", window, cx);
        Self {
            hub,
            focus,
            key: k,
            title,
            notes,
            check,
            titles: Sent::default(),
            texts: Sent::default(),
            joined: None,
            open: None,
            notes_open: false,
            check_open: false,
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

    // Escape gives up a step that is being typed; the title and note are saved.
    pub fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.check.escape(window, cx);
        self.save(cx);
    }

    // Out of a field, and the keys act on the task again.
    fn leave_field(&mut self, _: &Escape, window: &mut Window, cx: &mut Context<Self>) {
        self.escape(window, cx);
        self.focus.focus(window, cx);
        cx.notify();
    }

    // Enter puts the caret at the end of the title; on a button it presses that.
    fn edit_title(&mut self, _: &EditTitle, window: &mut Window, cx: &mut Context<Self>) {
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
    fn next_field(&mut self, forward: bool, window: &mut Window, cx: &mut Context<Self>) {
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

    // Writes the title and notes that were typed in here, and keeps a step that was not added yet.
    pub fn save(&mut self, cx: &mut Context<Self>) {
        self.saved(cx);
    }

    // The row as it is once the save is written.
    pub fn saved(&mut self, cx: &mut Context<Self>) -> Option<Row> {
        self.check.stash(cx);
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
    fn edit_text(&mut self, change: impl FnOnce(&str) -> String, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(row) = self.row(cx) {
            let old = text(&row, "text");
            let new = change(&self.texts.now(old));
            self.texts.put(old, new);
        }
        self.save(cx);
        self.tidy(window, cx);
        cx.notify();
    }

    fn estimate(&mut self, minutes: Option<i64>, window: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        // A title that is being typed first, as it may hold another estimate.
        self.save(cx);
        self.tidy(window, cx);
        if let Some(row) = self.row(cx) {
            let old = text(&row, "title");
            let new = with_minutes(&self.titles.now(old), minutes);
            self.titles.put(old, new);
        }
        self.save(cx);
        cx.notify();
    }

    fn settle(&mut self, notes: bool, mine: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(row) = self.row(cx) else {
            return;
        };
        if notes {
            self.notes.settle(&note_of(text(&row, "text")), mine, window, cx);
        } else {
            self.title.settle(&plain_title(text(&row, "title")), mine, window, cx);
        }
        self.save(cx);
        self.tidy(window, cx);
        cx.notify();
    }

    pub fn close(&mut self, cx: &mut Context<Self>) {
        self.save(cx);
        cx.emit(CloseSheet(None));
    }

    fn set(&mut self, patch: Map<String, Value>, cx: &mut Context<Self>) {
        self.save(cx);
        self.patch(patch, cx);
    }

    // Leaves the sheet with an action for the page to run.
    fn finish(&mut self, act: impl FnOnce(&Row, &[Row]) -> Deed, cx: &mut Context<Self>) {
        if let Some(row) = self.saved(cx) {
            let deed = act(&row, self.hub.read(cx).rows("items"));
            cx.emit(CloseSheet(Some(deed)));
        }
    }

    pub fn snooze(&mut self, cx: &mut Context<Self>) {
        if self.row(cx).is_some_and(|r| pickable(&r)) {
            self.finish(|r, _| actions::snooze(r, now_ms()), cx);
        }
    }

    pub fn remove(&mut self, cx: &mut Context<Self>) {
        self.finish(|r, _| actions::remove(r), cx);
    }

    fn reopen(&mut self, cx: &mut Context<Self>) {
        if let Some(row) = self.row(cx) {
            self.set(actions::reopen(&row).changes.remove(0).patch, cx);
        }
    }

    // A repeating task's rule moves with its due time.
    fn due(&mut self, at: Option<i64>, window: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        let from = self.row(cx).and_then(|r| at_time(r.get("at"))).map(local);
        let moved = |t: &str| at.and_then(|at| move_rule(t, from.as_ref(), &local(at)));
        self.edit_text(|t| moved(t).unwrap_or_else(|| t.to_string()), window, cx);
        self.patch(due_patch(at, now_ms()), cx);
    }

    fn repeat(&mut self, c: Cadence, window: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        let Some(row) = self.row(cx) else { return };
        let due = at_time(row.get("at")).map(local);
        let line = cadence_line(c, due.as_ref(), &local(now_ms()));
        self.edit_text(|t| with_rule(t, line.as_deref()), window, cx);
    }

    // What the part is now, at the end of its line; a click shows its choices.
    fn part_el(
        &self,
        part: Part,
        label: &'static str,
        value: String,
        tone: Hsla,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let c = Theme::of(cx).c;
        let open = self.open == Some(part);
        div()
            .id(label)
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(px(32.))
            .mx(-tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .child(div().flex_1().text_color(c.fg_muted).child(label))
            .child(div().min_w_0().truncate().text_color(tone).child(value))
            .child(kit::icon(
                if open { "chevron-down" } else { "chevron-right" },
                px(12.),
                c.fg_muted,
            ))
            .on_click(cx.listener(move |s, _, _, cx| {
                s.open = Some(part).filter(|p| s.open != Some(*p));
                cx.notify();
            }))
            .into_any_element()
    }

    fn menu_el(&self, repeats: bool, cx: &mut Context<Self>) -> AnyElement {
        let me = cx.entity().downgrade();
        let icon = |name: &str| Icon::empty().path(icons::path(name));
        Button::new("sheet-more")
            .icon(icon("ellipsis"))
            .ghost()
            .small()
            .tooltip("More")
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                let m = if repeats {
                    m
                } else {
                    let me = me.clone();
                    m.item(
                        PopupMenuItem::new("Repeat")
                            .icon(icon("sync"))
                            .on_click(move |_, _, cx| {
                                let _ = me.update(cx, |s, cx| {
                                    s.open = Some(Part::Repeat);
                                    cx.notify();
                                });
                            }),
                    )
                    .separator()
                };
                let me = me.clone();
                m.item(
                    PopupMenuItem::new("Delete")
                        .icon(icon("trash"))
                        .danger()
                        .on_click(move |_, _, cx| {
                            let _ = me.update(cx, |s, cx| s.remove(cx));
                        }),
                )
            })
            .into_any_element()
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
                .fact("Notes, not saved yet", typed),
        )
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({ "key": self.key, "title": self.title.text(cx), "notes": self.notes.text(cx), "check": self.check.text(cx) })
    }
}

impl Render for Sheet {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let Some(row) = self.row(cx) else {
            return div().id("task-sheet");
        };
        let now = now_ms();
        let status = text(&row, "status").to_string();
        let profile = text(&row, "profile").to_string();
        let at = at_time(row.get("at"));
        let full_title = self.titles.now(text(&row, "title"));
        // The row's text with the rule and the steps; the field has the note.
        let notes = self.texts.now(text(&row, "text"));
        let checks = check_items(&notes);
        let cadence = cadence_of(&notes, at.map(local).as_ref(), &local(now));
        let done = matches!(status.as_str(), "done" | "dismissed");

        let state = match status.as_str() {
            "suggested" => "To review",
            "dismissed" => "Dismissed",
            "note" => "Note",
            _ => "",
        };
        let bar = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_4)
            .child(
                div()
                    .flex_1()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(state),
            )
            .child(self.menu_el(cadence != Cadence::Never, cx))
            .child(
                kit::icon_button("sheet-close", "close", &c)
                    .tip("Close")
                    .on_click(cx.listener(|s, _, _, cx| s.close(cx))),
            );

        let check = (status != "note").then(|| {
            div()
                .id("sheet-done")
                .flex_none()
                .mt(px(9.))
                .cursor_pointer()
                .child(kit::check(done, &c))
                .tip(if done { "Reopen" } else { "Done" })
                .on_click(cx.listener(move |s, _, _, cx| {
                    if done {
                        s.reopen(cx);
                    } else {
                        s.finish(|r, all| actions::done(r, all, now_ms()), cx);
                    }
                }))
        });
        let title = div()
            .flex()
            .flex_none()
            .items_start()
            // The field's own 10px stand between the check and the text; without a check they go.
            .when(check.is_none(), |d| d.ml(px(-10.)))
            .children(check)
            .child(
                div().flex_1().min_w_0().child(
                    Textarea::new(&self.title.input)
                        .appearance(false)
                        .text_size(tokens::TEXT_HEADLINE)
                        .line_height(px(20.))
                        .font_weight(FontWeight::MEDIUM),
                ),
            );
        let title_line = self.title.line(
            "sheet-title-line",
            &plain_title(text(&row, "title")),
            cx.listener(|s, mine, window, cx| s.settle(false, *mine, window, cx)),
            &c,
            cx,
        );
        let review = (status == "suggested").then(|| {
            div()
                .flex()
                .flex_none()
                .gap(tokens::SPACE_8)
                .child(
                    kit::button("sheet-accept", "Accept", &c)
                        .on_click(cx.listener(|s, _, _, cx| s.set(obj(json!({ "status": "open" })), cx))),
                )
                .child(
                    kit::button("sheet-dismiss", "Dismiss", &c)
                        .on_click(cx.listener(|s, _, _, cx| s.finish(|r, _| actions::dismiss(r), cx))),
                )
        });

        let notes_line = self.notes.line(
            "sheet-notes-line",
            &note_of(text(&row, "text")),
            cx.listener(|s, mine, window, cx| s.settle(true, *mine, window, cx)),
            &c,
            cx,
        );
        let notes_shown = self.notes_open || notes_line.is_some() || !self.notes.text(cx).trim().is_empty();
        let framed = self.notes.input.focus_handle(cx).is_focused(window);
        let description = notes_shown.then(|| {
            div()
                .flex_none()
                // The text starts where the rows do, and stays there when the frame comes.
                .mx(px(-11.))
                .when(!framed, |d| d.p(px(1.)))
                .child(Textarea::new(&self.notes.input).appearance(framed))
        });

        let late = !done && at.is_some_and(|a| late_days(a, now) > 0);
        let due_tone = match at {
            _ if late => c.err,
            Some(_) => c.fg_strong,
            None => c.fg_muted,
        };
        let due_text = at.map_or_else(|| "No date".to_string(), |a| capital(&due_when(a, now)));
        let due_row = self.part_el(Part::Due, "Due", due_text, due_tone, cx);
        let presets: [(&'static str, Option<i64>); 4] = [
            ("Today", Some(due_today(at, now))),
            ("Tomorrow", Some(next_nine(now, &profile))),
            ("Next week", Some(next_week(now))),
            ("No date", None),
        ];
        let choices = || div().flex().flex_none().flex_wrap().gap(tokens::SPACE_4);
        let due_choices = (self.open == Some(Part::Due)).then(|| {
            choices().children(presets.into_iter().enumerate().map(|(i, (label, t))| {
                kit::chip(("sheet-due", i), label, false, &c)
                    .on_click(cx.listener(move |s, _, window, cx| s.due(t, window, cx)))
            }))
        });

        let estimate = estimate_min(&full_title);
        let estimate_row = estimate.map(|m| self.part_el(Part::Estimate, "Estimate", minutes_text(m), c.fg_strong, cx));
        let estimate_choices = (estimate.is_some() && self.open == Some(Part::Estimate)).then(|| {
            choices()
                .children(ESTIMATES.into_iter().enumerate().map(|(i, m)| {
                    kit::chip(("sheet-estimate", i), minutes_text(m), estimate == Some(m), &c)
                        .on_click(cx.listener(move |s, _, window, cx| s.estimate(Some(m), window, cx)))
                }))
                .child(
                    kit::chip("sheet-no-estimate", "None", false, &c)
                        .on_click(cx.listener(|s, _, window, cx| s.estimate(None, window, cx))),
                )
        });

        let repeat_text = match cadence {
            Cadence::Never => String::new(),
            Cadence::Custom => {
                let line = notes.trim_start().lines().next().unwrap_or_default();
                capital(line.trim_start_matches("Repeats:").trim())
            }
            _ => REPEATS
                .iter()
                .find(|r| r.0 == cadence)
                .map_or_else(String::new, |r| r.1.to_string()),
        };
        // Without a rule the row is there only while its choices are open, from the menu.
        let repeat_row = (cadence != Cadence::Never || self.open == Some(Part::Repeat))
            .then(|| self.part_el(Part::Repeat, "Repeat", repeat_text, c.fg_strong, cx));
        let repeat_choices = (self.open == Some(Part::Repeat)).then(|| {
            let mut now_row = row.clone();
            now_row.insert("text".into(), json!(notes));
            // Done makes the next copy of an open task; Skip moves this one on instead.
            let skip = skip_target(&now_row, now)
                .filter(|_| status == "open" && at.is_some())
                .map(|t| {
                    kit::chip("sheet-skip", format!("Skip to {}", due_when(t, now)), false, &c).on_click(cx.listener(
                        move |s, _, _, cx| {
                            s.open = None;
                            s.set(due_patch(Some(t), now_ms()), cx);
                        },
                    ))
                });
            choices()
                .children(REPEATS.into_iter().enumerate().map(|(i, (to, label))| {
                    kit::chip(("sheet-repeat", i), label, cadence == to, &c)
                        .on_click(cx.listener(move |s, _, window, cx| s.repeat(to, window, cx)))
                }))
                .children(skip)
        });

        // A step's line, with its check or the "+" in front.
        let step_line = |id: ElementId, mark: AnyElement| {
            div()
                .id(id)
                .flex()
                .items_center()
                .gap(px(10.))
                .min_h(px(32.))
                .mx(-tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .child(mark)
        };
        let plus = || {
            div()
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(18.))
                .child(kit::icon("add", px(14.), c.fg_muted))
                .into_any_element()
        };
        let has_steps = !checks.is_empty();
        let adding = self.check_open || !self.check.text(cx).trim().is_empty();
        let check_rows = checks.into_iter().enumerate().map(|(i, ch)| {
            step_line(("sheet-check", i).into(), kit::check(ch.done, &c).into_any_element())
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .when(ch.done, |d| d.line_through().text_color(c.fg_muted))
                        .child(ch.label),
                )
                .on_click(cx.listener(move |s, _, window, cx| {
                    s.edit_text(|t| toggle_check(t, i), window, cx);
                }))
        });
        let add_step = cx.listener(|s, _: &ClickEvent, window, cx| {
            s.check_open = true;
            s.check.input.update(cx, |i, cx| i.focus(window, cx));
            cx.notify();
        });
        let (add_line, add_checks) = if adding {
            // The field's own 8px and the gap make up the line's 10px.
            let field = Input::new(&self.check.input).appearance(false).small();
            let field = div().flex_1().min_w_0().ml(-tokens::SPACE_8).child(field);
            (Some(step_line("sheet-new-check".into(), plus()).child(field)), None)
        } else if has_steps {
            let line = step_line("sheet-add-check".into(), plus())
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .text_color(c.fg_muted)
                .child("Step")
                .on_click(add_step);
            (Some(line), None)
        } else {
            let add = kit::action("sheet-add-check", "Step", "add", &c).on_click(add_step);
            (None, Some(add))
        };
        let steps = (has_steps || adding).then(|| {
            div()
                .flex()
                .flex_col()
                .flex_none()
                .children(check_rows)
                .children(add_line)
        });

        let add_notes = (!notes_shown).then(|| {
            kit::action("sheet-add-notes", "Description", "add", &c).on_click(cx.listener(|s, _, window, cx| {
                s.notes_open = true;
                s.notes.input.update(cx, |i, cx| i.focus(window, cx));
                cx.notify();
            }))
        });
        let adds = (add_notes.is_some() || add_checks.is_some()).then(|| {
            div()
                .flex()
                .flex_none()
                .ml(-tokens::SPACE_8)
                .children(add_notes)
                .children(add_checks)
        });

        div()
            .id("task-sheet")
            .key_context(SHEET)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::leave_field))
            .on_action(cx.listener(Self::edit_title))
            // A text field would type the Tab.
            .capture_action(cx.listener(|s, _: &IndentInline, window, cx| s.next_field(true, window, cx)))
            .capture_action(cx.listener(|s, _: &OutdentInline, window, cx| s.next_field(false, window, cx)))
            .on_action(cx.listener(|s, _: &NextField, window, cx| s.next_field(true, window, cx)))
            .on_action(cx.listener(|s, _: &PrevField, window, cx| s.next_field(false, window, cx)))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .w_full()
            .h_full()
            .overflow_y_scroll()
            .restrict_scroll_to_axis()
            .p(px(20.))
            .border_l_1()
            .border_color(c.border_card)
            .bg(c.surf_bg)
            .child(bar)
            .child(title)
            .children(title_line)
            .children(review)
            .children(description)
            .children(notes_line)
            .child(due_row)
            .children(due_choices)
            .children(estimate_row)
            .children(estimate_choices)
            .children(repeat_row)
            .children(repeat_choices)
            .children(steps)
            .children(adds)
    }
}
