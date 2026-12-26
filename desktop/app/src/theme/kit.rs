// The hub pages' shared pieces: a centred page column, large titles, section labels, grouped cards with hairline
// separators, pills and round checks. See .mekk/specs/gpui-codex-design.md.
use std::cell::Cell;
use std::ops::Range;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::ElementExt;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::menu::PopupMenuItem;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;

pub use super::dialog::dialog;
pub use super::keys::{at, picked, stop};
use super::tokens::{self, Colors};
use super::{Theme, icons};
use crate::diff::word_marks;
use crate::shell::swipe::Swipe;
use crate::shell::{system, words};

pub const COLUMN_W: Pixels = px(780.);
pub const ROW_MIN: Pixels = px(44.);
pub const ROW_PAD: Pixels = px(14.);
// Where a separator starts in a row with a leading check or icon: padding, the 18px lead and the gap.
pub const LEAD_INSET: Pixels = px(44.);
// The rows a group shows before its "Show all N".
pub const FOLD: usize = 7;
// The column of a time or a number at the end of a row.
pub const END_W: Pixels = px(112.);

// A tooltip the test bridge can click by (`shell::words`).
pub trait Tip {
    fn tip(self, text: impl Into<SharedString>) -> Self;
}

impl Tip for Stateful<Div> {
    fn tip(self, text: impl Into<SharedString>) -> Self {
        let text = text.into();
        let note = system::desk().map(|_| words::note(text.clone()));
        self.children(note)
            .tooltip(move |w, cx| Tooltip::new(text.clone()).build(w, cx))
    }
}

pub fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    svg().path(icons::path(name)).size(size).flex_none().text_color(color)
}

// The scrolling page and its centred column.
pub fn page(id: impl Into<ElementId>, column: Div) -> Stateful<Div> {
    div()
        .id(id)
        .size_full()
        .overflow_y_scroll()
        .restrict_scroll_to_axis()
        .child(column)
}

// Marks what scrolls sideways, so a swipe over it moves it and goes back or forward only from its end.
pub fn sideways(el: Stateful<Div>, scroll: &ScrollHandle) -> Stateful<Div> {
    let at = scroll.clone();
    el.track_scroll(scroll)
        .on_scroll(move |_, _, cx| cx.default_global::<Swipe>().over(&at))
}

// The arrow a swipe shows at the window's edge once it is far enough to go back or forward.
pub fn swipe_arrow(back: bool, c: &Colors) -> Div {
    let arrow = icon_still("swipe-arrow", if back { "arrow-left" } else { "arrow-right" }, c)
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

pub fn column() -> Div {
    div()
        .flex()
        .flex_col()
        .w_full()
        .max_w(COLUMN_W)
        .mx_auto()
        .px(px(32.))
        .pt(px(36.))
        .pb(px(48.))
        .gap(px(28.))
}

// A page whose header stays while the rest scrolls: `head` in the page's column over `body`, a `page` or a long list.
pub fn held(head: impl IntoElement, body: impl IntoElement) -> Div {
    let head = div()
        .flex_none()
        .w_full()
        .max_w(COLUMN_W)
        .mx_auto()
        .px(px(32.))
        .pt(tokens::SPACE_24)
        .pb(tokens::SPACE_16)
        .child(head);
    div()
        .flex()
        .flex_col()
        .size_full()
        .child(head)
        .child(div().flex_1().min_h_0().child(body))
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

// The column of a page under a held header.
pub fn body() -> Div {
    column().pt(tokens::SPACE_4)
}

// A large title of at most two lines over an optional muted line; actions go on the right with `.child`, or below in a
// narrow page.
pub fn title_bar(title: impl Into<SharedString>, sub: Option<String>, c: &Colors) -> Div {
    title_of(tokens::TEXT_LARGE_TITLE, title.into(), sub, c)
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

// The head of a page that has its own list beside it: what the page is, a line under it when there is
// something to tell, and its actions on the right with `.child`.
pub fn heading(title: impl Into<SharedString>, sub: Option<String>, c: &Colors) -> Div {
    div().flex().items_center().gap(tokens::SPACE_12).child(
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .gap(tokens::SPACE_4)
            .child(
                div()
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title.into()),
            )
            .children(sub.map(|s| div().text_size(tokens::TEXT_BODY).text_color(c.fg).child(s))),
    )
}

// A section: its label row over its body, 8px apart.
pub fn section(label: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(px(24.))
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .font_weight(FontWeight::MEDIUM)
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .child(label.into()),
        )
}

pub fn group(head: Div, body: impl IntoElement) -> Div {
    div().flex().flex_col().gap(tokens::SPACE_8).child(head).child(body)
}

pub fn card(c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .rounded(tokens::R_CARD)
        .border_1()
        .border_color(c.border_card)
        .bg(c.surf_bg)
        .overflow_hidden()
}

// Rounds a card's first and last row to the inside of its border: a card clips to a rectangle, so a filled row would
// show square corners.
pub(crate) fn round_ends<E: Styled>(mut el: E, first: bool, last: bool) -> E {
    let r = tokens::R_CARD - px(1.);
    if first {
        el = el.rounded_t(r);
    }
    if last {
        el = el.rounded_b(r);
    }
    el
}

pub(crate) fn round_row(row: &mut AnyElement, first: bool, last: bool) {
    if let Some(row) = row.downcast_mut::<Stateful<Div>>() {
        let style = std::mem::take(row.style());
        *row.style() = round_ends(style, first, last);
    }
}

// A card of rows with hairline separators starting at `inset`. A row that fills only a part of itself rounds that part
// with `round_ends`.
pub fn list(rows: Vec<AnyElement>, inset: Pixels, c: &Colors) -> Div {
    let mut card = card(c);
    let last = rows.len().saturating_sub(1);
    for (i, mut r) in rows.into_iter().enumerate() {
        round_row(&mut r, i == 0, i == last);
        if i > 0 {
            card = card.child(div().ml(inset).h(px(1.)).bg(c.border));
        }
        card = card.child(r);
    }
    card
}

pub fn row(id: impl Into<ElementId>, c: &Colors) -> Stateful<Div> {
    still_row(id).cursor_pointer().hover(|d| d.bg(c.card_hover))
}

// A row that is not clickable itself, for rows with only a button in them.
pub fn still_row(id: impl Into<ElementId>) -> Stateful<Div> {
    div()
        .id(id)
        .group(ROW_GROUP)
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .min_h(ROW_MIN)
        .px(ROW_PAD)
        .py(tokens::SPACE_6)
}

// What stands first in a row: plain text, which shows in full in a tooltip where it is cut, or an element.
pub enum Title {
    Text(SharedString),
    Drawn(AnyElement),
}

impl From<&'static str> for Title {
    fn from(text: &'static str) -> Self {
        Self::Text(text.into())
    }
}

impl From<String> for Title {
    fn from(text: String) -> Self {
        Self::Text(text.into())
    }
}

impl From<SharedString> for Title {
    fn from(text: SharedString) -> Self {
        Self::Text(text)
    }
}

impl From<Div> for Title {
    fn from(el: Div) -> Self {
        Self::Drawn(el.into_any_element())
    }
}

impl From<StyledText> for Title {
    fn from(el: StyledText) -> Self {
        Self::Drawn(el.into_any_element())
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

// One line of text with an ellipsis where it is too long, and then the full text in a tooltip.
pub fn cut(text: impl Into<SharedString>) -> Stateful<Div> {
    let text = text.into();
    let too_wide = |text: &SharedString, room: Pixels, window: &mut Window| {
        // A line cannot be shaped with a break in it.
        let line: SharedString = text.replace('\n', " ").into();
        let style = window.text_style();
        let size = style.font_size.to_pixels(window.rem_size());
        let run = style.to_run(line.len());
        let shaped = window.text_system().shape_line(line, size, &[run], None);
        shaped.width() > room + px(0.5)
    };
    shortened(ElementId::Name(text.clone()), text, too_wide).whitespace_nowrap()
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

// A title over a muted line, filling the row.
pub fn lines(title: impl Into<Title>, meta: Option<String>, c: &Colors) -> Div {
    let title = match title.into() {
        Title::Text(text) => cut(text).text_color(c.fg_strong).into_any_element(),
        Title::Drawn(el) => div()
            .text_color(c.fg_strong)
            .overflow_hidden()
            .text_ellipsis()
            .whitespace_nowrap()
            .child(el)
            .into_any_element(),
    };
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .gap(px(1.))
        .child(title)
        .children(meta.filter(|m| !m.is_empty()).map(|m| {
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .child(m)
        }))
}

// Trailing muted text in a row, which leaves the title most of the width.
pub fn meta(text: impl Into<SharedString>, color: Hsla) -> Div {
    div()
        .flex_none()
        .max_w(relative(0.4))
        .overflow_hidden()
        .text_ellipsis()
        .whitespace_nowrap()
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text.into())
}

// The time or number at the end of a row, in a column of one width so that the rows line up.
pub fn end(text: impl Into<SharedString>, color: Hsla) -> Div {
    meta(text, color).w(END_W).text_right()
}

// A tinted capsule: status, counts, schedules.
pub fn pill(text: impl Into<SharedString>, tone: Hsla) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(px(20.))
        .px(tokens::SPACE_8)
        .rounded_full()
        .bg(tone.opacity(0.1))
        .text_size(tokens::TEXT_META)
        .font_weight(FontWeight::MEDIUM)
        .text_color(tone)
        .child(text.into())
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

// A filter chip: muted outline, filled when chosen.
pub fn chip(id: impl Into<ElementId>, text: impl Into<SharedString>, on: bool, c: &Colors) -> Stateful<Div> {
    chip_still(text, on, c)
        .id(id)
        .cursor_pointer()
        .when(!on, |d| d.hover(|d| d.bg(c.card_hover)))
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
        .when(on, |d| {
            d.bg(c.fg_strong).border_color(c.fg_strong).text_color(c.surf_bg)
        })
        .when(!on, |d| d.border_color(c.border_card).bg(c.surf_bg).text_color(c.fg))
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

// The round check of a row you pick; picked fills it with the primary colour and a tick.
pub fn check(picked: bool, c: &Colors) -> Div {
    circle()
        .when(picked, |d| {
            d.bg(c.primary)
                .border_color(c.primary)
                .child(icon("check", px(12.), c.on_primary))
        })
        .when(!picked, |d| {
            d.border_color(c.control).hover(|d| d.border_color(c.accent))
        })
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

// A small square icon tile leading a row.
pub fn tile(name: &str, tone: Hsla) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(28.))
        .rounded(px(7.))
        .bg(tone.opacity(0.14))
        .child(icon(name, px(15.), tone))
}

pub fn empty(text: impl Into<SharedString>, c: &Colors) -> Div {
    card(c).child(
        div()
            .flex()
            .items_center()
            .justify_center()
            .min_h(px(64.))
            .px(ROW_PAD)
            .text_color(c.fg_muted)
            .child(text.into()),
    )
}

// A whole page or group with nothing in it: an icon, what that means and what to do, in a dashed frame.
pub fn empty_state(name: &str, title: impl Into<SharedString>, text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .gap(tokens::SPACE_6)
        .min_h(px(176.))
        .px(tokens::SPACE_24)
        .rounded(tokens::R_CARD)
        .border_1()
        .border_dashed()
        .border_color(c.border_strong)
        .child(div().pb(tokens::SPACE_6).child(icon(name, px(20.), c.fg_muted)))
        .child(
            div()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(title.into()),
        )
        .child(
            div()
                .max_w(px(320.))
                .text_center()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg)
                .child(text.into()),
        )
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
fn plain(text: &str) -> (String, Option<String>) {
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

#[derive(IntoElement)]
struct Failed {
    line: String,
    raw: Option<String>,
    retry: Option<Stateful<Div>>,
}

impl RenderOnce for Failed {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let id = SharedString::from(format!("failed-{}", self.line));
        let open = window.use_keyed_state(id.clone(), cx, |_, _| false);
        let shown = *open.read(cx);
        let details = self.raw.is_some().then(|| {
            let label = if shown { "Hide" } else { "Details" };
            button(id, label, &c).on_click(move |_, _, cx| {
                open.update(cx, |on, cx| {
                    *on = !*on;
                    cx.notify();
                });
            })
        });
        div()
            .flex()
            .flex_col()
            .w_full()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .min_h(px(34.))
                    .pl(ROW_PAD)
                    .pr(tokens::SPACE_6)
                    .py(tokens::SPACE_4)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.err)
                            .child(self.line),
                    )
                    .children(details)
                    .children(self.retry),
            )
            .children(self.raw.filter(|_| shown).map(|raw| {
                div()
                    .px(ROW_PAD)
                    .pb(tokens::SPACE_8)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(raw)
            }))
    }
}

// What failed to load or save, in one line, with its Retry when there is one. A raw reason stands behind Details.
pub fn failed(text: impl Into<SharedString>, retry: Option<Stateful<Div>>, c: &Colors) -> Div {
    let (line, raw) = plain(&text.into());
    card(c).child(Failed { line, raw, retry })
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

// A page or card on its way: nothing at first, then its rows as muted bars.
pub fn loading(id: impl Into<ElementId>, rows: usize) -> Div {
    let (id, rows, gap) = (id.into(), Some(rows), px(0.));
    div().w_full().child(Loading { id, rows, gap })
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

// A page and its note, which takes a strip of its own at the foot, so it hides no row and nothing above it moves.
pub fn noted(page: impl IntoElement, note: Option<Div>) -> Div {
    let note = note.map(|n| n.relative().bottom_0().flex_none().py(tokens::SPACE_8));
    div()
        .flex()
        .flex_col()
        .size_full()
        .child(div().flex_1().min_h_0().child(page))
        .children(note)
}

// The page's one primary action: a filled capsule. Without an icon when its name is empty.
pub fn primary(id: impl Into<ElementId>, label: impl Into<SharedString>, icon_name: &str, c: &Colors) -> Stateful<Div> {
    primary_still(id, label, icon_name, c)
        .cursor_pointer()
        .hover(|d| d.opacity(0.9))
}

// The primary button while it cannot be used.
pub fn primary_off(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    icon_name: &str,
    c: &Colors,
) -> Stateful<Div> {
    primary_still(id, label, icon_name, c).opacity(0.4)
}

fn primary_still(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    icon_name: &str,
    c: &Colors,
) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_6)
        .h(px(28.))
        .px(tokens::SPACE_12)
        .rounded(tokens::R_CONTROL)
        .bg(c.primary)
        .text_color(c.on_primary)
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::MEDIUM)
        .when(!icon_name.is_empty(), |d| {
            d.child(icon(icon_name, px(14.), c.on_primary))
        })
        .child(label.into())
}

// A quiet text action with an icon, for page and section headers. A label longer than its row, such as a name in a Back
// button, is cut.
pub fn action(id: impl Into<ElementId>, label: impl Into<SharedString>, icon_name: &str, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(px(28.))
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .text_size(tokens::TEXT_SMALL)
        .max_w_full()
        .text_color(c.fg)
        .hover(|d| d.bg(c.card_hover))
        .child(icon(icon_name, px(14.), c.fg_muted))
        .child(div().min_w_0().truncate().child(label.into()))
}

// A muted line at the end of a card that shows more rows.
pub fn more_row(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(px(36.))
        .px(ROW_PAD)
        .pl(LEAD_INSET)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(|d| d.bg(c.card_hover).text_color(c.fg_strong))
        .child(label.into())
        .child(icon("chevron-down", px(12.), c.fg_muted))
}

// The line under the first rows of a group, `FOLD` of them unless its page says otherwise.
pub fn show_all(id: impl Into<ElementId>, n: usize, c: &Colors) -> Stateful<Div> {
    more_row(id, format!("Show all {n}"), c)
}

// A muted line under a card that goes to where the rest of its rows are.
pub fn more_link(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let strong = c.fg_strong;
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_4)
        .px(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.text_color(strong))
        .child(label.into())
        .child(icon("chevron-right", px(12.), c.fg_muted))
}

// A rounded field around an input, as the search boxes use.
pub fn field(c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .h(px(36.))
        .px(tokens::SPACE_12)
        .rounded(px(10.))
        .border_1()
        .border_color(c.border_strong)
        .bg(c.surf_bg)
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

// A page's search field, outlined while it has the keys. Its filter button, if any, stands at the right of it in a flex row.
pub fn search(input: &Entity<InputState>, c: &Colors) -> Div {
    search_row(input, c).relative().child(typed_in(input, c.focus))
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

// The group name rows carry, so their hover-only actions show.
pub const ROW_GROUP: &str = "kit-row";

// A round icon button.
pub fn icon_button(id: impl Into<ElementId>, icon_name: &str, c: &Colors) -> Stateful<Div> {
    icon_still(id, icon_name, c)
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
}

// The icon button while it cannot be used.
pub fn icon_button_off(id: impl Into<ElementId>, icon_name: &str, c: &Colors) -> Stateful<Div> {
    icon_still(id, icon_name, c).opacity(0.35)
}

fn icon_still(id: impl Into<ElementId>, icon_name: &str, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(28.))
        .rounded(tokens::R_CONTROL)
        .child(icon(icon_name, px(15.), c.fg_muted))
}

// An icon button that shows only while its row is hovered.
pub fn hover_button(id: impl Into<ElementId>, icon_name: &str, c: &Colors) -> Stateful<Div> {
    icon_button(id, icon_name, c)
        .opacity(0.)
        .group_hover(ROW_GROUP, |s| s.opacity(1.))
}

// An on/off switch drawn in the accent; the caller handles the click.
pub fn toggle(id: impl Into<ElementId>, on: bool, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .w(px(32.))
        .h(px(18.))
        .p(px(2.))
        .rounded_full()
        .cursor_pointer()
        .bg(if on { c.accent } else { c.border_card })
        .when(on, |d| d.justify_end())
        .child(
            div()
                .size(px(14.))
                .rounded_full()
                .bg(if on { c.on_primary } else { c.control })
                .shadow_sm(),
        )
}

// A segmented control: a recessed track holding `seg_item`s.
pub fn segmented(items: impl IntoIterator<Item = Stateful<Div>>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(px(2.))
        .p(px(2.))
        .rounded(px(9.))
        .bg(c.card)
        .border_1()
        .border_color(c.border)
        .children(items)
}

// Tab reaches it, and Enter or Space picks it.
pub fn seg_item(id: impl Into<ElementId>, label: impl Into<SharedString>, on: bool, c: &Colors) -> Stateful<Div> {
    let focus = c.focus;
    div()
        .id(id)
        .tab_index(0)
        .key_context(super::keys::CONTROL)
        .border_1()
        .border_color(transparent_black())
        .focus_visible(move |d| d.border_color(focus))
        .flex()
        .items_center()
        .h(px(24.))
        .px(tokens::SPACE_12)
        .rounded(px(7.))
        .text_size(tokens::TEXT_SMALL)
        .cursor_pointer()
        .when(on, |d| {
            d.bg(c.card_hover)
                .border_color(c.border_strong)
                .text_color(c.fg_strong)
                .font_weight(FontWeight::MEDIUM)
        })
        .when(!on, |d| d.text_color(c.fg_muted).hover(|d| d.text_color(c.fg_strong)))
        .child(label.into())
}

// A quiet bordered capsule for secondary actions in rows.
pub fn button(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    capsule(id, label, c).hover(move |d| d.bg(hover))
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

// A menu entry with its key at the right. The menu's rows stand 28px apart.
pub fn menu_item(label: &'static str, key: &'static str, danger: bool) -> PopupMenuItem {
    PopupMenuItem::element(move |_, cx| {
        let err = Theme::of(cx).c.err;
        menu_row(label, key, cx).when(danger, |d| d.text_color(err))
    })
    .accessibility_label(label)
}

// What stands in it, for an entry that adds something of its own.
pub fn menu_row(label: &'static str, key: &'static str, cx: &App) -> Div {
    let c = Theme::of(cx).c;
    div()
        .flex()
        .flex_1()
        .items_center()
        .justify_between()
        .gap(tokens::SPACE_24)
        .child(label)
        .child(div().text_size(tokens::TEXT_META).text_color(c.fg_muted).child(key))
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
