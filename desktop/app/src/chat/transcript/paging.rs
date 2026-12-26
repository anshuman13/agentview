// Page Up and Page Down scroll the transcript by a screen, and End goes to the latest message, wherever the keys
// are on the chat page.
use gpui_kit::component::input::{MovePageDown, MovePageUp};
use gpui_kit::prelude::*;
use gpui_kit::{App, Context, Div, KeyBinding, ListOffset, Pixels, Window, actions, px};

use crate::chat::Transcript;

actions!(transcript, [PageUp, PageDown, ToLatest]);

// A field and a list with keys of its own come first.
const CONTEXT: &str = "!Terminal";
// What stays on screen of the page before, as high as the fade at the list's foot.
pub(super) const KEPT: Pixels = px(48.);
// A row that was never on screen has no height yet, so the way up over such rows takes a frame for each.
pub(super) const FRAMES: usize = 40;

pub fn init(cx: &mut App) {
    crate::chat::composer::ask::init(cx);
    super::used::init(cx);
    super::marked::init(cx);
    crate::chat::find::init(cx);
    cx.bind_keys([
        KeyBinding::new("pageup", PageUp, Some(CONTEXT)),
        KeyBinding::new("pagedown", PageDown, Some(CONTEXT)),
        KeyBinding::new("end", ToLatest, Some(CONTEXT)),
    ]);
}

// The place `by` from `from`. The first row above without a height becomes the top one, and what comes second is how far
// it is from that row's end.
pub(super) fn moved(
    from: ListOffset,
    by: Pixels,
    count: usize,
    height: impl Fn(usize) -> Option<Pixels>,
) -> (ListOffset, Option<Pixels>) {
    let (mut ix, mut into) = (from.item_ix, from.offset_in_item + by);
    let at = |item_ix, offset_in_item| ListOffset {
        item_ix,
        offset_in_item,
    };
    while into < px(0.) {
        let Some(above) = ix.checked_sub(1) else {
            return (at(0, px(0.)), None);
        };
        let Some(h) = height(above) else {
            return (at(above, px(0.)), Some(into));
        };
        (ix, into) = (above, into + h);
    }
    while let Some(h) = height(ix).filter(|h| into >= *h && ix + 1 < count) {
        (ix, into) = (ix + 1, into - h);
    }
    (at(ix, into), None)
}

// How far the end of row `ix` is under the top of the screen.
pub(super) fn end_of(top: ListOffset, ix: usize, height: impl Fn(usize) -> Option<Pixels>) -> Option<Pixels> {
    (top.item_ix..=ix).try_fold(-top.offset_in_item, |sum, ix| Some(sum + height(ix)?))
}

impl Transcript {
    pub(super) fn height(&self, ix: usize) -> Option<Pixels> {
        self.views.get(&self.rows.get(ix)?.key)?.height()
    }

    pub(crate) fn last_on_screen(&self, cx: &App) -> usize {
        let top = self.scroller.read(cx).logical_scroll_top();
        let reaches = |ix: &usize| end_of(top, *ix, |ix| self.height(ix)).is_none_or(|end| end >= self.tall.get());
        (top.item_ix..self.rows.len())
            .find(reaches)
            .unwrap_or(self.rows.len().saturating_sub(1))
    }

    // Nothing of the row is cut off or faded out.
    pub(crate) fn in_full(&self, ix: usize, cx: &App) -> bool {
        let scroller = self.scroller.read(cx);
        let top = scroller.logical_scroll_top();
        let faded = if scroller.is_scrolled_up() { KEPT } else { px(0.) };
        let begins = ix > top.item_ix || (ix == top.item_ix && top.offset_in_item <= px(0.));
        begins && end_of(top, ix, |ix| self.height(ix)).is_some_and(|end| end <= self.tall.get() - faded)
    }

    // The field that has the keys would take them for its caret.
    pub(crate) fn paged(&self, chat: Div, cx: &mut Context<Self>) -> Div {
        chat.capture_action(cx.listener(|t, _: &MovePageUp, window, cx| {
            cx.stop_propagation();
            t.page(true, window, cx);
        }))
        .capture_action(cx.listener(|t, _: &MovePageDown, window, cx| {
            cx.stop_propagation();
            t.page(false, window, cx);
        }))
    }

    pub fn page(&mut self, up: bool, window: &mut Window, cx: &mut Context<Self>) {
        let page = (self.tall.get() - KEPT).max(KEPT);
        self.move_by(if up { -page } else { page }, FRAMES, window, cx);
    }

    pub(super) fn move_by(&mut self, by: Pixels, frames: usize, window: &mut Window, cx: &mut Context<Self>) {
        let scroller = self.scroller.read(cx);
        let from = scroller.logical_scroll_top();
        if from.item_ix >= self.rows.len() || (by > px(0.) && !scroller.is_scrolled_up()) {
            return;
        }
        let height = |ix: usize| self.height(ix);
        let (to, left) = moved(from, by, self.rows.len(), height);
        // The list stops at its end by itself and follows it again from there.
        let below = end_of(to, self.rows.len() - 1, height);
        let part = self.store.read(cx).chats.part.is_some();
        if !part && by > px(0.) && below.is_some_and(|below| below <= self.tall.get()) {
            return self.to_latest(cx);
        }
        self.seek = None;
        self.scroller.update(cx, |s, cx| s.scroll_to_offset(to, cx));
        self.resized = true;
        cx.notify();
        if let Some(left) = left {
            self.go_on(to.item_ix, left, frames, window, cx);
        }
    }

    // Once the top row `ix` has a height, which a reply gets when its text is parsed.
    fn go_on(&mut self, ix: usize, left: Pixels, frames: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Some(frames) = frames.checked_sub(1) else { return };
        cx.on_next_frame(window, move |t, window, cx| {
            if t.scroller.read(cx).logical_scroll_top().item_ix != ix {
                return;
            }
            match t.rows.get(ix).and_then(|r| t.views.get(&r.key)?.height()) {
                Some(h) => t.move_by(h + left, frames, window, cx),
                None => t.go_on(ix, left, frames, window, cx),
            }
        });
        cx.notify();
    }

    pub fn to_latest(&mut self, cx: &mut Context<Self>) {
        (self.seek, self.held) = (None, None);
        self.store.update(cx, |s, cx| s.leave_part(cx));
        self.scroller.update(cx, |s, cx| s.scroll_to_end(cx));
        self.resized = true;
        cx.notify();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_passes_rows_and_stops_at_one_without_a_height() {
        let go = |ix, into, by| {
            let from = ListOffset {
                item_ix: ix,
                offset_in_item: px(into),
            };
            // Rows of 100, the first two not measured.
            let (to, left) = moved(from, px(by), 6, |ix| (ix >= 2).then_some(px(100.)));
            (to.item_ix, f32::from(to.offset_in_item), left.map(f32::from))
        };
        assert_eq!(go(4, 30., -150.), (2, 80., None));
        assert_eq!(go(4, 30., -300.), (1, 0., Some(-70.)));
        assert_eq!(go(3, 10., 40.), (3, 50., None));
        assert_eq!(go(3, 10., 190.), (5, 0., None));
        assert_eq!(go(0, 0., -50.), (0, 0., None));
    }
}
