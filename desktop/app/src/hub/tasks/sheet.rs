// The task editor sheet beside the list: the check and the title, Accept and Dismiss for a review task, description, Due
// and Repeat, which open their choices on a click, and the checklist. Delete is in the menu. Title and notes save when a
// field loses focus, when the sheet closes and when the app quits.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Map, Value, json};

use super::actions::{self, Deed, due_patch};
use super::repeat::{Cadence, REPEATS, cadence_line, cadence_of, is_repeat, move_rule, skip_target, with_rule};
use super::rules::{add_check, check_items, late_days, next_nine, toggle_check};
use super::when::due_when;
use crate::held::Field;
use crate::hub::rows::key;
use crate::hub::time::{at_hour, at_time, local, today_at};
use crate::hub::undo::obj;
use crate::hub::{Hub, now_ms};
use crate::theme::kit::Tip;
use crate::theme::{Theme, icons, kit, tokens};

// Carries what was done to the task when that takes it out of the list.
pub struct CloseSheet(pub Option<Deed>);

// A row whose choices show under it after a click.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Part {
    Due,
    Repeat,
}

pub struct Sheet {
    hub: Entity<Hub>,
    pub key: String,
    title: Field<TextareaState>,
    notes: Field<TextareaState>,
    check: Field<InputState>,
    open: Option<Part>,
    // Whether the description and the checklist field show although there is nothing in them.
    notes_open: bool,
    check_open: bool,
    _subs: Vec<Subscription>,
}

impl EventEmitter<CloseSheet> for Sheet {}

// Whether the notes say more than the repeat rule and the checklist, which have their own places.
fn described(notes: &str) -> bool {
    let own = |l: &str| l.trim().is_empty() || is_repeat(l) || !check_items(l).is_empty();
    !notes.lines().all(own)
}

fn capital(s: &str) -> String {
    let mut c = s.chars();
    c.next()
        .map_or_else(String::new, |f| f.to_uppercase().chain(c).collect())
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
                .auto_grow(2, 16)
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
                    s.notes_open |= described(&s.notes.text(cx));
                }
                cx.notify();
            }),
        ];
        title.update(cx, |i, cx| i.focus(window, cx));
        let (mut title, mut notes, mut check) = (Field::new(title), Field::new(notes), Field::new(check));
        title.fill(format!("task:{k}:title"), text(row, "title"), window, cx);
        notes.fill(format!("task:{k}:text"), text(row, "text"), window, cx);
        check.fill(format!("task:{k}:check"), "", window, cx);
        let notes_open = described(&notes.text(cx));
        let check_open = !check.text(cx).trim().is_empty();
        Self {
            hub,
            key: k,
            title,
            notes,
            check,
            open: None,
            notes_open,
            check_open,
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
        if let Some(title) = self
            .title
            .take(text(&row, "title"), |t| t.trim().replace('\n', " "), cx)
        {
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

    fn reopen(&mut self, cx: &mut Context<Self>) {
        if let Some(row) = self.row(cx) {
            self.set(actions::reopen(&row).changes.remove(0).patch, cx);
        }
    }

    // A repeating task's rule moves with its due time.
    fn due(&mut self, at: Option<i64>, window: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        let from = self.row(cx).and_then(|r| at_time(r.get("at"))).map(local);
        let rule = at.and_then(|at| move_rule(&self.notes.text(cx), from.as_ref(), &local(at)));
        match rule {
            Some(notes) => self.set_notes(notes, window, cx),
            None => self.save(cx),
        }
        self.patch(due_patch(at, now_ms()), cx);
    }

    fn repeat(&mut self, c: Cadence, window: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        let Some(row) = self.row(cx) else { return };
        let due = at_time(row.get("at")).map(local);
        let line = cadence_line(c, due.as_ref(), &local(now_ms()));
        let notes = with_rule(&self.notes.text(cx), line.as_deref());
        self.set_notes(notes, window, cx);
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

    fn menu_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let me = cx.entity().downgrade();
        let icon = |name: &str| Icon::empty().path(icons::path(name));
        Button::new("sheet-more")
            .icon(icon("ellipsis"))
            .ghost()
            .small()
            .tooltip("More")
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                let me = me.clone();
                m.item(
                    PopupMenuItem::new("Delete")
                        .icon(icon("trash"))
                        .danger()
                        .on_click(move |_, _, cx| {
                            let _ = me.update(cx, |s, cx| s.finish(|r, _| actions::remove(r), cx));
                        }),
                )
            })
            .into_any_element()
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
        let notes = self.notes.text(cx);
        let checks = check_items(&notes);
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
            .child(self.menu_el(cx))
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
            text(&row, "title"),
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
            text(&row, "text"),
            cx.listener(|s, mine, window, cx| s.settle(true, *mine, window, cx)),
            &c,
            cx,
        );
        let notes_shown = self.notes_open || notes_line.is_some() || described(&notes);
        let description = notes_shown.then(|| div().flex_none().child(Textarea::new(&self.notes.input)));

        let late = !done && at.is_some_and(|a| late_days(a, now) > 0);
        let due_tone = match at {
            _ if late => c.err,
            Some(_) => c.fg_strong,
            None => c.fg_muted,
        };
        let due_text = at.map_or_else(|| "No date".to_string(), |a| capital(&due_when(a, now)));
        let due_row = self.part_el(Part::Due, "Due", due_text, due_tone, cx);
        let presets: [(&'static str, Option<i64>); 4] = [
            ("Today", Some(today_at(at, now))),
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

        let cadence = cadence_of(&notes, at.map(local).as_ref(), &local(now));
        let repeat_text = REPEATS.iter().find(|r| r.0 == cadence).map_or_else(
            || {
                let line = notes.trim_start().lines().next().unwrap_or_default();
                capital(line.trim_start_matches("Repeats:").trim())
            },
            |r| r.1.to_string(),
        );
        let repeat_tone = if cadence == Cadence::Never {
            c.fg_muted
        } else {
            c.fg_strong
        };
        let repeat_row = self.part_el(Part::Repeat, "Repeat", repeat_text, repeat_tone, cx);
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

        let checks_shown = self.check_open || !checks.is_empty();
        let check_rows = checks.into_iter().enumerate().map(|(i, ch)| {
            div()
                .id(("sheet-check", i))
                .flex()
                .items_center()
                .gap(px(10.))
                .min_h(px(32.))
                .mx(-tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .child(kit::check(ch.done, &c))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .when(ch.done, |d| d.line_through().text_color(c.fg_muted))
                        .child(ch.label),
                )
                .on_click(cx.listener(move |s, _, window, cx| {
                    let notes = toggle_check(&s.notes.text(cx), i);
                    s.set_notes(notes, window, cx);
                }))
        });
        let checklist = checks_shown.then(|| {
            div()
                .flex()
                .flex_col()
                .flex_none()
                .child(
                    div()
                        .flex()
                        .items_center()
                        .h(px(32.))
                        .text_color(c.fg_muted)
                        .child("Checklist"),
                )
                .children(check_rows)
                .child(div().pt(tokens::SPACE_4).child(Input::new(&self.check.input).small()))
        });

        let add_notes = (!notes_shown).then(|| {
            kit::action("sheet-add-notes", "Description", "add", &c).on_click(cx.listener(|s, _, window, cx| {
                s.notes_open = true;
                s.notes.input.update(cx, |i, cx| i.focus(window, cx));
                cx.notify();
            }))
        });
        let add_checks = (!checks_shown).then(|| {
            kit::action("sheet-add-check", "Checklist", "add", &c).on_click(cx.listener(|s, _, window, cx| {
                s.check_open = true;
                s.check.input.update(cx, |i, cx| i.focus(window, cx));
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
            .child(repeat_row)
            .children(repeat_choices)
            .children(checklist)
            .children(adds)
    }
}
