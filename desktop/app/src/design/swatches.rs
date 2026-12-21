// The Tokens section: the window's frozen copy of the web tokens (`theme/tokens.rs`), colours in both themes.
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
        summary: "The four sizes, the reading size and the code font",
    },
    TokenGroup {
        slug: "spacing",
        name: "Spacing and size",
        summary: "Space steps, row and control heights and the sidebar widths",
    },
    TokenGroup {
        slug: "radius",
        name: "Radius",
        summary: "Control, menu and dialog radii",
    },
];

pub fn colours(c: &Colors) -> Vec<(&'static str, Hsla)> {
    vec![
        ("surf-bg", c.surf_bg),
        ("surf-sidebar", c.surf_sidebar),
        ("surf-chrome", c.surf_chrome),
        ("surf-panel", c.surf_panel),
        ("surf-overlay", c.surf_overlay),
        ("field", c.field),
        ("border", c.border),
        ("border-strong", c.border_strong),
        ("fg", c.fg),
        ("fg-strong", c.fg_strong),
        ("fg-muted", c.fg_muted),
        ("list-hover", c.list_hover),
        ("list-selected", c.list_selected),
        ("list-focus-selected", c.list_focus_selected),
        ("selection", c.selection),
        ("accent", c.accent),
        ("accent-fill", c.accent_fill),
        ("on-accent", c.on_accent),
        ("focus", c.focus),
        ("agent", c.agent),
        ("ok", c.ok),
        ("warn", c.warn),
        ("err", c.err),
        ("scroll-thumb", c.scroll_thumb),
        ("card", c.card),
        ("card-border", c.card_border),
        ("separator", c.separator),
        ("card-hover", c.card_hover),
        ("warm", c.warm),
        ("warm-soft", c.warm_soft),
    ]
}

// Size tokens of a group by their web names.
pub fn sizes(group: &str) -> Vec<(&'static str, Pixels)> {
    match group {
        "type" => vec![
            ("text-meta", tokens::TEXT_META),
            ("text-small", tokens::TEXT_SMALL),
            ("text-body", tokens::TEXT_BODY),
            ("text-reading", tokens::TEXT_READING),
            ("text-headline", tokens::TEXT_HEADLINE),
            ("text-large-title", tokens::TEXT_LARGE_TITLE),
            ("text-title", tokens::TEXT_TITLE),
            ("code-fs", tokens::CODE),
        ],
        "spacing" => vec![
            ("space-2", tokens::SPACE_2),
            ("space-4", tokens::SPACE_4),
            ("space-6", tokens::SPACE_6),
            ("space-8", tokens::SPACE_8),
            ("space-12", tokens::SPACE_12),
            ("space-16", tokens::SPACE_16),
            ("space-24", tokens::SPACE_24),
            ("h-tree", tokens::H_TREE),
            ("h-control", tokens::H_CONTROL),
            ("h-nav", tokens::H_NAV),
            ("h-header", tokens::H_HEADER),
            ("row-h", tokens::ROW_H),
            ("sidebar-min", tokens::SIDEBAR_MIN),
            ("sidebar-w", tokens::SIDEBAR_W),
            ("sidebar-max", tokens::SIDEBAR_MAX),
        ],
        "radius" => vec![
            ("r-control", tokens::R_CONTROL),
            ("r-menu", tokens::R_MENU),
            ("r-dialog", tokens::R_DIALOG),
            ("r-card", tokens::R_CARD),
            ("r-composer", tokens::R_COMPOSER),
        ],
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
