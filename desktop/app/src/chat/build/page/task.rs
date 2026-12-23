// A task in the place of the conversation: its goal, what is done, what its agent does now, everything it did and a
// message to it.
use std::cell::Cell;
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::component::ElementExt;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::running::small;
use super::{BuildPage, Log, rules};
use crate::chat::transcript::rows::{Row, rows, said, step_label};
use crate::chat::transcript::timeline;
use crate::format::plural;
use crate::protocol::{BuildAct, BuildNeeds, BuildState, BuildTask, BuildTry, ChatEvent, Sending, TaskState};
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, kit, tokens};

// What shows of a message in the log before Show all: the brief of a task is long.
const SHORT: usize = 400;

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    input: Entity<InputState>,
    // The text in the field is of another task, or was sent. It goes at the next draw, which has the window.
    stale: Rc<Cell<bool>>,
    sent: bool,
    // Everything the agent did shows.
    whole: bool,
    // The keys of the open folds and long messages in it.
    open: HashSet<String>,
    // Start over was clicked and asks first.
    asks: bool,
    _sub: Subscription,
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Message this task"));
        let sub = cx.subscribe(&input, |p: &mut BuildPage, _, e: &InputEvent, cx| match e {
            InputEvent::PressEnter { .. } => p.send_message(cx),
            InputEvent::Change if p.task_state.sent => {
                p.task_state.sent = false;
                cx.notify();
            }
            _ => {}
        });
        Self {
            input,
            stale: Rc::default(),
            sent: false,
            whole: false,
            open: HashSet::new(),
            asks: false,
            _sub: sub,
        }
    }

    // For another task or chat.
    pub fn clear(&mut self) {
        self.stale.set(true);
        (self.sent, self.whole, self.asks) = (false, false, false);
        self.open.clear();
    }
}

impl BuildPage {
    // n: the place of a task, or of a step over 1000. The panel gives it its height: it scrolls by itself and may keep
    // a foot.
    pub(super) fn task_body(&self, n: u32, log: &Log, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let task = self.task_of(n);
        let live = self.tries(n).last().is_some_and(|t| t.end.is_none());
        let goal = self.goal_of(n).map(|g| block("Goal", para(g, c), c));
        let asks = self.needs_of(n).map(|needs| block("It asks", asked(needs, c), c));
        // An earlier agent session says nothing of how far the task is now.
        let done = if log.attempt.is_none() {
            so_far(&log.events)
        } else {
            Vec::new()
        };
        let done = (!done.is_empty()).then(|| {
            let lines = done.into_iter().map(|(done, text)| step_done(done, text, c));
            block(
                "So far",
                div().flex().flex_col().gap(tokens::SPACE_4).children(lines),
                c,
            )
        });
        let builds = task.is_none_or(|t| t.state == TaskState::Building) && self.needs_of(n).is_none();
        let now = (live && builds).then(|| self.now_block(n, log, c, cx));
        let result = task.and_then(|t| self.result_block(t, c, cx));
        let column = div()
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_16)
            .p(tokens::SPACE_16)
            .children(self.about(n, c))
            .children(goal)
            .children(asks)
            .children(done)
            .children(now)
            .children(result)
            .children(self.task_acts(n, c, cx))
            .child(self.log_block(n, log, live, c, cx));
        let over = self.task_state.asks.then(|| Self::start_over_dialog(n, cx));
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .child(
                div()
                    .id("build-task")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.side_scroll)
                    .child(column),
            )
            .children(self.takes_message(n).then(|| self.message_foot(c, cx)))
            .children(over)
            .into_any_element()
    }

    // "Form to pick items and a reason · Merging · 4m".
    fn about(&self, n: u32, c: &Colors) -> Option<Div> {
        let view = self.view.as_ref()?;
        let part = view.parts.iter().find(|p| p.tasks.contains(&n));
        let part = part.map(|p| p.name.clone()).filter(|name| !name.is_empty());
        // What its agent does stands under Now.
        let state = self
            .task_of(n)
            .filter(|t| t.state != TaskState::Building || t.request.is_some())
            .map(|t| self.task_doing(t, view));
        let words: Vec<String> = [part, state, Some(self.worked(n))]
            .into_iter()
            .flatten()
            .filter(|w| !w.is_empty())
            .collect();
        (!words.is_empty()).then(|| small(words.join(" · "), c))
    }

    // What has to be true when the task is done, as the plan says. One that was added later has none.
    fn goal_of(&self, n: u32) -> Option<String> {
        let mut tasks = self.plan_on()?.parts.iter().flat_map(|p| &p.tasks);
        let task = tasks.find(|t| t.n == n)?;
        let goal = if task.done.is_empty() { &task.what } else { &task.done };
        (!goal.is_empty()).then(|| goal.clone())
    }

    fn needs_of(&self, n: u32) -> Option<&BuildNeeds> {
        if let Some(t) = self.task_of(n) {
            return t.needs.as_ref();
        }
        let view = self.view.as_ref()?;
        view.steps.iter().find(|s| s.n == n)?.needs.as_ref()
    }

    fn now_block(&self, n: u32, log: &Log, c: &Colors, cx: &Context<Self>) -> Div {
        let events: &[ChatEvent] = if log.attempt.is_none() { &log.events } else { &[] };
        let read = || rules::last_step(events, &self.cwd(cx));
        let doing = self.latest(n).map(str::to_owned).or_else(read);
        let changed = files_changed(events);
        // Without the first events the count would be too low.
        let changed = (changed > 0 && log.earlier == 0).then(|| format!("{} changed", plural(changed, "file")));
        let body = para(doing.unwrap_or_else(|| "Working".into()).replace('\n', " "), c)
            .children(changed.map(|text| small(text, c)));
        block("Now", body, c)
    }

    // What its agent says it did, and its commits.
    fn result_block(&self, t: &BuildTask, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let summary = t.summary.clone().filter(|s| !s.is_empty());
        if summary.is_none() && t.commits.is_empty() {
            return None;
        }
        let commits = t.commits.iter().map(|hash| {
            let short: String = hash.chars().take(7).collect();
            let hash = hash.clone();
            let id = ElementId::Name(format!("build-task-commit-{hash}").into());
            kit::action(id, short, "git-commit", c)
                .tip("Show the changes")
                .on_click(cx.listener(move |p, _, _, cx| {
                    let (from, to) = (format!("{hash}^"), hash.clone());
                    p.store.update(cx, |s, cx| s.show_range(from, to, cx));
                }))
        });
        let commits = div().flex().flex_wrap().ml(-tokens::SPACE_8).children(commits);
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .children(summary.map(|s| timeline::markdown(&format!("build-task-summary-{}", t.n), &s)))
            .child(commits);
        Some(block("What it did", body, c))
    }

    // Start over and Set aside, while the task is open and its work is not being merged.
    fn task_acts(&self, n: u32, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let t = self.task_of(n)?;
        let merges = matches!(t.state, TaskState::Merging | TaskState::Checking);
        if !self.takes_message(n) || merges {
            return None;
        }
        let over = (!t.tries.is_empty()).then(|| {
            kit::button("build-task-over", "Start over", c)
                .debug_selector(|| "build-task-over".into())
                .on_click(cx.listener(|p, _, _, cx| {
                    p.task_state.asks = true;
                    cx.notify();
                }))
        });
        let aside = (t.state != TaskState::Aside).then(|| {
            kit::button("build-task-aside", "Set aside", c)
                .debug_selector(|| "build-task-aside".into())
                .tip("The build goes on and ends without it")
                .on_click(cx.listener(move |p, _, _, cx| p.tell(BuildAct::SetAside { task: n }, cx)))
        });
        if over.is_none() && aside.is_none() {
            return None;
        }
        Some(
            div()
                .flex()
                .flex_wrap()
                .gap(tokens::SPACE_8)
                .children(over)
                .children(aside),
        )
    }

    fn start_over_dialog(n: u32, cx: &Context<Self>) -> impl IntoElement + use<> {
        kit::dialog(
            "build-task-over-ask",
            "Start this task over?",
            "Its agent stops, and a new one gets the task. It does not know what this one did.",
            "Start over",
            cx.listener(move |p, _, _, cx| {
                p.task_state.asks = false;
                p.tell(BuildAct::StartOver { task: n }, cx);
                cx.notify();
            }),
            cx.listener(|p, _, _, cx| {
                p.task_state.asks = false;
                cx.notify();
            }),
        )
    }

    fn log_block(&self, n: u32, log: &Log, live: bool, c: &Colors, cx: &Context<Self>) -> Div {
        let whole = self.task_state.whole;
        let hover = c.fg_strong;
        let head = small("Everything the agent did", c)
            .id("build-task-log")
            .debug_selector(|| "build-task-log".into())
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .cursor_pointer()
            .hover(move |d| d.text_color(hover))
            .child(kit::icon(
                if whole { "chevron-down" } else { "chevron-right" },
                px(12.),
                c.fg_muted,
            ))
            .on_click(cx.listener(|p, _, _, cx| {
                p.task_state.whole = !p.task_state.whole;
                cx.notify();
            }));
        let failed = log.failed.clone().map(|why| {
            let retry = kit::button("build-task-retry", "Retry", c).on_click(cx.listener(|p, _, _, cx| p.load_log(cx)));
            kit::failed(why, Some(retry), c)
        });
        let block = div().flex().flex_col().gap(tokens::SPACE_8).child(head);
        if !whole {
            // A task that has not started has nothing to read, which is no failure.
            return block.children(failed.filter(|_| !self.tries(n).is_empty()));
        }
        if self.tries(n).is_empty() {
            return block.child(small("Its agent has not started yet", c));
        }
        let body = match failed {
            Some(failed) if log.events.is_empty() => vec![failed.into_any_element()],
            _ if !log.read => vec![kit::loading("build-task-loading", 4).into_any_element()],
            failed => failed
                .map(IntoElement::into_any_element)
                .into_iter()
                .chain(self.log_rows(log, live && log.attempt.is_none(), c, cx))
                .collect(),
        };
        block.children(self.tries_bar(n, log, c, cx)).children(body)
    }

    // Its agent sessions, when it had more than one.
    fn tries_bar(&self, n: u32, log: &Log, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let tries = self.tries(n);
        let last = tries.last().filter(|_| tries.len() > 1)?.n;
        let shown = log.attempt.unwrap_or(last);
        let chips = tries.iter().map(|t| {
            // The last one goes on while it is on show.
            let pick = (t.n != last).then_some(t.n);
            kit::chip(("build-try", t.n), try_name(t), t.n == shown, c)
                .on_click(cx.listener(move |p, _, _, cx| p.show_attempt(pick, cx)))
        });
        Some(div().flex().flex_wrap().gap(tokens::SPACE_4).children(chips))
    }

    fn log_rows(&self, log: &Log, live: bool, c: &Colors, cx: &Context<Self>) -> Vec<AnyElement> {
        let earlier = (log.earlier > 0).then(|| {
            kit::more_link("build-task-earlier", "Show earlier", c)
                .on_click(cx.listener(|p, _, _, cx| p.load_older(cx)))
                .into_any_element()
        });
        let cwd = self.cwd(cx);
        let rows = rows(&log.events, live, &self.task_state.open);
        let drawn = rows.iter().filter_map(|r| self.log_row(r, &log.events, &cwd, c, cx));
        let out: Vec<AnyElement> = earlier.into_iter().chain(drawn).collect();
        if out.is_empty() {
            return vec![small("Nothing to show yet", c).into_any_element()];
        }
        out
    }

    fn log_row(
        &self,
        row: &Row,
        events: &[ChatEvent],
        cwd: &str,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<AnyElement> {
        if let Some(fold) = &row.fold {
            let failed = (fold.failed > 0).then(|| {
                div()
                    .flex_none()
                    .text_color(c.err)
                    .child(format!("· {} failed", fold.failed))
            });
            let head = self
                .toggle(&row.key, c, cx)
                .child(kit::icon(
                    if fold.open { "chevron-down" } else { "chevron-right" },
                    px(12.),
                    c.fg_muted,
                ))
                .child(div().min_w_0().child(fold.words.clone()))
                .children(failed);
            return Some(head.into_any_element());
        }
        let line = |text: String| small(text, c).pl(tokens::SPACE_16).into_any_element();
        Some(match events.get(row.event)? {
            ChatEvent::User { text, .. } => self.your_words(&row.key, text, c, cx),
            ChatEvent::Assistant { text, .. } => {
                timeline::markdown(&format!("build-log-{}", row.key), &said(text)).into_any_element()
            }
            ChatEvent::ToolUse {
                name, input, summary, ..
            } => {
                let (tool, object) = step_label(name, input, summary, cwd);
                line(format!("{tool} {}", object.replace('\n', " ")))
            }
            ChatEvent::Blocked { reason, .. } => line(format!("Blocked: {reason}")),
            ChatEvent::System { text, error, .. } => {
                let tone = if *error { c.err } else { c.fg_muted };
                small(text.clone(), c).text_color(tone).into_any_element()
            }
            ChatEvent::Result { text, stopped, .. } => {
                let text = if *stopped { "Stopped".to_owned() } else { text.clone() };
                small(text, c).into_any_element()
            }
            _ => return None,
        })
    }

    // A message to the agent. Of a long one, such as the brief of the task, only the start shows.
    fn your_words(&self, key: &str, text: &str, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let cut = text.char_indices().nth(SHORT).map(|(i, _)| i);
        let Some(cut) = cut else {
            return timeline::user(text, false, Sending::Taken, c);
        };
        let open = self.task_state.open.contains(key);
        let shown = if open {
            text.to_owned()
        } else {
            format!("{}…", text[..cut].trim_end())
        };
        let more = self
            .toggle(key, c, cx)
            .justify_end()
            .child(if open { "Show less" } else { "Show all" });
        div()
            .flex()
            .flex_col()
            .child(timeline::user(&shown, false, Sending::Taken, c))
            .child(more)
            .into_any_element()
    }

    // A muted line that opens and closes what `key` names.
    fn toggle(&self, key: &str, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let (id, hover) = (key.to_owned(), c.fg_strong);
        div()
            .id(ElementId::Name(format!("build-log-open-{key}").into()))
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .cursor_pointer()
            .hover(move |d| d.text_color(hover))
            .on_click(cx.listener(move |p, _, _, cx| {
                if !p.task_state.open.remove(&id) {
                    p.task_state.open.insert(id.clone());
                }
                cx.notify();
            }))
    }

    // A task takes a message until it is done, a step only an answer.
    fn takes_message(&self, n: u32) -> bool {
        let Some(view) = &self.view else { return false };
        if view.sum.state == BuildState::Stopped {
            return false;
        }
        match self.task_of(n) {
            Some(t) => t.state != TaskState::Done,
            None => view.steps.iter().any(|s| s.n == n && s.state == "blocked"),
        }
    }

    fn message_foot(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let (stale, input) = (self.task_state.stale.clone(), self.task_state.input.clone());
        let send = if self.busy {
            kit::icon_button_off("build-task-send", "arrow-up", c)
        } else {
            kit::icon_button("build-task-send", "arrow-up", c).on_click(cx.listener(|p, _, _, cx| p.send_message(cx)))
        };
        let field = kit::field(c)
            .debug_selector(|| "build-task-message".into())
            .pr(tokens::SPACE_4)
            .gap(tokens::SPACE_4)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(Input::new(&self.task_state.input).appearance(false)),
            )
            .child(send.debug_selector(|| "build-task-send".into()).tip("Send"));
        div()
            .relative()
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_4)
            .p(tokens::SPACE_12)
            .border_t_1()
            .border_color(c.border)
            .children(self.task_state.sent.then(|| small("Sent to its agent", c)))
            .child(field)
            .on_prepaint(move |_, window, cx| {
                if !stale.take() {
                    return;
                }
                let input = input.clone();
                window.defer(cx, move |window, cx| {
                    input.update(cx, |i, cx| i.set_value("", window, cx));
                });
            })
    }

    // The text stays in the field until the server has it.
    fn send_message(&mut self, cx: &mut Context<Self>) {
        let Some(n) = self.log_task().filter(|n| !self.busy && self.takes_message(*n)) else {
            return;
        };
        let text = self.task_state.input.read(cx).value().trim().to_owned();
        if text.is_empty() {
            return;
        }
        let act = if self.needs_of(n).is_some() {
            BuildAct::Answer { task: n, text }
        } else {
            BuildAct::Message { task: n, text }
        };
        self.act(act, cx, move |p, ok, cx| {
            // Another task may be open by now.
            if ok && p.log_task() == Some(n) {
                p.task_state.stale.set(true);
                p.task_state.sent = true;
                p.load_log(cx);
            }
        });
    }
}

fn block(label: &'static str, body: Div, c: &Colors) -> Div {
    kit::group(kit::section(label, c), body).gap(tokens::SPACE_2)
}

fn para(text: String, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_4)
        .text_color(c.fg)
        .child(div().child(text))
}

fn asked(needs: &BuildNeeds, c: &Colors) -> Div {
    let answers = needs.answers.iter().map(|a| {
        let said = [a.text.as_str(), a.result.as_str()];
        let said: Vec<&str> = said.into_iter().filter(|s| !s.is_empty()).collect();
        small(said.join(". "), c)
    });
    para(needs.text.clone(), c)
        .children(needs.example.clone().map(|e| small(e, c)))
        .children(answers)
}

fn step_done(done: bool, text: String, c: &Colors) -> Div {
    let (mark, tone, color) = if done {
        ("check", c.ok, c.fg)
    } else {
        ("circle-outline", c.fg_muted, c.fg_muted)
    };
    let mark = div()
        .flex()
        .flex_none()
        .items_center()
        .h(px(20.))
        .child(kit::icon(mark, px(14.), tone));
    div()
        .flex()
        .items_start()
        .gap(tokens::SPACE_8)
        .child(mark)
        .child(div().flex_1().min_w_0().text_color(color).child(text))
}

// "Agent 1, lost its session".
fn try_name(t: &BuildTry) -> String {
    let ended = match t.result.as_deref() {
        Some("lost") => ", lost its session",
        Some("replaced") => ", started over",
        Some("stopped") => ", stopped",
        _ => "",
    };
    format!("Agent {}{ended}", t.n)
}

// What the agent finished and what is left, from its last to-do list, else from what it reported on the way.
fn so_far(events: &[ChatEvent]) -> Vec<(bool, String)> {
    let list = events.iter().rev().find_map(|e| match e {
        ChatEvent::ToolUse {
            name,
            input,
            parent: None,
            ..
        } if name == "TodoWrite" => input.get("todos")?.as_array(),
        _ => None,
    });
    if let Some(list) = list {
        let item = |t: &serde_json::Value| {
            let text = t.get("content")?.as_str()?.to_owned();
            Some((t.get("status")?.as_str()? == "completed", text))
        };
        return list.iter().filter_map(item).collect();
    }
    let mut out: Vec<(bool, String)> = Vec::new();
    let mut left: &[String] = &[];
    for e in events {
        if let ChatEvent::Status { done, next, .. } = e {
            let new = done.iter().filter(|d| !d.is_empty());
            out.extend(new.map(|d| (true, d.clone())));
            left = next;
        }
    }
    out.extend(left.iter().map(|text| (false, text.clone())));
    out
}

fn files_changed(events: &[ChatEvent]) -> usize {
    let file = |e: &ChatEvent| match e {
        ChatEvent::ToolUse { name, input, .. }
            if matches!(name.as_str(), "Edit" | "MultiEdit" | "Write" | "NotebookEdit") =>
        {
            let path = input.get("file_path").or_else(|| input.get("notebook_path"))?;
            path.as_str().map(str::to_owned)
        }
        _ => None,
    };
    events.iter().filter_map(file).collect::<HashSet<_>>().len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use core::prelude::v1::test;
    use serde_json::json;

    fn events(list: serde_json::Value) -> Vec<ChatEvent> {
        serde_json::from_value(list).unwrap()
    }

    fn list(status: &str) -> serde_json::Value {
        json!({ "kind": "tool_use", "id": status, "name": "TodoWrite", "at": 1, "input": { "todos": [
            { "content": "No item picked", "status": status },
            { "content": "Sending failed", "status": "pending" },
        ] } })
    }

    #[test]
    fn the_last_list_says_what_is_done() {
        let done = so_far(&events(json!([list("in_progress"), list("completed")])));
        assert_eq!(
            done,
            [(true, "No item picked".into()), (false, "Sending failed".into())]
        );
    }

    #[test]
    fn without_a_list_its_reports_say_it() {
        let done = so_far(&events(json!([
            { "kind": "status", "id": "1", "text": "Starts", "at": 1, "next": ["Form", "Tests"] },
            { "kind": "status", "id": "2", "text": "Tests", "at": 2, "done": "Added the form", "next": ["Tests"] },
        ])));
        assert_eq!(done, [(true, "Added the form".into()), (false, "Tests".into())]);
    }

    #[test]
    fn a_file_counts_once() {
        let edit = |id: &str, name: &str, path: &str| json!({ "kind": "tool_use", "id": id, "name": name, "at": 1, "input": { "file_path": path } });
        let all = [
            edit("1", "Edit", "/a"),
            edit("2", "Write", "/a"),
            edit("3", "Edit", "/b"),
            edit("4", "Read", "/c"),
        ];
        assert_eq!(files_changed(&events(json!(all))), 2);
    }
}
