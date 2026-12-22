// The hub pages' shared pieces: a centred page column, large titles, section labels, grouped cards with hairline
// separators, pills and round checks. See .agentview/specs/gpui-codex-design.md.
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::icons;
use super::tokens::{self, Colors};
use crate::shell::swipe::Swipe;
use crate::shell::{system, words};

pub const COLUMN_W: Pixels = px(780.);
pub const ROW_MIN: Pixels = px(44.);
pub const ROW_PAD: Pixels = px(14.);
// Where a separator starts in a row with a leading check or icon: padding, the 18px lead and the gap.
pub const LEAD_INSET: Pixels = px(44.);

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

// The column of a page under a held header.
pub fn body() -> Div {
    column().pt(tokens::SPACE_4)
}

// A large title over an optional muted line; actions go on the right with `.child`, or below in a narrow page.
pub fn title_bar(title: impl Into<SharedString>, sub: Option<String>, c: &Colors) -> Div {
    div().flex().flex_wrap().items_center().gap(tokens::SPACE_8).child(
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w(px(160.))
            .gap(tokens::SPACE_2)
            .child(
                div()
                    .text_size(tokens::TEXT_LARGE_TITLE)
                    .line_height(px(32.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title.into()),
            )
            .children(
                sub.filter(|s| !s.is_empty())
                    .map(|s| div().text_size(tokens::TEXT_BODY).text_color(c.fg_muted).child(s)),
            ),
    )
}

// The head of a page that has its own list beside it: what the page is, one line that says what it is for, and its
// actions on the right with `.child`.
pub fn heading(title: impl Into<SharedString>, sub: impl Into<SharedString>, c: &Colors) -> Div {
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
            .child(div().text_size(tokens::TEXT_BODY).text_color(c.fg).child(sub.into())),
    )
}

// A section: its label row over its body, 8px apart.
pub fn section(label: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(px(24.))
        .px(tokens::SPACE_4)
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

// A title over a muted line, filling the row.
pub fn lines(title: impl IntoElement, meta: Option<String>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .gap(px(1.))
        .child(
            div()
                .text_color(c.fg_strong)
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .child(title),
        )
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

// Trailing muted text in a row.
pub fn meta(text: impl Into<SharedString>, color: Hsla) -> Div {
    div()
        .flex_none()
        .max_w(px(240.))
        .overflow_hidden()
        .text_ellipsis()
        .whitespace_nowrap()
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text.into())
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

// A filter chip: muted outline, filled when chosen.
pub fn chip(id: impl Into<ElementId>, text: impl Into<SharedString>, on: bool, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .h(px(26.))
        .px(tokens::SPACE_12)
        .rounded_full()
        .border_1()
        .text_size(tokens::TEXT_SMALL)
        .cursor_pointer()
        .when(on, |d| {
            d.bg(c.fg_strong).border_color(c.fg_strong).text_color(c.surf_bg)
        })
        .when(!on, |d| {
            d.border_color(c.border_card)
                .bg(c.surf_bg)
                .text_color(c.fg)
                .hover(|d| d.bg(c.card_hover))
        })
        .child(text.into())
}

// The round check of a task row; done fills it with the primary colour and a tick.
pub fn check(done: bool, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(18.))
        .rounded_full()
        .border(px(1.5))
        .when(done, |d| {
            d.bg(c.primary)
                .border_color(c.primary)
                .child(icon("check", px(12.), c.on_primary))
        })
        .when(!done, |d| d.border_color(c.control).hover(|d| d.border_color(c.accent)))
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

// What failed to load or save, in one line, with its Retry when there is one.
pub fn failed(text: impl Into<SharedString>, retry: Option<Stateful<Div>>, c: &Colors) -> Div {
    card(c)
        .flex_row()
        .items_center()
        .gap(tokens::SPACE_8)
        .pl(ROW_PAD)
        .pr(tokens::SPACE_6)
        .py(tokens::SPACE_4)
        .min_h(px(36.))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.err)
                .child(text.into()),
        )
        .children(retry)
}

// Under a field that was typed in while another device changed the same text: what the other wrote, and the choice.
pub fn changed(other: &str, mine: Stateful<Div>, theirs: Stateful<Div>, c: &Colors) -> Div {
    let line = other.lines().find(|l| !l.trim().is_empty()).map_or_else(
        || "Cleared elsewhere".to_string(),
        |l| format!("Changed elsewhere: {}", l.trim()),
    );
    div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .font_weight(FontWeight::NORMAL)
        .child(div().flex_1().min_w(px(240.)).text_color(c.warn).truncate().child(line))
        .child(div().flex().flex_none().gap(tokens::SPACE_8).child(mine).child(theirs))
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
                .occlude()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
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

// The page's one primary action: a filled capsule.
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
        .child(icon(icon_name, px(14.), c.on_primary))
        .child(label.into())
}

// A quiet text action with an icon, for page and section headers.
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
        .text_color(c.fg)
        .hover(|d| d.bg(c.card_hover))
        .child(icon(icon_name, px(14.), c.fg_muted))
        .child(label.into())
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
        .border_color(c.border_card)
        .bg(c.surf_bg)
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

pub fn seg_item(id: impl Into<ElementId>, label: impl Into<SharedString>, on: bool, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .h(px(24.))
        .px(tokens::SPACE_12)
        .rounded(px(7.))
        .text_size(tokens::TEXT_SMALL)
        .cursor_pointer()
        .when(on, |d| {
            d.bg(c.card_hover)
                .border_1()
                .border_color(c.border_strong)
                .text_color(c.fg_strong)
                .font_weight(FontWeight::MEDIUM)
        })
        .when(!on, |d| d.text_color(c.fg_muted).hover(|d| d.text_color(c.fg_strong)))
        .child(label.into())
}

// A quiet bordered capsule for secondary actions in rows.
pub fn button(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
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
        .hover(|d| d.bg(c.list_hover))
        .child(label.into())
}
