// How Routines draws: the job list with each row's actions, and a job's page.
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};
use serde_json::Value;

use super::rules::{
    DAYS, KINDS, account_label, can_run_now, describe, failed_run, job_account, job_name, next_text, parse_schedule,
    row_line, run_cost, run_meta, run_opened, run_title, runs_of, tasks_of,
};
use super::{Back, CONTEXT, EditPrompt, Jobs, New, PAGE, Part, Remove, RunNow, Switch, time_of};
use crate::hub::long::{card_row, in_column};
use crate::hub::meetings::list::{line, muted};
use crate::hub::rows::{key, written};
use crate::hub::tasks::parts::task_title;
use crate::theme::Colors;
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, dialog, keys, kit, tokens};
use crate::time::now_ms;

const RUNS: &str = "runs";
const TASKS: &str = "tasks";

// The enabled switch, kept from opening the row it sits in.
fn switch(
    id: impl Into<SharedString>,
    label: impl Into<SharedString>,
    on: bool,
    f: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    c: &Colors,
) -> Stateful<Div> {
    kit::toggle(ElementId::Name(id.into()), label, on, c).on_click(move |e, w, cx| {
        cx.stop_propagation();
        f(e, w, cx);
    })
}

fn entry(
    label: &'static str,
    icon: &'static str,
    cx: &Context<Jobs>,
    run: impl Fn(&mut Jobs, &mut Window, &mut Context<Jobs>) + 'static,
) -> Entry {
    let me = cx.entity().downgrade();
    Entry::new(label, icon, move |window, cx| {
        let _ = me.update(cx, |p, cx| run(p, window, cx));
    })
}

fn delete_entry(j: &Row, cx: &Context<Jobs>) -> Entry {
    let row = j.clone();
    entry("Delete", "trash", cx, move |p, window, cx| {
        p.ask_delete(&row, window, cx)
    })
    .danger()
}

// The keys that act on one routine, on its row in the list and anywhere on its page.
fn with_keys<E: InteractiveElement>(el: E, j: &Row, cx: &Context<Jobs>) -> E {
    let (run, flip, delete) = (j.clone(), j.clone(), j.clone());
    el.on_action(cx.listener(move |p, _: &RunNow, _, cx| p.run_now(&run, cx)))
        .on_action(cx.listener(move |p, _: &Switch, _, cx| p.flip(&flip, cx)))
        .on_action(cx.listener(move |p, _: &Remove, window, cx| p.ask_delete(&delete, window, cx)))
}

// An opened run's title over when it ran, on as many lines as it takes.
fn whole(title: String, meta: String, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .gap(tokens::LINE)
        .child(div().text_color(c.fg_strong).child(title))
        .child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(meta))
}

impl Jobs {
    fn job_row(&self, j: &Row, runs: &[Row], menu: Rc<Vec<Entry>>, cx: &mut Context<Self>) -> kit::Stop {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let meta = row_line(j, runs, now, &self.hub.read(cx).paused);
        let failed = failed_run(j, runs, now).is_some();
        let can_run = can_run_now(j, text(j, "prompt"), runs, now);
        let on = num(j, "enabled") != 0;
        let k = key(j);
        let (open, run, flip) = (j.clone(), j.clone(), j.clone());
        let row = kit::stop(kit::row(SharedString::from(format!("job-{k}")), &c), &c, cx);
        with_keys(row, j, cx)
            .child(kit::lines(job_name(j), Some(meta), &c).when(!on, |d| d.opacity(tokens::OFF)))
            .when(can_run, |d| {
                d.child(
                    kit::hover_button(SharedString::from(format!("job-run-{k}")), "Run now", "play", &c)
                        .tip("Run now")
                        .on_click(cx.listener(move |p, _, _, cx| {
                            cx.stop_propagation();
                            p.run_now(&run, cx);
                        })),
                )
            })
            .child(menu::button(&k, menu))
            .children(failed.then(|| kit::pill("Failed", c.err)))
            .child(switch(
                format!("job-on-{k}"),
                job_name(j),
                on,
                cx.listener(move |p, _, _, cx| p.flip(&flip, cx)),
                &c,
            ))
            .on_click(cx.listener(move |p, _, window, cx| p.open_job(&open, window, cx)))
    }

    fn row_menu(j: &Row, runs: &[Row], cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let mut out = Vec::new();
        if can_run_now(j, text(j, "prompt"), runs, now_ms()) {
            let row = j.clone();
            out.push(entry("Run now", "play", cx, move |p, _, cx| p.run_now(&row, cx)));
        }
        out.push(delete_entry(j, cx));
        Rc::new(out)
    }

    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        kit::title_bar("Routines", None, &c).child(
            kit::primary("job-new", "New routine", "add", &c)
                .tip("Add a routine (n)")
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
                let menu = Self::row_menu(j, runs, cx);
                let row = p.job_row(j, runs, menu.clone(), cx).into_any_element();
                let row = card_row(row, i == 0, i + 1 == n, Some(kit::ROW_PAD), &c);
                in_column(menu::on_right_click(&key(j), row, menu), px(0.))
            } else if p.hub.read(cx).tables.contains_key("jobs") {
                let text = "A routine runs a prompt on a schedule, can add tasks, and sends you the result.";
                in_column(
                    p.hub.read(cx).empty_state("history", "No routines yet", text, &c),
                    px(0.),
                )
            } else {
                in_column(kit::loading("jobs-loading", 6), px(0.))
            };
            el.when(i + 1 == n, |d| d.pb(tokens::SPACE_48)).into_any_element()
        }))
    }

    // The schedule in one line, which opens to its choices.
    fn when_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let schedule = j.get("schedule").and_then(Value::as_str);
        let s = parse_schedule(schedule);
        let hub = self.hub.read(cx);
        let next = next_text(j, hub.rows("runs"), now_ms(), &hub.paused);
        let clash = match s.kind.as_str() {
            "hourly" => None,
            "custom" => self.line(Part::Custom, j, cx),
            _ => self.line(Part::Time, j, cx),
        };
        let open = self.when_open || clash.is_some();
        let row = kit::stop(kit::row("job-when", &c), &c, cx)
            .child(kit::cut(describe(schedule)).flex_1().min_w_0().text_color(c.fg_strong))
            .children(next.map(|n| kit::meta(n, c.fg_muted)))
            .child(kit::icon(
                if open { "chevron-down" } else { "chevron-right" },
                tokens::ICON,
                c.fg_muted,
            ))
            .on_click(cx.listener(|p, _, _, cx| p.toggle_when(cx)));
        let mut card = kit::card(&c).child(kit::round_ends(row, true, !open));
        if open {
            card = card
                .child(div().h(tokens::LINE).bg(c.border))
                .child(self.choices(j, &s.kind, &s.day, clash, cx));
        }
        kit::group(kit::section("When", &c), card)
    }

    fn choices(&self, j: &Row, kind: &str, day: &str, clash: Option<Div>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let kinds = KINDS.iter().map(|(k, label)| {
            let row = j.clone();
            kit::chip(SharedString::from(format!("job-kind-{k}")), *label, kind == *k, &c)
                .on_click(cx.listener(move |p, _, window, cx| p.set_schedule(&row, k, None, window, cx)))
        });
        let days = DAYS.iter().map(|d| {
            let row = j.clone();
            kit::chip(SharedString::from(format!("job-day-{d}")), *d, day == *d, &c)
                .on_click(cx.listener(move |p, _, window, cx| p.set_schedule(&row, "weekly", Some(d), window, cx)))
        });
        let chips = || div().flex().flex_wrap().gap(tokens::SPACE_6);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .px(kit::ROW_PAD)
            .py(tokens::SPACE_12)
            .child(chips().children(kinds))
            .when(kind == "weekly", |d| d.child(chips().children(days)))
            .when(kind == "custom", |d| d.child(Input::new(&self.custom.input).small()))
            .when(kind != "custom" && kind != "hourly", |d| {
                d.child(div().w(px(104.)).child(Input::new(&self.time.input).small()))
            })
            .children(clash)
    }

    // Under a field that was typed in while the job changed elsewhere.
    fn line(&self, part: Part, j: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let schedule = text(j, "schedule");
        let pick = cx.listener(move |p, pick, window, cx| p.settle(part, *pick, window, cx));
        let from = |field| written(j, field, now_ms());
        match part {
            Part::Name => self
                .name
                .line("job-name-line", text(j, "name"), &from("name"), pick, &c, cx),
            Part::Prompt => self
                .prompt
                .line("job-prompt-line", text(j, "prompt"), &from("prompt"), pick, &c, cx),
            Part::Time => self
                .time
                .line("job-time-line", &time_of(schedule), &from("schedule"), pick, &c, cx),
            Part::Custom => self
                .custom
                .line("job-custom-line", schedule, &from("schedule"), pick, &c, cx),
        }
    }

    // The line that shows the rest of a part, for one that is folded.
    fn all_row(&self, part: &'static str, n: usize, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        if n <= self.shown(part, n) {
            return None;
        }
        let row = kit::show_all(SharedString::from(format!("job-all-{part}")), n, &c).pl(kit::ROW_PAD);
        let row = kit::stop(row, &c, cx).on_click(cx.listener(move |p, _, _, cx| p.show_all(part, cx)));
        Some(row.into_any_element())
    }

    fn shown(&self, part: &str, n: usize) -> usize {
        if self.unfolded.contains(part) {
            n
        } else {
            n.min(kit::FOLD)
        }
    }

    // One run, and what it wrote and cost while it is open.
    fn run_el(&self, r: &Row, first: bool, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let id = text(r, "id").to_string();
        let open = self.runs_open.contains(&id);
        let (title, output) = run_opened(r);
        let cost = run_cost(r);
        let failed = !matches!(text(r, "status"), "running" | "ok");
        let el_id = SharedString::from(format!("run-{id}"));
        let opens = !text(r, "output").trim().is_empty() || cost.is_some();
        let row = if opens {
            kit::stop(kit::row(el_id, &c), &c, cx)
                .on_click(cx.listener(move |p, _, _, cx| p.toggle_run(id.clone(), cx)))
        } else {
            kit::still_row(el_id).into()
        };
        let row = row
            .child(if open {
                whole(title, run_meta(r, now_ms()), &c)
            } else {
                kit::lines(run_title(r), Some(run_meta(r, now_ms())), &c)
            })
            .children(failed.then(|| kit::pill("Failed", c.err)))
            .when(opens, |d| {
                d.child(kit::icon(
                    if open { "chevron-down" } else { "chevron-right" },
                    tokens::ICON,
                    c.fg_muted,
                ))
            });
        // What is written in the title in full leaves nothing to show under it.
        if !open || (output.is_empty() && cost.is_none()) {
            return row.into_any_element();
        }
        div()
            .child(kit::round_ends(row, first, false))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_8)
                    .px(kit::ROW_PAD)
                    .pt(tokens::SPACE_4)
                    .pb(tokens::SPACE_12)
                    .text_color(c.fg)
                    .when(!output.is_empty(), |d| {
                        d.child(
                            div().children(
                                output
                                    .lines()
                                    .map(|l| div().min_h(tokens::LINE_SMALL).child(l.to_string())),
                            ),
                        )
                    })
                    .children(cost.map(|cost| {
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(format!("Cost {cost}"))
                    })),
            )
            .into_any_element()
    }

    // None before the first run.
    fn runs_el(&self, j: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let runs: Vec<Row> = runs_of(self.hub.read(cx).rows("runs"), j)
            .into_iter()
            .cloned()
            .collect();
        if runs.is_empty() {
            return None;
        }
        let shown = runs.iter().take(self.shown(RUNS, runs.len())).enumerate();
        let mut rows: Vec<AnyElement> = shown.map(|(i, r)| self.run_el(r, i == 0, cx)).collect();
        rows.extend(self.all_row(RUNS, runs.len(), cx));
        Some(kit::group(kit::section("Runs", &c), kit::list(rows, kit::ROW_PAD, &c)))
    }

    fn tasks_el(&self, j: &Row, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let tasks: Vec<(String, bool)> = tasks_of(self.hub.read(cx).rows("items"), j)
            .iter()
            .map(|t| (task_title(t), text(t, "status") == "done"))
            .collect();
        if tasks.is_empty() {
            return None;
        }
        let n = tasks.len();
        let shown = tasks.into_iter().take(self.shown(TASKS, n)).enumerate();
        let mut rows: Vec<AnyElement> = shown
            .map(|(i, (title, done))| {
                kit::still_row(("job-task", i))
                    .child(kit::lines(title, None, &c))
                    .children(done.then(|| kit::end("Done", c.fg_muted)))
                    .into_any_element()
            })
            .collect();
        rows.extend(self.all_row(TASKS, n, cx));
        Some(kit::group(
            kit::section("Tasks it added", &c),
            kit::list(rows, kit::ROW_PAD, &c),
        ))
    }

    // Back, then the name with Run now, the switch and the menu.
    fn page_head(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let can_run = can_run_now(j, &self.prompt.text(cx), self.hub.read(cx).rows("runs"), now_ms());
        let on = num(j, "enabled") != 0;
        let (run, flip) = (j.clone(), j.clone());
        let clash = self.line(Part::Name, j, cx);
        let title = if self.renaming || clash.is_some() {
            let field = Input::new(&self.name.input).text_size(tokens::TEXT_LARGE_TITLE);
            div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(div().flex_1().min_w(px(160.)).child(Styled::h(field, tokens::ROW_H)))
        } else {
            kit::title_bar(job_name(j), None, &c)
        };
        let more = vec![
            entry("Rename", "edit", cx, |p, window, cx| p.rename(window, cx)),
            delete_entry(j, cx),
        ];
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
                title
                    .child(if can_run {
                        kit::primary("job-page-run", "Run now", "play", &c)
                            .tip("Run it once (r)")
                            .on_click(cx.listener(move |p, _, _, cx| p.run_now(&run, cx)))
                    } else {
                        kit::primary_off("job-page-run", "Run now", "play", &c)
                    })
                    .child(
                        switch(
                            "job-page-on",
                            "On",
                            on,
                            cx.listener(move |p, _, _, cx| p.flip(&flip, cx)),
                            &c,
                        )
                        .tip(if on { "Turn off (o)" } else { "Turn on (o)" }),
                    )
                    .child(menu::more("job-more", more)),
            )
            .children(clash)
    }

    fn prompt_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let quiet = num(j, "quiet") != 0;
        let repo = text(j, "repo").to_string();
        let place = if repo.is_empty() {
            format!("Runs on {}", account_label(job_account(j)))
        } else {
            let repo = crate::hub::board::rules::repo_name(&repo);
            format!("Runs in a new worktree of {repo}. Nothing is pushed until you approve it")
        };
        let q = j.clone();
        let card = kit::card(&c)
            .p(tokens::SPACE_8)
            .gap(tokens::SPACE_4)
            .child(Textarea::new(&self.prompt.input))
            .children(self.line(Part::Prompt, j, cx))
            .child(muted(place, &c))
            .when(repo.is_empty(), |d| {
                d.child(
                    line("job-quiet", "Only push when it found something", None, &c).child(switch(
                        "job-quiet-switch",
                        "Only push when it found something",
                        quiet,
                        cx.listener(move |p, _, _, cx| p.set_quiet(&q, !quiet, cx)),
                        &c,
                    )),
                )
            });
        kit::group(kit::section("Prompt", &c), card)
    }

    fn page_el(&self, j: &Row, cx: &mut Context<Self>) -> Div {
        kit::body()
            .child(self.when_el(j, cx))
            .children(self.runs_el(j, cx))
            .child(self.prompt_el(j, cx))
            .children(self.tasks_el(j, cx))
    }

    fn question(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let row = self.deleting.clone()?;
        let ask = dialog::dialog(
            "job-delete",
            format!("Delete {}?", job_name(&row)),
            "It stops running, and its runs no longer show.",
            "Delete",
            cx.listener(move |p, _, window, cx| {
                p.deleting = None;
                p.remove(&row, window, cx);
            }),
            cx.listener(|p, _, _, cx| {
                p.deleting = None;
                cx.notify();
            }),
        );
        Some(ask.deletes().into_any_element())
    }
}

impl Render for Jobs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let job = self.job(cx);
        let (body, scroll) = match &job {
            Some(j) => {
                let scroll = self.page.show(self.open.as_deref().unwrap_or_default(), true).clone();
                let page = kit::page("job-page", self.page_el(j, cx)).track_scroll(&scroll);
                (kit::held(self.page_head(j, cx), page), Some(scroll))
            }
            None => (kit::held(self.head_el(cx), self.list_el(cx)), None),
        };
        let note = self.note.clone().map(|n| {
            let undo = self.undo.is_some().then(|| {
                kit::action("jobs-undo", "Undo", "history", &c).on_click(cx.listener(|p, _, _, cx| p.undo_last(cx)))
            });
            let close =
                kit::icon_button("jobs-note-close", "Close", "close", &c).on_click(cx.listener(|p, _, _, cx| {
                    p.note = None;
                    p.undo = None;
                    cx.notify();
                }));
            kit::note(n, c.fg_strong, undo.into_iter().chain([close]).collect(), &c)
        });
        let context = if job.is_some() { PAGE } else { CONTEXT };
        let root = keys::over(div().id("jobs"), context, scroll.as_ref());
        let root = match &job {
            Some(j) => {
                with_keys(root, j, cx).on_action(cx.listener(|p, _: &EditPrompt, window, cx| p.edit_prompt(window, cx)))
            }
            None => root.on_action(cx.listener(|p, _: &New, window, cx| p.add(window, cx))),
        };
        root.track_focus(&self.focus)
            .on_action(cx.listener(|p, _: &Back, window, cx| p.escape(window, cx)))
            .on_action(cx.listener(|p, _: &gpui_kit::component::input::Escape, window, cx| p.escape(window, cx)))
            .size_full()
            .child(kit::noted(body, note))
            .children(self.question(cx))
    }
}
