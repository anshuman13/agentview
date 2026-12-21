// The Tokens section: the values of `theme/tokens.rs` by name, colours in both themes.
use gpui_kit::{Hsla, Pixels, Rgba};

use crate::theme::tokens::{self, Colors};

pub struct TokenGroup {
    pub slug: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
}

pub const TOKEN_GROUPS: [TokenGroup; 4] = [
    TokenGroup {
        slug: "colour",
        name: "Colour",
        summary: "Surfaces, list colours, text, status, accent and focus",
    },
    TokenGroup {
        slug: "type",
        name: "Type",
        summary: "Text sizes, from section labels to hub page titles, and code",
    },
    TokenGroup {
        slug: "spacing",
        name: "Spacing and size",
        summary: "Space steps, row and control heights and the sidebar widths",
    },
    TokenGroup {
        slug: "radius",
        name: "Radius",
        summary: "Corner radii of controls, menus, dialogs, cards and the composer",
    },
];

// Every colour of the theme by its name. A field that is missing here does not compile.
macro_rules! colour_list {
    ($c:expr, $($name:ident),* $(,)?) => {{
        let Colors { $($name),* } = *$c;
        vec![$((stringify!($name), $name)),*]
    }};
}

macro_rules! size_list {
    ($($name:ident),* $(,)?) => {
        vec![$((stringify!($name), tokens::$name)),*]
    };
}

pub fn colours(c: &Colors) -> Vec<(&'static str, Hsla)> {
    colour_list![
        c,
        surf_bg,
        surf_sidebar,
        surf_chrome,
        surf_panel,
        surf_overlay,
        field,
        border,
        border_strong,
        fg,
        fg_strong,
        fg_muted,
        list_hover,
        list_selected,
        list_focus_selected,
        selection,
        accent,
        accent_fill,
        accent_soft,
        on_accent,
        focus,
        agent,
        ok,
        warn,
        modified,
        err,
        scroll_thumb,
        card,
        card_border,
        separator,
        card_hover,
    ]
}

pub fn sizes(group: &str) -> Vec<(&'static str, Pixels)> {
    match group {
        "type" => size_list![
            TEXT_META,
            TEXT_SMALL,
            TEXT_BODY,
            TEXT_READING,
            TEXT_HEADLINE,
            TEXT_TITLE,
            TEXT_LARGE_TITLE,
            CODE,
        ],
        "spacing" => size_list![
            SPACE_2,
            SPACE_4,
            SPACE_6,
            SPACE_8,
            SPACE_12,
            SPACE_16,
            SPACE_24,
            H_TREE,
            H_CONTROL,
            H_NAV,
            H_HEADER,
            ROW_H,
            SIDEBAR_MIN,
            SIDEBAR_W,
            SIDEBAR_MAX,
        ],
        "radius" => size_list![R_CONTROL, R_MENU, R_DIALOG, R_CARD, R_COMPOSER],
        _ => vec![],
    }
}

// "#rrggbb", with the alpha byte when not opaque.
pub fn hex(h: Hsla) -> String {
    let c = Rgba::from(h);
    let b = |v: f32| (v * 255.).round().clamp(0., 255.) as u8;
    let rgb = format!("#{:02x}{:02x}{:02x}", b(c.r), b(c.g), b(c.b));
    if b(c.a) == 255 {
        rgb
    } else {
        format!("{rgb}{:02x}", b(c.a))
    }
}
