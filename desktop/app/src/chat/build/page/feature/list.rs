// A build with several features: what it asks you first, then a row per feature, which opens its page.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::plan::{open_row, small};
use super::rules::{self, FeatureRow, Mark};
use super::{MARK, ROW, STATUS_W, row_name, status};
use crate::protocol::BuildView;
use crate::theme::{Colors, kit, tokens};

const TASKS_W: Pixels = px(48.);

// The hexagon of a project on the Board, but a question and what is not built read as those of a task.
fn feature_mark(at: Mark, c: &Colors) -> Svg {
    let (name, tone) = match at {
        Mark::Waiting => ("project-empty", c.fg_muted),
        Mark::Working => ("project-half", c.needs),
        Mark::Planning => ("project-empty", c.needs),
        Mark::Done => ("project-done", c.ok),
        Mark::NeedsYou | Mark::NotBuilt => return super::mark(at, c),
    };
    kit::icon(name, MARK, tone)
}

// The room between the number and the mark of the status.
fn count(text: impl Into<SharedString>) -> Div {
    div()
        .flex_none()
        .w(TASKS_W)
        .mr(tokens::SPACE_16)
        .text_right()
        .child(text.into())
}

impl BuildPage {
    pub(in super::super) fn features_body(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let asks = self.asked_at(view, cx);
        let goal = self.plan_on().map(|p| p.goal.clone()).unwrap_or_default();
        let head = div()
            .flex()
            .gap(tokens::SPACE_12)
            .child(small("Name", c.fg_muted).flex_1())
            .child(count("Tasks").text_size(tokens::TEXT_SMALL).text_color(c.fg_muted))
            .child(small("Status", c.fg_muted).flex_none().w(STATUS_W));
        let features = rules::feature_rows(view, &asks)
            .into_iter()
            .map(|row| Self::feature_row(row, c, cx));
        let rest = rules::build_rows(view, &asks);
        let rest = rest.iter().map(|row| self.work_row(view, row, c, cx));
        let rows = div().flex().flex_col().children(features).children(rest);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(Self::page_top(&view.sum.title, goal, c).children(Self::night_says(view, c)))
            .children(self.waits_panel(view, &self.waits_in(view, cx), true, c, cx))
            .child(div().flex().flex_col().gap(tokens::SPACE_4).child(head).child(rows))
            .children(self.night_rows(view, c, cx))
            .into_any_element()
    }

    // One that is only a plan has no tasks to count.
    pub(super) fn feature_row(row: FeatureRow, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let tasks = if row.tasks > 0 {
            row.tasks.to_string()
        } else {
            String::new()
        };
        let name = SharedString::from(format!("build-part-{}", row.id));
        let (selector, id) = (name.clone(), row.id);
        open_row(name, c)
            .debug_selector(move || selector.to_string())
            .h(ROW)
            .child(row_name(&row.name, c))
            .child(count(tasks))
            .child(status(feature_mark(row.mark, c), rules::status(row.mark, row.word)))
            .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
    }
}
