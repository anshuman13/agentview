// What is still wrong with a feature once the build is over, in one line until you open it: it stays as it is, or the
// build fixes it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::plan::small;
use super::super::question::{card_title, more_after};
use super::night::Waiting;
use super::review_rules::{problem_title, takes_work};
use crate::chat::build::plain_name;
use crate::protocol::{BuildAct, BuildProblem, BuildView};
use crate::theme::rest::unless;
use crate::theme::{Colors, kit, tokens};

// from: what it is about, which opens. more: how many cards come after it.
pub(super) struct Card<'a> {
    pub from: Option<Div>,
    pub title: SharedString,
    pub texts: &'a [String],
    pub more: usize,
    pub buttons: Vec<Stateful<Div>>,
}

// A card that says what is wrong. Without a button it has no foot.
pub(super) fn card(name: &'static str, it: Card<'_>, c: &Colors) -> Div {
    let texts = it.texts.iter().map(|t| div().child(t.clone()));
    let head = div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_4)
        .children(it.from)
        .child(card_title(it.title, c))
        .children(texts);
    let foot = (!it.buttons.is_empty()).then(|| {
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .pt(tokens::SPACE_4)
            .child(small(more_after(it.more), c.fg_muted).flex_1())
            .children(it.buttons)
    });
    kit::card(c)
        .debug_selector(move || name.into())
        .flex_none()
        .p(tokens::SPACE_16)
        .gap(tokens::SPACE_12)
        .child(head)
        .children(foot)
}

impl BuildPage {
    // One card at a time: the questions, then what was not built, then what is not fixed. from: it names what it
    // is about, which opens.
    pub(super) fn waits_panel(
        &self,
        view: &BuildView,
        waits: &Waiting<'_>,
        from: bool,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Div> {
        let after = waits.missing.len() + waits.problems.len();
        let question = self.question_card(view, from, after, c, cx);
        let next = question.or_else(|| {
            if let Some(first) = waits.missing.first() {
                return Some(self.missing_panel(first, after - 1, from, c, cx));
            }
            let (first, rest) = waits.problems.split_first()?;
            Some(self.problem_panel(view, first, rest.len(), from, c, cx))
        });
        self.under_given(view, next, c, cx)
    }

    fn problem_panel(
        &self,
        view: &BuildView,
        problem: &BuildProblem,
        more: usize,
        from: bool,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let from = if from {
            Self::problem_of(view, problem, c, cx)
        } else {
            None
        };
        let rests = self.rest.of(&format!("problem {}", problem.id), cx);
        let button = |id: &'static str, label: &'static str, again: bool| {
            let id_of = problem.id.clone();
            unless(
                rests,
                kit::button(id, label, c).debug_selector(move || id.into()),
                |b| {
                    b.on_click(cx.listener(move |p, _, _, cx| {
                        let id = id_of.clone();
                        p.tell(BuildAct::Problem { id, again }, cx);
                    }))
                },
            )
        };
        let shown = self.shown_problem.as_ref() == Some(&problem.id);
        let id = problem.id.clone();
        let show = kit::button("build-problem-show", if shown { "Hide" } else { "Show" }, c)
            .debug_selector(|| "build-problem-show".into())
            .on_click(cx.listener(move |p, _, _, cx| {
                p.shown_problem = (!shown).then(|| id.clone());
                cx.notify();
            }));
        let again = takes_work(view).then(|| button("build-problem-again", "Fix it", true));
        let leave = button("build-problem-leave", "Leave it", false);
        card(
            "build-problem",
            Card {
                from,
                title: problem_title(problem).into(),
                texts: if shown { &problem.texts } else { &[] },
                more,
                buttons: [show, leave].into_iter().chain(again).collect(),
            },
            c,
        )
    }

    // The task whose screen it is, else its feature.
    fn problem_of(view: &BuildView, problem: &BuildProblem, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let link = |name: String| {
            kit::more_link("build-problem-of", name, c)
                .debug_selector(|| "build-problem-of".into())
                .px_0()
        };
        let link = if let Some(t) = view.tasks.iter().find(|t| Some(t.n) == problem.task) {
            let n = t.n;
            link(plain_name(&t.text).to_owned()).on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx)))
        } else {
            let part = view.parts.iter().find(|p| Some(&p.id) == problem.feature.as_ref())?;
            let id = part.id.clone();
            link(part.name.clone()).on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
        };
        Some(div().flex().child(link))
    }
}
