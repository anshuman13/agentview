// The rows of a chat: `rows.rs` makes them from its events, `fold.rs` folds the steps between, `row.rs` and `timeline.rs`
// draw them, `sketch.rs` a sketch the chat opened. Beside them what moves over the list by keys and by place, the failed turn's Retry, the line
// of a turn's changes, the line for what Memory learned and the memories an answer used (`used.rs`).
pub(super) mod answered;
pub(super) mod days;
pub(super) mod fold;
pub(crate) mod found;
pub(super) mod go_back;
pub(super) mod learned;
pub(super) mod log;
pub(super) mod marked;
pub(super) mod output;
pub(super) mod paging;
pub(super) mod place;
mod retry;
pub(super) mod row;
pub(super) mod rows;
mod sketch;
pub(crate) mod timeline;
pub(super) mod undone;
pub(super) mod used;
