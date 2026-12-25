// The chat of the open task's agent in the place of the conversation: what it did, the newest at the foot, and a message
// to it.
use std::cell::Cell;
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::component::ElementExt;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::plan::small;
use super::{BuildPage, Log};
use crate::chat::transcript::rows::{Row, rows, said, step_label};
use crate::chat::transcript::timeline;
use crate::protocol::{BuildAct, BuildNeeds, BuildState, BuildTask, BuildTry, ChatEvent, Sending, TaskState};
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, kit, tokens};

// What shows of a message before Show all: the brief of a task is long.
const SHORT: usize = 400;

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    input: Entity<InputState>,
    // The text in the field is of another task, or was sent. It goes at the next draw, which has the window.
    stale: Rc<Cell<bool>>,
    sent: bool,
    // The keys of the open folds and long messages.
    open: HashSet<String>,
    // The task whose Start over was clicked, which asks first.
    pub over: Option<u32>,
    _sub: Subscription,
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Message this agent"));
        let sub = cx.subscribe(&input, |p: &mut BuildPage, _, e: &InputEvent, cx| match e {
            InputEvent::PressEnter { .. } => p.send_message(cx),
            InputEvent::Change if p.agent_state.sent => {
                p.agent_state.sent = false;
                cx.notify();
            }
            _ => {}
        });
        Self {
            input,
            stale: Rc::default(),
            sent: false,
            open: HashSet::new(),
            over: None,
            _sub: sub,
        }
    }

    // For another task or chat.
    pub fn clear(&mut self) {
        self.stale.set(true);
        self.sent = false;
        self.over = None;
        self.open.clear();
    }
}

impl BuildPage {
    // n: the place of a task, or of a step over 1000. The panel gives it its height: it scrolls by itself and may keep
    // a foot.
    pub(super) fn agent_chat(&self, n: u32, log: &Log, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let newest = log.attempt.is_none();
        let live = newest && self.tries(n).last().is_some_and(|t| t.end.is_none());
        let task = self.task_of(n).filter(|_| newest);
        let needs = self.needs_of(n).filter(|_| newest);
        let time = self.worked(n);
        let works = if time.is_empty() {
            "Working".to_owned()
        } else {
            format!("Working \u{b7} {time}")
        };
        let column = div()
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_16)
            .p(tokens::SPACE_16)
            .children(self.tries_bar(n, log, c, cx))
            .children(self.agent_log(n, log, live, c, cx))
            .children(task.and_then(|t| self.result_block(t, c, cx)))
            .children(needs.map(|needs| block("It asks", asked(needs, c), c)))
            .children((live && needs.is_none()).then(|| small(works, c.fg_muted)));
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
            .into_any_element()
    }

    pub(super) fn needs_of(&self, n: u32) -> Option<&BuildNeeds> {
        if let Some(t) = self.task_of(n) {
            return t.needs.as_ref();
        }
        let view = self.view.as_ref()?;
        view.steps.iter().find(|s| s.n == n)?.needs.as_ref()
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

    // Whether a task can start over and be set aside now: while it is open and its work is not being merged.
    pub(super) fn task_acts(&self, n: u32) -> (bool, bool) {
        let merges = |t: &&BuildTask| matches!(t.state, TaskState::Merging | TaskState::Checking);
        let Some(t) = self.task_of(n).filter(|t| self.takes_message(n) && !merges(t)) else {
            return (false, false);
        };
        (!t.tries.is_empty(), t.state != TaskState::Aside)
    }

    pub(super) fn start_over_dialog(n: u32, cx: &Context<Self>) -> impl IntoElement + use<> {
        kit::dialog(
            "build-task-over-ask",
            "Start this task over?",
            "Its agent stops, and a new one gets the task. It does not know what this one did.",
            "Start over",
            cx.listener(move |p, _, _, cx| {
                p.agent_state.over = None;
                p.tell(BuildAct::StartOver { task: n }, cx);
                cx.notify();
            }),
            cx.listener(|p, _, _, cx| {
                p.agent_state.over = None;
                cx.notify();
            }),
        )
    }

    fn agent_log(&self, n: u32, log: &Log, live: bool, c: &Colors, cx: &Context<Self>) -> Vec<AnyElement> {
        if self.tries(n).is_empty() {
            return vec![small("Its agent has not started yet", c.fg_muted).into_any_element()];
        }
        let failed = log.failed.clone().map(|why| {
            let retry = kit::button("build-task-retry", "Retry", c).on_click(cx.listener(|p, _, _, cx| p.load_log(cx)));
            kit::failed(why, Some(retry), c).into_any_element()
        });
        match failed {
            Some(failed) if log.events.is_empty() => vec![failed],
            _ if !log.read => vec![kit::loading("build-task-loading", 4).into_any_element()],
            failed => failed.into_iter().chain(self.log_rows(log, live, c, cx)).collect(),
        }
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
        let rows = rows(&log.events, live, &self.agent_state.open);
        let drawn = rows.iter().filter_map(|r| self.log_row(r, &log.events, &cwd, c, cx));
        let out: Vec<AnyElement> = earlier.into_iter().chain(drawn).collect();
        if out.is_empty() {
            return vec![small("Nothing to show yet", c.fg_muted).into_any_element()];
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
        let line = |text: String| small(text, c.fg_muted).pl(tokens::SPACE_16).into_any_element();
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
                small(text.clone(), tone).into_any_element()
            }
            ChatEvent::Result { text, stopped, .. } => {
                let text = if *stopped { "Stopped".to_owned() } else { text.clone() };
                small(text, c.fg_muted).into_any_element()
            }
            _ => return None,
        })
    }

    // A message to the agent. Of a long one, such as the brief of the task, only the start shows.
    fn your_words(&self, key: &str, text: &str, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let cut = text.char_indices().nth(SHORT).map(|(i, _)| i);
        let Some(cut) = cut else {
            return timeline::user(text, false, Sending::Taken, None, c);
        };
        let open = self.agent_state.open.contains(key);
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
            .child(timeline::user(&shown, false, Sending::Taken, None, c))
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
                if !p.agent_state.open.remove(&id) {
                    p.agent_state.open.insert(id.clone());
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
        let (stale, input) = (self.agent_state.stale.clone(), self.agent_state.input.clone());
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
                    .child(Input::new(&self.agent_state.input).appearance(false)),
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
            .children(self.agent_state.sent.then(|| small("Sent to its agent", c.fg_muted)))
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
        let text = self.agent_state.input.read(cx).value().trim().to_owned();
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
                p.agent_state.stale.set(true);
                p.agent_state.sent = true;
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
        small(said.join(". "), c.fg_muted)
    });
    para(needs.text.clone(), c)
        .children(needs.example.clone().map(|e| small(e, c.fg_muted)))
        .children(answers)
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
