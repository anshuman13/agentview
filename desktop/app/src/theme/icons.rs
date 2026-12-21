// Codicons (the web app's icon set) at `codicons/<name>.svg` and file glyphs at `fileicons/<name>.svg`, with gpui-kit's own assets behind them.
use gpui_kit::{AssetSource, SharedString, assets};
use std::borrow::Cow;

include!(concat!(env!("OUT_DIR"), "/icons.rs"));

pub fn path(name: &str) -> SharedString {
    format!("codicons/{name}.svg").into()
}

pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> gpui_kit::Result<Option<Cow<'static, [u8]>>> {
        if let Some(bytes) = embedded(path) {
            return Ok(Some(Cow::Borrowed(bytes)));
        }
        assets::Assets.load(path)
    }

    fn list(&self, path: &str) -> gpui_kit::Result<Vec<SharedString>> {
        assets::Assets.list(path)
    }
}
