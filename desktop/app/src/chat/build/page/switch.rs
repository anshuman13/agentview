// The switch between the builds of a chat and a plan that has not started.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use super::rules::Entry;
use crate::theme::tokens;
use crate::theme::{Colors, kit};

// What this body keeps for itself: nothing, the page has the choice.
pub(super) struct State {}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self {}
    }

    // For another chat.
    pub fn clear(&mut self) {}
}

impl BuildPage {
    // There are at least two. They go on over more lines where one is too short.
    pub(super) fn switch_body(&self, entries: &[Entry], c: &Colors, cx: &Context<Self>) -> AnyElement {
        let items = entries.iter().enumerate().map(|(i, entry)| {
            let pick = entry.pick.clone();
            let label = format!("{} · {}", entry.title, entry.word);
            kit::seg_item(("build-switch", i), label, entry.on, c)
                .h_auto()
                .min_h(tokens::H_TREE)
                .max_w_full()
                .debug_selector(move || format!("build-switch-{i}"))
                .on_click(cx.listener(move |p, _, _, cx| p.choose(pick.clone(), cx)))
        });
        kit::segmented(items, c)
            .flex_wrap()
            .self_start()
            .max_w_full()
            .into_any_element()
    }
}
