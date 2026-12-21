// Codicons (the web app's icon set) served at `codicons/<name>.svg`, with gpui-kit's own assets behind them.
use gpui_kit::{AssetSource, SharedString, assets};
use std::borrow::Cow;

macro_rules! codicons {
    ($($name:literal),* $(,)?) => {
        fn codicon(name: &str) -> Option<&'static [u8]> {
            match name {
                $($name => Some(include_bytes!(concat!("../../assets/codicons/", $name, ".svg"))),)*
                _ => None,
            }
        }
    };
}

codicons!(
    "layout-sidebar-left",
    "sparkle",
    "files",
    "source-control",
    "github",
    "comment-discussion",
    "repo",
    "rocket",
    "plug",
    "paintcan",
    "briefcase",
    "graph-line",
    "graph",
    "settings-gear",
    "search",
    "check-all",
    "add",
    "new-folder",
    "folder",
    "folder-opened",
    "chevron-right",
    "chevron-down",
    "question",
    "home",
    "tasklist",
    "calendar",
    "book",
    "project",
    "history",
    "loading",
    "symbol-color",
    "globe",
    "terminal",
    "verified",
    "ellipsis",
    "list-filter",
    "refresh",
    "check",
    "eye",
    "eye-closed",
    "arrow-swap",
    "error",
    "arrow-left",
);

pub fn path(name: &str) -> SharedString {
    format!("codicons/{name}.svg").into()
}

pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> gpui_kit::Result<Option<Cow<'static, [u8]>>> {
        if let Some(name) = path.strip_prefix("codicons/").and_then(|p| p.strip_suffix(".svg")) {
            return Ok(codicon(name).map(Cow::Borrowed));
        }
        assets::Assets.load(path)
    }

    fn list(&self, path: &str) -> gpui_kit::Result<Vec<SharedString>> {
        assets::Assets.list(path)
    }
}
