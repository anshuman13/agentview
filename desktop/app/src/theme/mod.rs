// The window's colours, light or dark from the macOS appearance or the Settings choice. Views read `Theme::of(cx)`.
mod colours;
pub mod file_icon;
pub mod icons;
pub mod in_view;
pub mod kit;
pub mod tokens;

use gpui_kit::{App, Global, Hsla, Rgba, Window, WindowAppearance};
pub use tokens::Colors;

pub struct Theme {
    pub dark: bool,
    pub c: Colors,
}

impl Global for Theme {}

impl Theme {
    pub fn of(cx: &App) -> &Theme {
        cx.global::<Theme>()
    }

    // Sets the theme for `appearance`, or the saved choice when there is one; true when it changed.
    pub fn follow(appearance: WindowAppearance, cx: &mut App) -> bool {
        let saved = cx.try_global::<crate::settings::prefs::Prefs>().and_then(|p| p.dark());
        let dark = saved.unwrap_or(matches!(
            appearance,
            WindowAppearance::Dark | WindowAppearance::VibrantDark
        ));
        if cx.try_global::<Theme>().is_some_and(|t| t.dark == dark) {
            return false;
        }
        let c = if dark { tokens::dark() } else { tokens::light() };
        cx.set_global(Theme { dark, c });
        true
    }

    // The components' theme in step with ours: its light or dark set, with the app blue for primary, links and focus.
    pub fn sync_components(window: &mut Window, cx: &mut App) {
        let mode = if Theme::of(cx).dark {
            WindowAppearance::Dark
        } else {
            WindowAppearance::Light
        };
        gpui_kit::component::Theme::change(mode, Some(window), cx);
        let c = Theme::of(cx).c;
        gpui_kit::component::Theme::update(cx, |t| {
            t.primary = c.accent_fill;
            t.primary_hover = c.accent_fill.opacity(0.9);
            t.primary_active = c.accent_fill.opacity(0.8);
            t.primary_foreground = c.on_accent;
            t.button_primary = c.accent_fill;
            t.button_primary_hover = c.accent_fill.opacity(0.9);
            t.button_primary_active = c.accent_fill.opacity(0.8);
            t.button_primary_foreground = c.on_accent;
            // Menus, popovers and tooltips, as the command palette.
            t.popover = c.surf_overlay;
            t.popover_foreground = c.fg;
            t.accent = c.list_selected;
            t.accent_foreground = c.fg_strong;
            t.table_head = c.card_hover;
            t.table_head_foreground = c.fg_strong;
            t.link = c.accent;
            t.link_hover = c.accent;
            t.link_active = c.accent;
            t.ring = c.focus;
            t.switch_thumb = c.on_accent;
        });
        let dark = Theme::of(cx).dark;
        gpui_kit::component::Theme::global_mut(cx).highlight_theme =
            crate::workspace::editor::highlight_theme(&c, dark);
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
