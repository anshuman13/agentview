// What the build needs from you: a blocked task or step, or the check command, with an example and the answers.
use gpui_kit::*;

use super::BuildPage;
use crate::protocol::BuildView;
use crate::theme::{Colors, kit};

// What this body keeps for itself: its fields and folds.
pub(super) struct State {}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self {}
    }

    // For another chat.
    pub fn clear(&mut self) {}
}

impl BuildPage {
    // None while nothing does.
    pub(super) fn question_body(&self, view: &BuildView, c: &Colors, _cx: &Context<Self>) -> Option<AnyElement> {
        view.sum
            .needs_you
            .then(|| kit::empty("The question", c).into_any_element())
    }
}
