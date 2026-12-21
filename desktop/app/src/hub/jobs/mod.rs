// Routines: the hub's scheduled jobs over the hub copy. The list (name, schedule, next run or hold, badge; Run now,
// Enable and Delete), a new job, and a job's page (name, When pickers or a custom line, prompt, quiet switch, Run
// now, its runs with their output, and the tasks it added). Escape goes back.
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use std::collections::HashSet;

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Map, Value, json};

use super::rows::{deleted, key};
use super::{Hub, now_ms};
use rules::{job_edits, job_name, parse_schedule, schedule_of};

actions!(jobs, [Back]);

const CONTEXT: &str = "Jobs";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub struct Jobs {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    // The open job by row key.
    open: Option<String>,
    name: Entity<InputState>,
    prompt: Entity<TextareaState>,
    time: Entity<InputState>,
    custom: Entity<InputState>,
    runs_open: HashSet<String>,
    note: Option<String>,
    undo: Option<(Row, Map<String, Value>)>,
    _subs: Vec<Subscription>,
}

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

// "8:30" or "08:30" as "08:30"; anything else is not a time.
fn clock_text(t: &str) -> Option<String> {
    let (h, m) = t.trim().split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60 && t.trim().len() <= 5).then(|| format!("{h:02}:{m:02}"))
}

impl Jobs {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let name = cx.new(|cx| InputState::new(window, cx).placeholder("Job name"));
        let prompt = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(4, 20)
                .placeholder("List my issues that changed since yesterday and add a task for anything that needs me.")
        });
        let time = cx.new(|cx| InputState::new(window, cx).placeholder("08:00"));
        let custom = cx.new(|cx| InputState::new(window, cx).placeholder("once 2027-01-04 09:00 or */15 8-17 * * 1-5"));
        let save_on = |ev: &InputEvent| matches!(ev, InputEvent::Blur | InputEvent::PressEnter { .. });
        let subs = vec![
            cx.observe(&hub, |_, _, cx| cx.notify()),
            cx.subscribe(&name, move |j, _, ev: &InputEvent, cx| {
                if save_on(ev) {
                    j.save_text(cx);
                }
            }),
            cx.subscribe(&prompt, |j, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Blur) {
                    j.save_text(cx);
                }
            }),
            cx.subscribe(&time, move |j, _, ev: &InputEvent, cx| {
                if save_on(ev) {
                    j.save_time(cx);
                }
            }),
            cx.subscribe(&custom, move |j, _, ev: &InputEvent, cx| {
                if save_on(ev) {
                    j.save_custom(cx);
                }
            }),
        ];
        Self {
            hub,
            focus: cx.focus_handle(),
            open: None,
            name,
            prompt,
            time,
            custom,
            runs_open: HashSet::new(),
            note: None,
            undo: None,
            _subs: subs,
        }
    }

    fn rows<'a>(&self, table: &str, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows(table)
    }

    pub fn jobs(&self, cx: &App) -> Vec<Row> {
        let mut out: Vec<Row> = self.rows("jobs", cx).iter().filter(|j| !deleted(j)).cloned().collect();
        out.sort_by(|a, b| text(a, "name").cmp(text(b, "name")));
        out
    }

    pub fn job(&self, cx: &App) -> Option<Row> {
        let k = self.open.as_ref()?;
        self.rows("jobs", cx)
            .iter()
            .find(|j| !deleted(j) && &key(j) == k)
            .cloned()
    }

    fn edit(&mut self, j: &Row, patch: Value, cx: &mut Context<Self>) {
        let (row, patch) = (j.clone(), obj(patch));
        self.hub.update(cx, |h, cx| h.edit_row("jobs", row, patch, cx));
    }

    fn say(&mut self, t: impl Into<String>, undo: Option<(Row, Map<String, Value>)>, cx: &mut Context<Self>) {
        self.note = Some(t.into());
        self.undo = undo;
        cx.notify();
    }

    fn undo_last(&mut self, cx: &mut Context<Self>) {
        if let Some((row, patch)) = self.undo.take() {
            self.edit(&row, Value::Object(patch), cx);
        }
        self.note = None;
        cx.notify();
    }

    // A note about the page being left goes with it; one with an Undo stays.
    fn drop_note(&mut self) {
        if self.undo.is_none() {
            self.note = None;
        }
    }

    pub fn open_job(&mut self, j: &Row, window: &mut Window, cx: &mut Context<Self>) {
        self.drop_note();
        self.open = Some(key(j));
        self.runs_open.clear();
        self.name
            .update(cx, |i, cx| i.set_value(text(j, "name").to_string(), window, cx));
        self.prompt
            .update(cx, |i, cx| i.set_value(text(j, "prompt").to_string(), window, cx));
        self.fill_schedule(text(j, "schedule").to_string(), window, cx);
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn fill_schedule(&mut self, schedule: String, window: &mut Window, cx: &mut Context<Self>) {
        let time = parse_schedule(Some(&schedule)).time;
        self.time.update(cx, |i, cx| i.set_value(time, window, cx));
        self.custom.update(cx, |i, cx| i.set_value(schedule, window, cx));
    }

    pub fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let row = rules::new_job(uuid::Uuid::new_v4().to_string(), "work", now_ms());
        let patch = json!({ "name": "New job", "schedule": "weekdays 08:00", "prompt": "", "enabled": 1 });
        self.edit(&row, patch, cx);
        self.open_job(&row, window, cx);
    }

    pub fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.open.is_some() {
            self.drop_note();
            self.save_text(cx);
            self.save_time(cx);
            self.save_custom(cx);
            self.open = None;
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        self.back(window, cx);
    }

    fn save_text(&mut self, cx: &mut Context<Self>) {
        let Some(j) = self.job(cx) else { return };
        let patch = job_edits(&j, &self.name.read(cx).value(), &self.prompt.read(cx).value());
        if !patch.is_empty() {
            self.edit(&j, Value::Object(patch), cx);
        }
    }

    pub fn set_schedule(
        &mut self,
        j: &Row,
        kind: &str,
        day: Option<&str>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let s = parse_schedule(j.get("schedule").and_then(Value::as_str));
        let day = day.unwrap_or(&s.day);
        let next = if kind != "custom" {
            schedule_of(kind, day, &s.time)
        } else if s.kind != "custom" {
            // Custom starts as a one-off an hour from now, which the custom field then reads.
            let at = crate::hub::time::local(now_ms() + 3_600_000)
                .strftime("%Y-%m-%d")
                .to_string();
            format!("once {at} {}", s.time)
        } else {
            return;
        };
        self.edit(j, json!({ "schedule": next, "next_run_at": null }), cx);
        self.fill_schedule(next, window, cx);
    }

    fn save_time(&mut self, cx: &mut Context<Self>) {
        let Some(j) = self.job(cx) else { return };
        let s = parse_schedule(j.get("schedule").and_then(Value::as_str));
        if s.kind == "custom" || s.kind == "hourly" {
            return;
        }
        let typed = self.time.read(cx).value().to_string();
        match clock_text(&typed) {
            Some(t) if t != s.time => {
                self.edit(
                    &j,
                    json!({ "schedule": schedule_of(&s.kind, &s.day, &t), "next_run_at": null }),
                    cx,
                );
            }
            Some(_) => {}
            None => self.say("Write the time as HH:MM", None, cx),
        }
    }

    fn save_custom(&mut self, cx: &mut Context<Self>) {
        let Some(j) = self.job(cx) else { return };
        let typed = self.custom.read(cx).value().trim().to_string();
        let custom = parse_schedule(j.get("schedule").and_then(Value::as_str)).kind == "custom";
        if !custom || typed == text(&j, "schedule") {
            return;
        }
        if rules::valid_schedule(&typed) {
            self.edit(&j, json!({ "schedule": typed, "next_run_at": null }), cx);
        } else {
            self.say("Not a schedule the hub can run", None, cx);
        }
    }

    pub fn run_now(&mut self, j: &Row, cx: &mut Context<Self>) {
        self.edit(j, json!({ "next_run_at": now_ms() }), cx);
        self.say("Starts within a minute", None, cx);
    }

    pub fn enable(&mut self, j: &Row, on: bool, cx: &mut Context<Self>) {
        self.edit(j, json!({ "enabled": i32::from(on), "next_run_at": null }), cx);
    }

    pub fn set_quiet(&mut self, j: &Row, on: bool, cx: &mut Context<Self>) {
        self.edit(j, json!({ "quiet": i32::from(on) }), cx);
    }

    pub fn remove(&mut self, j: &Row, window: &mut Window, cx: &mut Context<Self>) {
        self.edit(j, json!({ "deleted": 1 }), cx);
        self.say(
            format!("Deleted {}", job_name(j)),
            Some((j.clone(), obj(json!({ "deleted": 0 })))),
            cx,
        );
        if self.open.as_deref() == Some(key(j).as_str()) {
            self.open = None;
            self.focus.focus(window, cx);
        }
    }

    pub fn toggle_run(&mut self, id: String, cx: &mut Context<Self>) {
        if !self.runs_open.remove(&id) {
            self.runs_open.insert(id);
        }
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let now = now_ms();
        let (runs, paused) = (self.rows("runs", cx), &self.hub.read(cx).paused);
        let jobs: Vec<Value> = self
            .jobs(cx)
            .iter()
            .map(|j| {
                json!({
                    "name": job_name(j),
                    "schedule": rules::describe(j.get("schedule").and_then(Value::as_str)),
                    "note": rules::row_note(j, runs, now, paused),
                    "badge": rules::job_state(j, runs, now, paused).map(|b| b.status),
                })
            })
            .collect();
        let open = self.job(cx).map(|j| {
            json!({
                "name": job_name(&j),
                "schedule": text(&j, "schedule"),
                "runs": rules::runs_of(runs, &j).len(),
                "tasks": rules::tasks_of(self.rows("items", cx), &j).len(),
            })
        });
        json!({ "jobs": jobs, "open": open, "note": self.note })
    }
}
