// The Tokens section: the colours and the scales of `theme/tokens.rs` by name, colours in both themes.
use gpui_kit::{Hsla, Pixels};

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
        summary: "Surfaces, text, status, folders, code, terminal and charts",
    },
    TokenGroup {
        slug: "type",
        name: "Type",
        summary: "Text sizes, from section labels to page titles, and code",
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
        scrim,
        field,
        border,
        border_card,
        border_strong,
        control,
        fg,
        fg_strong,
        fg_muted,
        list_hover,
        list_selected,
        list_focus_selected,
        selection,
        accent,
        primary,
        accent_soft,
        on_primary,
        focus,
        agent,
        needs,
        ok,
        warn,
        modified,
        err,
        scroll_thumb,
        card,
        card_hover,
        lane,
        lane_card,
        hue_blue,
        hue_violet,
        hue_teal,
        hue_amber,
        hue_magenta,
        hue_sky,
        hue_green,
        hue_orange,
        syn_keyword,
        syn_string,
        syn_number,
        syn_type,
        syn_property,
        syn_definition,
        ansi0,
        ansi1,
        ansi2,
        ansi3,
        ansi4,
        ansi5,
        ansi6,
        ansi7,
        ansi8,
        ansi9,
        ansi10,
        ansi11,
        ansi12,
        ansi13,
        ansi14,
        ansi15,
        gain,
        loss,
        chart_grid,
        chart1,
        chart2,
        chart3,
        chart4,
        chart5,
        chart6,
        heat_loss3,
        heat_loss2,
        heat_loss1,
        heat0,
        heat_gain1,
        heat_gain2,
        heat_gain3,
        heat_text,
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
            TEXT_SIDE_TITLE,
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
