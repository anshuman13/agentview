// The page of a task that is planned: its text, its own drawings, how it is checked and what comes before it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::figure::{DESKTOP_SHAPE, Drawn, Fit, PHONE_SHAPE, drawn};
use super::rules::{Opened, tasks_of};
use super::{section, title};
use crate::chat::markdown;
use crate::protocol::{BuildPlan, PlanTask};
use crate::theme::Colors;

const PHONE_WIDE: f32 = 200.;
const GAP: f32 = 24.;
// The narrowest picture of the Mac beside one of the phone.
const BESIDE_MIN: f32 = 280.;

impl BuildPage {
    pub(super) fn plan_task(&self, plan: &BuildPlan, task: &PlanTask, c: &Colors, cx: &Context<Self>) -> Div {
        let all = drawn(plan, &plan.parts);
        let own: Vec<_> = all.iter().filter(|d| task.screens.contains(&d.screen.id)).collect();
        let tasks = tasks_of(&plan.parts);
        let before: Vec<_> = tasks.into_iter().filter(|t| task.after.contains(&t.id)).collect();
        let text = |what: &str, text: &str| markdown(&format!("plan-task-{}-{what}", task.n), text);
        let top = div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(title(&task.name, c))
            .children((!task.what.trim().is_empty()).then(|| text("what", &task.what)));
        div()
            .flex()
            .flex_col()
            .gap(px(GAP))
            .child(top)
            .children((!own.is_empty()).then(|| self.task_pictures(&own, c, cx)))
            .children(
                (!task.done.trim().is_empty())
                    .then(|| section("Done when", None, c).child(text("done", &format!("- {}", task.done)))),
            )
            .children(
                (!before.is_empty())
                    .then(|| section("Starts after", None, c).child(self.task_rows(&before, &all, None, c, cx))),
            )
    }

    // Named by the app they are of, or by the screen when an app has several. All are equally tall beside a phone.
    fn task_pictures(&self, own: &[&Drawn<'_>], c: &Colors, cx: &Context<Self>) -> Div {
        let width = self.body_width();
        let phones = own.iter().filter(|d| d.shot.phone).count();
        let named = phones > 1 || own.len() - phones > 1;
        let left = width - PHONE_WIDE - GAP;
        let pictures = own.iter().map(|d| {
            let fit = if d.shot.phone {
                Fit::tall(&d.shot, PHONE_WIDE, (PHONE_WIDE / PHONE_SHAPE).floor())
            } else if phones > 0 && left >= BESIDE_MIN {
                Fit::tall(&d.shot, left, (PHONE_WIDE / PHONE_SHAPE).floor())
            } else {
                Fit::tall(&d.shot, width, (width / DESKTOP_SHAPE).floor())
            };
            let name = if named { d.name() } else { d.app() };
            let to = Opened::Picture(d.screen.id.clone());
            self.figure(d, name, fit, to, c, cx).text_color(c.fg_muted)
        });
        div().flex().flex_wrap().gap(px(GAP)).children(pictures)
    }
}
