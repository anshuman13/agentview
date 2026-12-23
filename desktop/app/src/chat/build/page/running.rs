// A build that runs: the line of the engine with its History link, each part with its picture, its tasks at work and what
// works now, and the steps after the last task.
use std::collections::HashSet;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{BuildPage, Side, pictures};
use crate::chat::build::plain_name;
use crate::format::plural;
use crate::protocol::{BuildPart, BuildRun, BuildState, BuildStep, BuildTask, BuildView, TaskState};
use crate::theme::{Colors, Theme, kit, tokens};
use crate::time::clock;

const PICTURE_W: Pixels = px(172.);
const PICTURE_H: Pixels = px(123.);
// The screens a part shows before "N more screens", which opens it.
const PICTURES: usize = 2;
// The narrowest text beside a picture. With less room it goes below it.
const TEXT_MIN: Pixels = px(220.);
const DOT: Pixels = px(8.);

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    // The ids of the parts that list every task.
    all: HashSet<String>,
}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self { all: HashSet::new() }
    }

    // For another chat.
    pub fn clear(&mut self) {
        self.all.clear();
    }
}

// One line of work: a task, or a step after the last one.
struct Line {
    n: u32,
    name: String,
    doing: String,
    dot: Hsla,
    opens: bool,
}

impl BuildPage {
    pub(super) fn running_body(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let parts = view.parts.iter().enumerate().map(|(i, p)| {
            self.running_part(p, view, c, cx)
                .py(tokens::SPACE_16)
                .when(i > 0, |d| d.border_t_1().border_color(c.border))
        });
        let steps = (!view.steps.is_empty()).then(|| {
            let lines = view
                .steps
                .iter()
                .map(|s| self.work_line(self.step_line(s, view, c), c, cx));
            let lines = div().flex().flex_col().children(lines);
            kit::group(kit::section("After the last task", c), lines)
                .py(tokens::SPACE_16)
                .border_t_1()
                .border_color(c.border)
        });
        div()
            .flex()
            .flex_col()
            .child(self.engine_card(view, c, cx))
            .children(parts)
            .children(steps)
            .into_any_element()
    }

    // What runs and what comes next. A click opens the history, and closes it again.
    fn engine_card(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let builds = &self.store.read(cx).chats.builds;
        let run = builds.iter().find(|r| r.id == view.sum.id);
        let (title, sub) = engine_words(view, run);
        let dot = if view.sum.needs_you {
            c.needs
        } else if run.is_some_and(|r| r.state == "paused") {
            c.border_strong
        } else {
            c.ok
        };
        let open = self.side == Some(Side::History);
        let words = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .children(sub.map(|s| small(s, c)));
        let history = small("History", c)
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_4)
            .child(kit::icon("chevron-right", px(12.), c.fg_muted));
        let hover = c.card_hover;
        div()
            .id("build-engine")
            .debug_selector(|| "build-engine".into())
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_12)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(c.border_card)
            .bg(if open { c.list_selected } else { c.card })
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .on_click(cx.listener(|p, _, _, cx| {
                if p.side == Some(Side::History) {
                    p.close_side(cx);
                } else {
                    p.open_history(cx);
                }
            }))
            .child(dot_of(dot))
            .child(words)
            .child(history)
    }

    fn running_part(&self, p: &BuildPart, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Div {
        // A part that was added later, or of a spec without a plan, has no page of its own.
        let opens = self
            .plan_on()
            .is_some_and(|plan| plan.parts.iter().any(|x| x.id == p.id));
        let tasks: Vec<&BuildTask> = p.tasks.iter().filter_map(|n| self.task_of(*n)).collect();
        let next = tasks.iter().find(|t| t.state == TaskState::Waiting);
        let works = works(p, next.map(|t| plain_name(&t.text)));
        let words = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w(TEXT_MIN)
            .gap(tokens::SPACE_4)
            .child(self.part_title(p, &tasks, opens, view, c, cx))
            .child(bar(&tasks, c))
            .children(self.part_work(p, &tasks, opens, view, c, cx))
            .children((!works.is_empty()).then(|| small(works, c)));
        div()
            .flex()
            .flex_none()
            .flex_wrap()
            .items_start()
            .gap(tokens::SPACE_16)
            .children(self.part_pictures(p, opens, view, c, cx))
            .child(words)
    }

    fn part_title(
        &self,
        p: &BuildPart,
        tasks: &[&BuildTask],
        opens: bool,
        view: &BuildView,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        let blocked = tasks.iter().any(|t| t.state == TaskState::Blocked);
        let (word, tone) = if blocked && view.sum.needs_you {
            ("Needs you".into(), c.needs)
        } else if is_over(p) {
            ("Done".into(), c.ok)
        } else {
            (format!("{} of {}", p.done, p.tasks.len()), c.fg_muted)
        };
        let name = if p.name.is_empty() { "Tasks" } else { p.name.as_str() };
        let id = p.id.clone();
        let selector = format!("build-part-{}", p.id);
        div()
            .id(ElementId::Name(selector.clone().into()))
            .debug_selector(move || selector)
            .flex()
            .items_start()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(name.to_owned()),
            )
            .child(small(word, c).flex_none().text_color(tone))
            .when(opens, |d| {
                d.cursor_pointer()
                    .child(div().flex().flex_none().items_center().h(px(20.)).child(kit::icon(
                        "chevron-right",
                        px(12.),
                        c.fg_muted,
                    )))
                    .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
            })
    }

    // The tasks at work. A part without a page of its own lists the others too, the open ones first.
    fn part_work(
        &self,
        p: &BuildPart,
        tasks: &[&BuildTask],
        opens: bool,
        view: &BuildView,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Vec<AnyElement> {
        let mut shown = tasks.to_vec();
        shown.sort_by_key(|t| match t.state {
            _ if at_work(t.state) || t.state == TaskState::Blocked => 0,
            TaskState::Done | TaskState::Aside => 2,
            _ => 1,
        });
        let busy = |t: &&&BuildTask| at_work(t.state) || t.state == TaskState::Blocked;
        let count = shown.iter().filter(busy).count();
        let most = if opens {
            count
        } else if self.running_state.all.contains(&p.id) {
            shown.len()
        } else {
            count.max(kit::FOLD).min(shown.len())
        };
        let folded = !opens && most < shown.len();
        let line = |t: &&BuildTask| {
            let line = self.task_line(t, view, c);
            self.work_line(line, c, cx).into_any_element()
        };
        let mut out: Vec<AnyElement> = shown[..most].iter().map(line).collect();
        if folded {
            let id = p.id.clone();
            let name = ElementId::Name(format!("build-part-all-{}", p.id).into());
            let label = format!("Show all {}", shown.len());
            let all = kit::more_link(name, label, c).on_click(cx.listener(move |p, _, _, cx| {
                p.running_state.all.insert(id.clone());
                cx.notify();
            }));
            out.push(all.into_any_element());
        }
        out
    }

    fn part_pictures(
        &self,
        p: &BuildPart,
        opens: bool,
        view: &BuildView,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Stateful<Div>> {
        let dark = Theme::of(cx).dark;
        let own = view.screens.iter().filter(|s| s.part.as_deref() == Some(p.id.as_str()));
        let all: Vec<_> = own
            .filter_map(|s| Some((&s.name, pictures::latest(view, s, "filled", dark)?)))
            .collect();
        if all.is_empty() {
            return None;
        }
        let several = all.len() > 1;
        let shown = if opens { all.len().min(PICTURES) } else { all.len() };
        let more = all.len() - shown;
        let pictures = all[..shown].iter().map(|(name, picture)| {
            // The picture says what it is of, and with several also of which screen.
            div()
                .flex()
                .flex_col()
                .child(self.labelled(picture, PICTURE_H, c, cx))
                .children(several.then(|| small((*name).clone(), c).text_size(tokens::TEXT_META)))
        });
        let id = p.id.clone();
        let el = div()
            .id(ElementId::Name(format!("build-part-pictures-{}", p.id).into()))
            .flex()
            .flex_col()
            .flex_none()
            .w(PICTURE_W)
            .gap(tokens::SPACE_8)
            .children(pictures)
            .children((more > 0).then(|| small(plural(more, "more screen"), c)))
            .when(opens, |d| {
                d.cursor_pointer()
                    .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
            });
        Some(el)
    }

    fn task_line(&self, t: &BuildTask, view: &BuildView, c: &Colors) -> Line {
        Line {
            n: t.n,
            name: plain_name(&t.text).to_owned(),
            doing: self.task_doing(t, view),
            dot: tone(t, c),
            opens: true,
        }
    }

    fn step_line(&self, s: &BuildStep, view: &BuildView, c: &Colors) -> Line {
        let blocked = s.state == "blocked";
        let doing = match (&s.problem, s.state.as_str()) {
            _ if s.request.is_some() => "Asks you first".into(),
            (_, "blocked") => "Needs you".into(),
            (Some(why), "done") => format!("No result: {why}"),
            (None, "done") => "Done".into(),
            _ if view.sum.state == BuildState::Paused => "Paused".into(),
            _ => "Working".into(),
        };
        let asks = blocked || s.request.is_some();
        Line {
            n: s.n,
            name: s.name.clone(),
            doing,
            dot: if asks { c.needs } else { c.ok },
            // The check has no agent.
            opens: s.kind != "check",
        }
    }

    // What happens to a task now, in a few words.
    pub(super) fn task_doing(&self, t: &BuildTask, view: &BuildView) -> String {
        if t.request.is_some() {
            return "Asks you first".into();
        }
        match t.state {
            TaskState::Building if view.sum.state == BuildState::Paused => "Paused".into(),
            TaskState::Building if t.tries.last().is_some_and(|x| x.end.is_some()) => "Goes on soon".into(),
            TaskState::Building => self.latest(t.n).unwrap_or("Working").to_owned(),
            TaskState::Ready => "Waits to be merged".into(),
            TaskState::Merging => "Merging".into(),
            TaskState::Checking => "Running the check".into(),
            TaskState::Blocked if view.sum.needs_you => "Needs you".into(),
            TaskState::Blocked => "Blocked".into(),
            TaskState::Aside => "Set aside".into(),
            TaskState::Done => "Done".into(),
            TaskState::Waiting => t.why.clone().unwrap_or_else(|| "Not started".into()),
            TaskState::Unknown => String::new(),
        }
    }

    // Its name with what it does after it, which wrap together, and how long it has worked.
    fn work_line(&self, line: Line, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let Line {
            n,
            name,
            doing,
            dot,
            opens,
        } = line;
        let muted = HighlightStyle {
            color: Some(c.fg_muted),
            ..Default::default()
        };
        let text = format!("{name}\u{2002}{}", doing.replace('\n', " "));
        let after = name.len()..text.len();
        let time = self.worked(n);
        let hover = c.list_hover;
        div()
            .id(("build-work", n))
            .debug_selector(move || format!("build-work-{n}"))
            .flex()
            .flex_none()
            .items_start()
            .gap(tokens::SPACE_8)
            .mx(-tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_4)
            .rounded(tokens::R_CONTROL)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_strong)
            .when(self.log_task() == Some(n), |d| d.bg(c.list_selected))
            .when(opens, |d| {
                d.cursor_pointer()
                    .hover(move |d| d.bg(hover))
                    .on_click(cx.listener(move |p, _, _, cx| {
                        if p.log_task() == Some(n) {
                            p.close_side(cx);
                        } else {
                            p.open_task(n, cx);
                        }
                    }))
            })
            .child(div().flex().flex_none().items_center().h(px(20.)).child(dot_of(dot)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(StyledText::new(text).with_highlights([(after, muted)])),
            )
            .children((!time.is_empty()).then(|| small(time, c).flex_none()))
    }
}

// One piece for each task: done, at work, waits for you, or not started.
fn bar(tasks: &[&BuildTask], c: &Colors) -> Div {
    let mut tasks = tasks.to_vec();
    tasks.sort_by_key(|t| match t.state {
        TaskState::Done => 0,
        TaskState::Blocked => 2,
        _ if at_work(t.state) => 1,
        _ => 3,
    });
    let piece = |t: &BuildTask| {
        let color = match t.state {
            TaskState::Done => c.ok,
            TaskState::Blocked => c.needs,
            _ if at_work(t.state) => c.fg_strong,
            _ => c.border_strong,
        };
        div().flex_1().h(tokens::SPACE_4).rounded_full().bg(color)
    };
    div()
        .flex()
        .gap(px(3.))
        .py(tokens::SPACE_4)
        .children(tasks.into_iter().map(piece))
}

fn tone(t: &BuildTask, c: &Colors) -> Hsla {
    match t.state {
        _ if t.request.is_some() => c.needs,
        TaskState::Blocked => c.needs,
        TaskState::Done => c.ok,
        _ if at_work(t.state) => c.ok,
        _ => c.border_strong,
    }
}

fn dot_of(color: Hsla) -> Div {
    div().flex_none().size(DOT).rounded_full().bg(color)
}

pub(super) fn small(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(text.into())
}

fn at_work(state: TaskState) -> bool {
    matches!(
        state,
        TaskState::Building | TaskState::Ready | TaskState::Merging | TaskState::Checking
    )
}

fn is_over(p: &BuildPart) -> bool {
    !p.tasks.is_empty() && p.done as usize == p.tasks.len()
}

// What the engine does, and under it what comes next or what it waits for.
fn engine_words(view: &BuildView, run: Option<&BuildRun>) -> (String, Option<String>) {
    let n = view.running.len();
    let tasks = plural(n, "task");
    if let Some(run) = run.filter(|r| r.state == "paused" && !r.why.is_empty()) {
        let sub = match run.next_at {
            Some(at) => Some(format!("Goes on at {}", clock(at))),
            None if n > 0 && view.sum.state == BuildState::Paused => Some(format!(
                "{tasks} {} on when you resume",
                if n == 1 { "goes" } else { "go" }
            )),
            None => next_line(view),
        };
        return (run.why.clone(), sub);
    }
    let step = view.steps.iter().find(|s| s.state == "running");
    let title = match step {
        _ if n > 0 => format!("{tasks} at work"),
        Some(step) => format!("{} runs", step.name),
        None => view.now.split(". Next:").next().unwrap_or_default().to_owned(),
    };
    if view.sum.state == BuildState::Pausing {
        return (title, Some("Pauses after that".into()));
    }
    (title, next_line(view))
}

// "Next: Notes on a refund, when Approve and refuse is done".
fn next_line(view: &BuildView) -> Option<String> {
    let task = |n: &u32| view.tasks.iter().find(|t| t.n == *n);
    let t = view.next.first().and_then(task)?;
    let name = plain_name(&t.text);
    // One that was set aside is never done, which `why` says.
    let open = |t: &&BuildTask| !matches!(t.state, TaskState::Done | TaskState::Aside);
    let before: Vec<&str> = t
        .after
        .iter()
        .filter_map(task)
        .filter(open)
        .map(|t| plain_name(&t.text))
        .collect();
    Some(match (before.as_slice(), &t.why) {
        ([], Some(why)) => format!("Next: {name}. {why}"),
        ([], None) => format!("Next: {name}"),
        ([one], _) => format!("Next: {name}, when {one} is done"),
        (all, _) => format!("Next: {name}, when {} are done", all.join(" and ")),
    })
}

// "Works now: Pick items. Next: Error messages." A part that is done says only what works.
fn works(p: &BuildPart, next: Option<&str>) -> String {
    let said = p.works.iter().map(|w| w.trim()).filter(|w| !w.is_empty());
    let said: Vec<String> = said.map(sentence).collect();
    let said = said.join(" ");
    if is_over(p) {
        return said;
    }
    let works = (!said.is_empty()).then(|| format!("Works now: {said}"));
    let next = next.map(|n| sentence(&format!("Next: {n}")));
    works.into_iter().chain(next).collect::<Vec<_>>().join(" ")
}

fn sentence(text: &str) -> String {
    if text.ends_with(['.', '!', '?']) {
        text.to_owned()
    } else {
        format!("{text}.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use core::prelude::v1::test;

    fn task(n: u32, text: &str, state: TaskState, after: &[u32]) -> BuildTask {
        BuildTask {
            n,
            text: text.into(),
            state,
            after: after.to_vec(),
            ..Default::default()
        }
    }

    #[test]
    fn the_engine_says_what_it_waits_for() {
        let mut view = BuildView {
            tasks: vec![
                task(1, "Pick items (R1)", TaskState::Building, &[]),
                task(2, "Notes", TaskState::Waiting, &[1]),
            ],
            running: vec![1],
            next: vec![2],
            ..Default::default()
        };
        let next = Some("Next: Notes, when Pick items is done".to_owned());
        assert_eq!(engine_words(&view, None), ("1 task at work".into(), next.clone()));
        view.sum.state = BuildState::Paused;
        let run = BuildRun {
            state: "paused".into(),
            why: "Paused by you".into(),
            ..Default::default()
        };
        let goes_on = Some("1 task goes on when you resume".to_owned());
        assert_eq!(engine_words(&view, Some(&run)), ("Paused by you".into(), goes_on));
        // It is never done, so the server's reason holds.
        view.tasks[0].state = TaskState::Aside;
        view.tasks[1].why = Some("It comes after task 1, which is set aside".into());
        let why = "Next: Notes. It comes after task 1, which is set aside";
        assert_eq!(next_line(&view).as_deref(), Some(why));
    }

    #[test]
    fn a_part_says_what_works_and_what_comes() {
        let mut p = BuildPart {
            done: 1,
            tasks: vec![1, 2],
            works: vec!["Pick items.".into(), " Send it ".into()],
            ..Default::default()
        };
        assert_eq!(works(&p, Some("Notes")), "Works now: Pick items. Send it. Next: Notes.");
        p.done = 2;
        assert_eq!(works(&p, None), "Pick items. Send it.");
    }
}
