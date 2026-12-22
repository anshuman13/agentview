// A view drawn from GPUI's cache, which has to know the height before it draws: after each notify the view is laid out
// by its content once, and that height is kept for the next frames.
use std::cell::Cell;
use std::rc::Rc;

use gpui_kit::component::ElementExt;
use gpui_kit::prelude::*;
use gpui_kit::*;

pub struct Fitted<V> {
    pub view: Entity<V>,
    // The room it was last laid out in, and its height there.
    at: Rc<Cell<Option<(Pixels, Pixels)>>>,
    _sub: Subscription,
}

impl<V: Render> Fitted<V> {
    pub fn new(view: Entity<V>, cx: &mut App) -> Self {
        let at = Rc::new(Cell::new(None));
        let stale = at.clone();
        Self {
            _sub: cx.observe(&view, move |_, _| stale.set(None)),
            view,
            at,
        }
    }

    // Lays the view out again though it did not notify: something outside it changed its height.
    pub fn refit(&self) {
        self.at.set(None);
    }

    pub fn element(&self, room: Pixels) -> AnyElement {
        if let Some((width, height)) = self.at.get()
            && width == room
        {
            let style = StyleRefinement::default().w_full().h(height).flex_none();
            return self.view.clone().cached(style).into_any_element();
        }
        let at = self.at.clone();
        div()
            .relative()
            .flex_none()
            .w_full()
            .child(self.view.clone())
            .on_prepaint(move |b, _, _| at.set(Some((room, b.size.height))))
            .into_any_element()
    }
}
