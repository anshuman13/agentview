// The page of the search for more work: its prompt, where it looks and what came of it. A search says only at its end
// what it found, so while one runs it looks at all of its places.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::super::BuildPage;
use super::super::super::plan::{open_row, section, small};
use super::super::rules::{LOOKING, Mark, look_row, status as word_of};
use super::super::{ROW, mark, row_name, status};
use super::rules::did_with;
use crate::protocol::{BuildPart, BuildView};
use crate::theme::{Colors, kit, tokens};

const PLACES: [&str; 3] = ["The built app", "What the reviews found", "Open tasks on the Board"];

impl BuildPage {
    pub(in super::super) fn look_body(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let text = "When your own features are built or wait for you, an agent looks for more with this prompt.";
        let prompt = view.more.clone().map(|prompt| {
            div()
                .debug_selector(|| "build-look-prompt".into())
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_12)
                .rounded(tokens::R_CONTROL)
                .bg(c.card_hover)
                .text_color(c.fg_strong)
                .child(prompt)
        });
        let (at, word) = match look_row(view, &[]) {
            Some(_) => (Mark::Working, Some("Looking")),
            None => (Mark::Done, None),
        };
        let places = PLACES.into_iter().enumerate().map(|(i, name)| {
            kit::still_row(("build-look-place", i))
                .mx(-kit::ROW_PAD)
                .h(ROW)
                .child(row_name(name, c))
                .child(status(mark(at, c), word_of(at, word)))
        });
        let found: Vec<_> = view.parts.iter().filter(|p| p.found.is_some()).collect();
        let did = (!found.is_empty()).then(|| {
            let rows = found.into_iter().map(|part| Self::did_row(part, c, cx));
            section("What it did with it", None, c).child(div().flex().flex_col().children(rows))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(Self::page_top(LOOKING, text.into(), c).children(prompt))
            .children(self.question_panel(view, false, 0, c, cx))
            .child(section("What it looked at", None, c).child(div().flex().flex_col().children(places)))
            .children(did)
            .into_any_element()
    }

    fn did_row(part: &BuildPart, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let id = part.id.clone();
        let name = SharedString::from(format!("build-look-{id}"));
        let words = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(part.name.clone()),
            )
            .child(small(did_with(part), c.fg_muted));
        open_row(name, c)
            .py(tokens::SPACE_8)
            .child(words)
            .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
    }
}
