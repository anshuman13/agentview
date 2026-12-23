// The chat folder's files: the explorer tree, the ⌘P switcher and search across files with replace.
mod explorer;
pub mod outline;
mod rules;
pub mod search;
mod switcher;
#[cfg(test)]
mod tests;

pub use explorer::{Explorer, Moved, ShowCommit};
pub use rules::*;
pub use search::Search;
pub use switcher::{Switcher, char_ranges};

use gpui_kit::*;

const TREE: &str = "Explorer";
const HITS: &str = "FileSearch";

// The two panes stand in the sidebar, whose own arrows and Enter pick a chat: here the panes hear these keys.
pub fn init(cx: &mut App) {
    let off = |key, context| KeyBinding::new(key, NoAction {}, Some(context));
    cx.bind_keys([
        off("up", TREE),
        off("down", TREE),
        off("enter", TREE),
        off("enter", HITS),
    ]);
}

// Asks to show a file, at a 1-based line when given.
// Shows a file in the preview tab.
pub struct PreviewFile(pub String);

pub struct OpenFile {
    pub path: String,
    pub line: Option<usize>,
}

// Runs blocking `work` off the foreground thread, then `done` on the entity if it still exists.
pub fn fetch<T: 'static, R: Send + 'static>(
    cx: &mut Context<T>,
    work: impl FnOnce() -> R + Send + 'static,
    done: impl FnOnce(&mut T, R, &mut Context<T>) + 'static,
) {
    let task = cx.background_spawn(async move { work() });
    cx.spawn(async move |this, cx| {
        let r = task.await;
        let _ = this.update(cx, |t, cx| done(t, r, cx));
    })
    .detach();
}
