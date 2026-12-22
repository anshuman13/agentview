// The task editor sheet beside the list: title, notes, checklist, due presets, repeat, Done or Reopen, Accept for a review
// task, and Delete. Title and notes save when a field loses focus, when the sheet closes and when the app quits.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Map, Value, json};

use super::actions::{self, Deed, due_patch};
use super::repeat::{Cadence, REPEATS, cadence_line, cadence_of, move_rule, skip_target, with_rule};
use super::rules::{add_check, check_items, next_nine, toggle_check};
use crate::held::Field;
use crate::hub::rows::key;
use crate::hub::time::{at_hour, at_time, local, today_at, when};
use crate::hub::undo::obj;
use crate::hub::{Hub, now_ms};
use crate::theme::{Theme, kit, tokens};

// Carries what was done to the task when that takes it out of the list.
pub struct CloseSheet(pub Option<Deed>);

pub struct Sheet {
    hub: Entity<Hub>,
    pub key: String,
    title: Field<InputState>,
    notes: Field<TextareaState>,
    check: Field<InputState>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<CloseSheet> for Sheet {}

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
        let title = cx.new(|cx| InputState::new(window, cx).placeholder("Title"));
        let notes = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(4, 16)
                .placeholder("Description")
        });
        let check = cx.new(|cx| InputState::new(window, cx).placeholder("Add a checklist item"));
        let subs = vec![
            cx.subscribe(&title, |s, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Blur | InputEvent::PressEnter { .. }) {
                    s.save(cx);
                }
            }),
            cx.subscribe(&notes, |s, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Blur) {
                    s.save(cx);
                }
            }),
            cx.subscribe_in(&check, window, |s, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => {
                    let notes = add_check(&s.notes.text(cx), &s.check.text(cx));
                    s.check.clear(window, cx);
                    s.set_notes(notes, window, cx);
                }
                InputEvent::Blur => s.check.stash(cx),
                _ => {}
            }),
            cx.observe_in(&hub, window, |s, _, window, cx| {
                if let Some(row) = s.row(cx) {
                    s.title.follow(text(&row, "title"), window, cx);
                    s.notes.follow(text(&row, "text"), window, cx);
                }
                cx.notify();
            }),
        ];
        title.update(cx, |i, cx| i.focus(window, cx));
        let (mut title, mut notes, mut check) = (Field::new(title), Field::new(notes), Field::new(check));
        title.fill(format!("task:{k}:title"), text(row, "title"), window, cx);
        notes.fill(format!("task:{k}:text"), text(row, "text"), window, cx);
        check.fill(format!("task:{k}:check"), "", window, cx);
        Self {
            hub,
            key: k,
            title,
            notes,
            check,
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

    // Escape gives up a checklist item that is being typed; the title and notes are saved.
    pub fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.check.escape(window, cx);
        self.save(cx);
    }

    // Writes the title and notes that were typed in here, and keeps a checklist item that was not added yet.
    pub fn save(&mut self, cx: &mut Context<Self>) {
        self.saved(cx);
    }

    // The row as it is once the save is written.
    fn saved(&mut self, cx: &mut Context<Self>) -> Option<Row> {
        self.check.stash(cx);
        let mut row = self.row(cx)?;
        let mut p = Map::new();
        if let Some(title) = self.title.take(text(&row, "title"), |t| t.trim().to_string(), cx) {
            p.insert("title".into(), json!(title));
        }
        if let Some(notes) = self.notes.take(text(&row, "text"), str::to_string, cx) {
            p.insert("text".into(), if notes.is_empty() { Value::Null } else { json!(notes) });
        }
        if !p.is_empty() {
            self.patch(p.clone(), cx);
            row.extend(p);
        }
        Some(row)
    }

    fn set_notes(&mut self, notes: String, window: &mut Window, cx: &mut Context<Self>) {
        self.notes.input.update(cx, |i, cx| i.set_value(notes, window, cx));
        self.save(cx);
    }

    fn settle(&mut self, notes: bool, mine: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(row) = self.row(cx) else {
            return;
        };
        if notes {
            self.notes.settle(text(&row, "text"), mine, window, cx);
        } else {
            self.title.settle(text(&row, "title"), mine, window, cx);
        }
        self.save(cx);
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

    // A repeating task's rule moves with its due time.
    fn due(&mut self, at: Option<i64>, window: &mut Window, cx: &mut Context<Self>) {
        let from = self.row(cx).and_then(|r| at_time(r.get("at"))).map(local);
        let rule = at.and_then(|at| move_rule(&self.notes.text(cx), from.as_ref(), &local(at)));
        match rule {
            Some(notes) => self.set_notes(notes, window, cx),
            None => self.save(cx),
        }
        self.patch(due_patch(at, now_ms()), cx);
    }

    fn repeat(&mut self, c: Cadence, window: &mut Window, cx: &mut Context<Self>) {
        let Some(row) = self.row(cx) else { return };
        let due = at_time(row.get("at")).map(local);
        let line = cadence_line(c, due.as_ref(), &local(now_ms()));
        let notes = with_rule(&self.notes.text(cx), line.as_deref());
        self.set_notes(notes, window, cx);
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({ "key": self.key, "title": self.title.text(cx), "notes": self.notes.text(cx), "check": self.check.text(cx) })
    }
}

impl Render for Sheet {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let Some(row) = self.row(cx) else {
            return div().id("task-sheet");
        };
        let now = now_ms();
        let status = text(&row, "status").to_string();
        let profile = text(&row, "profile").to_string();
        let at = at_time(row.get("at"));
        let checks = check_items(&self.notes.text(cx));
        let mut actions: Vec<AnyElement> = Vec::new();
        match status.as_str() {
            "open" => actions.push(
                Button::new("sheet-done")
                    .label("Done")
                    .primary()
                    .small()
                    .on_click(cx.listener(|s, _, _, cx| s.finish(|r, all| actions::done(r, all, now_ms()), cx)))
                    .into_any_element(),
            ),
            "suggested" => {
                actions.push(
                    Button::new("sheet-accept")
                        .label("Accept")
                        .primary()
                        .small()
                        .on_click(cx.listener(|s, _, _, cx| s.set(obj(json!({ "status": "open" })), cx)))
                        .into_any_element(),
                );
                actions.push(
                    Button::new("sheet-dismiss")
                        .label("Dismiss")
                        .ghost()
                        .small()
                        .on_click(cx.listener(|s, _, _, cx| s.finish(|r, _| actions::dismiss(r), cx)))
                        .into_any_element(),
                );
            }
            "done" | "dismissed" => {
                actions.push(
                    Button::new("sheet-reopen")
                        .label("Reopen")
                        .small()
                        .on_click(cx.listener(|s, _, _, cx| {
                            let Some(row) = s.row(cx) else { return };
                            let patch = actions::reopen(&row).changes.remove(0).patch;
                            s.set(patch, cx);
                        }))
                        .into_any_element(),
                );
            }
            _ => {}
        }
        let presets: [(&'static str, Option<i64>); 4] = [
            ("Today", Some(today_at(at, now))),
            ("Tomorrow", Some(next_nine(now, &profile))),
            ("Next week", Some(next_week(now))),
            ("No date", None),
        ];
        let due_row = presets.into_iter().enumerate().map(|(i, (label, t))| {
            kit::chip(("sheet-due", i), label, false, &c)
                .on_click(cx.listener(move |s, _, window, cx| s.due(t, window, cx)))
        });
        let notes = self.notes.text(cx);
        let cadence = cadence_of(&notes, at.map(local).as_ref(), &local(now));
        let repeat_row = REPEATS.into_iter().enumerate().map(|(i, (c2, label))| {
            kit::chip(("sheet-repeat", i), label, cadence == c2, &c)
                .on_click(cx.listener(move |s, _, window, cx| s.repeat(c2, window, cx)))
        });
        let mut now_row = row.clone();
        now_row.insert("text".into(), json!(notes));
        // Done makes the next copy of an open task; Skip moves this one on instead.
        let skip = skip_target(&now_row, now)
            .filter(|_| status == "open" && at.is_some())
            .map(|t| {
                kit::chip("sheet-skip", format!("Skip to {}", when(t, now)), false, &c).on_click(cx.listener(
                    move |s, _, _, cx| {
                        s.set(due_patch(Some(t), now_ms()), cx);
                    },
                ))
            });
        let rule = (cadence == Cadence::Custom).then(|| {
            let line = notes.trim_start().lines().next().unwrap_or_default().to_string();
            kit::meta(line, c.fg_muted)
        });
        let check_rows = checks.into_iter().enumerate().map(|(i, ch)| {
            div()
                .id(("sheet-check", i))
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .min_h(px(36.))
                .px(tokens::SPACE_8)
                .rounded(tokens::R_DIALOG)
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .child(kit::check(ch.done, &c))
                .child(
                    div()
                        .when(ch.done, |d| d.line_through().text_color(c.fg_muted))
                        .child(ch.label),
                )
                .on_click(cx.listener(move |s, _, window, cx| {
                    let notes = toggle_check(&s.notes.text(cx), i);
                    s.set_notes(notes, window, cx);
                }))
        });
        let label = |t: &'static str| {
            div()
                .pt(tokens::SPACE_12)
                .text_size(tokens::TEXT_SMALL)
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_muted)
                .child(t)
        };
        let title_line = self.title.line(
            "sheet-title-line",
            text(&row, "title"),
            cx.listener(|s, mine, window, cx| s.settle(false, *mine, window, cx)),
            &c,
            cx,
        );
        let notes_line = self.notes.line(
            "sheet-notes-line",
            text(&row, "text"),
            cx.listener(|s, mine, window, cx| s.settle(true, *mine, window, cx)),
            &c,
            cx,
        );
        div()
            .id("task-sheet")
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
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .flex_1()
                            .text_size(tokens::TEXT_SMALL)
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.accent)
                            .child(match status.as_str() {
                                "suggested" => "To review".to_string(),
                                "done" | "dismissed" => "Done".into(),
                                "note" => "Note".into(),
                                _ => at.map_or_else(|| "No date".into(), |a| format!("Due {}", when(a, now))),
                            }),
                    )
                    .children(actions)
                    .child(
                        Button::new("sheet-close")
                            .label("Close")
                            .ghost()
                            .small()
                            .on_click(cx.listener(|s, _, _, cx| s.close(cx))),
                    ),
            )
            .child(
                div()
                    .text_size(tokens::TEXT_HEADLINE)
                    .font_weight(FontWeight::MEDIUM)
                    .child(Input::new(&self.title.input).appearance(false)),
            )
            .children(title_line)
            .child(Textarea::new(&self.notes.input))
            .children(notes_line)
            .child(label("Due"))
            .child(div().flex().flex_wrap().gap(tokens::SPACE_4).children(due_row))
            .child(label("Repeat"))
            .children(rule)
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_4)
                    .children(repeat_row)
                    .children(skip),
            )
            .child(label("Checklist"))
            .children(check_rows)
            .child(Input::new(&self.check.input).small())
            .child(
                div().pt(tokens::SPACE_12).child(
                    Button::new("sheet-delete")
                        .label("Delete")
                        .danger()
                        .small()
                        .on_click(cx.listener(|s, _, _, cx| s.finish(|r, _| actions::remove(r), cx))),
                ),
            )
    }
}
