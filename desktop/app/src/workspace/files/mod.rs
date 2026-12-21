// The chat folder's files: the explorer tree, the ⌘P switcher, search across files with replace, and a view of the
// opened file at a line until the editor lands.
mod explorer;
mod rules;
pub mod search;
mod switcher;
#[cfg(test)]
mod tests;
mod viewer;

pub use explorer::Explorer;
pub use rules::*;
pub use search::Search;
pub use switcher::Switcher;
pub use viewer::Viewer;

use gpui_kit::*;

// Asks to show a file, at a 1-based line when given.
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
