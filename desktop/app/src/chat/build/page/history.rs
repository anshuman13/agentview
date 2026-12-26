// What the engine did, one line for each decision, the newest first.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use super::plan::small;
use crate::protocol::BuildDecision;
use crate::theme::{Colors, kit, tokens};
use crate::time::{now_ms, stamp};

// The lines drawn at first, and with each click on Show earlier.
const PAGE: usize = 60;

// What this body keeps for itself: its fields and folds.
pub(super) struct State {
    most: usize,
}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self { most: PAGE }
    }

    // Opened again, or another chat.
    pub fn clear(&mut self) {
        self.most = PAGE;
    }
}

impl BuildPage {
    // None until it has been read. The panel gives it its height, and it scrolls by itself.
    pub(super) fn history_body(
        &self,
        history: Option<&Result<Vec<BuildDecision>, String>>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> AnyElement {
        let body = match history {
            None => kit::loading("build-history-loading", 4),
            Some(Err(why)) => {
                let retry = kit::button("build-history-retry", "Retry", c)
                    .on_click(cx.listener(|p, _, _, cx| p.load_history(cx)));
                kit::failed(why.clone(), Some(retry), c)
            }
            Some(Ok(all)) if all.is_empty() => kit::empty("Nothing has happened yet", c),
            Some(Ok(all)) => {
                let now = now_ms();
                let lines = all.iter().rev().take(self.history_state.most);
                let earlier = (all.len() > self.history_state.most).then(|| {
                    kit::more_link("build-history-earlier", "Show earlier", c).on_click(cx.listener(|p, _, _, cx| {
                        p.history_state.most += PAGE;
                        cx.notify();
                    }))
                });
                div()
                    .flex()
                    .flex_col()
                    .children(lines.enumerate().map(|(i, d)| {
                        decision(d, now, c)
                            .py(tokens::SPACE_8)
                            .when(i > 0, |d| d.border_t_1().border_color(c.border))
                    }))
                    .children(earlier)
            }
        };
        div()
            .id("build-history")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.side_scroll)
            .px(tokens::SPACE_16)
            .py(tokens::SPACE_8)
            .child(body)
            .into_any_element()
    }
}

fn decision(d: &BuildDecision, now: i64, c: &Colors) -> Div {
    let words = div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .child(div().text_color(c.fg_strong).child(d.did.clone()))
        .children((!d.why.is_empty()).then(|| small(d.why.clone(), c.fg_muted)));
    div()
        .flex()
        .flex_none()
        .items_start()
        .gap(tokens::SPACE_12)
        .child(
            small(stamp(d.at, now), c.fg_muted)
                .flex_none()
                // The same for each time of the day.
                .min_w(px(36.))
                .line_height(tokens::LINE_BODY),
        )
        .child(words)
}
