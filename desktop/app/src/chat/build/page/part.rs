// An opened part: its drawings in full, its tasks, how it is proved and the other parts.
use gpui_kit::*;

use super::BuildPage;
use crate::protocol::{BuildPlan, BuildView, PlanPart};
use crate::theme::{Colors, kit};

// What this body keeps for itself: its fields and folds.
pub(super) struct State {}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self {}
    }

    // For another part or chat.
    pub fn clear(&mut self) {}
}

impl BuildPage {
    // view: the build, once the plan is being built.
    pub(super) fn part_body(
        &self,
        _plan: &BuildPlan,
        _part: &PlanPart,
        _view: Option<&BuildView>,
        c: &Colors,
        _cx: &Context<Self>,
    ) -> AnyElement {
        kit::empty("The part", c).into_any_element()
    }
}
