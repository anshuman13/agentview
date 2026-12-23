// The end of a build: what you can do now, the built screens beside their drawings, what is left and what was checked.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use super::pictures::{self, Labelled};
use super::question::{Note, Words, small};
use crate::format::{capital, plural};
use crate::protocol::{
    BuildAct, BuildResult, BuildScreen, BuildState, BuildView, DesignDifference, ResultCheck, ResultLeft, ResultPart,
    TaskState,
};
use crate::theme::{Colors, Theme, kit, tokens};

const STATES: [&str; 4] = ["filled", "empty", "loading", "failed"];
// The narrowest text beside the pictures, and the narrowest large picture beside another one.
const TEXT_MIN: Pixels = px(240.);
const LARGE_MIN: Pixels = px(280.);

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    // What to change on a screen that goes back.
    note: Note,
    // The screen whose pictures are large, by its key, and the state picked for them.
    large: Option<String>,
    state: Option<&'static str>,
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let words = Words {
            id: "build-back",
            hint: "What should change on this screen?",
            label: "Send back",
            icon: "arrow-left",
            send: BuildPage::send_screen_back,
            own: |p| &mut p.result_state.note,
        };
        Self {
            note: Note::new(words, window, cx),
            large: None,
            state: None,
        }
    }

    // For another chat.
    pub fn clear(&mut self) {
        self.note.clear();
        (self.large, self.state) = (None, None);
    }
}

// Two builds can change the same screen.
fn key(view: &BuildView, s: &BuildScreen) -> String {
    format!("{} {}", view.sum.id, s.id)
}

fn differences(s: &BuildScreen) -> &[DesignDifference] {
    s.compared
        .as_ref()
        .map(|x| x.differences.as_slice())
        .unwrap_or_default()
}

// The server refuses a Send back that says nothing.
fn can_go_back(s: &BuildScreen, note: &str) -> bool {
    !note.is_empty() || !differences(s).is_empty()
}

// The states there is a drawing, a picture or a difference of.
fn states(s: &BuildScreen) -> Vec<&'static str> {
    let drawn = s.drawing.iter().flat_map(|d| &d.states);
    let built = s.real.iter().flat_map(|r| &r.pictures).map(|p| &p.state);
    let seen: Vec<&String> = drawn
        .chain(built)
        .chain(differences(s).iter().map(|x| &x.state))
        .collect();
    STATES.into_iter().filter(|x| seen.iter().any(|y| *y == x)).collect()
}

// Its drawing, or the screen from before the build, and then the real one.
fn sides(view: &BuildView, s: &BuildScreen, state: &str, dark: bool) -> Vec<Labelled> {
    let real = pictures::latest(view, s, state, dark).filter(|p| p.label.starts_with("Real"));
    let unbuilt = BuildScreen {
        real: None,
        ..s.clone()
    };
    let before = pictures::latest(view, &unbuilt, state, dark);
    before.into_iter().chain(real).collect()
}

// How the check command ended. One that did not run is named under Not checked.
fn check_line(check: &ResultCheck) -> Option<String> {
    let command = check.command.as_deref().unwrap_or("The check command");
    match check.result.as_str() {
        "passed" => Some(format!("{command} passed")),
        "failed" => Some(format!("{command} failed")),
        _ => None,
    }
}

impl BuildPage {
    pub(super) fn result_body(
        &self,
        view: &BuildView,
        result: &BuildResult,
        c: &Colors,
        cx: &Context<Self>,
    ) -> AnyElement {
        let parts = result.parts.iter().map(|p| self.result_part(view, p, c, cx));
        let parts: Vec<Div> = parts.collect();
        let has_part = |s: &&BuildScreen| result.parts.iter().any(|p| s.part.as_ref() == Some(&p.id));
        let others = view.screens.iter().filter(|s| !has_part(s));
        let others: Vec<Div> = others.map(|s| self.result_screen(view, s, None, c, cx)).collect();
        let nothing = result.parts.iter().all(|p| p.state == "aside");
        let title = if nothing {
            "Nothing is built yet"
        } else {
            "What you can do now"
        };
        let mut findings: Vec<_> = result.findings.iter().collect();
        findings.sort_by_key(|f| !f.serious);
        let findings = findings.into_iter().map(|f| {
            if f.serious {
                format!("Serious: {}", f.text)
            } else {
                f.text.clone()
            }
        });
        let checked = check_line(&result.check)
            .into_iter()
            .chain(result.checked.clone().filter(|x| !x.is_empty()));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .children(rows(title, parts, c))
            .children(rows("Other screens", others, c))
            .children(self.result_left(view, &result.left, c, cx))
            .children(lines("Problems nobody fixed", findings.collect(), c))
            .children(lines("Checked", checked.collect(), c))
            .children(lines("Not checked", result.unchecked.clone(), c))
            .into_any_element()
    }

    // The screens you have not answered while the build goes on again, none when there are none.
    pub(super) fn waiting_screens(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let waits = view.screens.iter().filter(|s| s.waits);
        let waits: Vec<Div> = waits.map(|s| self.result_screen(view, s, None, c, cx)).collect();
        rows("Screens that wait for your answer", waits, c)
    }

    // The first screen stands beside what the part says.
    fn result_part(&self, view: &BuildView, part: &ResultPart, c: &Colors, cx: &Context<Self>) -> Div {
        let head = self.result_head(view, part, c, cx);
        let mut screens = view.screens.iter().filter(|s| s.part.as_ref() == Some(&part.id));
        let Some(first) = screens.next() else { return head };
        let first = self.result_screen(view, first, Some(head), c, cx);
        let more = screens.map(|s| self.result_screen(view, s, None, c, cx));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(first)
            .children(more)
    }

    fn result_head(&self, view: &BuildView, part: &ResultPart, c: &Colors, cx: &Context<Self>) -> Div {
        let name = if part.name.is_empty() {
            view.sum.title.clone()
        } else {
            part.name.clone()
        };
        let done = |n: &u32| self.task_of(*n).is_some_and(|t| t.state == TaskState::Done);
        let own = view.parts.iter().find(|p| p.id == part.id);
        let left = own.map_or(0, |p| p.tasks.iter().filter(|n| !done(n)).count());
        let word = match part.state.as_str() {
            "partly" if left > 0 => Some((format!("{} left", plural(left, "task")), c.needs)),
            "partly" => Some(("Partly built".to_owned(), c.needs)),
            "aside" => Some(("Not built".to_owned(), c.fg_muted)),
            _ => None,
        };
        let opens = self
            .plan_on()
            .is_some_and(|plan| plan.parts.iter().any(|p| p.id == part.id));
        let id = part.id.clone();
        let title = div()
            .id(SharedString::from(format!("build-result-{id}")))
            .flex()
            .flex_1()
            .items_center()
            .gap(tokens::SPACE_4)
            .min_w_0()
            .child(
                div()
                    .min_w_0()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(name),
            )
            .when(opens, |d| {
                d.cursor_pointer()
                    .child(kit::icon("chevron-right", px(12.), c.fg_muted))
                    .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
            });
        let says = |text: &Option<String>| text.clone().filter(|t| !t.is_empty());
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .min_w_0()
            .child(
                div()
                    .flex()
                    .items_start()
                    .gap(tokens::SPACE_8)
                    .child(title)
                    .children(word.map(|(text, tone)| small(text, tone).flex_none())),
            )
            .children(says(&part.now).map(|t| small(t, c.fg)))
            .children(says(&part.how).map(|t| small(format!("Try it: {t}"), c.fg_muted)))
    }

    // A screen with its pictures, what differs and your answer. head: what stands over that in place of its name.
    fn result_screen(
        &self,
        view: &BuildView,
        s: &BuildScreen,
        head: Option<Div>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let key = key(view, s);
        let states = states(s);
        let large = self.result_state.large.as_ref() == Some(&key);
        let picked = self.result_state.state.filter(|x| large && states.contains(x));
        let state = picked.or(states.first().copied()).unwrap_or(STATES[0]);
        let sides = sides(view, s, state, Theme::of(cx).dark);
        let phone = s.app == "phone";
        let own = head.is_some().then(|| small(s.name.clone(), c.fg_muted));
        let head = head.unwrap_or_else(|| {
            div()
                .min_w_0()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(s.name.clone())
        });
        let said = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w(TEXT_MIN)
            .gap(tokens::SPACE_8)
            .child(head)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_2)
                    .children(own)
                    .children(found(s, state, c)),
            )
            .child(self.result_answer(view, s, (key.as_str(), large, !sides.is_empty()), c, cx));
        if !large {
            let (w, h) = if phone {
                (px(92.), px(164.))
            } else {
                (px(148.), px(93.))
            };
            let small = sides.iter().map(|p| self.labelled(p, h, c, cx).flex_none().w(w));
            let small = (!sides.is_empty()).then(|| {
                div()
                    .id(SharedString::from(format!("build-pictures-{}", s.id)))
                    .flex()
                    .flex_none()
                    .items_end()
                    .gap(tokens::SPACE_8)
                    .cursor_pointer()
                    .children(small)
                    .on_click(cx.listener(move |p, _, _, cx| p.enlarge_screen(&key, cx)))
            });
            return div()
                .flex()
                .flex_wrap()
                .items_start()
                .gap(tokens::SPACE_16)
                .children(small)
                .child(said);
        }
        // The shape of a desktop screen, so that no room is left over it.
        let width = self.body_width();
        let half = (width - f32::from(tokens::SPACE_16)) / 2.;
        let one = sides.len() < 2 || half < f32::from(LARGE_MIN);
        let tall = if phone {
            px(560.)
        } else {
            px((if one { width } else { half } * 800. / 1280.).floor())
        };
        let picker = (states.len() > 1).then(|| {
            let items = states.iter().map(|x| {
                let to = *x;
                kit::seg_item(
                    SharedString::from(format!("build-state-{to}")),
                    capital(to),
                    to == state,
                    c,
                )
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.result_state.state = Some(to);
                    cx.notify();
                }))
            });
            div().flex().child(kit::segmented(items, c))
        });
        let wide = sides
            .iter()
            .map(|p| self.labelled(p, tall, c, cx).flex_1().min_w(LARGE_MIN));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(said.flex_none().w_full())
            .children(picker)
            .child(div().flex().flex_wrap().gap(tokens::SPACE_16).children(wide))
    }

    fn enlarge_screen(&mut self, key: &str, cx: &mut Context<Self>) {
        let on = self.result_state.large.as_deref() == Some(key);
        self.result_state.large = (!on).then(|| key.to_owned());
        self.result_state.state = None;
        cx.notify();
    }

    // Good and Send back while it waits, and what you said after that.
    fn result_answer(
        &self,
        view: &BuildView,
        s: &BuildScreen,
        (key, large, pictured): (&str, bool, bool),
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let note = &self.result_state.note;
        // A screen you said Good to can still go back, not after a Stop.
        let goes_back = s.waits || (s.accepted && s.back.is_none() && view.sum.state != BuildState::Stopped);
        if goes_back && note.is_on(key) {
            let hint = if differences(s).is_empty() {
                "Say what to change on this screen"
            } else {
                "The numbered differences go along"
            };
            let can = !self.busy && can_go_back(s, &note.text(cx));
            return div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .child(small(hint, c.fg_muted))
                .child(note.draw(can, c, cx));
        }
        let name = |what: &str| SharedString::from(format!("build-screen-{}-{what}", s.id));
        let good = s.waits.then(|| {
            let (id, selector) = (s.id.clone(), name("good"));
            kit::button(name("good"), "Good", c)
                .debug_selector(move || selector.to_string())
                .on_click(cx.listener(move |p, _, _, cx| p.tell(BuildAct::Good { screen: id.clone() }, cx)))
        });
        let back = goes_back.then(|| {
            let (to, selector) = (key.to_owned(), name("back"));
            kit::button(name("back"), "Send back", c)
                .debug_selector(move || selector.to_string())
                .on_click(cx.listener(move |p, _, window, cx| {
                    p.result_state.note.open(to.clone(), window, cx);
                }))
        });
        let closer = pictured.then(|| {
            let to = key.to_owned();
            let (label, icon) = if large {
                ("Smaller", "collapse-all")
            } else {
                ("Look closer", "unfold")
            };
            kit::action(name("closer"), label, icon, c)
                .on_click(cx.listener(move |p, _, _, cx| p.enlarge_screen(&to, cx)))
        });
        let accepted = s.accepted.then(|| small("You said Good", c.ok).flex_none());
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_8)
            .children(accepted)
            .children(good)
            .children(back)
            .children(closer)
    }

    // What you typed stays until the server has it.
    fn send_screen_back(&mut self, cx: &mut Context<Self>) {
        let Some(on) = self.result_state.note.on().filter(|_| !self.busy) else {
            return;
        };
        let text = self.result_state.note.text(cx);
        let screen = self.view.as_ref().and_then(|v| {
            let s = v.screens.iter().find(|s| key(v, s) == on)?;
            can_go_back(s, &text).then(|| s.id.clone())
        });
        let Some(screen) = screen else { return };
        self.act(BuildAct::SendBack { screen, text }, cx, move |p, ok, _| {
            if ok {
                p.result_state.note.sent(&on);
            }
        });
    }

    // What is left for you. A task that is not done opens.
    fn result_left(&self, view: &BuildView, left: &[ResultLeft], c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let rows = left.iter().enumerate().map(|(i, x)| {
            let task = x.task.filter(|n| view.tasks.iter().any(|t| t.n == *n));
            let detail = x.detail.clone().filter(|d| !d.is_empty());
            let said = div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(div().text_color(c.fg_strong).child(x.title.clone()))
                .children(detail.map(|d| small(d, c.fg_muted)));
            let id = ("build-left", i);
            let row = match task {
                Some(n) => kit::row(id, c)
                    .child(said)
                    .child(kit::icon("chevron-right", px(12.), c.fg_muted))
                    .on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx))),
                None => kit::still_row(id).child(said),
            };
            row.into_any_element()
        });
        let rows: Vec<AnyElement> = rows.collect();
        (!rows.is_empty()).then(|| kit::group(kit::section("Left for you", c), kit::list(rows, kit::ROW_PAD, c)))
    }
}

// What Compare found, numbered, and where the screen stands after your answer.
fn found(s: &BuildScreen, state: &str, c: &Colors) -> Vec<Div> {
    if let Some(back) = &s.back {
        let what = if back.text.is_empty() {
            "the differences"
        } else {
            &back.text
        };
        let by = back
            .task
            .map_or_else(String::new, |n| format!(" Task {n} builds it again."));
        return vec![
            small(format!("Sent back: {what}"), c.fg),
            small(format!("It waits for its new version.{by}"), c.fg_muted),
        ];
    }
    let Some(compared) = &s.compared else {
        // One without a drawing is not compared.
        let missed = s.waits.then_some("It was not compared with its drawing");
        return missed.into_iter().map(|t| small(t, c.fg_muted)).collect();
    };
    let list = compared.differences.iter().enumerate().map(|(i, x)| {
        let of = if x.state == state || x.state.is_empty() {
            String::new()
        } else {
            format!("{}: ", capital(&x.state))
        };
        small(format!("{}. {of}{}", i + 1, x.text), c.fg)
    });
    let problem = compared.problem.as_ref().filter(|p| !p.is_empty());
    let none = compared.differences.is_empty() && problem.is_none() && s.drawing.is_some();
    let none = none.then(|| small("No differences from its drawing found", c.fg_muted));
    let problem = problem.map(|p| small(format!("Not all of it was compared: {p}"), c.fg_muted));
    list.chain(none).chain(problem).collect()
}

// A group with a line between its rows, none without rows.
fn rows(title: &'static str, rows: Vec<Div>, c: &Colors) -> Option<Div> {
    let rows: Vec<Div> = rows
        .into_iter()
        .enumerate()
        .map(|(i, row)| {
            div()
                .py(tokens::SPACE_16)
                .when(i == 0, |d| d.pt(tokens::SPACE_4))
                .when(i > 0, |d| d.border_t_1().border_color(c.border))
                .child(row)
        })
        .collect();
    (!rows.is_empty()).then(|| kit::group(kit::section(title, c), div().flex().flex_col().children(rows)))
}

fn lines(title: &'static str, lines: Vec<String>, c: &Colors) -> Option<Div> {
    (!lines.is_empty()).then(|| {
        let body = div().flex().flex_col().gap(tokens::SPACE_4);
        let body = body.children(lines.into_iter().map(|line| small(line, c.fg)));
        kit::group(kit::section(title, c), body)
    })
}

#[cfg(test)]
mod tests {
    use super::can_go_back;
    use crate::protocol::{BuildScreen, DesignDifference, ScreenCompared};

    #[test]
    fn a_screen_without_a_difference_goes_back_only_with_a_note() {
        let mut s = BuildScreen::default();
        assert!(!can_go_back(&s, ""));
        assert!(can_go_back(&s, "Larger text"));
        s.compared = Some(ScreenCompared {
            differences: vec![DesignDifference::default()],
            problem: None,
        });
        assert!(can_go_back(&s, ""));
    }
}
