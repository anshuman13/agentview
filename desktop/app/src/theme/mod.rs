// The window's colours, light or dark from the macOS appearance. Views read `Theme::of(cx)`.
pub mod tokens;

use gpui_kit::{App, Global, WindowAppearance};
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

    // Sets the theme for `appearance`; true when it changed.
    pub fn follow(appearance: WindowAppearance, cx: &mut App) -> bool {
        let dark = matches!(appearance, WindowAppearance::Dark | WindowAppearance::VibrantDark);
        if cx.try_global::<Theme>().is_some_and(|t| t.dark == dark) {
            return false;
        }
        let c = if dark { tokens::dark() } else { tokens::light() };
        cx.set_global(Theme { dark, c });
        true
    }
}
