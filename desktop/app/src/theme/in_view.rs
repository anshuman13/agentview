// A card of many rows of one height inside a page that scrolls: it takes the height of all its rows and builds only the
// ones in view. `blocks_in_view` does the same for groups of known heights. A page that is one long list of unlike rows
// uses `hub/long.rs`.
use std::ops::Range;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::kit;
use super::tokens::Colors;

type Draw = Box<dyn Fn(usize, &mut Window, &mut App) -> AnyElement>;
type Top = Box<dyn Fn(usize) -> Pixels>;

pub struct RowsInView {
    n: usize,
    // Where a row starts below the first; at `n` the height of all.
    top: Top,
    // Built out of view too: a row with a field, so the keys still reach it.
    keep: Option<usize>,
    draw: Draw,
}

// `pitch` is the height of a row. `draw` runs while the page is painted, so it gets its data from the closure or through
// `cx.processor`.
pub fn rows_in_view(
    n: usize,
    pitch: Pixels,
    draw: impl Fn(usize, &mut Window, &mut App) -> AnyElement + 'static,
) -> RowsInView {
    RowsInView {
        n,
        top: Box::new(move |i| pitch * i as f32),
        keep: None,
        draw: Box::new(draw),
    }
}

// `rows_in_view` for blocks of unlike heights, such as a page's groups, `gap` apart.
pub fn blocks_in_view(
    heights: impl IntoIterator<Item = Pixels>,
    gap: Pixels,
    draw: impl Fn(usize, &mut Window, &mut App) -> AnyElement + 'static,
) -> RowsInView {
    let mut tops = vec![px(0.)];
    let mut next = px(0.);
    for h in heights {
        next += h + gap;
        tops.push(next);
    }
    let n = tops.len() - 1;
    if n > 0 {
        tops[n] -= gap;
    }
    RowsInView {
        n,
        top: Box::new(move |i| tops[i]),
        keep: None,
        draw: Box::new(draw),
    }
}

// The height of a `list_in_view`: its rows with their separators, and the card's border.
pub fn list_height(n: usize, row_h: Pixels) -> Pixels {
    (row_h + px(1.)) * n as f32 + px(2.)
}

// `kit::list` for many rows of the height `row_h`: the card, and the separators from `inset`.
pub fn list_in_view(
    n: usize,
    row_h: Pixels,
    inset: Pixels,
    keep: Option<usize>,
    c: &Colors,
    draw: impl Fn(usize, &mut Window, &mut App) -> AnyElement + 'static,
) -> Div {
    let rows = card_rows(n, row_h, inset, true, c, draw);
    kit::card(c).child(RowsInView { keep, ..rows })
}

// The rows of `list_in_view` for a card that also has other children; `first` when no child is above them.
pub fn card_rows(
    n: usize,
    row_h: Pixels,
    inset: Pixels,
    first: bool,
    c: &Colors,
    draw: impl Fn(usize, &mut Window, &mut App) -> AnyElement + 'static,
) -> RowsInView {
    card_part(0..n, n, row_h, inset, first, c, draw)
}

// The rows `part` of the `n` in a card that has something between them, such as the text of an open one.
pub fn card_part(
    part: Range<usize>,
    n: usize,
    row_h: Pixels,
    inset: Pixels,
    first: bool,
    c: &Colors,
    draw: impl Fn(usize, &mut Window, &mut App) -> AnyElement + 'static,
) -> RowsInView {
    let (line, from) = (c.border, part.start);
    rows_in_view(part.len(), row_h + px(1.), move |i, window, cx| {
        let i = from + i;
        let mut row = draw(i, window, cx);
        kit::round_row(&mut row, first && i == 0, i + 1 == n);
        div()
            .flex()
            .flex_col()
            .size_full()
            .when(i > 0, |d| d.child(div().flex_none().ml(inset).h(px(1.)).bg(line)))
            .child(div().flex().flex_col().flex_1().child(row))
            .into_any_element()
    })
}

// The first of `n` that does not pass `before`, which the ones from the start do.
fn first_not(n: usize, before: impl Fn(usize) -> bool) -> usize {
    let (mut low, mut high) = (0, n);
    while low < high {
        let mid = low.midpoint(high);
        if before(mid) {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    low
}

// The rows of `n` that show between `from` and `to`, both measured from the first row's top.
fn shown(top: &dyn Fn(usize) -> Pixels, n: usize, from: Pixels, to: Pixels) -> Range<usize> {
    let end = first_not(n, |i| top(i) < to);
    first_not(end, |i| top(i + 1) <= from)..end
}

impl Element for RowsInView {
    type RequestLayoutState = ();
    type PrepaintState = Vec<AnyElement>;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        let mut style = Style {
            flex_shrink: 0.,
            ..Default::default()
        };
        style.size.width = relative(1.).into();
        style.size.height = (self.top)(self.n).into();
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<AnyElement> {
        let mask = window.content_mask().bounds;
        let range = shown(
            &self.top,
            self.n,
            mask.top() - bounds.top(),
            mask.bottom() - bounds.top(),
        );
        // One more at each end, for the arrow keys to move to (`theme/keys.rs`).
        let range = range.start.saturating_sub(1)..(range.end + 1).min(self.n);
        let keep = self.keep.filter(|i| *i < self.n && !range.contains(i));
        range
            .chain(keep)
            .map(|i| {
                let row = (self.draw)(i, window, cx);
                let top = (self.top)(i);
                let (w, h) = (bounds.size.width, (self.top)(i + 1) - top);
                let mut row = div().flex().flex_col().w(w).h(h).child(row).into_any_element();
                let at = point(bounds.left(), bounds.top() + top);
                row.prepaint_as_root(at, size(w.into(), h.into()), window, cx);
                row
            })
            .collect()
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        rows: &mut Vec<AnyElement>,
        window: &mut Window,
        cx: &mut App,
    ) {
        for row in rows {
            row.paint(window, cx);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{IntoElement, blocks_in_view, div, px, shown};

    #[test]
    fn only_the_rows_in_view_are_built() {
        let at = |top: f32, n, from: f32, to: f32| shown(&|i| px(10.) * i as f32, n, px(from - top), px(to - top));
        assert_eq!(at(0., 100, 0., 50.), 0..5);
        assert_eq!(at(-25., 100, 0., 50.), 2..8);
        assert_eq!(at(30., 100, 0., 50.), 0..2);
        assert_eq!(at(60., 100, 0., 50.), 0..0);
        assert_eq!(at(-2000., 100, 0., 50.), 100..100);
        assert_eq!(at(-980., 100, 0., 50.), 98..100);
        assert_eq!(at(0., 0, 0., 50.), 0..0);
        let blocks = blocks_in_view([px(30.), px(100.), px(20.)], px(10.), |_, _, _| {
            div().into_any_element()
        });
        let at = |from: f32, to: f32| shown(&blocks.top, blocks.n, px(from), px(to));
        assert_eq!((blocks.top)(3), px(170.));
        assert_eq!(at(0., 40.), 0..1);
        assert_eq!(at(40., 160.), 1..3);
        assert_eq!(at(140., 160.), 1..3);
    }
}
