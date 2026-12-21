// The window's colours, light or dark from the macOS appearance or the Settings choice. Views read `Theme::of(cx)`.
pub mod file_icon;
pub mod icons;
pub mod kit;
pub mod tokens;

use gpui_kit::{App, Global, Window, WindowAppearance};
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

    // The components' theme in step with ours.
    pub fn sync_components(window: &mut Window, cx: &mut App) {
        let mode = if Theme::of(cx).dark {
            WindowAppearance::Dark
        } else {
            WindowAppearance::Light
        };
        gpui_kit::component::Theme::change(mode, Some(window), cx);
        let dark = Theme::of(cx).dark;
        gpui_kit::component::Theme::global_mut(cx).highlight_theme = crate::workspace::editor::highlight_theme(dark);
    }
}
