// The design tokens: the colours, generated from `shared/design/colours.json`, and the desktop's own scales. A new
// colour goes in the JSON, then `bun scripts/tokens.ts`.

use gpui_kit::{Pixels, px};

pub use super::colours::{Colors, LOOKS, Look, dark, light};

pub const TEXT_META: Pixels = px(12.);
pub const TEXT_SMALL: Pixels = px(13.);
pub const TEXT_BODY: Pixels = px(14.);
pub const TEXT_TITLE: Pixels = px(16.);
pub const TEXT_READING: Pixels = px(14.);
pub const TEXT_HEADLINE: Pixels = px(16.);
pub const TEXT_SIDE_TITLE: Pixels = px(24.);
pub const TEXT_LARGE_TITLE: Pixels = px(28.);
pub const CODE: Pixels = px(13.);
pub const FONT_UI: &str = "Inter";
pub const FONT_CODE: &str = ".SF NS Mono";

pub const SPACE_2: Pixels = px(2.);
pub const SPACE_4: Pixels = px(4.);
pub const SPACE_6: Pixels = px(6.);
pub const SPACE_8: Pixels = px(8.);
pub const SPACE_12: Pixels = px(12.);
pub const SPACE_16: Pixels = px(16.);
pub const SPACE_24: Pixels = px(24.);

pub const H_TREE: Pixels = px(24.);
pub const H_NAV: Pixels = px(28.);
pub const H_CONTROL: Pixels = px(28.);
pub const H_HEADER: Pixels = px(35.);
pub const ROW_H: Pixels = px(40.);

pub const R_ROW: Pixels = px(4.);
pub const R_CONTROL: Pixels = px(8.);
pub const R_MENU: Pixels = px(8.);
pub const R_DIALOG: Pixels = px(12.);
pub const R_CARD: Pixels = px(12.);
pub const R_COMPOSER: Pixels = px(16.);

// The chat column: 772px of text and its side padding.
pub const CHAT_W: Pixels = px(804.);
pub const SIDEBAR_W: Pixels = px(300.);
pub const SIDEBAR_MIN: Pixels = px(200.);
pub const SIDEBAR_MAX: Pixels = px(640.);
