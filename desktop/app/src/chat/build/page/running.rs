// A build that runs: the line of the engine with its History link, and each part with its picture, its tasks at work
// and what works now.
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
    pub(super) fn running_body(&self, _view: &BuildView, c: &Colors, _cx: &Context<Self>) -> AnyElement {
        kit::empty("The running build", c).into_any_element()
    }
}
