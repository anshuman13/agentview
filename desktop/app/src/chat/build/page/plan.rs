// The plan: how it works in steps, what you get as pictures, the choices you can change, and what stays as it is.
use gpui_kit::*;

use super::BuildPage;
use crate::protocol::BuildPlan;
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
    pub(super) fn plan_body(&self, _plan: &BuildPlan, c: &Colors, _cx: &Context<Self>) -> AnyElement {
        kit::empty("The plan", c).into_any_element()
    }
}
