// What the review could not get fixed: it stays as it is, or the build tries again.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::plan::small;
use super::super::question::{card_title, more_after};
use super::review_rules::{problem_title, takes_work};
use crate::chat::build::plain_name;
use crate::protocol::{BuildAct, BuildProblem, BuildView};
use crate::theme::{Colors, kit, tokens};

impl BuildPage {
    // One card at a time: the questions, then the problems. from: it names what it is about, which opens.
    pub(super) fn waits_panel(
        &self,
        view: &BuildView,
        problems: &[&BuildProblem],
        from: bool,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Div> {
        let question = self.question_panel(view, from, problems.len(), c, cx);
        question.or_else(|| {
            let (first, rest) = problems.split_first()?;
            Some(Self::problem_panel(view, first, rest.len(), from, c, cx))
        })
    }

    fn problem_panel(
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
        let texts = problem.texts.iter().map(|t| div().child(t.clone()));
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .children(from)
            .child(card_title(problem_title(problem), c))
            .children(texts);
        let button = |id: &'static str, label: &'static str, again: bool| {
            let id_of = problem.id.clone();
            kit::button(id, label, c)
                .debug_selector(move || id.into())
                .on_click(cx.listener(move |p, _, _, cx| {
                    let id = id_of.clone();
                    p.tell(BuildAct::Problem { id, again }, cx);
                }))
        };
        let foot = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .pt(tokens::SPACE_4)
            .child(small(more_after(more), c.fg_muted).flex_1())
            .child(button("build-problem-leave", "Leave it", false))
            .children(takes_work(view).then(|| button("build-problem-again", "Try again", true)));
        kit::card(c)
            .debug_selector(|| "build-problem".into())
            .flex_none()
            .p(tokens::SPACE_16)
            .gap(tokens::SPACE_12)
            .child(head)
            .child(foot)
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
