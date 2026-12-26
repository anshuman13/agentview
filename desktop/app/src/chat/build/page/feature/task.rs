// The page of a task while it is built and after: its text, what it asks you or what was sent back, its own screens, how
// it is checked and what comes before it. The chat of its agent stands at the right.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::pictures;
use super::super::plan::{TASK_GAP, section, task_fit};
use super::night::{Waiting, missing_task};
use super::rules::{self, Mark};
use super::{MARK, mark, or_today};
use crate::chat::markdown;
use crate::protocol::{BuildScreen, BuildTask, BuildView, TaskState};
use crate::theme::{Colors, Theme, tokens};
use crate::time::now_ms;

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
        if let Some(part) = rules::reviewed_at(view, n) {
            return Some(self.review_body(view, part, c, cx));
        }
        if view.steps.iter().any(|s| s.n == n && s.kind == rules::LOOK) {
            return Some(self.look_body(view, c, cx));
        }
        let asks = self.asked_at(view, cx);
        let row = rules::work_row(view, n, &asks)?;
        let task = self.task_of(n);
        let text = |what: &str, text: &str| markdown(&format!("build-task-{n}-{what}"), text);
        let waits = self.waits_panel(view, &self.waits_at(view, n, cx), false, c, cx);
        // One without a card, such as in a build that asks nothing.
        let needs = self.needs_of(n).filter(|_| waits.is_none());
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
        let parts = task.and_then(|t| self.subtasks(n, &t.subtasks, t.state == TaskState::Building, c, cx));
        let back = rules::sent_back(view, n);
        // One that is built again shows beside its drawing.
        let pictures = if back.is_empty() {
            self.built_pictures(view, n, c, cx)
        } else {
            None
        };
        let page = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(top)
            .children(waits)
            .children(self.back_panel(view, n, c, cx))
            .children(back.iter().filter_map(|s| self.sent_back(view, s, c, cx)))
            .children(pictures)
            .children(parts)
            .children(checks)
            .children(before);
        Some(page.into_any_element())
    }

    // What waits for you on the page of a task, after its questions. That its fix failed stands here too.
    fn waits_at<'a>(&self, view: &'a BuildView, n: u32, cx: &App) -> Waiting<'a> {
        let at = rules::agent_at(view, n);
        let own = view.tasks.iter().find(|t| t.n == at);
        let own = own.filter(|_| self.asks_on(view, cx).is_empty());
        Waiting {
            missing: own.and_then(|t| missing_task(view, t, now_ms())).into_iter().collect(),
            problems: view.problems.iter().filter(|p| p.task == Some(n)).collect(),
        }
    }

    // What is wrong with a screen that is built again, with its drawing beside the screen as it was built.
    fn sent_back(&self, view: &BuildView, s: &BuildScreen, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let back = s.back.as_ref()?;
        let dark = Theme::of(cx).dark;
        let state = back
            .differences
            .iter()
            .map(|d| d.state.as_str())
            .find(|x| !x.is_empty());
        let state = state.unwrap_or("filled");
        let meant = if s.drawing.is_some() { "Drawing" } else { "Before" };
        let pair = [
            (meant, pictures::meant(view, s, state, dark)),
            ("Built", pictures::real(view, s, state, dark)),
        ];
        let half = (self.body_width() - TASK_GAP) / 2.;
        let figures = pair.into_iter().filter_map(|(side, shot)| {
            let shot = shot?;
            let id = format!("{}-{side}", s.id);
            let figure = self.framed(&id, &shot, side.to_owned(), task_fit(&shot, half, false), c, cx);
            Some(figure.cursor_default().text_color(c.fg_muted))
        });
        let yours = (!back.text.is_empty())
            .then(|| section("What you sent back", None, c).child(div().child(back.text.clone())));
        let found = back.differences.iter().map(|d| div().child(d.text.clone()));
        let found = (!back.differences.is_empty()).then(|| section("What the review found", None, c).children(found));
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .children(yours)
            .children(found)
            .child(div().flex().flex_wrap().gap(px(TASK_GAP)).children(figures));
        Some(body)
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
                div()
                    .size(tokens::SPACE_4)
                    .rounded_full()
                    .bg(c.fg_muted)
                    .into_any_element()
            };
            let sign = div()
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .w(MARK)
                .h(tokens::H_PILL)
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
        all.sort_by_key(|(_, p)| p.phone);
        if all.is_empty() {
            return None;
        }
        let phones = all.iter().filter(|(_, p)| p.phone).count();
        let named = phones > 1 || all.len() - phones > 1;
        let figures = all.iter().map(|(s, p)| {
            let id = s.id.clone();
            let app = if p.phone { "Phone" } else { "Mac" };
            let name = or_today(s, if named { s.name.as_str() } else { app });
            let fit = task_fit(p, self.body_width(), phones > 0);
            self.framed(&s.id, p, name, fit, c, cx)
                .text_color(c.fg_muted)
                .on_click(cx.listener(move |p, _, _, cx| p.open_large(id.clone(), cx)))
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
