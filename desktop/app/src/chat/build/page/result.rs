// The end of a build: what you can do now, the built screens beside their drawings, what is left and what was checked.
use gpui_kit::*;

use super::BuildPage;
use crate::protocol::{BuildResult, BuildView};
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
    pub(super) fn result_body(
        &self,
        _view: &BuildView,
        _result: &BuildResult,
        c: &Colors,
        _cx: &Context<Self>,
    ) -> AnyElement {
        kit::empty("The result", c).into_any_element()
    }
}
