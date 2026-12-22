// A diff with word wrap off: as wide as its longest line, scrolled sideways inside its pane.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::diff::DiffMode;
use crate::settings::prefs::{Prefs, code_size};
use crate::theme::{kit, tokens};

// The line number, the sign and some air after the text, a little over what the diff view takes.
const BESIDE: Pixels = px(72.);
// The spaces the diff view shows a tab as.
const TAB: usize = 4;

// How many letters wide the longest line is.
fn longest(text: &str) -> usize {
    text.lines()
        .map(|l| l.chars().map(|ch| if ch == '\t' { TAB } else { 1 }).sum::<usize>())
        .max()
        .unwrap_or(0)
}

// `diff` as it is with word wrap on, else in a box that scrolls sideways to the end of the longest line.
pub fn wide_diff(
    id: impl Into<ElementId>,
    diff: AnyElement,
    old: &str,
    new: &str,
    mode: DiffMode,
    scroll: &ScrollHandle,
    cx: &App,
) -> AnyElement {
    if Prefs::of(cx).word_wrap {
        return diff;
    }
    let text = cx.text_system();
    let letter = text
        .advance(text.resolve_font(&font(tokens::FONT_CODE)), code_size(), 'm')
        .map_or(px(8.), |s| s.width);
    let side = BESIDE + letter * longest(old).max(longest(new)) as f32;
    let width = if mode == DiffMode::Split { side * 2. } else { side };
    kit::sideways(div().id(id), scroll)
        .size_full()
        .overflow_x_scroll()
        .restrict_scroll_to_axis()
        .child(div().h_full().w(width).min_w_full().child(diff))
        .into_any_element()
}
