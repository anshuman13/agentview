// How Routines draws: the job list with each row's actions, and a job's page.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::Value;

use super::rules::{
    Badge, DAYS, KINDS, account_label, at, can_run_now, describe, job_account, job_name, job_state, parse_schedule,
    picked_account, row_note, run_meta, runs_of, tasks_of,
};
use super::{CONTEXT, Jobs};
use crate::hub::meetings::list::{header, line, muted};
use crate::hub::now_ms;
use crate::hub::rows::{key, shown_title};
use crate::hub::wiki::index::small;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

fn pill(label: String, color: Hsla) -> Div {
    div()
        .flex_none()
        .px(tokens::SPACE_6)
        .rounded(tokens::R_CONTROL)
        .border_1()
        .border_color(color)
        .text_size(tokens::TEXT_META)
        .text_color(color)
        .child(label)
}

fn badge_el(b: &Badge, c: &Colors) -> Div {
    let (label, color) = match b.status {
        "running" => ("Running", c.accent),
        "failed" => ("Failed", c.err),
        "waiting" => ("Queued", c.warn),
        _ => ("Off", c.fg_muted),
    };
    let label = b
        .reason
        .clone()
        .filter(|_| b.status == "waiting")
        .unwrap_or_else(|| label.to_string());
    pill(label, color)
}

fn run_badge(r: &Row, c: &Colors) -> Div {
    match text(r, "status") {
        "running" => pill("Running".into(), c.accent),
        "ok" => pill("Succeeded".into(), c.ok),
        _ => pill("Failed".into(), c.err),
    }
}

impl Jobs {
    fn job_row(&self, j: &Row, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let hub = self.hub.read(cx);
        let (runs, paused) = (hub.rows("runs"), &hub.paused);
        let sched = describe(j.get("schedule").and_then(Value::as_str));
        let meta = [Some(sched), row_note(j, runs, now, paused)]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");
        let state = job_state(j, runs, now, paused);
        let can_run = can_run_now(j, text(j, "prompt"), runs, now);
        let on = num(j, "enabled") != 0;
        let k = key(j);
        let (open, run, flip, del) = (j.clone(), j.clone(), j.clone(), j.clone());
        line(SharedString::from(format!("job-{k}")), job_name(j), Some(meta), &c)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .when(!on, |d| d.opacity(0.6))
            .children(state.map(|s| badge_el(&s, &c)))
            .child(
                small(SharedString::from(format!("job-run-{k}")), "Run now")
                    .disabled(!can_run)
                    .on_click(cx.listener(move |p, _, _, cx| {
                        cx.stop_propagation();
                        p.run_now(&run, cx);
                    })),
            )
            .child(
                small(
                    SharedString::from(format!("job-on-{k}")),
                    if on { "Disable" } else { "Enable" },
                )
                .on_click(cx.listener(move |p, _, _, cx| {
                    cx.stop_propagation();
                    p.enable(&flip, !on, cx);
                })),
            )
            .child(
                small(SharedString::from(format!("job-del-{k}")), "Delete").on_click(cx.listener(
                    move |p, _, window, cx| {
                        cx.stop_propagation();
                        p.remove(&del, window, cx);
                    },
                )),
            )
            .on_click(cx.listener(move |p, _, window, cx| p.open_job(&open, window, cx)))
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let jobs = self.jobs(cx);
        let rows: Vec<Stateful<Div>> = jobs.iter().map(|j| self.job_row(j, cx)).collect();
        div()
            .flex()
            .flex_col()
            .child(
                div()
                    .flex()
                    .items_center()
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .child(div().flex_1().text_color(c.fg_strong).child("Routines"))
                    .child(small("job-new", "New job").on_click(cx.listener(|p, _, window, cx| p.add(window, cx)))),
            )
            .when(jobs.is_empty(), |d| {
                d.child(muted(
                    "No jobs yet. A job runs a prompt on a schedule, can add tasks, and sends you the result",
                    &c,
                ))
            })
            .children(rows)
    }

    fn when_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let s = parse_schedule(j.get("schedule").and_then(Value::as_str));
        let hub = self.hub.read(cx);
        let note = row_note(j, hub.rows("runs"), now_ms(), &hub.paused);
        let kinds = KINDS.iter().map(|(k, label)| {
            let b = Button::new(SharedString::from(format!("job-kind-{k}")))
                .label(*label)
                .xsmall();
            let row = j.clone();
            if s.kind == *k { b.primary() } else { b.ghost() }
                .on_click(cx.listener(move |p, _, _, cx| p.set_schedule(&row, k, None, cx)))
        });
        let days = DAYS.iter().map(|d| {
            let b = Button::new(SharedString::from(format!("job-day-{d}")))
                .label(*d)
                .xsmall();
            let row = j.clone();
            if s.day == *d { b.primary() } else { b.ghost() }
                .on_click(cx.listener(move |p, _, _, cx| p.set_schedule(&row, "weekly", Some(d), cx)))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .pb(tokens::SPACE_12)
            .child(header("When", &c))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .children(kinds),
            )
            .when(s.kind == "weekly", |d| {
                d.child(
                    div()
                        .flex()
                        .flex_wrap()
                        .gap(tokens::SPACE_4)
                        .px(tokens::SPACE_8)
                        .children(days),
                )
            })
            .when(s.kind != "custom" && s.kind != "hourly", |d| {
                d.child(
                    div()
                        .px(tokens::SPACE_8)
                        .w(px(120.))
                        .child(Input::new(&self.time).small()),
                )
            })
            .when(s.kind == "custom", |d| {
                d.child(div().px(tokens::SPACE_8).child(Input::new(&self.custom).small()))
            })
            .child(muted(describe(j.get("schedule").and_then(Value::as_str)), &c))
            .children(note.map(|n| muted(n, &c)))
    }

    fn runs_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let runs: Vec<Row> = runs_of(self.hub.read(cx).rows("runs"), j)
            .into_iter()
            .cloned()
            .collect();
        let mut sec = div()
            .flex()
            .flex_col()
            .pb(tokens::SPACE_12)
            .child(header(format!("Runs ({})", runs.len()), &c));
        if runs.is_empty() {
            return sec.child(muted("No runs yet", &c));
        }
        for r in runs.iter().take(20) {
            let id = text(r, "id").to_string();
            let open = self.runs_open.contains(&id);
            let output = text(r, "output").to_string();
            let toggle = id.clone();
            let meta = run_meta(r);
            sec = sec.child(
                line(
                    SharedString::from(format!("run-{id}")),
                    at(num(r, "started_at"), now),
                    Some(meta),
                    &c,
                )
                .child(run_badge(r, &c))
                .when(!output.is_empty(), |d| {
                    d.cursor_pointer()
                        .hover(|d| d.bg(c.list_hover))
                        .child(div().text_color(c.fg_muted).child(if open { "▾" } else { "▸" }))
                        .on_click(cx.listener(move |p, _, _, cx| p.toggle_run(toggle.clone(), cx)))
                }),
            );
            if open && !output.is_empty() {
                sec = sec.child(
                    div()
                        .px(tokens::SPACE_16)
                        .pb(tokens::SPACE_8)
                        .text_color(c.fg)
                        .children(output.lines().map(|l| div().min_h(px(18.)).child(l.to_string()))),
                );
            }
        }
        sec
    }

    fn page_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let hub = self.hub.read(cx);
        let (runs, paused) = (hub.rows("runs"), &hub.paused);
        let state = job_state(j, runs, now, paused);
        let prompt = self.prompt.read(cx).value().to_string();
        let can_run = can_run_now(j, &prompt, runs, now);
        let on = num(j, "enabled") != 0;
        let quiet = num(j, "quiet") != 0;
        let repo = text(j, "repo").to_string();
        let account = account_label(job_account(j));
        let where_line = if repo.is_empty() {
            format!(
                "Runs on {account}{}. It reads, adds tasks, can push you a notification, and sends you its reply.",
                if picked_account(j).is_some() {
                    ""
                } else {
                    ", the profile's account"
                }
            )
        } else {
            format!(
                "Runs in a new worktree of {} on the hub's Mac. Nothing is pushed until you approve it.",
                crate::hub::board::rules::repo_name(&repo)
            )
        };
        let tasks: Vec<(String, bool)> = tasks_of(hub.rows("items"), j)
            .iter()
            .map(|t| (shown_title(t), text(t, "status") == "done"))
            .collect();
        let (run, flip, del, q) = (j.clone(), j.clone(), j.clone(), j.clone());
        div()
            .flex()
            .flex_col()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_4)
                    .pb(tokens::SPACE_8)
                    .child(small("job-back", "← Routines").on_click(cx.listener(|p, _, window, cx| p.back(window, cx))))
                    .child(div().flex_1())
                    .children(state.map(|s| badge_el(&s, &c)))
                    .child(
                        Button::new("job-page-run")
                            .label("Run now")
                            .primary()
                            .xsmall()
                            .disabled(!can_run)
                            .on_click(cx.listener(move |p, _, _, cx| {
                                p.save_text(cx);
                                p.run_now(&run, cx);
                            })),
                    )
                    .child(
                        small("job-page-on", if on { "Disable" } else { "Enable" })
                            .on_click(cx.listener(move |p, _, _, cx| p.enable(&flip, !on, cx))),
                    )
                    .child(
                        small("job-page-del", "Delete")
                            .on_click(cx.listener(move |p, _, window, cx| p.remove(&del, window, cx))),
                    ),
            )
            .child(
                div()
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .child(Input::new(&self.name)),
            )
            .child(muted(
                if text(j, "profile") == "work" {
                    "Work account"
                } else {
                    "Personal account"
                },
                &c,
            ))
            .child(self.when_el(j, cx))
            .child(header("Prompt", &c))
            .child(div().px(tokens::SPACE_8).child(Textarea::new(&self.prompt)))
            .child(muted(where_line, &c))
            .when(repo.is_empty(), |d| {
                d.child(
                    line(
                        "job-quiet",
                        "Only push when it found something",
                        Some(if quiet { "On".into() } else { "Off".into() }),
                        &c,
                    )
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .on_click(cx.listener(move |p, _, _, cx| p.set_quiet(&q, !quiet, cx))),
                )
            })
            .child(self.runs_el(j, cx))
            .when(!tasks.is_empty(), |d| {
                d.child(header(format!("Tasks it added ({})", tasks.len()), &c))
                    .children(tasks.into_iter().enumerate().map(|(i, (t, done))| {
                        line(
                            SharedString::from(format!("job-task-{i}")),
                            t,
                            done.then(|| "Done".to_string()),
                            &c,
                        )
                    }))
            })
    }
}

impl Render for Jobs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let status = (!hub.ready || !hub.message.is_empty()).then(|| hub.message.clone());
        let body = match self.job(cx) {
            Some(j) => self.page_el(&j, cx),
            None => self.list_el(cx),
        };
        let note = self.note.clone().map(|n| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(muted(n, &c))
                .when(self.undo.is_some(), |d| {
                    d.child(small("jobs-undo", "Undo").on_click(cx.listener(|p, _, _, cx| p.undo_last(cx))))
                })
                .child(small("jobs-note-close", "×").on_click(cx.listener(|p, _, _, cx| {
                    p.note = None;
                    p.undo = None;
                    cx.notify();
                })))
        });
        div()
            .id("jobs")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.back(window, cx)))
            .flex()
            .size_full()
            .justify_center()
            .child(
                div()
                    .flex()
                    .flex_col()
                    .w_full()
                    .max_w(px(820.))
                    .h_full()
                    .pt(tokens::SPACE_16)
                    .children(status.filter(|s| !s.is_empty()).map(|s| muted(s, &c)))
                    .children(note)
                    .child(
                        div()
                            .id("jobs-scroll")
                            .flex_1()
                            .min_h_0()
                            .overflow_y_scroll()
                            .child(body),
                    ),
            )
    }
}
