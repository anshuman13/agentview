// The page of a feature's review: the tests, then each screen, which opens the task that made it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::plan::open_row;
use super::review_rules::{self, ReviewRow};
use super::rules::{self, Mark};
use super::{ROW, mark, row_name, status, table_head};
use crate::protocol::{BuildPart, BuildView};
use crate::theme::{Colors, kit, tokens};

impl BuildPage {
    pub(super) fn review_body(&self, view: &BuildView, part: &BuildPart, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let asks = self.asked_at(view, cx);
        // Why the last step gave no result.
        let problem = rules::feature_steps(view, part)
            .next_back()
            .and_then(|s| s.problem.clone());
        let top = Self::page_top("Review", review_rules::review_text(view, part), c)
            .children(problem.map(|why| div().child(why)));
        let tests = review_rules::test_row(view, part, &asks);
        let tests = tests.map(|row| {
            review_line(
                kit::still_row("build-review-tests").mx(-kit::ROW_PAD),
                &row,
                "Passed",
                c,
            )
        });
        let screens = review_rules::screen_rows(view, part);
        let screens = (!screens.is_empty()).then(|| {
            let rows = screens.iter().enumerate().map(|(i, row)| {
                let id = ("build-review-screen", i);
                let el = match row.task {
                    Some(n) => open_row(id, c).on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx))),
                    None => kit::still_row(id).mx(-kit::ROW_PAD),
                };
                review_line(el, row, "Looks right", c).debug_selector(move || format!("build-review-screen-{i}"))
            });
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .child(table_head("Screen", c))
                .child(div().flex().flex_col().children(rows))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(top)
            .children(self.question_panel(view, false, 0, c, cx))
            .children(tests)
            .children(screens)
            .into_any_element()
    }
}

// done: what it says once it is well.
fn review_line(el: Stateful<Div>, row: &ReviewRow, done: &'static str, c: &Colors) -> Stateful<Div> {
    let word = match row.mark {
        Mark::Done => done,
        at => rules::status(at, row.word),
    };
    el.h(ROW)
        .child(row_name(&row.name, c))
        .child(status(mark(row.mark, c), word))
}
