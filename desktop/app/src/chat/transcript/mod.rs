// The rows of a chat: `rows.rs` makes them from its events, `fold.rs` folds the steps between, `row.rs` and `timeline.rs`
// draw them, `sketch.rs` a sketch the chat opened. Beside them what moves over the list by keys and by place, the failed turn's Retry, the change review
// card, the line for what Memory learned and the memories an answer used (`used.rs`).
pub(super) mod fold;
pub(super) mod learned;
pub(super) mod marked;
pub(super) mod paging;
pub(super) mod place;
mod retry;
mod review;
pub(super) mod row;
pub(super) mod rows;
mod sketch;
pub(crate) mod timeline;
pub(super) mod used;
