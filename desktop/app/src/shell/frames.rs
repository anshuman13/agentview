// Frame times for the test bridge's `frames`: an element around the window's content that times its layout, prepaint
// and paint (the views it holds render inside that), keeping the last 600 frames.
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;
use std::time::Instant;

use gpui_kit::*;
use serde_json::{Value, json};

const KEEP: usize = 600;

#[derive(Clone, Default)]
pub struct Frames(Rc<RefCell<VecDeque<f32>>>);

impl Frames {
    fn push(&self, ms: f32) {
        let mut q = self.0.borrow_mut();
        if q.len() == KEEP {
            q.pop_front();
        }
        q.push_back(ms);
    }

    // Count, median, 95th percentile and slowest frame in ms since the last call, which starts a new sample.
    pub fn take(&self) -> Value {
        let mut ms: Vec<f32> = self.0.borrow_mut().drain(..).collect();
        ms.sort_by(f32::total_cmp);
        let at = |p: f32| {
            ms.get(((ms.len() as f32 * p).ceil() as usize).saturating_sub(1))
                .copied()
        };
        json!({ "frames": ms.len(), "p50": at(0.5), "p95": at(0.95), "max": ms.last() })
    }

    pub fn wrap(&self, child: impl IntoElement) -> Timed {
        Timed {
            child: child.into_any_element(),
            frames: self.clone(),
        }
    }
}

pub struct Timed {
    child: AnyElement,
    frames: Frames,
}

impl Element for Timed {
    type RequestLayoutState = Instant;
    type PrepaintState = ();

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
    ) -> (LayoutId, Instant) {
        let start = Instant::now();
        (self.child.request_layout(window, cx), start)
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut Instant,
        window: &mut Window,
        cx: &mut App,
    ) {
        self.child.prepaint(window, cx);
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        start: &mut Instant,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.child.paint(window, cx);
        self.frames.push(start.elapsed().as_secs_f32() * 1000.);
    }
}

#[cfg(test)]
mod tests {
    use super::Frames;

    #[test]
    fn take_reports_percentiles_and_starts_over() {
        let f = Frames::default();
        for i in 1..=20 {
            f.push(i as f32);
        }
        let v = f.take();
        assert_eq!(v["frames"], 20);
        assert_eq!(v["p50"], 10.0);
        assert_eq!(v["p95"], 19.0);
        assert_eq!(v["max"], 20.0);
        assert_eq!(f.take()["frames"], 0);
    }
}
