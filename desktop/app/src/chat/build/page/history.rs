// What the engine did, one line for each decision, the newest first.
use gpui_kit::*;

use super::BuildPage;
use crate::protocol::BuildDecision;
use crate::theme::{Colors, kit};

// What this body keeps for itself: its fields and folds.
pub(super) struct State {}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self {}
    }

    // Opened again, or another chat.
    pub fn clear(&mut self) {}
}

impl BuildPage {
    // None until it has been read. The panel gives it its height, and it scrolls by itself.
    pub(super) fn history_body(
        &self,
        _history: Option<&Result<Vec<BuildDecision>, String>>,
        c: &Colors,
        _cx: &Context<Self>,
    ) -> AnyElement {
        kit::empty("The history", c).into_any_element()
    }
}
