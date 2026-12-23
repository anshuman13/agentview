// How wide code gets: with word wrap on it wraps at 80 letters, or sooner in a narrow pane. With it off a diff is as wide
// as its longest line, scrolled sideways inside its pane.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::diff::DiffMode;
use crate::settings::prefs::{Prefs, code_size};
use crate::theme::{kit, tokens};

// The line number, the sign and some air after the text, a little over what the diff view takes.
const BESIDE: Pixels = px(66.);
// The code editor's padding, fold arrows, change bars and the air after the text, without its line numbers.
const EDITOR_BESIDE: Pixels = px(72.);
// The letters of a line before it wraps.
const WRAP_AT: f32 = 80.;
// The spaces the diff view shows a tab as.
const TAB: usize = 4;

// How many letters wide the longest line is.
fn longest(text: &str) -> usize {
    text.lines()
        .map(|l| l.chars().map(|ch| if ch == '\t' { TAB } else { 1 }).sum::<usize>())
        .max()
        .unwrap_or(0)
}

// The width of one letter of code.
fn letter(cx: &App) -> Pixels {
    let text = cx.text_system();
    text.advance(text.resolve_font(&font(tokens::FONT_CODE)), code_size(), 'm')
        .map_or(px(8.), |s| s.width)
}

// The most a code editor of so many lines takes, None with word wrap off. It has room for three digits at least.
pub fn editor_width(lines: usize, cx: &App) -> Option<Pixels> {
    let digits = lines.max(1).ilog10().max(2) + 1;
    Prefs::of(cx)
        .word_wrap
        .then(|| EDITOR_BESIDE + letter(cx) * (WRAP_AT + digits as f32))
}

// `diff` wrapped at `WRAP_AT` with word wrap on, else in a box that scrolls sideways to the end of the longest line.
pub fn wide_diff(
    id: impl Into<ElementId>,
    diff: AnyElement,
    old: &str,
    new: &str,
    mode: DiffMode,
    scroll: &ScrollHandle,
    cx: &App,
) -> AnyElement {
    let sides = if mode == DiffMode::Split { 2. } else { 1. };
    if Prefs::of(cx).word_wrap {
        let width = (BESIDE + letter(cx) * WRAP_AT) * sides;
        return div().size_full().max_w(width).child(diff).into_any_element();
    }
    let width = (BESIDE + letter(cx) * longest(old).max(longest(new)) as f32) * sides;
    kit::sideways(div().id(id), scroll)
        .size_full()
        .overflow_x_scroll()
        .restrict_scroll_to_axis()
        .child(div().h_full().w(width).min_w_full().child(diff))
        .into_any_element()
}
