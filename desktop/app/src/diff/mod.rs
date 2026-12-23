// Diffs: the shared diff rules, staging one block, and the inline and split views the editor, chat and Source Control use.
mod rules;
mod stage;
#[cfg(test)]
mod tests;
mod view;

pub use rules::*;
pub use stage::{index_block, stage_block, staged_block};
pub use view::{DiffMode, DiffPane, Patch, SNIPPET_H, Snippet, diff_view};
