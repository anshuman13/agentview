// How Routines draws: the job list with each row's actions, and a job's page.
use crate::theme::kit::Tip as _;
use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::Value;

use super::rules::{
    Badge, DAYS, KINDS, account_label, at, can_run_now, describe, job_account, job_name, job_state, parse_schedule,
    picked_account, row_note, run_meta, runs_of, tasks_of,
};
use super::{CONTEXT, Jobs, Part, time_of};
use crate::hub::long::{card_row, in_column};
use crate::hub::meetings::list::{header, line, muted};
use crate::hub::now_ms;
use crate::hub::rows::{key, shown_title};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};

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
    fn job_row(&self, j: &Row, runs: &[Row], cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let paused = &self.hub.read(cx).paused;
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
        let run_id = SharedString::from(format!("job-run-{k}"));
        kit::stop(kit::row(SharedString::from(format!("job-{k}")), &c), &c, cx)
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
            .child(if can_run {
                kit::icon_button(run_id, "play", &c)
                    .tip("Run now")
                    .on_click(cx.listener(move |p, _, _, cx| {
                        cx.stop_propagation();
                        p.run_now(&run, cx);
                    }))
            } else {
                kit::icon_button_off(run_id, "play", &c)
            })
            .child(
                kit::hover_button(SharedString::from(format!("job-del-{k}")), "trash", &c)
                    .tip("Delete")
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

    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let jobs = self.jobs(cx);
        let active = jobs.iter().filter(|(j, _)| num(j, "enabled") != 0).count();
        kit::title_bar("Routines", Some(format!("{active} of {} on", jobs.len())), &c).child(
            kit::primary("job-new", "New routine", "add", &c)
                .on_click(cx.listener(|p, _, window, cx| p.add(window, cx))),
        )
    }

    fn list_el(&self, cx: &mut Context<Self>) -> List {
        let jobs = self.jobs(cx);
        let mut rows: Vec<(String, Option<FocusHandle>)> = jobs.iter().map(|(j, _)| (key(j), None)).collect();
        if jobs.is_empty() {
            rows.push(("none".into(), None));
        }
        let n = rows.len();
        self.list.set(rows, None);
        self.list.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let c = Theme::of(cx).c;
            let el = if let Some((j, runs)) = jobs.get(i) {
                let row = p.job_row(j, runs, cx).into_any_element();
                in_column(card_row(row, i == 0, i + 1 == n, Some(px(44.)), &c), px(0.))
            } else {
                let none =
                    "No routines yet. A routine runs a prompt on a schedule, can add tasks, and sends you the result";
                in_column(kit::empty(none, &c), px(0.))
            };
            el.when(i + 1 == n, |d| d.pb(px(48.))).into_any_element()
        }))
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
                        .child(Input::new(&self.time.input).small()),
                )
                .children(self.line(Part::Time, j, cx))
            })
            .when(s.kind == "custom", |d| {
                d.child(div().px(tokens::SPACE_8).child(Input::new(&self.custom.input).small()))
                    .children(self.line(Part::Custom, j, cx))
            })
            .child(muted(describe(j.get("schedule").and_then(Value::as_str)), &c))
            .children(note.map(|n| muted(n, &c)))
    }

    // Under a field that was typed in while the job changed elsewhere.
    fn line(&self, part: Part, j: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let schedule = text(j, "schedule");
        let pick = cx.listener(move |p, mine, window, cx| p.settle(part, *mine, window, cx));
        match part {
            Part::Name => self.name.line("job-name-line", text(j, "name"), pick, &c, cx),
            Part::Prompt => self.prompt.line("job-prompt-line", text(j, "prompt"), pick, &c, cx),
            Part::Time => self.time.line("job-time-line", &time_of(schedule), pick, &c, cx),
            Part::Custom => self.custom.line("job-custom-line", schedule, pick, &c, cx),
        }
    }

    fn runs_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let runs: Vec<Row> = runs_of(self.hub.read(cx).rows("runs"), j)
            .into_iter()
            .cloned()
            .collect();
        let mut sec = card_sec(header("Runs", &c), &c);
        if runs.is_empty() {
            return sec.child(muted("No runs yet", &c));
        }
        for r in &runs {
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

    // Back, then the name, which is a field, with the switch and Run now.
    fn page_head(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let hub = self.hub.read(cx);
        let runs = hub.rows("runs");
        let state = job_state(j, runs, now, &hub.paused);
        let can_run = can_run_now(j, &self.prompt.text(cx), runs, now);
        let on = num(j, "enabled") != 0;
        let (run, flip, del) = (j.clone(), j.clone(), j.clone());
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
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
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(Input::new(&self.name.input).appearance(false)),
                            )
                            .children(self.line(Part::Name, j, cx))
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
                            .tip("Delete")
                            .on_click(cx.listener(move |p, _, window, cx| p.remove(&del, window, cx))),
                    )
                    .child(if can_run {
                        kit::primary("job-page-run", "Run now", "play", &c).on_click(cx.listener(move |p, _, _, cx| {
                            p.save_text(cx);
                            p.run_now(&run, cx);
                        }))
                    } else {
                        kit::primary_off("job-page-run", "Run now", "play", &c)
                    }),
            )
    }

    fn page_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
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
        let q = j.clone();
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(self.when_el(j, cx))
            .child(
                card_sec(header("Prompt", &c), &c)
                    .child(div().px(tokens::SPACE_8).child(Textarea::new(&self.prompt.input)))
                    .children(self.line(Part::Prompt, j, cx))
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
                    card_sec(header("Tasks it added", &c), &c).children(tasks.into_iter().enumerate().map(
                        |(i, (t, done))| {
                            line(
                                SharedString::from(format!("job-task-{i}")),
                                t,
                                done.then(|| "Done".to_string()),
                                &c,
                            )
                        },
                    )),
                )
            })
    }
}

impl Render for Jobs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let body = match self.job(cx) {
            Some(j) => {
                let page = kit::page("job-page", kit::body().child(self.page_el(&j, cx)))
                    .track_scroll(self.page.show(self.open.as_deref().unwrap_or_default(), true));
                kit::held(self.page_head(&j, cx), page).into_any_element()
            }
            None => kit::held(self.head_el(cx), self.list_el(cx)).into_any_element(),
        };
        let note = self.note.clone().map(|n| {
            let undo = self.undo.is_some().then(|| {
                kit::action("jobs-undo", "Undo", "history", &c).on_click(cx.listener(|p, _, _, cx| p.undo_last(cx)))
            });
            let close = kit::icon_button("jobs-note-close", "close", &c).on_click(cx.listener(|p, _, _, cx| {
                p.note = None;
                p.undo = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, undo.into_iter().chain([close]).collect(), &c)
        });
        keys::over(div().id("jobs"), CONTEXT, None)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.back(window, cx)))
            .size_full()
            .child(kit::noted(body, note))
    }
}
