// The window's colours, light or dark from the macOS appearance or the Settings choice. Views read `Theme::of(cx)`.
pub mod chart;
mod colours;
pub mod dialog;
pub mod file_icon;
pub mod fonts;
pub mod icons;
pub mod in_view;
pub mod keys;
pub mod kit;
pub mod menu;
pub mod press;
pub mod rest;
pub mod reveal;
pub mod tokens;

use gpui_kit::{App, Global, Hsla, Rgba, Window, WindowAppearance, linear_color_stop, linear_gradient};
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

    // The components' theme in step with ours: its light or dark set with our colours over it.
    pub fn sync_components(window: &mut Window, cx: &mut App) {
        let mode = if Theme::of(cx).dark {
            WindowAppearance::Dark
        } else {
            WindowAppearance::Light
        };
        gpui_kit::component::Theme::change(mode, Some(window), cx);
        let Theme { dark, c } = *Theme::of(cx);
        gpui_kit::component::Theme::update(cx, |t| {
            // In here, not after: `update` hands the theme to the code blocks of chats when it ends.
            t.highlight_theme = crate::workspace::editor::highlight_theme(&c, dark);
            t.font_family = tokens::FONT_UI.into();
            t.background = c.surf_bg;
            t.foreground = c.fg;
            t.muted = c.surf_panel;
            t.muted_foreground = c.fg_muted;
            t.border = c.border;
            t.input = c.border_strong;
            t.selection = c.selection;
            t.danger = c.err;
            t.danger_hover = c.err.opacity(0.9);
            t.danger_active = c.err.opacity(0.8);
            t.danger_foreground = c.on_primary;
            t.button_danger = c.err;
            t.button_danger_hover = c.err.opacity(0.9);
            t.button_danger_active = c.err.opacity(0.8);
            t.button_danger_foreground = c.on_primary;
            t.success = c.ok;
            t.success_foreground = c.on_primary;
            t.warning = c.warn;
            t.warning_foreground = c.on_primary;
            t.primary = c.primary;
            t.primary_hover = c.primary.opacity(0.9);
            t.primary_active = c.primary.opacity(0.8);
            t.primary_foreground = c.on_primary;
            t.button_primary = c.primary;
            t.button_primary_hover = c.primary.opacity(0.9);
            t.button_primary_active = c.primary.opacity(0.8);
            t.button_primary_foreground = c.on_primary;
            // Menus, popovers and tooltips, as the command palette.
            t.popover = c.surf_overlay;
            t.popover_foreground = c.fg;
            t.accent = c.list_focus_selected;
            t.accent_foreground = c.fg_strong;
            t.table_head = c.card_hover;
            t.table_head_foreground = c.fg_strong;
            t.link = c.accent;
            t.link_hover = c.accent;
            t.link_active = c.accent;
            t.ring = c.focus;
            t.switch = c.control;
            t.switch_thumb = c.on_primary;
        });
    }

    // The library draws its own menus and gives the picked row no hook, so while the keys are in use the picked row's fill
    // has the line of `keys::at` at its left. With the mouse it is the plain grey.
    pub fn sync_menus(window: &Window, cx: &mut App) {
        let c = Theme::of(cx).c;
        let grey = c.list_focus_selected;
        let fill = if window.last_input_was_keyboard() {
            let line = linear_color_stop(c.focus, MENU_LINE);
            linear_gradient(90., line, linear_color_stop(grey, MENU_LINE + 0.001))
        } else {
            grey.into()
        };
        if gpui_kit::component::Theme::global(cx).tokens.accent.background != fill {
            gpui_kit::component::Theme::global_mut(cx).tokens.accent.background = fill;
        }
    }
}

// The line's share of a menu's width: about 2px.
const MENU_LINE: f32 = 0.012;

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

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use gpui_kit::base::text::TextViewDefaults;
    use gpui_kit::component::Theme as Components;
    use gpui_kit::{Empty, TestAppContext};

    use super::*;

    // The library shows no way to read the colours of a code block, so this asks who holds our highlight theme: the
    // defaults every chat text starts from must be one of them.
    #[gpui_kit::test]
    fn chat_code_blocks_use_our_syntax_colours(cx: &mut TestAppContext) {
        cx.update(gpui_kit::init);
        for appearance in [WindowAppearance::Dark, WindowAppearance::Light] {
            cx.update(|cx| Theme::follow(appearance, cx));
            let (_, cx) = cx.add_window_view(|window, cx| {
                Theme::sync_components(window, cx);
                Empty
            });
            cx.update(|_, cx| {
                let ours = Components::global(cx).highlight_theme.clone();
                let keyword = ours.style("keyword").and_then(|s| s.color);
                assert_eq!(keyword, Some(Theme::of(cx).c.syn_keyword));
                let held = Arc::strong_count(&ours);
                TextViewDefaults::new().install(cx);
                assert_eq!(Arc::strong_count(&ours), held - 1, "{appearance:?}");
            });
        }
    }
}
