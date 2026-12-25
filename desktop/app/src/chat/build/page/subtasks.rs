// The subtasks on the page of a task, planned or built. One agent builds them in this order.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::feature::{MARK, Mark, mark};
use super::plan::section;
use crate::chat::markdown;
use crate::protocol::PlanSubtask;
use crate::theme::{Colors, tokens};

// working: its agent runs, so the first one that is not done is in progress.
pub(super) fn subtasks(n: u32, all: &[PlanSubtask], working: bool, c: &Colors) -> Option<Div> {
    if all.is_empty() {
        return None;
    }
    let now = all.iter().position(|s| !s.done).filter(|_| working);
    let rows = all.iter().enumerate().map(|(i, s)| {
        let state = match s.done {
            true => Mark::Done,
            false if now == Some(i) => Mark::Working,
            false => Mark::Waiting,
        };
        let sign = div()
            .flex()
            .flex_none()
            .items_center()
            .w(MARK)
            .h(px(20.))
            .child(mark(state, c));
        let what = markdown(&format!("subtask-{n}-{i}"), &s.what);
        let text = div()
            .flex_1()
            .min_w_0()
            .child(div().text_color(c.fg_strong).child(s.name.clone()))
            .child(div().text_color(c.fg_muted).child(what));
        div().flex().items_start().gap(tokens::SPACE_12).child(sign).child(text)
    });
    Some(section("Subtasks", None, c).child(div().flex().flex_col().gap(tokens::SPACE_12).children(rows)))
}
