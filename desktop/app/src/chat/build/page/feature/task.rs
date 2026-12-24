// The page of a task while it is built and after: its text, what it asks you, its own screens, how it is checked and
// what comes before it. The chat of its agent stands at the right.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::pictures;
use super::super::plan::{TASK_GAP, section, task_fit};
use super::rules::{self, Mark};
use super::{MARK, mark, or_today, states};
use crate::chat::markdown;
use crate::protocol::{BuildTask, BuildView};
use crate::theme::{Colors, Theme, tokens};

// The lines of its Done when.
fn checks_of(done: &str) -> Vec<&str> {
    let lines = done.lines().map(str::trim);
    lines
        .map(|l| l.strip_prefix("- ").unwrap_or(l))
        .filter(|l| !l.is_empty())
        .collect()
}

impl BuildPage {
    pub(in super::super) fn built_task(
        &self,
        view: &BuildView,
        n: u32,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<AnyElement> {
        let asks = self.asked_at(view, cx);
        let row = rules::work_row(view, n, &asks)?;
        let task = self.task_of(n);
        let text = |what: &str, text: &str| markdown(&format!("build-task-{n}-{what}"), text);
        let question = self.question_panel(view, false, c, cx);
        // One without a card, such as in a build that asks nothing.
        let needs = self.needs_of(n).filter(|_| question.is_none());
        let what = task.map(|t| t.what.as_str()).filter(|t| !t.is_empty());
        // A step has no text in the plan, so it says why it gave no result.
        let problem = || view.steps.iter().find(|s| s.n == n)?.problem.as_deref();
        let top = Self::page_top(&row.name, String::new(), c)
            .children(what.or_else(problem).map(|t| text("what", t)))
            .children(needs.map(|needs| div().child(needs.text.clone())));
        let before = rules::rows_before(view, n, &asks);
        let before = (!before.is_empty()).then(|| {
            let rows = before.iter().map(|row| self.work_row(view, row, c, cx));
            section("Starts after", None, c).child(div().flex().flex_col().children(rows))
        });
        let checks = task.and_then(|t| Self::checks(t, row.mark == Mark::Done, c));
        let page = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(top)
            .children(question)
            .children(self.built_pictures(view, n, c, cx))
            .children(checks)
            .children(before);
        Some(page.into_any_element())
    }

    // Each is ticked once the task is done.
    fn checks(t: &BuildTask, done: bool, c: &Colors) -> Option<Div> {
        let checks = checks_of(&t.done);
        if checks.is_empty() {
            return None;
        }
        let lines = checks.iter().enumerate().map(|(i, line)| {
            let sign = if done {
                mark(Mark::Done, c).into_any_element()
            } else {
                div().size(px(4.)).rounded_full().bg(c.fg_muted).into_any_element()
            };
            let sign = div()
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .w(MARK)
                .h(px(20.))
                .child(sign);
            let said = markdown(&format!("build-task-{}-done-{i}", t.n), line);
            div()
                .flex()
                .items_start()
                .gap(tokens::SPACE_12)
                .child(sign)
                .child(div().flex_1().min_w_0().child(said))
        });
        Some(section("Done when", None, c).children(lines))
    }

    // Named by the app they are of, or by the screen when an app has several. The real screens take the place of the
    // drawings as they come.
    fn built_pictures(&self, view: &BuildView, n: u32, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let dark = Theme::of(cx).dark;
        let own = view.screens.iter().filter(|s| s.tasks.contains(&n));
        let mut all: Vec<_> = own
            .filter_map(|s| Some((s, pictures::latest(view, s, "filled", dark)?)))
            .collect();
        all.sort_by_key(|(_, p)| p.shot.phone);
        if all.is_empty() {
            return None;
        }
        let phones = all.iter().filter(|(_, p)| p.shot.phone).count();
        let named = phones > 1 || all.len() - phones > 1;
        let figures = all.iter().map(|(s, p)| {
            let app = if p.shot.phone { "Phone" } else { "Mac" };
            let name = or_today(s, if named { s.name.as_str() } else { app });
            let fit = task_fit(&p.shot, self.body_width(), phones > 0);
            self.framed(&s.id, &p.shot, (name, states(s, p)), fit, c, cx)
                .cursor_default()
                .text_color(c.fg_muted)
        });
        Some(div().flex().flex_wrap().gap(px(TASK_GAP)).children(figures))
    }
}

#[cfg(test)]
mod tests {
    use super::checks_of;

    #[test]
    fn each_line_of_done_when_is_a_check() {
        assert_eq!(checks_of("- It opens\n\n- It closes "), ["It opens", "It closes"]);
        assert_eq!(checks_of("It opens"), ["It opens"]);
    }
}
