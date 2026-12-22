// The ops pages: Deploy, GitHub pull requests, MCP servers and Usage, over the server's ops routes (`net/ops.rs`).
// Deploy, Pull requests and MCP read the open chat's folder, so their calls carry its id.
pub mod data;
pub mod deploy;
pub mod github;
pub mod mcp;
pub mod mcp_rules;
pub mod pulls;
#[cfg(test)]
mod tests;
pub mod usage;
pub mod usage_page;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::Value;

use crate::store::Store;
use crate::theme::tokens::Colors;
use crate::theme::{kit, tokens};

// Opens a chat from an ops page (the chat that made a pull request).
pub struct OpenChat(pub String);

pub fn chat_id(store: &Entity<Store>, cx: &App) -> String {
    store.read(cx).chat_id().to_owned()
}

pub fn session_field(store: &Entity<Store>, key: &str, cx: &App) -> Value {
    store.read(cx).chats.session.rest.get(key).cloned().unwrap_or_default()
}

pub fn short(sha: &str) -> &str {
    sha.get(..7).unwrap_or(sha)
}

// The height of a `row` with meta.
const TWO_LINE_ROW_H: Pixels = px(42.);
// The height of a `card_row` with meta.
const CARD_ROW_H: Pixels = px(54.);

// A row: the label over muted meta, then trailing elements.
pub fn row(
    id: impl Into<ElementId>,
    label: String,
    meta: String,
    trailing: Vec<AnyElement>,
    c: &Colors,
) -> Stateful<Div> {
    let clip = |d: Div| d.overflow_hidden().text_ellipsis().whitespace_nowrap();
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(tokens::ROW_H)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(clip(div()).text_color(c.fg_strong).child(label))
                .when(!meta.is_empty(), |d| {
                    d.child(
                        clip(div())
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(meta),
                    )
                }),
        )
        .children(trailing)
}

// A `row` in a `kit::list`, as roomy as a `kit::row`.
pub fn card_row(
    id: impl Into<ElementId>,
    label: String,
    meta: String,
    trailing: Vec<AnyElement>,
    c: &Colors,
) -> Stateful<Div> {
    row(id, label, meta, trailing, c)
        .min_h(kit::ROW_MIN)
        .px(kit::ROW_PAD)
        .py(tokens::SPACE_6)
        .rounded_none()
}

pub fn tag(text: impl Into<SharedString>, color: Hsla) -> AnyElement {
    div()
        .flex_none()
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text.into())
        .into_any_element()
}

pub fn mono(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .mx(tokens::SPACE_8)
        .p(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .bg(c.surf_panel)
        .font_family(tokens::FONT_CODE)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg)
        .child(text.into())
}
