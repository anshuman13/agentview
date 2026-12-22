// A card of many rows of one height inside a page that scrolls: it takes the height of all its rows and builds only the
// ones in view. A page that is one long list of unlike rows uses `hub/long.rs`.
use std::ops::Range;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::kit;
use super::tokens::Colors;

type Draw = Box<dyn Fn(usize, &mut Window, &mut App) -> AnyElement>;

pub struct RowsInView {
    n: usize,
    pitch: Pixels,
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
        pitch,
        keep: None,
        draw: Box::new(draw),
    }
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
    let line = c.border;
    rows_in_view(n, row_h + px(1.), move |i, window, cx| {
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

// The rows of `n` from `top` down that show between `from` and `to`.
fn shown(top: Pixels, pitch: Pixels, n: usize, from: Pixels, to: Pixels) -> Range<usize> {
    let row = |y: Pixels| ((y - top) / pitch).max(0.);
    let end = (row(to).ceil() as usize).min(n);
    (row(from).floor() as usize).min(end)..end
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
        style.size.height = (self.pitch * self.n as f32).into();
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
        let range = shown(bounds.top(), self.pitch, self.n, mask.top(), mask.bottom());
        // One more at each end, for the arrow keys to move to (`theme/keys.rs`).
        let range = range.start.saturating_sub(1)..(range.end + 1).min(self.n);
        let keep = self.keep.filter(|i| *i < self.n && !range.contains(i));
        range
            .chain(keep)
            .map(|i| {
                let row = (self.draw)(i, window, cx);
                let (w, h) = (bounds.size.width, self.pitch);
                let mut row = div().flex().flex_col().w(w).h(h).child(row).into_any_element();
                let at = point(bounds.left(), bounds.top() + h * i as f32);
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
    use super::{px, shown};

    #[test]
    fn only_the_rows_in_view_are_built() {
        let at = |top: f32, n, from: f32, to: f32| shown(px(top), px(10.), n, px(from), px(to));
        assert_eq!(at(0., 100, 0., 50.), 0..5);
        assert_eq!(at(-25., 100, 0., 50.), 2..8);
        assert_eq!(at(30., 100, 0., 50.), 0..2);
        assert_eq!(at(60., 100, 0., 50.), 0..0);
        assert_eq!(at(-2000., 100, 0., 50.), 100..100);
        assert_eq!(at(-980., 100, 0., 50.), 98..100);
        assert_eq!(at(0., 0, 0., 50.), 0..0);
    }
}
