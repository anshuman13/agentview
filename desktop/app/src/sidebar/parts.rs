// The pieces the sidebar views share, as web's PageHeader, SectionHeader and IconButton draw them.
use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::RowState;
use crate::theme::kit;
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, tokens};
use crate::time::{now_ms, stamp};

// The left and right inset of titles, section headers and rows.
pub const INSET: Pixels = tokens::SPACE_12;

// How far the fill of a chat or project row stays from the sidebar's edges.
pub const ROW_INSET: Pixels = tokens::SPACE_8;

// The first line of a chat's row, which with the row's padding makes 32px.
pub const CHAT_LINE: Pixels = tokens::H_TREE;

// A chat's row, its fill inset and rounded, in the group its hover-only button follows; `left` is where its content starts from the sidebar's edge.
pub fn chat_row(id: impl Into<ElementId>, left: Pixels, gap: Pixels) -> Stateful<Div> {
    div()
        .id(id)
        .group(kit::ROW_GROUP)
        .flex()
        .items_start()
        .gap(gap)
        .mx(ROW_INSET)
        .py(tokens::SPACE_4)
        .pl(left - ROW_INSET)
        .pr(INSET - ROW_INSET)
        .rounded(tokens::R_CONTROL)
}

// The column before a chat's title. The sign in it says by its shape what the chat does, and by a tooltip since when.
pub fn chat_state(id: &str, state: Option<RowState>, since: f64, c: &Colors) -> Stateful<Div> {
    let column = div()
        .id(SharedString::from(format!("sign-{id}")))
        .flex()
        .flex_none()
        .items_center()
        .w(tokens::ICON_ROW)
        .h(CHAT_LINE);
    match state.filter(|s| *s != RowState::Later) {
        Some(state) => {
            column
                .child(sign(state, c))
                .tip(format!("{} since {}", state.says(), stamp(since as i64, now_ms())))
        }
        None => column,
    }
}

pub fn sign(state: RowState, c: &Colors) -> Svg {
    let (name, color) = match state {
        RowState::Running => ("mark-working", c.modified),
        RowState::Needs | RowState::Later => ("mark-question", c.modified),
        RowState::Failed => ("mark-failed", c.err),
        RowState::Finished => ("mark-dot", c.fg),
    };
    icon(name, tokens::ICON_ROW, color)
}

// A chat's title in one line, and under it what it does while it runs or waits.
pub fn chat_lines(title: impl IntoElement, doing: Option<String>, c: &Colors) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .child(title)
        .children(doing.map(|line| doing_line(line, c)))
}

pub fn doing_line(line: String, c: &Colors) -> Stateful<Div> {
    kit::cut(line)
        .text_size(tokens::TEXT_META)
        .line_height(tokens::LINE_SMALL)
        .text_color(c.fg_muted)
}

// Beside when one you put off asks again.
pub fn answer_now(id: impl Into<ElementId>, c: &Colors) -> Stateful<Div> {
    let strong = c.fg_strong;
    div()
        .id(id)
        .flex_none()
        .text_size(tokens::TEXT_META)
        .line_height(tokens::LINE_SMALL)
        .text_color(c.fg)
        .cursor_pointer()
        .hover(move |d| d.text_color(strong))
        .child("Answer now")
}

pub fn chat_title(title: &str) -> Stateful<Div> {
    let title = if title.is_empty() { "New chat" } else { title };
    kit::cut(title.to_owned()).h(CHAT_LINE).line_height(CHAT_LINE)
}

// The time at the end of a chat's row.
pub fn chat_time(when: String, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(CHAT_LINE)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .child(when)
}

pub fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    kit::icon(name, size, color)
}

// A 22px icon button.
pub fn act(id: impl Into<ElementId>, name: &str, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    act_still(id, name, c).cursor_pointer().hover(move |d| d.bg(hover))
}

// The icon button while it cannot be used.
pub fn act_off(id: impl Into<ElementId>, name: &str, c: &Colors) -> Stateful<Div> {
    act_still(id, name, c).opacity(tokens::OFF)
}

fn act_still(id: impl Into<ElementId>, name: &str, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(tokens::H_TREE)
        .rounded(tokens::R_ROW)
        .child(icon(name, tokens::ICON_ROW, c.fg_muted))
}

// The pane's title row.
pub fn title(text: &'static str, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_2)
        .h(tokens::H_HEADER)
        .pl(INSET)
        .pr(tokens::SPACE_8)
        .child(
            div()
                .flex_none()
                .text_size(tokens::TEXT_TITLE)
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg)
                .child(text),
        )
}

// The search field on its own row over a list, the pages' field at the height of a sidebar row.
pub fn search(input: &Entity<InputState>, c: &Colors) -> Div {
    kit::field(c)
        .flex_none()
        .h(tokens::H_NAV)
        .mx(INSET)
        .px(tokens::SPACE_8)
        .gap(tokens::SPACE_2)
        .rounded(tokens::R_CONTROL)
        .child(icon("search", tokens::ICON, c.fg_muted))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(Input::new(input).appearance(false).small()),
        )
}

pub fn count_pill(n: usize, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .min_w(tokens::MARK)
        .h(tokens::LINE_SMALL)
        .px(tokens::SPACE_6)
        .rounded(tokens::RADIUS_PILL)
        .bg(c.list_selected)
        .text_size(tokens::TEXT_META)
        .font_weight(FontWeight::NORMAL)
        .text_color(c.fg)
        .child(n.to_string())
}

// An uppercase section header: a twistie when it folds, the label, then the trailing pieces.
pub fn section(id: impl Into<ElementId>, label: &str, open: Option<bool>, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_2)
        .h(tokens::H_TREE)
        .pl(if open.is_some() { px(3.) } else { INSET })
        .pr(INSET)
        .text_size(tokens::TEXT_META)
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg)
        .when_some(open, |d, o| {
            d.cursor_pointer().child(icon(
                if o { "chevron-down" } else { "chevron-right" },
                tokens::ICON_ROW,
                c.fg,
            ))
        })
        .child(div().flex_1().min_w_0().child(label.to_uppercase()))
}

// The quiet heading over a group of chats.
pub fn heading(label: &'static str, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(tokens::H_LIST)
        .mt(tokens::SPACE_8)
        .pl(INSET)
        .pr(tokens::SPACE_8)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .child(div().flex_1().min_w_0().child(label))
}

// The line under a group that opens all of it, in line with the titles over it.
pub fn link(id: impl Into<ElementId>, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let (strong, hover) = (c.fg_strong, c.list_hover);
    div()
        .id(id)
        .flex_none()
        .mx(ROW_INSET)
        .py(tokens::SPACE_6)
        .pl(INSET - ROW_INSET + tokens::SPACE_24)
        .pr(INSET - ROW_INSET)
        .rounded(tokens::R_CONTROL)
        .text_color(c.fg_muted)
        .truncate()
        .cursor_pointer()
        .hover(move |d| d.text_color(strong).bg(hover))
        .child(label.into())
}

// A list without rows: why, and the way on.
pub fn nothing(text: &'static str, act: Stateful<Div>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .items_start()
        .gap(tokens::SPACE_24)
        .px(tokens::SPACE_16)
        .py(tokens::SPACE_12)
        .text_size(tokens::TEXT_BODY)
        .line_height(tokens::LINE_READING)
        .text_color(c.fg_muted)
        .child(text)
        .child(act)
}

// A place to go to: an icon and its name, filled when it is open (`on`), stronger while the list has the keys.
pub fn nav_row(
    id: impl Into<SharedString>,
    name: &str,
    label: impl Into<SharedString>,
    (on, focused): (bool, bool),
    c: &Colors,
) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id.into())
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_6)
        .h(tokens::H_NAV)
        .mx(ROW_INSET)
        .px(INSET - ROW_INSET)
        .rounded(tokens::R_ROW)
        .cursor_pointer()
        .when(on, |d| {
            kit::picked(d, focused, c)
                .text_color(c.fg_strong)
                .font_weight(FontWeight::MEDIUM)
        })
        .when(!on, |d| d.text_color(c.fg).hover(move |d| d.bg(hover)))
        .child(icon(name, tokens::ICON_ROW, if on { c.accent } else { c.fg_muted }))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .child(label.into()),
        )
}

// Asks for a folder to start a chat in, and gives its path to `start`.
pub fn pick_folder<T: 'static>(cx: &mut Context<T>, start: impl FnOnce(&mut T, String, &mut Context<T>) + 'static) {
    let pick = cx.prompt_for_paths(PathPromptOptions {
        files: false,
        directories: true,
        multiple: false,
        prompt: Some("Start a chat".into()),
    });
    cx.spawn(async move |this, cx| {
        if let Ok(Ok(Some(paths))) = pick.await
            && let Some(p) = paths.first()
        {
            let cwd = p.to_string_lossy().into_owned();
            let _ = this.update(cx, |t, cx| start(t, cwd, cx));
        }
    })
    .detach();
}
