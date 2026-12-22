// A page as one list of unlike rows (heads, fields, card rows) that builds only the rows in view, for the pages whose
// rows grow with use. Rows are told apart by their keys, so the scroll position holds when others come or go.
use std::cell::{Cell, RefCell};
use std::ops::Range;

use gpui_kit::*;

use crate::theme::tokens::Colors;
use crate::theme::{kit, tokens};

// Rows this far out of view are measured too, so a fast scroll does not stop at rows without a height.
const OVERDRAW: Pixels = px(800.);
const EDGE: Pixels = px(8.);

pub struct LongList {
    state: ListState,
    keys: RefCell<Vec<String>>,
    due: Cell<bool>,
}

impl Default for LongList {
    fn default() -> Self {
        Self {
            state: ListState::new(0, ListAlignment::Top, OVERDRAW),
            keys: RefCell::default(),
            due: Cell::new(false),
        }
    }
}

// The run of old rows to replace and how many new rows take its place: all but the shared start and end.
fn changed(old: &[String], new: &[String]) -> Option<(Range<usize>, usize)> {
    let start = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    if start == old.len() && start == new.len() {
        return None;
    }
    let (old_left, new_left) = (&old[start..], &new[start..]);
    let end = old_left
        .iter()
        .rev()
        .zip(new_left.iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    Some((start..old.len() - end, new_left.len() - end))
}

impl LongList {
    // Scrolls the cursor's row into view at the next `set`.
    pub fn ask(&self) {
        self.due.set(true);
    }

    // Back to the start, where a page's add and search fields are.
    pub fn top(&self) {
        self.due.set(false);
        self.state.scroll_to(ListOffset::default());
    }

    // The page's rows for this frame. A row with a field brings its focus handle: it is drawn out of view too while it
    // has the focus, so the keys still reach the page.
    pub fn set(&self, rows: Vec<(String, Option<FocusHandle>)>, cursor: Option<usize>) {
        let (keys, mut handles): (Vec<String>, Vec<_>) = rows.into_iter().unzip();
        if let Some((old, n)) = changed(&self.keys.borrow(), &keys) {
            let new = old.start..old.start + n;
            self.state.splice_focusable(old, handles.drain(new));
        }
        *self.keys.borrow_mut() = keys;
        if self.due.take()
            && let Some(i) = cursor
        {
            self.reveal(i);
        }
    }

    fn reveal(&self, i: usize) {
        let view = self.state.viewport_bounds();
        let Some(row) = self.state.bounds_for_item(i) else {
            // Above the view, or never drawn: the list starts at it.
            return self.state.scroll_to(ListOffset {
                item_ix: i,
                offset_in_item: px(0.),
            });
        };
        if row.bottom() > view.bottom() {
            self.state
                .scroll_by((row.bottom() - view.bottom() + EDGE).min(row.top() - view.top()));
        } else if row.top() < view.top() {
            self.state.scroll_by(row.top() - view.top() - EDGE);
        }
    }

    pub fn view(&self, row: impl FnMut(usize, &mut Window, &mut App) -> AnyElement + 'static) -> List {
        list(self.state.clone(), row).size_full()
    }
}

// A row in the page's centred column, `above` below the one before it. The outer block takes the list's width, which a
// flex row does not.
pub fn in_column(row: impl IntoElement, above: Pixels) -> Div {
    div().child(
        div()
            .w_full()
            .max_w(kit::COLUMN_W)
            .mx_auto()
            .px(px(32.))
            .pt(above)
            .child(row),
    )
}

// One row of a `kit::list` card, drawn on its own: the sides, the top or bottom edge of the first and last
// row, and a separator from `inset` over the others.
pub fn card_row(mut row: AnyElement, first: bool, last: bool, inset: Option<Pixels>, c: &Colors) -> Div {
    kit::round_row(&mut row, first, last);
    let mut part = div().border_l_1().border_r_1().border_color(c.card_border).bg(c.card);
    if first {
        part = part.border_t_1().rounded_t(tokens::R_CARD);
    } else if let Some(inset) = inset {
        part = part.child(div().ml(inset).h(px(1.)).bg(c.separator));
    }
    if last {
        part = part.border_b_1().rounded_b(tokens::R_CARD);
    }
    part.child(row)
}

#[cfg(test)]
mod tests {
    use super::changed;

    fn keys(s: &str) -> Vec<String> {
        s.chars().map(String::from).collect()
    }

    #[test]
    fn replaces_only_the_rows_between_the_shared_ends() {
        let at = |a: &str, b: &str| changed(&keys(a), &keys(b));
        assert_eq!(at("abcd", "abcd"), None);
        assert_eq!(at("", "abc"), Some((0..0, 3)));
        assert_eq!(at("abcd", "abd"), Some((2..3, 0)));
        assert_eq!(at("abd", "abcd"), Some((2..2, 1)));
        assert_eq!(at("abcd", "axyd"), Some((1..3, 2)));
        assert_eq!(at("aaa", "aa"), Some((2..3, 0)));
        assert_eq!(at("abc", ""), Some((0..3, 0)));
    }
}
