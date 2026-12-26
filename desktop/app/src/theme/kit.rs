// The hub pages' shared pieces: a centred page column, large titles, section labels, grouped cards with hairline
// separators, pills and round checks. See .mekk/specs/gpui-codex-design.md.
use std::cell::Cell;
use std::ops::Range;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::ElementExt;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;

// By name too, since gpui has a `list` of its own.
pub use tilework_gpui::kit::list;
pub use tilework_gpui::kit::*;

use super::Theme;
pub use super::dialog::dialog;
use super::tokens::{self, Colors};
use crate::diff::word_marks;
use crate::shell::swipe::Swipe;

// The page's one primary action. Without an icon when its name is empty.
pub fn primary(id: impl Into<ElementId>, label: impl Into<SharedString>, icon_name: &str, c: &Colors) -> Stateful<Div> {
    fit(tilework_gpui::kit::primary(id, label, icon_name, c), icon_name)
}

// The primary button while it cannot be used.
pub fn primary_off(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    icon_name: &str,
    c: &Colors,
) -> Stateful<Div> {
    fit(tilework_gpui::kit::primary_off(id, label, icon_name, c), icon_name)
}

// Tilework leaves 14px for the icon of a primary button that has none. With this gap that room is the padding at the left,
// as wide as the one at the right.
fn fit(button: Stateful<Div>, icon_name: &str) -> Stateful<Div> {
    button.when(icon_name.is_empty(), |d| d.pl_0().gap(px(-3.)))
}

// Marks what scrolls sideways, so a swipe over it moves it and goes back or forward only from its end.
pub fn sideways(el: Stateful<Div>, scroll: &ScrollHandle) -> Stateful<Div> {
    let at = scroll.clone();
    el.track_scroll(scroll)
        .on_scroll(move |_, _, cx| cx.default_global::<Swipe>().over(&at))
}

// The arrow a swipe shows at the window's edge once it is far enough to go back or forward.
pub fn swipe_arrow(back: bool, c: &Colors) -> Div {
    let name = if back { "arrow-left" } else { "arrow-right" };
    let arrow = div()
        .flex()
        .items_center()
        .justify_center()
        .size(px(28.))
        .child(icon(name, px(15.), c.fg_muted))
        .rounded_full()
        .bg(c.surf_bg)
        .border_1()
        .border_color(c.border_card);
    div()
        .absolute()
        .top_0()
        .bottom_0()
        .flex()
        .items_center()
        .map(|d| {
            if back {
                d.left(tokens::SPACE_16)
            } else {
                d.right(tokens::SPACE_16)
            }
        })
        .child(arrow)
}

// The bar over a page: where you are and the way back at the left, its actions at the right.
pub fn bar(c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(px(52.))
        .px(tokens::SPACE_16)
        .border_b_1()
        .border_color(c.border)
}

// One of the pages this one was opened from, in its `bar`.
pub fn crumb_button(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let (hover, strong, focus) = (c.card_hover, c.fg_strong, c.focus);
    div()
        .id(id)
        .flex_none()
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .rounded(tokens::R_CONTROL)
        .tab_index(0)
        .key_context(super::keys::CONTROL)
        .focus_visible(move |d| d.bg(focus.opacity(0.1)))
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.bg(hover).text_color(strong))
        .child(label.into())
}

// Where you are, at the left of a `bar`: the pages it was opened from, then its own name.
pub fn crumbs(over: impl IntoIterator<Item = Stateful<Div>>, here: impl Into<SharedString>, c: &Colors) -> Div {
    let arrow = || icon("chevron-right", px(12.), c.fg_muted).into_any_element();
    let over = over.into_iter().flat_map(|back| [back.into_any_element(), arrow()]);
    div()
        .flex()
        .flex_1()
        .min_w_0()
        .items_center()
        .gap(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .children(over)
        .child(cut(here).min_w_0().px(tokens::SPACE_8).text_color(c.fg_strong))
}

// What a page under a `bar` is about, in its column.
pub fn title(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .text_size(px(24.))
        .line_height(px(32.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(text.into())
}

// `title_bar` for a page that stands beside its chat.
pub fn side_title(title: impl Into<SharedString>, sub: Option<String>, c: &Colors) -> Div {
    title_of(tokens::TEXT_SIDE_TITLE, title.into(), sub, c)
}

fn title_of(size: Pixels, title: SharedString, sub: Option<String>, c: &Colors) -> Div {
    div().flex().flex_wrap().items_center().gap(tokens::SPACE_8).child(
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w(px(160.))
            .gap(tokens::SPACE_2)
            .child(
                div()
                    .text_size(size)
                    .line_height(px(32.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(page_title(title)),
            )
            .children(
                sub.filter(|s| !s.is_empty())
                    .map(|s| div().text_size(tokens::TEXT_BODY).text_color(c.fg_muted).child(s)),
            ),
    )
}

// A step of the way back in a page's header.
pub fn crumb(id: &'static str, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let strong = c.fg_strong;
    div()
        .id(id)
        .debug_selector(move || id.into())
        .min_w(px(20.))
        .truncate()
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.text_color(strong))
        .child(label.into())
}

pub(crate) fn round_row(row: &mut AnyElement, first: bool, last: bool) {
    if let Some(row) = row.downcast_mut::<Stateful<Div>>() {
        let style = std::mem::take(row.style());
        *row.style() = round_ends(style, first, last);
    }
}

// Text with an ellipsis where `is_cut` finds it too long for its width, and then the full text in a tooltip.
fn shortened(
    id: impl Into<ElementId>,
    text: SharedString,
    is_cut: fn(&SharedString, Pixels, &mut Window) -> bool,
) -> Stateful<Div> {
    let cut = Rc::new(Cell::new(false));
    let (seen, full, measured) = (cut.clone(), text.clone(), text.clone());
    div()
        .id(id)
        .overflow_hidden()
        .text_ellipsis()
        .tooltip(move |window, cx| {
            if seen.get() {
                Tooltip::new(full.clone()).build(window, cx)
            } else {
                cx.new(|_| EmptyView).into()
            }
        })
        .child(text)
        .on_prepaint(move |b, window, _| cut.set(is_cut(&measured, b.size.width, window)))
}

// A page's title on at most two lines.
fn page_title(text: SharedString) -> Stateful<Div> {
    let too_long = |text: &SharedString, room: Pixels, window: &mut Window| {
        let style = window.text_style();
        let size = style.font_size.to_pixels(window.rem_size());
        let run = style.to_run(text.len());
        let shaped = window
            .text_system()
            .shape_text(text.clone(), size, &[run], Some(room), None);
        shaped.is_ok_and(|lines| lines.iter().map(|l| l.wrap_boundaries().len() + 1).sum::<usize>() > 2)
    };
    shortened("page-title", text, too_long).line_clamp(2)
}

// What follows the pointer while a row or card is dragged.
pub struct Ghost(pub String);

impl Render for Ghost {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        div()
            .max_w(px(320.))
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_6)
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(c.border_strong)
            .bg(c.surf_overlay)
            .shadow_md()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_strong)
            .truncate()
            .child(self.0.clone())
    }
}

// A chip that only says something.
pub fn chip_still(text: impl Into<SharedString>, on: bool, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(px(26.))
        .px(tokens::SPACE_12)
        .rounded_full()
        .border_1()
        .text_size(tokens::TEXT_SMALL)
        .when(on, |d| d.bg(c.primary).border_color(c.primary).text_color(c.on_primary))
        .when(!on, |d| d.border_color(c.border_strong).bg(c.field).text_color(c.fg))
        .child(text.into())
}

fn circle() -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(18.))
        .rounded_full()
        .border(px(1.5))
}

// The ring of a task or a step; done is green with a tick.
pub fn done_check(done: bool, c: &Colors) -> Div {
    if !done {
        return check(false, c);
    }
    circle().border_color(c.ok).child(icon("check", px(12.), c.ok))
}

// The circle, or with `several` the box, in front of an answer to pick.
pub fn pick_mark(on: bool, several: bool, c: &Colors) -> Div {
    let mark = div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(16.))
        .mt(px(2.))
        .border_color(if on { c.fg_strong } else { c.fg_muted });
    if several {
        return mark
            .rounded(tokens::R_ROW)
            .border(px(1.5))
            .when(on, |d| d.bg(c.fg_strong).child(icon("check", px(12.), c.surf_bg)));
    }
    mark.rounded_full().border(px(if on { 5. } else { 1.5 }))
}

// Words of a decoder, a status code or the system: they say nothing to the user.
const RAW: [&str; 11] = [
    "invalid type",
    "invalid value",
    "invalid length",
    "missing field",
    "unknown field",
    "unknown variant",
    "duplicate field",
    "expected ",
    " at line ",
    "os error",
    "HTTP ",
];

// The reasons for a failed load that are ours and say what is wrong. Any other is the server's own text.
const KNOWN: [&str; 3] = ["Not connected", "The server did not answer", "Mordin is not answering"];

// The line to show for "Could not load trips: <why>", and the reason alone when it is raw.
pub fn plain(text: &str) -> (String, Option<String>) {
    let loads = text.starts_with("Could not ");
    let raw = |s: &str| RAW.iter().any(|r| s.contains(r));
    if let Some((what, why)) = text.split_once(": ").filter(|(what, _)| loads && !raw(what)) {
        let known = KNOWN.iter().any(|k| why.starts_with(k)) && !raw(why);
        return if known {
            (text.to_owned(), None)
        } else {
            (what.to_owned(), Some(why.to_owned()))
        };
    }
    if !raw(text) {
        return (text.to_owned(), None);
    }
    let (line, why) = match text.split_once(": ") {
        Some((what, why)) if !what.is_empty() && !raw(what) => (what, why),
        _ => ("Could not load this", text),
    };
    (line.to_owned(), Some(why.to_owned()))
}

// The grey box of a line over the rows it is about, with its button at the end.
pub fn notice(c: &Colors) -> Div {
    div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap(tokens::SPACE_12)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(px(10.))
        .bg(c.field)
}

// How long a load may take before the page says so.
const LOAD_WAIT: Duration = Duration::from_millis(300);

fn is_late(id: ElementId, window: &mut Window, cx: &mut App) -> bool {
    let late = window.use_keyed_state(id, cx, |_, cx| {
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(LOAD_WAIT).await;
            let _ = this.update(cx, |late: &mut bool, cx| {
                *late = true;
                cx.notify();
            });
        })
        .detach();
        false
    });
    *late.read(cx)
}

#[derive(IntoElement)]
struct Loading {
    id: ElementId,
    // None for a text.
    rows: Option<usize>,
    // Between the lines of a text.
    gap: Pixels,
}

// How wide the lines of a text on its way are.
const TEXT_BARS: [f32; 6] = [0.62, 0.48, 0.71, 0.55, 0.4, 0.66];

impl RenderOnce for Loading {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = Theme::of(cx).c;
        if !is_late(self.id, window, cx) {
            return div();
        }
        let Some(rows) = self.rows else {
            let bar = |w: f32| div().h(px(12.)).w(relative(w)).rounded(px(6.)).bg(c.field);
            let line = |w: f32| div().flex().items_center().h(px(36.)).child(bar(w));
            return div().flex().flex_col().gap(self.gap).children(TEXT_BARS.map(line));
        };
        let bar = |w: f32| div().h(px(10.)).w(relative(w)).rounded(tokens::R_ROW).bg(c.card_hover);
        let rows = (0..rows).map(|i| {
            // Two widths, so that the bars read as rows of text.
            let w = if i % 2 == 0 { 0.45 } else { 0.32 };
            div()
                .flex()
                .items_center()
                .justify_between()
                .min_h(ROW_MIN)
                .px(ROW_PAD)
                .child(bar(w))
                .child(bar(0.12))
                .into_any_element()
        });
        list(rows.collect(), ROW_PAD, &c)
    }
}

// A text on its way: nothing at first, then loose bars like its lines.
pub fn loading_text(id: impl Into<ElementId>) -> Div {
    loading_bars(id, px(0.))
}

// The same bars, `gap` apart, for a list without cards.
pub fn loading_bars(id: impl Into<ElementId>, gap: Pixels) -> Div {
    let id = id.into();
    div().w_full().child(Loading { id, rows: None, gap })
}

#[derive(IntoElement)]
struct LoadingText {
    id: ElementId,
    widths: &'static [f32],
}

impl RenderOnce for LoadingText {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let late = is_late(self.id, window, cx);
        let bar = |w: &f32| div().h(px(12.)).w(relative(*w)).rounded(px(6.)).bg(c.field);
        let lines = self.widths.iter().map(|w| {
            // The lines have their room from the start, so nothing under them moves.
            div().flex().items_center().h(px(36.)).children(late.then(|| bar(w)))
        });
        div().flex().flex_col().children(lines)
    }
}

// The bars of a whole page.
pub const BARS: [f32; 6] = [0.62, 0.48, 0.71, 0.55, 0.4, 0.66];

// The same for a page of text without a card: a bar for each of `widths`, which are parts of the page's width.
pub fn loading_lines(id: impl Into<ElementId>, widths: &'static [f32]) -> Div {
    div().w_full().child(LoadingText { id: id.into(), widths })
}

// Under a field that was typed in while another device changed the same text: both texts with their difference marked,
// and the choice. `from` says where and when the other was written.
pub fn changed(mine: &str, other: &str, from: &str, buttons: [Stateful<Div>; 2], c: &Colors) -> Div {
    let (in_mine, in_other) = word_marks(mine, other);
    let side = |head: &str, text: &str, marks: Vec<Range<usize>>| {
        let mark = HighlightStyle {
            background_color: Some(c.selection),
            ..Default::default()
        };
        let body = if text.trim().is_empty() {
            div().text_color(c.fg_muted).child("No text")
        } else {
            let marks = marks.into_iter().map(|r| (r, mark));
            div().child(StyledText::new(text.to_owned()).with_highlights(marks))
        };
        div()
            .flex_1()
            .min_w(px(200.))
            .p(tokens::SPACE_12)
            .border_1()
            .border_color(c.border)
            .rounded(tokens::R_ROW)
            .child(
                div()
                    .mb(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(head.to_owned()),
            )
            .child(body)
    };
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_8)
        .py(tokens::SPACE_8)
        .text_size(tokens::TEXT_BODY)
        .font_weight(FontWeight::NORMAL)
        .child(
            div()
                .text_color(c.fg_muted)
                .child("This text was changed in two places."),
        )
        .child(
            div()
                .flex()
                .flex_wrap()
                .gap(tokens::SPACE_12)
                .child(side("Here, now", mine, in_mine))
                .child(side(from, other, in_other)),
        )
        .child(div().flex().justify_end().gap(tokens::SPACE_8).children(buttons))
}

// After that choice, until the page is left: which text stayed, and Undo.
pub fn chosen(said: &'static str, undo: Stateful<Div>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::NORMAL)
        .text_color(c.fg_muted)
        .child(said)
        .child(undo)
}

// A muted line in a card or under a header. What an action did goes in `note`.
pub fn note_line(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(ROW_PAD)
        .py(tokens::SPACE_8)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(s.into())
}

pub fn error_line(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(ROW_PAD)
        .py(tokens::SPACE_8)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.err)
        .child(s.into())
}

// What an action did ("Copied", "Not saved: ..."), over the foot of the page, so nothing under the pointer moves. The
// last child of the page's root, outside its scroll; `end` holds Undo and the close button.
pub fn note(text: impl Into<SharedString>, tone: Hsla, end: Vec<Stateful<Div>>, c: &Colors) -> Div {
    div()
        .absolute()
        .bottom(px(20.))
        .left_0()
        .right_0()
        .px(tokens::SPACE_16)
        .flex()
        .justify_center()
        .child(
            div()
                .debug_selector(|| "note".into())
                .occlude()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                // Its words wrap where the page is narrower.
                .min_w_0()
                .max_w(px(600.))
                .min_h(px(36.))
                .pl(ROW_PAD)
                .pr(tokens::SPACE_6)
                .py(tokens::SPACE_4)
                .rounded(tokens::R_CARD)
                .border_1()
                .border_color(c.border_strong)
                .bg(c.surf_overlay)
                .shadow_md()
                .text_size(tokens::TEXT_SMALL)
                .text_color(tone)
                .child(div().min_w_0().child(text.into()))
                .children(end),
        )
}

// What an action did, with its one way back if it has one: a dark note at the bottom right of the window, above the message box. Drawn
// over everything from wherever it is a child; only the note itself takes clicks.
pub fn toast(text: impl Into<SharedString>, undo: Option<Stateful<Div>>, window: &Window, c: &Colors) -> Deferred {
    let size = window.viewport_size();
    let card = div()
        .occlude()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .w(px(340.))
        .min_h(px(40.))
        .pl(px(14.))
        .pr(tokens::SPACE_6)
        .py(tokens::SPACE_4)
        .rounded(px(10.))
        .bg(c.primary)
        .text_color(c.on_primary)
        .text_size(tokens::TEXT_SMALL)
        .line_height(px(20.))
        .child(div().flex_1().min_w_0().child(text.into()))
        .children(undo);
    let layer = div()
        .flex()
        .items_end()
        .justify_end()
        .w(size.width)
        .h(size.height)
        .pr(tokens::SPACE_16)
        .pb(px(150.))
        .font_weight(FontWeight::NORMAL)
        .whitespace_normal()
        .child(card);
    deferred(anchored().position(point(px(0.), px(0.))).child(layer))
}

// The button in a `toast`.
pub fn toast_action(id: impl Into<ElementId>, label: impl Into<SharedString>) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .h(px(28.))
        .px(tokens::SPACE_12)
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .hover(|d| d.opacity(0.8))
        .child(label.into())
}

// The outline of a `field` while its input has the keys.
fn typed_in(input: &Entity<InputState>, color: Hsla) -> impl IntoElement {
    let input = input.clone();
    canvas(
        |_, _, _| (),
        move |b, (), window, cx| {
            if input.focus_handle(cx).is_focused(window) {
                window.paint_quad(outline(b, color, BorderStyle::Solid).corner_radii(px(10.)));
            }
        },
    )
    .absolute()
    // Over the border.
    .inset(px(-1.))
}

// The search over a long list of All memories, All meetings and All decisions. Its edge is as faint as a button's, also
// while you type: the caret says that it has the keys.
pub fn faint_search(input: &Entity<InputState>, c: &Colors) -> Div {
    search_row(input, c).border_color(c.border_card)
}

fn search_row(input: &Entity<InputState>, c: &Colors) -> Div {
    field(c)
        .w_full()
        .min_w_0()
        .gap(tokens::SPACE_4)
        .child(icon("search", px(14.), c.fg_muted))
        .child(div().flex_1().min_w_0().child(Input::new(input).appearance(false)))
}

// The search over a list of chats: lower and in smaller text, as the rows under it.
pub fn list_search(input: &Entity<InputState>, c: &Colors) -> Div {
    let text = Input::new(input)
        .appearance(false)
        .px(px(0.))
        .text_size(tokens::TEXT_SMALL);
    field(c)
        .relative()
        .w_full()
        .min_w_0()
        .h(px(32.))
        .px(px(10.))
        .gap(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .border_color(c.border_card)
        .child(typed_in(input, c.focus))
        .child(icon("search", px(14.), c.fg_muted))
        .child(div().flex_1().min_w_0().child(text))
}

// Without its hover, which an element may have only once.
fn capsule(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .h(px(28.))
        .px(tokens::SPACE_12)
        .rounded(tokens::R_CONTROL)
        .border_1()
        .border_color(c.border_card)
        .bg(c.surf_bg)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_strong)
        .whitespace_nowrap()
        .cursor_pointer()
        .child(label.into())
}

// A muted button without a border, for what you want least.
pub fn quiet_button(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let (strong, hover) = (c.fg_strong, c.list_hover);
    capsule(id, label, c)
        .border_color(transparent_black())
        .bg(transparent_black())
        .text_color(c.fg_muted)
        .hover(move |d| d.bg(hover).text_color(strong))
}

#[cfg(test)]
mod tests {
    use gpui_kit::prelude::*;
    use gpui_kit::{Context, Render, TestAppContext, Window, div, px};

    use super::{note, plain};
    use crate::theme::colours;

    struct Narrow;

    impl Render for Narrow {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            let c = colours::dark();
            let words = "Order badges could not be saved, because this Mac could not write it down.";
            let page = div().relative().w(px(300.)).h(px(200.)).ml(px(100.));
            div().child(page.child(note(words, c.fg, Vec::new(), &c)))
        }
    }

    #[gpui_kit::test]
    fn a_long_note_stays_inside_a_narrow_page(cx: &mut TestAppContext) {
        let (_, cx) = cx.add_window_view(|_, _| Narrow);
        cx.run_until_parked();
        let at = cx.debug_bounds("note").unwrap();
        assert!(at.left() >= px(100.) && at.right() <= px(400.), "{at:?}");
        assert!(at.size.height > px(40.), "{at:?}");
    }

    #[test]
    fn a_raw_reason_stands_behind_details() {
        let shown = |text: &str| {
            let (line, raw) = plain(text);
            (line, raw.is_some())
        };
        let gone = "Could not load trips: Not connected to the server";
        assert_eq!(shown(gone), (gone.into(), false));
        let raw = "Could not load trips: invalid type: null, expected a string at line 1 column 9";
        assert_eq!(shown(raw), ("Could not load trips".into(), true));
        // The line above it is not said twice.
        let why = "invalid type: null, expected a string at line 1 column 9";
        assert_eq!(plain(raw).1.as_deref(), Some(why));
        assert_eq!(
            shown("Could not load trips: no such table"),
            ("Could not load trips".into(), true)
        );
        // What to change stays in view when the user's own edit was refused.
        assert_eq!(
            shown("Not saved: the name is taken"),
            ("Not saved: the name is taken".into(), false)
        );
        assert_eq!(shown("missing field `id`"), ("Could not load this".into(), true));
        assert_eq!(
            shown("Could not load usage: Server returned HTTP 500"),
            ("Could not load usage".into(), true)
        );
    }
}
