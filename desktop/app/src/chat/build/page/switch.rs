// The switch between the builds of a chat and a plan that has not started.
use gpui_kit::*;

use super::BuildPage;
use super::rules::Entry;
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
    // There are at least two.
    pub(super) fn switch_body(&self, _entries: &[Entry], c: &Colors, _cx: &Context<Self>) -> AnyElement {
        kit::empty("The builds of this chat", c).into_any_element()
    }
}
