// What the build needs from you: a blocked task or step, or the check command, with an example and the answers. After
// a Send back the build goes on, and the built screens that still wait for you stand here too.
use std::collections::HashMap;

use gpui_kit::component::input::{InputEvent, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use crate::chat::build::plain_name;
use crate::protocol::{BuildAct, BuildAnswer, BuildNeeds, BuildView};
use crate::theme::{Colors, kit, tokens};

// The narrowest answer beside another one.
const ANSWER_MIN: Pixels = px(200.);

// A text you write to the build, under what it is about. Another one keeps what you typed here.
pub(super) struct Note {
    words: Words,
    field: Entity<TextareaState>,
    // What it is written for.
    on: Option<String>,
    kept: HashMap<String, String>,
    _sub: Subscription,
}

#[derive(Clone, Copy)]
pub(super) struct Words {
    pub id: &'static str,
    pub hint: &'static str,
    pub label: &'static str,
    pub icon: &'static str,
    pub send: fn(&mut BuildPage, &mut Context<BuildPage>),
    // Where the page keeps this note.
    pub own: fn(&mut BuildPage) -> &mut Note,
}

impl Note {
    pub fn new(words: Words, window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let field = cx.new(|cx| {
            TextareaState::new(window, cx)
                .submit_on_enter(true)
                .auto_grow(1, 6)
                .placeholder(words.hint)
        });
        let sub = cx.subscribe(&field, move |p: &mut BuildPage, _, ev: &InputEvent, cx| match ev {
            InputEvent::PressEnter { shift: false, .. } => (words.send)(p, cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        });
        Self {
            words,
            field,
            on: None,
            kept: HashMap::new(),
            _sub: sub,
        }
    }

    pub fn clear(&mut self) {
        self.on = None;
        self.kept.clear();
    }

    pub fn is_on(&self, key: &str) -> bool {
        self.on.as_deref() == Some(key)
    }

    pub fn on(&self) -> Option<String> {
        self.on.clone()
    }

    pub fn text(&self, cx: &App) -> String {
        self.field.read(cx).value().trim().to_owned()
    }

    pub fn open(&mut self, key: String, window: &mut Window, cx: &mut Context<BuildPage>) {
        if !self.is_on(&key) {
            let typed = self.field.read(cx).value().to_string();
            let text = self.kept.remove(&key).unwrap_or_default();
            if let Some(old) = self.on.replace(key) {
                self.kept.insert(old, typed);
            }
            self.field.update(cx, |i, cx| i.set_value(text, window, cx));
        }
        self.field.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    // It was sent. You may write another one meanwhile.
    pub fn sent(&mut self, key: &str) {
        self.kept.remove(key);
        if self.is_on(key) {
            self.on = None;
        }
    }

    // can: there is something to send.
    pub fn draw(&self, can: bool, c: &Colors, cx: &Context<BuildPage>) -> Div {
        let Words {
            id,
            label,
            icon,
            send,
            own,
            ..
        } = self.words;
        let name = |what: &str| SharedString::from(format!("{id}-{what}"));
        let cancel = kit::button(name("cancel"), "Cancel", c).on_click(cx.listener(move |p, _, _, cx| {
            own(p).on = None;
            cx.notify();
        }));
        let go = if can {
            kit::primary(name("send"), label, icon, c).on_click(cx.listener(move |p, _, _, cx| send(p, cx)))
        } else {
            kit::primary_off(name("send"), label, icon, c)
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .debug_selector(move || format!("{id}-field"))
                    .child(Textarea::new(&self.field)),
            )
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(tokens::SPACE_8)
                    .child(cancel)
                    .child(go.debug_selector(move || format!("{id}-send"))),
            )
    }
}

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    note: Note,
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let words = Words {
            id: "build-answer",
            hint: "Your answer",
            label: "Send",
            icon: "send",
            send: BuildPage::send_answer,
            own: |p| &mut p.question_state.note,
        };
        Self {
            note: Note::new(words, window, cx),
        }
    }

    // For another chat.
    pub fn clear(&mut self) {
        self.note.clear();
    }
}

struct Question<'a> {
    // The task or step that asks, none for the check command.
    n: Option<u32>,
    step: bool,
    about: &'a str,
    needs: &'a BuildNeeds,
}

impl Question<'_> {
    // A task can ask again with other words.
    fn key(&self, view: &BuildView) -> String {
        format!("{} {:?} {}", view.sum.id, self.n, self.needs.text)
    }

    // The first answer about the check command runs the one the spec names.
    fn act(&self, view: &BuildView, i: usize, answer: &BuildAnswer) -> BuildAct {
        match self.n {
            Some(task) => BuildAct::Answer {
                task,
                text: answer.text.clone(),
            },
            None => BuildAct::Check {
                line: view.ask.as_ref().and_then(|a| a.line.clone()),
                run: i == 0,
            },
        }
    }
}

// The check command first: no task is merged before it has an answer.
fn questions(view: &BuildView) -> Vec<Question<'_>> {
    if !view.sum.needs_you {
        return Vec::new();
    }
    let ask = view.ask.iter().map(|a| Question {
        n: None,
        step: false,
        about: "The check command",
        needs: &a.needs,
    });
    let tasks = view.tasks.iter().filter_map(|t| {
        Some(Question {
            n: Some(t.n),
            step: false,
            about: plain_name(&t.text),
            needs: t.needs.as_ref()?,
        })
    });
    let steps = view.steps.iter().filter_map(|s| {
        Some(Question {
            n: Some(s.n),
            step: true,
            about: &s.name,
            needs: s.needs.as_ref()?,
        })
    });
    ask.chain(tasks).chain(steps).collect()
}

pub(super) fn small(text: impl Into<SharedString>, tone: Hsla) -> Div {
    div()
        .min_w_0()
        .text_size(tokens::TEXT_SMALL)
        .text_color(tone)
        .child(text.into())
}

impl BuildPage {
    // None while nothing does.
    pub(super) fn question_body(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Option<AnyElement> {
        let asked = questions(view);
        let cards = asked
            .iter()
            .enumerate()
            .map(|(i, q)| self.question_card(view, q, i, c, cx));
        // The result has them with its parts.
        let screens = (view.result.is_none() && self.part_on().is_none())
            .then(|| self.waiting_screens(view, c, cx))
            .flatten();
        let all: Vec<Div> = cards.chain(screens).collect();
        (!all.is_empty()).then(|| {
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_16)
                .children(all)
                .into_any_element()
        })
    }

    fn question_card(&self, view: &BuildView, q: &Question<'_>, i: usize, c: &Colors, cx: &Context<Self>) -> Div {
        let key = q.key(view);
        let writes = q.n.is_some() && self.question_state.note.is_on(&key);
        // The card has one filled button, and only the first card.
        let filled = i == 0 && q.n.is_some() && !writes && !self.busy;
        let open = q.n.filter(|_| !q.step).map(|n| {
            kit::more_link(("build-question-task", i), "Open task", c)
                .on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx)))
        });
        let head = div()
            .flex()
            .items_start()
            .gap(tokens::SPACE_8)
            .child(small("Needs you", c.needs).flex_none())
            .child(small(q.about.to_owned(), c.fg_muted).flex_1())
            .children(open);
        let text = div()
            .font_weight(FontWeight::MEDIUM)
            .text_color(c.fg_strong)
            .child(q.needs.text.clone());
        let example = q.needs.example.clone().filter(|e| !e.is_empty());
        let answers = q.needs.answers.iter().enumerate().map(|(k, answer)| {
            let act = q.act(view, k, answer);
            let id = SharedString::from(format!("build-question-{i}-{k}"));
            let button = if filled && k == 0 {
                kit::primary(id, "Choose", "check", c)
            } else {
                kit::button(id, "Choose", c)
            };
            let button = button
                .debug_selector(move || format!("build-question-{i}-{k}"))
                .on_click(cx.listener(move |p, _, _, cx| p.tell(act.clone(), cx)));
            answer_box(answer, button, c)
        });
        let answers: Vec<Div> = answers.collect();
        let foot = q.n.map(|n| {
            if writes {
                let can = !self.busy && !self.question_state.note.text(cx).is_empty();
                self.question_state.note.draw(can, c, cx)
            } else {
                self.question_foot(q, n, (i, key, filled), c, cx)
            }
        });
        kit::card(c)
            .debug_selector(move || format!("build-question-{i}"))
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_16)
            .border_color(c.needs)
            .bg(c.card)
            .child(head)
            .child(text)
            .children(example.map(|e| small(e, c.fg_muted)))
            .children((!answers.is_empty()).then(|| {
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_12)
                    .py(tokens::SPACE_4)
                    .children(answers)
            }))
            .children(foot)
    }

    // An answer of your own. A step only runs again on any answer, or is skipped.
    fn question_foot(
        &self,
        q: &Question<'_>,
        n: u32,
        (i, key, filled): (usize, String, bool),
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let row = div().flex().flex_wrap().gap(tokens::SPACE_8);
        if q.step {
            let again = if filled {
                kit::primary(("build-question-again", i), "Run it again", "refresh", c)
            } else {
                kit::button(("build-question-again", i), "Run it again", c)
            };
            let again = again
                .debug_selector(move || format!("build-question-again-{i}"))
                .on_click(cx.listener(move |p, _, _, cx| {
                    let text = "Run it again".into();
                    p.tell(BuildAct::Answer { task: n, text }, cx);
                }));
            let skip = kit::button(("build-question-skip", i), "Skip", c)
                .debug_selector(move || format!("build-question-skip-{i}"))
                .on_click(cx.listener(move |p, _, _, cx| p.tell(BuildAct::SetAside { task: n }, cx)));
            return row.child(again).child(skip);
        }
        let write = ("build-question-write", i);
        let button = if !q.needs.answers.is_empty() {
            kit::button(write, "Write another answer", c)
        } else if filled {
            kit::primary(write, "Write an answer", "edit", c)
        } else {
            kit::button(write, "Write an answer", c)
        };
        row.child(
            button
                .debug_selector(move || format!("build-question-write-{i}"))
                .on_click(cx.listener(move |p, _, window, cx| {
                    p.question_state.note.open(key.clone(), window, cx);
                })),
        )
    }

    // What you typed stays until the server has it.
    fn send_answer(&mut self, cx: &mut Context<Self>) {
        let Some(key) = self.question_state.note.on().filter(|_| !self.busy) else {
            return;
        };
        let text = self.question_state.note.text(cx);
        let task = self.view.as_ref().and_then(|v| {
            let asked = questions(v);
            asked.iter().find(|q| q.key(v) == key)?.n
        });
        let Some(task) = task.filter(|_| !text.is_empty()) else {
            return;
        };
        self.act(BuildAct::Answer { task, text }, cx, move |p, ok, _| {
            if ok {
                p.question_state.note.sent(&key);
            }
        });
    }
}

// The answer, what it leads to, and its button at the foot, so the buttons of a row line up.
fn answer_box(answer: &BuildAnswer, button: Stateful<Div>, c: &Colors) -> Div {
    let said = div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_2)
        .child(
            div()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(answer.text.clone()),
        )
        .child(small(answer.result.clone(), c.fg_muted));
    div()
        .flex()
        .flex_col()
        .justify_between()
        .flex_1()
        .min_w(ANSWER_MIN)
        .gap(tokens::SPACE_12)
        .p(tokens::SPACE_12)
        .rounded(tokens::R_CARD)
        .border_1()
        .border_color(c.border_strong)
        .child(said)
        .child(div().flex().child(button))
}

#[cfg(test)]
mod tests {
    use super::questions;
    use crate::protocol::{BuildAct, BuildAnswer, BuildNeeds, BuildStep, BuildTask, BuildView, CheckAsk};

    #[test]
    fn only_the_first_answer_runs_the_new_check_command() {
        let line = Some("bun test".to_owned());
        let mut view = BuildView {
            ask: Some(CheckAsk {
                line: line.clone(),
                ..Default::default()
            }),
            tasks: vec![BuildTask {
                n: 2,
                needs: Some(BuildNeeds::default()),
                ..Default::default()
            }],
            steps: vec![BuildStep {
                n: 1001,
                needs: Some(BuildNeeds::default()),
                ..Default::default()
            }],
            ..Default::default()
        };
        // A build that waits for nobody, such as an unattended one.
        assert!(questions(&view).is_empty());
        view.sum.needs_you = true;
        let asked = questions(&view);
        assert_eq!(
            asked.iter().map(|q| q.n).collect::<Vec<_>>(),
            [None, Some(2), Some(1001)]
        );
        let act = |i| asked[0].act(&view, i, &BuildAnswer::default());
        let run = |run| BuildAct::Check {
            line: line.clone(),
            run,
        };
        assert_eq!([act(0), act(1)], [run(true), run(false)]);
    }
}
