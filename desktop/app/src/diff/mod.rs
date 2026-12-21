// Diffs: the shared diff rules and the inline and split views the editor and the chat use.
mod rules;
#[cfg(test)]
mod tests;
mod view;

pub use rules::*;
pub use view::{DiffMode, diff_view};
