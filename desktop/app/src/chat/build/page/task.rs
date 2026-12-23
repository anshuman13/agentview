// A task in the place of the conversation: its goal, what is done, what its agent does now, the log and a message to
// it.
use gpui_kit::*;

use super::BuildPage;
use super::Log;
use crate::theme::{Colors, kit};

// What this body keeps for itself: its fields and folds.
pub(super) struct State {}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self {}
    }

    // For another task or chat.
    pub fn clear(&mut self) {}
}

impl BuildPage {
    // n: the place of a task, or of a step over 1000. The panel gives it its height: it scrolls by itself and may keep
    // a foot.
    pub(super) fn task_body(&self, _n: u32, _log: &Log, c: &Colors, _cx: &Context<Self>) -> AnyElement {
        kit::empty("The task", c).into_any_element()
    }
}
