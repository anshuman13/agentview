// The page pieces Travel, Finance, Usage and Settings share, after web's PageHeader, SectionHeader,
// SegmentedControl, Button, IconButton, SettingsRow and EmptyState.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::tokens::Colors;
use crate::theme::{icons, tokens};

pub const INSET: Pixels = px(16.);
const H_BUTTON: Pixels = px(22.);

pub fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    svg().path(icons::path(name)).size(size).flex_none().text_color(color)
}

// The 35px header: an optional lead (a back button), the 16px semibold title, then the actions at the end.
pub fn header(lead: Option<AnyElement>, title: impl Into<SharedString>, end: Vec<AnyElement>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_HEADER)
        .px(INSET)
        .children(lead)
        .child(
            div()
                .flex_none()
                .max_w(px(480.))
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_size(tokens::TEXT_TITLE)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(c.fg)
                .child(title.into()),
        )
        .child(
            div()
                .flex()
                .flex_1()
                .min_w_0()
                .items_center()
                .justify_end()
                .gap(tokens::SPACE_6)
                .children(end),
        )
}

// The scrolling body: sections 16px apart on the page inset, at most 1152px wide.
pub fn body(id: impl Into<ElementId>, children: impl IntoIterator<Item = AnyElement>) -> Stateful<Div> {
    div().id(id).flex_1().min_h_0().overflow_y_scroll().child(
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .w_full()
            .max_w(px(1152.))
            .pt(tokens::SPACE_8)
            .px(INSET)
            .pb(px(48.))
            .children(children),
    )
}

// A section: its header 12px below the one before, then its rows.
pub fn section(head: impl IntoElement) -> Div {
    div().flex().flex_col().mt(tokens::SPACE_12).child(head)
}

pub fn count_pill(n: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .h(px(18.))
        .min_w(px(18.))
        .px(tokens::SPACE_6)
        .rounded(px(9.))
        .bg(c.list_selected)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg)
        .child(n.into())
}

// The 22px section header: a chevron when it folds, the 11px semibold label, muted meta, then the count.
pub fn section_head(
    id: impl Into<ElementId>,
    label: &str,
    count: Option<String>,
    meta: Option<AnyElement>,
    open: Option<bool>,
    c: &Colors,
) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(tokens::H_TREE)
        .when(open.is_some(), |d| d.cursor_pointer())
        .child(
            div()
                .flex()
                .flex_1()
                .min_w_0()
                .items_center()
                .children(open.map(|o| {
                    div().w(INSET).flex().flex_none().child(icon(
                        if o { "chevron-down" } else { "chevron-right" },
                        px(14.),
                        c.fg,
                    ))
                }))
                .child(
                    div()
                        .text_size(tokens::TEXT_META)
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(c.fg)
                        .child(label.to_uppercase()),
                ),
        )
        .children(meta.map(|m| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .whitespace_nowrap()
                .child(m)
        }))
        .children(count.map(|n| count_pill(n, c)))
}

pub fn seg_track(items: impl IntoIterator<Item = Stateful<Div>>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .h(tokens::H_CONTROL)
        .p(tokens::SPACE_2)
        .gap(tokens::SPACE_2)
        .rounded(tokens::R_CONTROL)
        .bg(c.list_hover)
        .children(items)
}

pub fn seg_thumb(c: &Colors) -> Hsla {
    c.list_hover.blend(c.fg.opacity(0.12))
}

pub fn seg_item(id: impl Into<ElementId>, label: impl Into<SharedString>, on: bool, c: &Colors) -> Stateful<Div> {
    let fg = c.fg;
    div()
        .id(id)
        .flex()
        .items_center()
        .justify_center()
        .px(tokens::SPACE_8)
        .rounded(px(3.))
        .text_size(tokens::TEXT_SMALL)
        .whitespace_nowrap()
        .when(on, |d| d.bg(seg_thumb(c)).text_color(c.fg))
        .when(!on, |d| d.text_color(c.fg_muted).hover(move |d| d.text_color(fg)))
        .child(label.into())
}

// A 22px button: filled with the accent when primary, else the quiet grey fill.
pub fn button(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    lead: Option<&str>,
    primary: bool,
    c: &Colors,
) -> Stateful<Div> {
    let (bg, fg) = if primary {
        (c.accent_fill, c.on_accent)
    } else {
        (c.list_selected, c.fg)
    };
    let hover = bg.blend(c.fg.opacity(0.08));
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(H_BUTTON)
        .px(tokens::SPACE_6)
        .rounded(tokens::R_CONTROL)
        .bg(bg)
        .hover(move |d| d.bg(hover))
        .text_size(tokens::TEXT_SMALL)
        .text_color(fg)
        .whitespace_nowrap()
        .children(lead.map(|n| icon(n, px(14.), fg)))
        .child(label.into())
}

// A 20px icon button that shows its fill on hover.
pub fn icon_button(id: impl Into<ElementId>, name: &str, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(20.))
        .rounded(tokens::R_CONTROL)
        .hover(move |d| d.bg(hover))
        .child(icon(name, px(16.), c.fg))
}

// A 28px row as web's SettingsRow: the label, then a control or a chevron at the end.
pub fn nav_row(id: impl Into<ElementId>, label: impl Into<SharedString>, selected: bool, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .h(tokens::H_NAV)
        .px(INSET)
        .rounded(tokens::R_CONTROL)
        .when(selected, |d| d.bg(c.list_selected))
        .when(!selected, |d| d.hover(move |d| d.bg(hover)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_color(c.fg)
                .child(label.into()),
        )
}

pub fn chevron(c: &Colors) -> Svg {
    icon("chevron-right", px(14.), c.fg_muted)
}

pub fn empty_line(text: impl Into<SharedString>, c: &Colors) -> Div {
    div().py(tokens::SPACE_8).text_color(c.fg_muted).child(text.into())
}

pub fn meta(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .whitespace_nowrap()
        .child(text.into())
}

// A menu that drops below its trigger's end; put it as a child of the `relative` wrapper around the trigger.
pub fn menu(items: impl IntoIterator<Item = Stateful<Div>>, c: &Colors) -> impl IntoElement {
    deferred(
        div()
            .absolute()
            .top(px(24.))
            .right_0()
            .flex()
            .flex_col()
            .min_w(px(180.))
            .p(tokens::SPACE_4)
            .rounded(tokens::R_MENU)
            .border_1()
            .border_color(c.border)
            .bg(c.surf_overlay)
            .shadow_lg()
            .occlude()
            .children(items),
    )
    .with_priority(1)
}

pub fn menu_item(id: impl Into<ElementId>, lead: &str, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let hover = c.list_focus_selected;
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_CONTROL)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .hover(move |d| d.bg(hover))
        .text_color(c.fg)
        .whitespace_nowrap()
        .child(icon(lead, px(16.), c.fg))
        .child(label.into())
}

// A 28px list row as web's ListRow: a muted icon, the label with its muted description on the same line, then the
// trailing pieces. It spans the page inset so its hover fill reaches the pane edges.
pub fn list_row(
    id: impl Into<ElementId>,
    lead: Option<&str>,
    label: impl Into<SharedString>,
    desc: Option<AnyElement>,
    trail: Vec<AnyElement>,
    c: &Colors,
) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id)
        .flex()
        .items_center()
        .min_h(tokens::H_NAV)
        .mx(-INSET)
        .px(INSET)
        .hover(move |d| d.bg(hover))
        .children(lead.map(|n| div().mr(tokens::SPACE_6).child(icon(n, px(16.), c.fg_muted))))
        .child(
            div()
                .flex()
                .flex_1()
                .min_w_0()
                .items_baseline()
                .overflow_hidden()
                .whitespace_nowrap()
                .child(div().flex_none().text_color(c.fg).child(label.into()))
                .children(desc.map(|d| {
                    div()
                        .flex()
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .pl(tokens::SPACE_6)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(d)
                })),
        )
        .when(!trail.is_empty(), |d| {
            d.child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .pl(tokens::SPACE_6)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .children(trail),
            )
        })
}
