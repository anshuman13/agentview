// This Mac's window settings, kept in `gpui-settings.json`: the theme, the editor options and the Mac the window
// talks to. Read once at start into a global; the Settings page writes it back.
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use gpui_kit::{App, Global, Pixels, px};
use serde::{Deserialize, Serialize};

use crate::theme::{FIRST, themes};
use tilework_gpui::NamedTheme;

pub const FILE: &str = "gpui-settings.json";
pub const CODE_FONT_SIZES: [u32; 6] = [11, 12, 13, 14, 15, 16];
pub const TAB_SIZES: [usize; 3] = [2, 4, 8];
pub const THEMES: [(&str, &str); 3] = [("system", "System"), ("light", "Light"), ("dark", "Dark")];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Prefs {
    pub theme: String,
    // The id of one of `themes::ALL`.
    pub look: String,
    pub code_font_size: u32,
    pub tab_size: usize,
    pub insert_spaces: bool,
    pub word_wrap: bool,
    // The server's address; empty is this Mac.
    pub mac: String,
    // The Mordin list in the sidebar.
    pub mordin_closed: bool,
    // The projects in Sessions you folded or opened, by folder.
    pub folds: BTreeMap<String, bool>,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            look: FIRST.id().into(),
            code_font_size: 13,
            tab_size: 2,
            insert_spaces: true,
            word_wrap: true,
            mac: String::new(),
            mordin_closed: false,
            folds: BTreeMap::new(),
        }
    }
}

impl Global for Prefs {}

impl Prefs {
    // A file that is missing or broken gives the defaults; a value out of range gives that one's default.
    pub fn parse(text: &str) -> Self {
        let mut p: Prefs = serde_json::from_str(text).unwrap_or_default();
        let d = Prefs::default();
        if !THEMES.iter().any(|(id, _)| *id == p.theme) {
            p.theme = d.theme;
        }
        if themes::by_id(&p.look).is_none() {
            p.look = d.look;
        }
        if !CODE_FONT_SIZES.contains(&p.code_font_size) {
            p.code_font_size = d.code_font_size;
        }
        if !TAB_SIZES.contains(&p.tab_size) {
            p.tab_size = d.tab_size;
        }
        if !p.mac.starts_with("http://") && !p.mac.starts_with("https://") {
            p.mac.clear();
        }
        p
    }

    pub fn theme(&self) -> NamedTheme {
        themes::by_id(&self.look).unwrap_or(FIRST)
    }

    pub fn load(dir: &Path) -> Self {
        Self::parse(&std::fs::read_to_string(path(dir)).unwrap_or_default())
    }

    pub fn save(&self, dir: &Path) {
        if let Ok(t) = serde_json::to_string_pretty(self) {
            let _ = std::fs::write(path(dir), t);
        }
    }

    pub fn of(cx: &App) -> &Prefs {
        cx.global::<Prefs>()
    }

    // The theme's darkness, None to follow macOS.
    pub fn dark(&self) -> Option<bool> {
        match self.theme.as_str() {
            "dark" => Some(true),
            "light" => Some(false),
            _ => None,
        }
    }
}

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

static CODE_SIZE: AtomicU32 = AtomicU32::new(13);

// The size of code in the editor and diffs, kept outside the global so row builders without `cx` read it.
pub fn code_size() -> Pixels {
    px(CODE_SIZE.load(Ordering::Relaxed) as f32)
}

// Makes `p` the settings in use.
pub fn apply(p: Prefs, cx: &mut App) {
    CODE_SIZE.store(p.code_font_size, Ordering::Relaxed);
    cx.set_global(p);
}
