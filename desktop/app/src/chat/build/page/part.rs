// An opened part: its drawings in full, its tasks, how it is proved and the other parts.
use std::collections::HashMap;

use gpui_kit::component::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use super::pictures::{self, Labelled, Of, Shot};
use super::plan::{listed, open_row, small, strong, tail};
use crate::format::{capital, plural};
use crate::protocol::{
    BuildPart, BuildPlan, BuildScreen, BuildTask, BuildView, DesignNote, PlanAct, PlanPart, PlanScreen, TaskState,
};
use crate::theme::kit::Tip;
use crate::theme::{Colors, Theme, kit, tokens};

const FILLED: &str = "filled";
// The pictures beside the tasks, and the narrowest page that has room for both.
const BESIDE: f32 = 320.;
const BOTH: f32 = 620.;
// The widest picture of a phone screen.
const PHONE_MOST: f32 = 320.;

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    // The state of each screen on show, by its id.
    states: HashMap<String, String>,
    // The pictures take the width of the page.
    wide: bool,
    // By part, so that what you typed is there when you come back to it.
    asks: HashMap<String, Ask>,
}

// The field for a change to this part.
struct Ask {
    field: Entity<InputState>,
    _sub: Subscription,
}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self {
            states: HashMap::new(),
            wide: false,
            asks: HashMap::new(),
        }
    }

    // For another part.
    pub fn leave(&mut self) {
        self.states.clear();
        self.wide = false;
    }

    // For another chat.
    pub fn clear(&mut self) {
        self.leave();
        self.asks.clear();
    }
}

// A screen of the part as it is drawn here.
struct Look<'a> {
    id: &'a str,
    name: &'a str,
    phone: bool,
    pictures: Vec<Labelled>,
    states: Vec<String>,
    state: String,
    // What stands under the pictures, or in place of them.
    line: Option<String>,
    // The unsent notes on the drawing, and its version.
    notes: Option<(u32, &'a [DesignNote])>,
}

fn part_of<'a>(view: Option<&'a BuildView>, id: &str) -> Option<&'a BuildPart> {
    view?.parts.iter().find(|p| p.id == id)
}

// "3 tasks", or "2 of 3" once it is built.
fn tally(part: &PlanPart, view: Option<&BuildView>) -> String {
    match part_of(view, &part.id) {
        Some(p) => format!("{} of {}", p.done, p.tasks.len()),
        None => plural(part.tasks.len(), "task"),
    }
}

// When a task is built, "built first" or "after The list page".
fn order(plan: &BuildPlan, first: bool, after: &[String]) -> String {
    if first {
        return "built first".into();
    }
    let all = || plan.parts.iter().flat_map(|p| &p.tasks);
    let names: Vec<String> = after
        .iter()
        .filter_map(|id| all().find(|t| t.id == *id))
        .map(|t| t.name.clone())
        .collect();
    if names.is_empty() {
        String::new()
    } else {
        format!("after {}", listed(&names))
    }
}

fn state_word(state: TaskState) -> &'static str {
    match state {
        TaskState::Waiting | TaskState::Unknown => "Waiting",
        TaskState::Building => "Building",
        TaskState::Ready => "Ready to merge",
        TaskState::Merging => "Merging",
        TaskState::Checking => "Checking",
        TaskState::Blocked => "Needs you",
        TaskState::Aside => "Set aside",
        TaskState::Done => "Done",
    }
}

impl BuildPage {
    // view: the build, once the plan is being built.
    pub(super) fn part_body(
        &self,
        plan: &BuildPlan,
        part: &PlanPart,
        view: Option<&BuildView>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> AnyElement {
        let width = self.body_width();
        let looks = self.looks(plan, part, view, cx);
        let fits = width >= BOTH;
        let beside = fits && !self.part_state.wide && !looks.is_empty();
        let room = if beside { BESIDE } else { width };
        let open = view.is_none() && !plan.started;
        let screens = looks
            .iter()
            .map(|look| self.screen(look, part, looks.len() > 1, room, fits, c, cx));
        let screens = (!looks.is_empty()).then(|| {
            div()
                .flex()
                .flex_col()
                .flex_none()
                .w(px(room))
                .gap(tokens::SPACE_16)
                .children(screens)
        });
        let tasks = match (view, part_of(view, &part.id)) {
            (Some(view), Some(own)) => self.built_tasks(view, own, c, cx),
            _ => Self::planned_tasks(plan, part, c),
        };
        let works = part_of(view, &part.id).map(|p| &p.works).filter(|w| !w.is_empty());
        let works = works.map(|works| {
            let lines = works.iter().map(|w| small(w.clone(), c.fg_muted));
            let lines = div().flex().flex_col().gap(tokens::SPACE_4).children(lines);
            kit::group(kit::section("Works now", c), lines)
        });
        let proof = (!part.proof.is_empty())
            .then(|| kit::group(kit::section("Proved by", c), small(part.proof.clone(), c.fg_muted)));
        let text = |head: Option<Div>| {
            div()
                .flex()
                .flex_col()
                .min_w_0()
                .gap(tokens::SPACE_16)
                .children(head)
                .children(works)
                .child(kit::group(kit::section("Tasks", c), tasks))
                .children(proof)
                .children(open.then(|| self.ask(part, c, cx)))
        };
        let head = self.part_head(part, view, c, cx);
        // Over the pictures where they take the whole width, so what the page is stands first.
        let body = if beside {
            div()
                .flex()
                .items_start()
                .gap(tokens::SPACE_24)
                .children(screens)
                .child(text(Some(head)).flex_1())
        } else {
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_16)
                .child(head)
                .children(screens)
                .child(text(None))
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(body)
            .children(Self::other_parts(plan, part, view, c, cx))
            .into_any_element()
    }

    fn part_head(&self, part: &PlanPart, view: Option<&BuildView>, c: &Colors, cx: &Context<Self>) -> Div {
        let count = part_of(view, &part.id).map(|_| small(tally(part, view), c.fg_muted).flex_none());
        let close = kit::action("build-part-close", "Close", "close", c)
            .debug_selector(|| "build-part-close".into())
            .on_click(cx.listener(|p, _, _, cx| p.open_part(None, cx)));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(strong(part.name.clone(), c).flex_1())
                    .children(count)
                    .child(close.mr(-tokens::SPACE_8)),
            )
            .child(small(part.notice.clone(), c.fg_muted))
    }

    // The screens of the build once it has them, else those of the plan.
    fn looks<'a>(
        &self,
        plan: &'a BuildPlan,
        part: &'a PlanPart,
        view: Option<&'a BuildView>,
        cx: &App,
    ) -> Vec<Look<'a>> {
        let dark = Theme::of(cx).dark;
        let own = |s: &&BuildScreen| s.part.as_deref() == Some(part.id.as_str());
        let built: Vec<_> = view
            .into_iter()
            .flat_map(|v| v.screens.iter().filter(own).map(move |s| (v, s)))
            .map(|(v, s)| self.built_look(v, s, dark))
            .collect();
        if built.is_empty() {
            let open = view.is_none() && !plan.started;
            return part.screens.iter().map(|s| self.planned_look(plan, s, open)).collect();
        }
        built
    }

    // The state you chose for a screen, else the filled one, else the first there is.
    fn state_on(&self, screen: &str, states: &[String]) -> String {
        let chosen = self.part_state.states.get(screen).filter(|s| states.contains(s));
        let first = || states.iter().find(|s| *s == FILLED).or(states.first());
        chosen.or_else(first).cloned().unwrap_or_else(|| FILLED.to_owned())
    }

    fn planned_look<'a>(&self, plan: &BuildPlan, s: &'a PlanScreen, open: bool) -> Look<'a> {
        let version = s.versions.iter().find(|v| Some(v.version) == s.version);
        let problem = version.and_then(|v| v.problem.clone());
        let states = version.map(|v| v.states.clone()).unwrap_or_default();
        let state = self.state_on(&s.id, &states);
        let after = pictures::plan_after(plan, s).filter(|_| problem.is_none());
        let after = after.map(|mut p| {
            p.shot.state.clone_from(&state);
            p
        });
        let notes = version.filter(|_| open).and_then(|v| {
            let own = s.notes.iter().find(|n| n.version == v.version)?;
            (!own.notes.is_empty()).then_some((v.version, own.notes.as_slice()))
        });
        Look {
            id: &s.id,
            name: &s.name,
            phone: s.app == "phone",
            states: if problem.is_none() { states } else { Vec::new() },
            state,
            line: problem.or_else(|| version.is_none().then(|| capital(&s.why)).filter(|w| !w.is_empty())),
            pictures: pictures::plan_now(plan, s).into_iter().chain(after).collect(),
            notes,
        }
    }

    // As far as it is built, under its drawing once there is a real one, or the screen from before the build.
    fn built_look<'a>(&self, view: &BuildView, s: &'a BuildScreen, dark: bool) -> Look<'a> {
        let real = s.real.as_ref().filter(|r| !r.pictures.is_empty());
        let mut states: Vec<String> = Vec::new();
        match (real, &s.drawing) {
            // One picture for each theme.
            (Some(real), _) => {
                for p in &real.pictures {
                    if !states.contains(&p.state) {
                        states.push(p.state.clone());
                    }
                }
            }
            (None, Some(d)) => states.clone_from(&d.states),
            (None, None) => {}
        }
        let state = self.state_on(&s.id, &states);
        let drawing = s.drawing.as_ref().filter(|_| real.is_some()).map(|d| Labelled {
            label: "Drawing",
            shot: Shot {
                of: Of::Build(view.sum.id.clone()),
                file: d.file.clone(),
                at: f64::from(d.version),
                phone: s.app == "phone",
                state: state.clone(),
            },
        });
        let was = pictures::was(view, s, dark).filter(|_| real.is_some() && drawing.is_none());
        let latest = pictures::latest(view, s, &state, dark);
        let pictures: Vec<_> = was.into_iter().chain(drawing).chain(latest).collect();
        Look {
            id: &s.id,
            name: &s.name,
            phone: s.app == "phone",
            line: pictures.is_empty().then(|| "No picture yet".to_owned()),
            pictures,
            states,
            state,
            notes: None,
        }
    }

    // named: the part has more screens. fits: the pictures can also stand beside the tasks.
    #[allow(clippy::too_many_arguments)]
    fn screen(
        &self,
        look: &Look<'_>,
        part: &PlanPart,
        named: bool,
        room: f32,
        fits: bool,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let (wide, tall) = if look.phone {
            // Two beside each other.
            let wide = ((room - f32::from(tokens::SPACE_8)) / 2.).floor().min(PHONE_MOST);
            (wide, wide * 844. / 390.)
        } else {
            (room, room * 800. / 1280.)
        };
        let id = look.id;
        let pictures = look.pictures.iter().map(|p| {
            let picture = self.labelled(p, px(tall.floor()), c, cx);
            div()
                .id(format!("build-picture-{id}-{}", p.label))
                .debug_selector(|| format!("build-picture-{id}-{}", p.label))
                .flex_none()
                .w(px(wide))
                .child(picture)
                .when(fits, |d| {
                    d.cursor_pointer()
                        .tip(if self.part_state.wide { "Smaller" } else { "Larger" })
                        .on_click(cx.listener(|p, _, _, cx| {
                            p.part_state.wide = !p.part_state.wide;
                            cx.notify();
                        }))
                })
        });
        let pictures = div().flex().flex_wrap().gap(tokens::SPACE_8).children(pictures);
        let states = (look.states.len() > 1).then(|| {
            let items = look.states.iter().map(|state| {
                let (screen, to) = (id.to_owned(), state.clone());
                kit::seg_item(
                    format!("build-state-{id}-{state}"),
                    capital(state),
                    *state == look.state,
                    c,
                )
                .debug_selector(|| format!("build-state-{id}-{state}"))
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.part_state.states.insert(screen.clone(), to.clone());
                    cx.notify();
                }))
            });
            div().flex().child(kit::segmented(items, c))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .children(named.then(|| strong(look.name.to_owned(), c)))
            .children((!look.pictures.is_empty()).then_some(pictures))
            .children(look.line.clone().map(|l| small(l, c.fg_muted)))
            .children(states)
            .children(
                look.notes
                    .map(|(version, notes)| self.notes(part, look.id, version, notes, c, cx)),
            )
    }

    // What you pinned on the drawing and did not send.
    fn notes(
        &self,
        part: &PlanPart,
        screen: &str,
        version: u32,
        notes: &[DesignNote],
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let rows = notes.iter().enumerate().map(|(i, note)| {
            let mut left = notes.to_vec();
            left.remove(i);
            let screen = screen.to_owned();
            let about = (!note.under.is_empty()).then(|| small(format!("On \"{}\"", note.under), c.fg_muted));
            let drop = kit::icon_button(format!("build-note-{screen}-{i}"), "close", c)
                .tip("Remove note")
                .on_click(cx.listener(move |p, _, _, cx| {
                    let act = PlanAct::Notes {
                        screen: screen.clone(),
                        version,
                        notes: left.clone(),
                    };
                    p.plan_act(act, cx, |_, _, _| {});
                }));
            div()
                .flex()
                .items_start()
                .gap(tokens::SPACE_8)
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(small(note.text.clone(), c.fg))
                        .children(about),
                )
                .child(drop)
        });
        let act = PlanAct::Change {
            part: Some(part.id.clone()),
            screen: Some(screen.to_owned()),
            text: String::new(),
        };
        let send = kit::button(format!("build-notes-send-{screen}"), "Send notes", c)
            .debug_selector(|| format!("build-notes-send-{screen}"))
            .when(self.busy, |b| b.opacity(0.5))
            .on_click(cx.listener(move |p, _, _, cx| p.plan_act(act.clone(), cx, |_, _, _| {})));
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .children(rows)
            .child(div().flex().child(send));
        kit::group(kit::section("Notes not sent yet", c), body)
    }

    // In the order they are built.
    fn planned_tasks(plan: &BuildPlan, part: &PlanPart, c: &Colors) -> Div {
        let mut tasks: Vec<_> = part.tasks.iter().collect();
        tasks.sort_by_key(|t| t.n);
        let rows = tasks.into_iter().map(|t| {
            let order = order(plan, t.first, &t.after);
            div()
                .flex()
                .flex_wrap()
                .gap_x(tokens::SPACE_8)
                .child(small(t.name.clone(), c.fg).flex_1().min_w(px(160.)))
                .children((!order.is_empty()).then(|| small(order, c.fg_muted).max_w_full()))
        });
        div().flex().flex_col().gap(tokens::SPACE_8).children(rows)
    }

    // As far as each of them is. The build can have more of them than the plan.
    fn built_tasks(&self, view: &BuildView, own: &BuildPart, c: &Colors, cx: &Context<Self>) -> Div {
        let mut tasks: Vec<&BuildTask> = view.tasks.iter().filter(|t| own.tasks.contains(&t.n)).collect();
        tasks.sort_by_key(|t| t.n);
        let rows = tasks.into_iter().map(|t| {
            let n = t.n;
            let tone = match t.state {
                TaskState::Done => c.ok,
                TaskState::Blocked => c.needs,
                _ => c.fg_muted,
            };
            let mut word = state_word(t.state).to_owned();
            let worked = self.worked(n);
            if t.state == TaskState::Building && !worked.is_empty() {
                word = format!("{word} · {worked}");
            }
            open_row(("build-part-task", n as usize), c)
                .debug_selector(|| format!("build-part-task-{n}"))
                .min_h(tokens::H_CONTROL)
                .child(small(t.text.clone(), c.fg).flex_1())
                .child(tail(word, tone, c))
                .on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx)))
        });
        div().flex().flex_col().children(rows)
    }

    // A change to this part goes to the chat, which writes the plan again.
    fn ask(&self, part: &PlanPart, c: &Colors, cx: &Context<Self>) -> Div {
        let Some(ask) = self.part_state.asks.get(&part.id) else {
            let button = kit::button("build-part-ask", "Ask for a change", c)
                .debug_selector(|| "build-part-ask".into())
                .on_click(cx.listener(|p, _, window, cx| p.open_ask(window, cx)));
            return div().flex().child(button);
        };
        let field = kit::field(c)
            .debug_selector(|| "build-part-field".into())
            .w_full()
            .child(div().flex_1().min_w_0().child(Input::new(&ask.field).appearance(false)));
        let send = kit::button("build-part-send", "Send", c)
            .debug_selector(|| "build-part-send".into())
            .when(self.busy, |b| b.opacity(0.5))
            .on_click(cx.listener(|p, _, _, cx| p.send_change(cx)));
        let cancel = kit::button("build-part-cancel", "Cancel", c).on_click(cx.listener(|p, _, _, cx| p.drop_ask(cx)));
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_8)
            .on_action(cx.listener(|p, _: &Escape, _, cx| p.drop_ask(cx)))
            .child(field)
            .child(send)
            .child(cancel)
    }

    fn open_ask(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(part) = self.part.clone() else { return };
        let field = cx.new(|cx| InputState::new(window, cx).placeholder("What should change in this part?"));
        let sub = cx.subscribe(&field, |p: &mut Self, _, ev: &InputEvent, cx| {
            if matches!(ev, InputEvent::PressEnter { .. }) {
                p.send_change(cx);
            }
        });
        field.update(cx, |f, cx| f.focus(window, cx));
        self.part_state.asks.insert(part, Ask { field, _sub: sub });
        cx.notify();
    }

    fn drop_ask(&mut self, cx: &mut Context<Self>) {
        if let Some(part) = &self.part {
            self.part_state.asks.remove(part);
        }
        cx.notify();
    }

    // What is typed stays until the server has it.
    fn send_change(&mut self, cx: &mut Context<Self>) {
        let Some((_, part)) = self.part_on() else { return };
        let Some(ask) = self.part_state.asks.get(&part.id) else {
            return;
        };
        let (id, text) = (part.id.clone(), ask.field.read(cx).value().trim().to_owned());
        if text.is_empty() {
            return;
        }
        // About its drawing when there is one, and then the notes on it go along.
        let screen = match part.screens.as_slice() {
            [one] => Some(one.id.clone()),
            _ => None,
        };
        let act = PlanAct::Change {
            part: Some(part.id.clone()),
            screen,
            text,
        };
        self.plan_act(act, cx, move |p, ok, cx| {
            if ok {
                p.part_state.asks.remove(&id);
                cx.notify();
            }
        });
    }

    fn other_parts(
        plan: &BuildPlan,
        part: &PlanPart,
        view: Option<&BuildView>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Div> {
        let rows: Vec<_> = plan
            .parts
            .iter()
            .filter(|p| p.id != part.id)
            .map(|p| {
                let id = p.id.clone();
                open_row(format!("build-other-{id}"), c)
                    .debug_selector(|| format!("build-part-{id}"))
                    .min_h(tokens::H_CONTROL)
                    .child(small(p.name.clone(), c.fg).flex_1())
                    .child(tail(tally(p, view), c.fg_muted, c))
                    .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
            })
            .collect();
        if rows.is_empty() {
            return None;
        }
        let rows = div().flex().flex_col().children(rows);
        Some(kit::group(kit::section("Other parts", c), rows))
    }
}
