// The page of a task that is planned: its text, its own drawings, how it is checked and what comes before it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::pictures::Shot;
use super::figure::{DESKTOP_SHAPE, Drawn, Fit, PHONE_SHAPE, drawn};
use super::rules::{Opened, tasks_of};
use super::section;
use crate::chat::markdown;
use crate::protocol::{BuildPlan, PlanTask};
use crate::theme::tokens;
use crate::theme::{Colors, kit};

const PHONE_WIDE: f32 = 200.;
pub(in super::super) const TASK_GAP: f32 = 24.;
// The narrowest picture of the Mac beside one of the phone.
const BESIDE_MIN: f32 = 280.;

// How large a picture stands on the page of a task that is this wide. phones: some are of the phone, and then all are
// equally tall.
pub(in super::super) fn task_fit(shot: &Shot, width: f32, phones: bool) -> Fit {
    let tall = (PHONE_WIDE / PHONE_SHAPE).floor();
    let left = width - PHONE_WIDE - TASK_GAP;
    if shot.phone {
        Fit::tall(shot, PHONE_WIDE, tall)
    } else if phones && left >= BESIDE_MIN {
        Fit::tall(shot, left, tall)
    } else {
        Fit::tall(shot, width, (width / DESKTOP_SHAPE).floor())
    }
}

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
            .gap(tokens::SPACE_12)
            .child(kit::item_title(task.name.clone(), c))
            .children((!task.what.trim().is_empty()).then(|| text("what", &task.what)));
        div()
            .flex()
            .flex_col()
            .gap(px(TASK_GAP))
            .child(top)
            .children((!own.is_empty()).then(|| self.task_pictures(&own, c, cx)))
            .children(self.subtasks(task.n, &task.subtasks, false, c, cx))
            .children(
                (!task.done.trim().is_empty())
                    .then(|| section("Done when", None, c).child(text("done", &format!("- {}", task.done)))),
            )
            .children(
                (!before.is_empty())
                    .then(|| section("Starts after", None, c).child(self.task_rows(&before, &all, None, c, cx))),
            )
    }

    // Named by the app they are of, or by the screen when an app has several.
    fn task_pictures(&self, own: &[&Drawn<'_>], c: &Colors, cx: &Context<Self>) -> Div {
        let width = self.body_width();
        let phones = own.iter().filter(|d| d.shot.phone).count();
        let named = phones > 1 || own.len() - phones > 1;
        let pictures = own.iter().map(|d| {
            let fit = task_fit(&d.shot, width, phones > 0);
            let name = if named { d.name() } else { d.app() };
            let to = Opened::Picture(d.screen.id.clone());
            self.figure(d, name, fit, to, c, cx).text_color(c.fg_muted)
        });
        div().flex().flex_wrap().gap(px(TASK_GAP)).children(pictures)
    }
}
