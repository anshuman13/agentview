// The window's colours, light or dark from the macOS appearance or the Settings choice. Views read `Theme::of(cx)`.
mod colours;
pub mod dialog;
pub mod fonts;
pub mod icons;
pub mod kit;
pub mod menu;
pub mod press;
pub mod rest;
pub mod tokens;

use gpui_kit::{AnyElement, App, Global, Hsla, IntoElement, Rgba, SharedString, Window, WindowAppearance, rgb};
use tilework_gpui::{Hooks, Mode, Palettes};
pub use tilework_gpui::{chart, file_icon, in_view, keys};
pub use tokens::Colors;

use crate::settings::prefs::Prefs;
use crate::shell::{system, words};

pub struct Theme {
    pub dark: bool,
    // The colours by name: Mekk's own, or one of `tokens::LOOKS`.
    look: &'static str,
    pub c: Colors,
}

impl Global for Theme {}

impl Theme {
    pub fn of(cx: &App) -> &Theme {
        cx.global::<Theme>()
    }

    // Sets the theme for `appearance`, or the saved choice when there is one; true when it changed.
    pub fn follow(appearance: WindowAppearance, cx: &mut App) -> bool {
        start(cx);
        let prefs = cx.try_global::<Prefs>();
        let mode = match prefs.and_then(Prefs::dark) {
            Some(true) => Mode::Dark,
            Some(false) => Mode::Light,
            None => Mode::System,
        };
        let look = prefs.and_then(|p| tokens::LOOKS.iter().find(|l| l.id == p.look));
        let id = look.map_or(MEKK, |l| l.id);
        let turned = tilework_gpui::Theme::follow(mode, appearance, cx);
        let same = cx.try_global::<Theme>().is_some_and(|t| t.look == id);
        if same && !turned {
            return false;
        }
        if !same {
            tilework_gpui::Theme::set(palettes(look), cx);
        }
        let now = tilework_gpui::Theme::of(cx);
        let (dark, base) = (now.dark, now.c);
        let own = if dark { tokens::dark() } else { tokens::light() };
        let c = match look {
            None => Colors { base, ..own },
            Some(_) => Colors {
                base,
                lane: base.surf_sidebar,
                lane_card: base.surf_card,
                agent: base.fg_muted,
                needs: base.modified,
                ..own
            },
        };
        cx.set_global(Theme { dark, look: id, c });
        true
    }

    // The components' theme in step with ours: its light or dark set with our colours over it.
    pub fn sync_components(window: &mut Window, cx: &mut App) {
        tilework_gpui::Theme::sync_components(window, cx);
    }

    pub fn sync_menus(window: &Window, cx: &mut App) {
        tilework_gpui::Theme::sync_menus(window, cx);
    }
}

// Mekk's own colours, black and white, from `shared/design/colours.json`.
pub const MEKK: &str = "mekk";

fn palettes(look: Option<&tokens::Look>) -> Palettes {
    let Some(look) = look else {
        return Palettes {
            dark: tokens::dark().base,
            light: tokens::light().base,
        };
    };
    match (look.dark, look.light) {
        (Some(dark), Some(light)) => Palettes::accents(rgb(dark).into(), rgb(light).into()),
        _ => Palettes::default(),
    }
}

// Tilework with what Mekk answers itself. Once, and before the first colour.
fn start(cx: &mut App) {
    if cx.has_global::<tilework_gpui::Theme>() {
        return;
    }
    let hooks = Hooks {
        highlight_theme: crate::workspace::editor::highlight_theme,
        tooltip_mark: |text: &SharedString| -> Option<AnyElement> {
            system::desk().map(|_| words::note(text.clone()).into_any_element())
        },
        failure: kit::plain,
        day_text: |day, now| crate::time::day_text(day, now),
        now_ms: crate::time::now_ms,
        ..Hooks::default()
    };
    tilework_gpui::init_with(hooks, cx);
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
