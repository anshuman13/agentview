// A page as one list of unlike rows (heads, fields, card rows) that builds only the rows in view, for the pages whose
// rows grow with use. Rows are told apart by their keys, so the scroll position holds when others come or go.
use std::cell::{Cell, RefCell};
use std::ops::Range;
use std::rc::Rc;

use gpui_kit::base::Scrollbar;
use gpui_kit::component::ElementExt;
use gpui_kit::*;

use crate::shell::history::Top;
use crate::theme::Colors;
use crate::theme::{kit, tokens};

// Rows this far out of view are measured too, so a fast scroll does not stop at rows without a height.
const OVERDRAW: Pixels = px(800.);
const EDGE: Pixels = px(8.);
// What stays in view above a part of a row that was scrolled to.
const ABOVE_PART: Pixels = px(80.);

pub struct LongList {
    state: ListState,
    keys: RefCell<Vec<String>>,
    due: Cell<bool>,
    part_due: Rc<Cell<bool>>,
    // How high a row counts before it is drawn, for a list with a scroll bar.
    guess: Option<Pixels>,
    // Where Back returns to, once the rows are in.
    want: Cell<Option<Top>>,
}

impl Default for LongList {
    fn default() -> Self {
        Self {
            state: ListState::new(0, ListAlignment::Top, OVERDRAW),
            keys: RefCell::default(),
            due: Cell::new(false),
            part_due: Rc::default(),
            guess: None,
            want: Cell::default(),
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

// Where the row at the top of the view went, or the next one that is still there: the list itself would go to the first
// replaced row.
fn kept_top(old: &[String], new: &[String], top: ListOffset) -> Option<ListOffset> {
    old.iter().enumerate().skip(top.item_ix).find_map(|(i, key)| {
        let item_ix = new.iter().position(|k| k == key)?;
        let offset_in_item = if i == top.item_ix { top.offset_in_item } else { px(0.) };
        Some(ListOffset {
            item_ix,
            offset_in_item,
        })
    })
}

impl LongList {
    // A list with a scroll bar: its rows are about `row` high.
    pub fn with_bar(row: Pixels) -> Self {
        Self {
            guess: Some(row),
            ..Self::default()
        }
    }

    // The scroll bar, to stand over the list.
    pub fn bar(&self) -> Scrollbar {
        Scrollbar::vertical(&self.state)
    }

    pub fn scroll_by(&self, y: Pixels) {
        self.state.scroll_by(y);
    }

    // Scrolls the cursor's row into view at the next `set`.
    pub fn ask(&self) {
        self.due.set(true);
    }

    // Scrolls to the marked part of a row the next time it is laid out.
    pub fn ask_part(&self) {
        self.part_due.set(true);
    }

    // `el` is a part of a row, for a row that is longer than the view.
    pub fn mark<E: ParentElement>(&self, el: E) -> E {
        let (state, due) = (self.state.clone(), self.part_due.clone());
        el.on_prepaint(move |b, window, cx| {
            if !due.take() {
                return;
            }
            // The list holds its state while it lays its rows out.
            window.defer(cx, move |window, _| {
                let view = state.viewport_bounds();
                if b.top() < view.top() || b.bottom() > view.bottom() {
                    state.scroll_by(b.top() - view.top() - ABOVE_PART);
                    window.refresh();
                }
            });
        })
    }

    // Back to the start, where a page's add and search fields are.
    pub fn top(&self) {
        self.due.set(false);
        self.part_due.set(false);
        self.want.set(None);
        self.state.scroll_to(ListOffset::default());
    }

    pub fn at(&self) -> Top {
        self.want.get().unwrap_or_else(|| {
            let top = self.state.logical_scroll_top();
            Top {
                row: top.item_ix,
                y: top.offset_in_item,
                ..Top::default()
            }
        })
    }

    // Shows the list from there at the next `set`, instead of from the cursor.
    pub fn put(&self, top: Top) {
        self.due.set(false);
        self.want.set(Some(top));
    }

    // The page's rows for this frame. A row with a field brings its focus handle: it is drawn out of view too while it
    // has the focus, so the keys still reach the page.
    pub fn set(&self, rows: Vec<(String, Option<FocusHandle>)>, cursor: Option<usize>) {
        // A row that gets a field is another row to the list, which reads the handle only from new rows.
        let (keys, mut handles): (Vec<String>, Vec<_>) = rows
            .into_iter()
            .map(|(key, field)| (if field.is_some() { format!("{key} field") } else { key }, field))
            .unzip();
        let old = self.keys.replace(keys);
        let keys = self.keys.borrow();
        // Whether the cursor's row was in view before the change; new rows have no height until they are drawn.
        let seen = cursor.is_some_and(|i| {
            let row = old.iter().position(|k| *k == keys[i]);
            row.is_some_and(|i| self.in_view(i))
        });
        if let Some((range, n)) = changed(&old, &keys) {
            let top = self.state.logical_scroll_top();
            let new = range.start..range.start + n;
            self.state.splice_focusable(range.clone(), handles.drain(new));
            if let Some(row) = self.guess {
                // Drawn rows keep the height they have.
                let _ = self.state.clone().with_uniform_item_height(row);
            }
            let at_start = top.item_ix == 0 && top.offset_in_item == px(0.);
            if old.is_empty() || (at_start && range.contains(&0)) {
                // The list counts a place in no rows as after the new ones, and a list at its start stays there when
                // its first rows load.
                self.state.scroll_to(ListOffset::default());
            } else if range.contains(&top.item_ix)
                && let Some(top) = kept_top(&old, &keys, top)
            {
                self.state.scroll_to(top);
            }
        }
        if self.due.take()
            && let Some(i) = cursor
        {
            self.reveal(i, seen);
        }
        if let Some(top) = self.want.take() {
            self.state.scroll_to(ListOffset {
                item_ix: top.row,
                offset_in_item: top.y,
            });
        }
    }

    fn in_view(&self, i: usize) -> bool {
        let view = self.state.viewport_bounds();
        let row = self.state.bounds_for_item(i);
        row.is_some_and(|r| r.top() >= view.top() && r.bottom() <= view.bottom())
    }

    fn reveal(&self, i: usize, seen: bool) {
        let view = self.state.viewport_bounds();
        let Some(row) = self.state.bounds_for_item(i) else {
            // Above the view, or never drawn: the list starts at it.
            if !seen {
                self.state.scroll_to(ListOffset {
                    item_ix: i,
                    offset_in_item: px(0.),
                });
            }
            return;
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
            .px(tokens::SPACE_32)
            .pt(above)
            .child(row),
    )
}

// The column of a page that is read: its text, and the sides of the page.
pub const TEXT_W: Pixels = px(640. + 2. * 32.);

// The same in the narrower column of a page that is read.
pub fn in_text(row: impl IntoElement, above: Pixels) -> Div {
    let row = div()
        .w_full()
        .max_w(TEXT_W)
        .mx_auto()
        .px(tokens::SPACE_32)
        .pt(above)
        .child(row);
    div().child(row)
}

// A row on one line with a rule under it, for what opens on a press. `words` is what it says.
pub fn ruled_row(id: String, words: String, c: &Colors) -> Stateful<Div> {
    let name = id.clone();
    div()
        .id(SharedString::from(id))
        .debug_selector(|| name)
        .role(Role::ListItem)
        .aria_label(words)
        .flex()
        .items_center()
        .gap(tokens::SPACE_16)
        .min_h(tokens::ROW_H)
        .px(tokens::SPACE_8)
        .border_b_1()
        .border_color(c.border)
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
}

// One row of a `kit::list` card, drawn on its own: the sides, the top or bottom edge of the first and last
// row, and a separator from `inset` over the others.
pub fn card_row(mut row: AnyElement, first: bool, last: bool, inset: Option<Pixels>, c: &Colors) -> Div {
    if let Some(row) = row.downcast_mut::<Stateful<Div>>() {
        let style = std::mem::take(row.style());
        *row.style() = kit::round_ends(style, first, last);
    }
    let mut part = div()
        .border_l_1()
        .border_r_1()
        .border_color(c.border_card)
        .bg(c.surf_bg);
    if first {
        part = part.border_t_1().rounded_t(tokens::R_CARD);
    } else if let Some(inset) = inset {
        part = part.child(div().ml(inset).h(tokens::LINE).bg(c.border));
    }
    if last {
        part = part.border_b_1().rounded_b(tokens::R_CARD);
    }
    part.child(row)
}

#[cfg(test)]
mod tests {
    use super::{ListOffset, LongList, changed, kept_top, px};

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

    #[test]
    fn a_list_with_a_bar_counts_the_rows_it_did_not_draw() {
        let list = LongList::with_bar(px(84.));
        list.set((0..100).map(|i| (i.to_string(), None)).collect(), None);
        assert_eq!(list.state.max_offset_for_scrollbar().y, px(8400.));
    }

    #[test]
    fn a_page_opened_at_its_top_shows_its_first_row() {
        let list = LongList::default();
        list.top();
        list.set(vec![("page".into(), None), ("series".into(), None)], None);
        assert_eq!(list.at().row, 0);
    }

    #[test]
    fn the_row_at_the_top_stays_there_when_rows_around_it_change() {
        let at = |a: &str, b: &str, i: usize| {
            let top = ListOffset {
                item_ix: i,
                offset_in_item: px(7.),
            };
            kept_top(&keys(a), &keys(b), top).map(|t| (t.item_ix, t.offset_in_item))
        };
        assert_eq!(at("abcde", "acdbe", 2), Some((1, px(7.))));
        assert_eq!(at("abcde", "axxde", 1), Some((3, px(0.))));
        assert_eq!(at("abc", "xyz", 1), None);
    }
}
