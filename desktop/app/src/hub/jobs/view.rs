// How Routines draws: the job list with each row's actions, and a job's page.
use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::component::tooltip::Tooltip;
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
use crate::theme::{Theme, kit, tokens};

fn pill(label: String, color: Hsla) -> Div {
    kit::pill(label, color)
}

// A card section of the job page: its label row over its body.
fn card_sec(head: Div, c: &Colors) -> Div {
    kit::card(c).p(tokens::SPACE_8).gap(tokens::SPACE_4).child(head)
}

// The enabled switch, kept from opening the row it sits in.
fn switch(
    id: impl Into<SharedString>,
    on: bool,
    f: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    c: &Colors,
) -> Stateful<Div> {
    kit::toggle(ElementId::Name(id.into()), on, c).on_click(move |e, w, cx| {
        cx.stop_propagation();
        f(e, w, cx);
    })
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
        let dot = match state.as_ref().map(|b| b.status) {
            Some("running") => c.accent,
            Some("failed") => c.err,
            Some("waiting") => c.warn,
            _ if on => c.ok,
            _ => c.border_strong,
        };
        kit::row(SharedString::from(format!("job-{k}")), &c)
            .child(
                div()
                    .flex()
                    .flex_none()
                    .w(px(18.))
                    .justify_center()
                    .child(div().size(px(8.)).rounded_full().bg(dot)),
            )
            .child(kit::lines(job_name(j), Some(meta), &c).when(!on, |d| d.opacity(0.6)))
            .children(
                state
                    .filter(|s| matches!(s.status, "running" | "failed" | "waiting"))
                    .map(|s| badge_el(&s, &c)),
            )
            .child(
                kit::icon_button(SharedString::from(format!("job-run-{k}")), "play", &c)
                    .when(!can_run, |d| d.opacity(0.35).cursor_default())
                    .tooltip(|w, cx| Tooltip::new("Run now").build(w, cx))
                    .on_click(cx.listener(move |p, _, _, cx| {
                        cx.stop_propagation();
                        if can_run {
                            p.run_now(&run, cx);
                        }
                    })),
            )
            .child(
                kit::hover_button(SharedString::from(format!("job-del-{k}")), "trash", &c)
                    .tooltip(|w, cx| Tooltip::new("Delete").build(w, cx))
                    .on_click(cx.listener(move |p, _, window, cx| {
                        cx.stop_propagation();
                        p.remove(&del, window, cx);
                    })),
            )
            .child(switch(
                format!("job-on-{k}"),
                on,
                cx.listener(move |p, _, _, cx| p.enable(&flip, !on, cx)),
                &c,
            ))
            .on_click(cx.listener(move |p, _, window, cx| p.open_job(&open, window, cx)))
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let jobs = self.jobs(cx);
        let active = jobs.iter().filter(|j| num(j, "enabled") != 0).count();
        let rows: Vec<AnyElement> = jobs.iter().map(|j| self.job_row(j, cx).into_any_element()).collect();
        div()
            .flex()
            .flex_col()
            .gap(px(24.))
            .child(
                kit::title_bar("Routines", Some(format!("{active} of {} on", jobs.len())), &c).child(
                    kit::primary("job-new", "New job", "add", &c)
                        .on_click(cx.listener(|p, _, window, cx| p.add(window, cx))),
                ),
            )
            .child(if jobs.is_empty() {
                kit::empty(
                    "No jobs yet. A job runs a prompt on a schedule, can add tasks, and sends you the result",
                    &c,
                )
            } else {
                kit::list(rows, px(44.), &c)
            })
    }

    fn when_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let s = parse_schedule(j.get("schedule").and_then(Value::as_str));
        let hub = self.hub.read(cx);
        let note = row_note(j, hub.rows("runs"), now_ms(), &hub.paused);
        let kinds = KINDS.iter().map(|(k, label)| {
            let row = j.clone();
            kit::chip(SharedString::from(format!("job-kind-{k}")), *label, s.kind == *k, &c)
                .on_click(cx.listener(move |p, _, window, cx| p.set_schedule(&row, k, None, window, cx)))
        });
        let days = DAYS.iter().map(|d| {
            let row = j.clone();
            kit::chip(SharedString::from(format!("job-day-{d}")), *d, s.day == *d, &c)
                .on_click(cx.listener(move |p, _, window, cx| p.set_schedule(&row, "weekly", Some(d), window, cx)))
        });
        card_sec(header("When", &c), &c)
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_6)
                    .px(tokens::SPACE_8)
                    .children(kinds),
            )
            .when(s.kind == "weekly", |d| {
                d.child(
                    div()
                        .flex()
                        .flex_wrap()
                        .gap(tokens::SPACE_6)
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
        let mut sec = card_sec(
            header("Runs", &c).child(kit::pill(runs.len().to_string(), c.fg_muted)),
            &c,
        );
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
                        .hover(|d| d.bg(c.card_hover))
                        .child(kit::icon(
                            if open { "chevron-down" } else { "chevron-right" },
                            px(14.),
                            c.fg_muted,
                        ))
                        .on_click(cx.listener(move |p, _, _, cx| p.toggle_run(toggle.clone(), cx)))
                }),
            );
            if open && !output.is_empty() {
                sec = sec.child(
                    div()
                        .mx(tokens::SPACE_8)
                        .mb(tokens::SPACE_8)
                        .p(tokens::SPACE_12)
                        .rounded(tokens::R_DIALOG)
                        .bg(c.surf_bg)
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
            .gap(tokens::SPACE_16)
            .child(
                div().flex().child(
                    kit::action("job-back", "Routines", "arrow-left", &c)
                        .ml(-tokens::SPACE_8)
                        .on_click(cx.listener(|p, _, window, cx| p.back(window, cx))),
                ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_w_0()
                            .child(
                                div()
                                    .text_size(tokens::TEXT_LARGE_TITLE)
                                    .font_weight(FontWeight::BOLD)
                                    .child(Input::new(&self.name).appearance(false)),
                            )
                            .child(div().text_color(c.fg_muted).child(if text(j, "profile") == "work" {
                                "Work account"
                            } else {
                                "Personal account"
                            })),
                    )
                    .children(
                        state
                            .filter(|s| matches!(s.status, "running" | "failed" | "waiting"))
                            .map(|s| badge_el(&s, &c)),
                    )
                    .child(switch(
                        "job-page-on",
                        on,
                        cx.listener(move |p, _, _, cx| p.enable(&flip, !on, cx)),
                        &c,
                    ))
                    .child(
                        kit::icon_button("job-page-del", "trash", &c)
                            .tooltip(|w, cx| Tooltip::new("Delete").build(w, cx))
                            .on_click(cx.listener(move |p, _, window, cx| p.remove(&del, window, cx))),
                    )
                    .child(
                        kit::primary("job-page-run", "Run now", "play", &c)
                            .when(!can_run, |d| d.opacity(0.4).cursor_default())
                            .on_click(cx.listener(move |p, _, _, cx| {
                                if can_run {
                                    p.save_text(cx);
                                    p.run_now(&run, cx);
                                }
                            })),
                    ),
            )
            .child(self.when_el(j, cx))
            .child(
                card_sec(header("Prompt", &c), &c)
                    .child(div().px(tokens::SPACE_8).child(Textarea::new(&self.prompt)))
                    .child(muted(where_line, &c))
                    .when(repo.is_empty(), |d| {
                        d.child(
                            line("job-quiet", "Only push when it found something", None, &c).child(switch(
                                "job-quiet-switch",
                                quiet,
                                cx.listener(move |p, _, _, cx| p.set_quiet(&q, !quiet, cx)),
                                &c,
                            )),
                        )
                    }),
            )
            .child(self.runs_el(j, cx))
            .when(!tasks.is_empty(), |d| {
                d.child(
                    card_sec(
                        header("Tasks it added", &c).child(kit::pill(tasks.len().to_string(), c.fg_muted)),
                        &c,
                    )
                    .children(tasks.into_iter().enumerate().map(|(i, (t, done))| {
                        line(
                            SharedString::from(format!("job-task-{i}")),
                            t,
                            done.then(|| "Done".to_string()),
                            &c,
                        )
                    })),
                )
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
            .size_full()
            .child(kit::page(
                if self.open.is_some() { "job-page" } else { "jobs-list" },
                kit::column()
                    .gap(tokens::SPACE_12)
                    .children(status.filter(|s| !s.is_empty()).map(|s| muted(s, &c)))
                    .children(note)
                    .child(body),
            ))
    }
}
