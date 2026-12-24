// Open it, the main button of what is finished. The build knows no address of the built app, so it says where to find
// and try it, in the place of the conversation.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::{BuildPage, Shown, Side};
use super::review_rules::{Tried, tried_of};
use crate::chat::markdown;
use crate::protocol::BuildView;
use crate::theme::{Colors, kit, tokens};

impl BuildPage {
    // Of the open feature, else of the whole build.
    pub(in super::super) fn tried_on(&self) -> Option<Tried> {
        let Some(Shown::Build(view)) = self.shown() else {
            return None;
        };
        tried_of(view, self.feature_on(view))
    }

    // On the page of a whole build it comes after what the build asks you and what was not built.
    pub(in super::super) fn open_button(
        &self,
        view: &BuildView,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Option<Stateful<Div>> {
        self.tried_on()?;
        let waits = || !self.asks_on(view, cx).is_empty() || !self.waits_in(view, cx).missing.is_empty();
        if self.feature_on(view).is_none() && waits() {
            return None;
        }
        let button = kit::primary("build-page-open-it", "Open it", "", c)
            .debug_selector(|| "build-page-open-it".into())
            .on_click(cx.listener(|p, _, _, cx| p.open_side(Side::Tried, cx)));
        Some(button)
    }

    pub(in super::super) fn tried_body(&self, c: &Colors) -> AnyElement {
        let Tried {
            features,
            left,
            unchecked,
        } = self.tried_on().unwrap_or_default();
        let named = features.len() > 1;
        let features = features.into_iter().enumerate().map(|(i, (name, text))| {
            let text = markdown(&format!("build-tried-{i}"), &text);
            if named {
                kit::group(kit::section(name, c), text)
            } else {
                div().child(text)
            }
        });
        let list = |id: &str, title: &'static str, lines: Vec<String>| {
            (!lines.is_empty()).then(|| {
                let lines: Vec<String> = lines.into_iter().map(|l| format!("- {l}")).collect();
                kit::group(kit::section(title, c), markdown(id, &lines.join("\n")))
            })
        };
        let column = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .p(tokens::SPACE_16)
            .children(features)
            .children(list("build-tried-left", "Left for you", left))
            .children(list("build-tried-unchecked", "Not checked", unchecked));
        div()
            .id("build-tried")
            .debug_selector(|| "build-tried".into())
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .child(column)
            .into_any_element()
    }
}
