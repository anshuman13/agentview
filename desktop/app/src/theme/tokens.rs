// A frozen copy of `web/src/styles/tokens.css` (semantic colours for dark and light, and the scales), as Android
// keeps one. Add a token here when a view needs it.

use gpui_kit::{Hsla, Pixels, px, rgb, rgba};

#[derive(Clone, Copy, Debug)]
pub struct Colors {
    pub surf_bg: Hsla,
    pub surf_sidebar: Hsla,
    pub surf_chrome: Hsla,
    pub surf_panel: Hsla,
    pub surf_overlay: Hsla,
    pub field: Hsla,
    pub border: Hsla,
    pub border_strong: Hsla,
    pub fg: Hsla,
    pub fg_strong: Hsla,
    pub fg_muted: Hsla,
    pub list_hover: Hsla,
    pub list_selected: Hsla,
    pub list_focus_selected: Hsla,
    pub selection: Hsla,
    pub accent: Hsla,
    pub accent_fill: Hsla,
    pub on_accent: Hsla,
    pub focus: Hsla,
    pub agent: Hsla,
    pub ok: Hsla,
    pub warn: Hsla,
    pub modified: Hsla,
    pub err: Hsla,
    pub scroll_thumb: Hsla,
    // The hub pages' grouped lists and their warm accent.
    pub card: Hsla,
    pub card_border: Hsla,
    pub separator: Hsla,
    pub card_hover: Hsla,
    pub warm: Hsla,
    pub warm_soft: Hsla,
}

pub fn dark() -> Colors {
    Colors {
        surf_bg: rgb(0x191919).into(),
        surf_sidebar: rgb(0x222222).into(),
        surf_chrome: rgb(0x141414).into(),
        surf_panel: rgb(0x202020).into(),
        surf_overlay: rgb(0x262626).into(),
        field: rgb(0x2a2a2a).into(),
        border: rgb(0x393a3a).into(),
        border_strong: rgb(0x4a4a4a).into(),
        fg: rgb(0xefefef).into(),
        fg_strong: rgb(0xf7f7f7).into(),
        fg_muted: rgb(0xaaaaaa).into(),
        list_hover: rgb(0x2a2a2a).into(),
        list_selected: rgb(0x343434).into(),
        list_focus_selected: rgb(0x112d50).into(),
        selection: rgb(0x264f78).into(),
        accent: rgb(0x7aa7f0).into(),
        accent_fill: rgb(0x2f6bd8).into(),
        on_accent: rgb(0xffffff).into(),
        focus: rgb(0x257de0).into(),
        agent: rgb(0x43c9bd).into(),
        ok: rgb(0x3fb950).into(),
        warn: rgb(0xe49c06).into(),
        modified: rgb(0xe0b94d).into(),
        err: rgb(0xf87f7f).into(),
        scroll_thumb: rgba(0x79797966).into(),
        card: rgb(0x212120).into(),
        card_border: rgb(0x2e2d2b).into(),
        separator: rgb(0x2c2b29).into(),
        card_hover: rgb(0x292826).into(),
        warm: rgb(0xd97757).into(),
        warm_soft: rgba(0xd9775729).into(),
    }
}

pub fn light() -> Colors {
    Colors {
        surf_bg: rgb(0xffffff).into(),
        surf_sidebar: rgb(0xf3f3f3).into(),
        surf_chrome: rgb(0xe8e8e8).into(),
        surf_panel: rgb(0xf8f8f8).into(),
        surf_overlay: rgb(0xffffff).into(),
        field: rgb(0xebebeb).into(),
        border: rgb(0xe5e5e5).into(),
        border_strong: rgb(0xcfcfcf).into(),
        fg: rgb(0x191919).into(),
        fg_strong: rgb(0x0f0f0f).into(),
        fg_muted: rgb(0x616161).into(),
        list_hover: rgb(0xebebeb).into(),
        list_selected: rgb(0xe0e0e0).into(),
        list_focus_selected: rgb(0xdde8f9).into(),
        selection: rgb(0xadd6ff).into(),
        accent: rgb(0x2b59a8).into(),
        accent_fill: rgb(0x2f6bd8).into(),
        on_accent: rgb(0xffffff).into(),
        focus: rgb(0x257de0).into(),
        agent: rgb(0x43c9bd).into(),
        ok: rgb(0x0a7218).into(),
        warn: rgb(0x855703).into(),
        modified: rgb(0x766100).into(),
        err: rgb(0xa42629).into(),
        scroll_thumb: rgba(0x64646466).into(),
        card: rgb(0xfaf9f7).into(),
        card_border: rgb(0xe7e5e0).into(),
        separator: rgb(0xebe9e4).into(),
        card_hover: rgb(0xf2f0ec).into(),
        warm: rgb(0xc2603c).into(),
        warm_soft: rgba(0xc2603c1f).into(),
    }
}

pub const TEXT_META: Pixels = px(11.);
pub const TEXT_SMALL: Pixels = px(12.);
pub const TEXT_BODY: Pixels = px(13.);
pub const TEXT_TITLE: Pixels = px(16.);
pub const TEXT_READING: Pixels = px(15.);
pub const TEXT_HEADLINE: Pixels = px(15.);
pub const TEXT_LARGE_TITLE: Pixels = px(26.);
pub const CODE: Pixels = px(13.);
pub const FONT_CODE: &str = ".SF NS Mono";

pub const SPACE_2: Pixels = px(2.);
pub const SPACE_4: Pixels = px(4.);
pub const SPACE_6: Pixels = px(6.);
pub const SPACE_8: Pixels = px(8.);
pub const SPACE_12: Pixels = px(12.);
pub const SPACE_16: Pixels = px(16.);
pub const SPACE_24: Pixels = px(24.);

pub const H_TREE: Pixels = px(22.);
pub const H_NAV: Pixels = px(28.);
pub const H_CONTROL: Pixels = px(26.);
pub const H_HEADER: Pixels = px(35.);
pub const ROW_H: Pixels = px(40.);

pub const R_CONTROL: Pixels = px(4.);
pub const R_MENU: Pixels = px(6.);
pub const R_DIALOG: Pixels = px(8.);
pub const R_CARD: Pixels = px(12.);
pub const R_COMPOSER: Pixels = px(16.);

pub const SIDEBAR_W: Pixels = px(300.);
pub const SIDEBAR_MIN: Pixels = px(200.);
pub const SIDEBAR_MAX: Pixels = px(640.);
