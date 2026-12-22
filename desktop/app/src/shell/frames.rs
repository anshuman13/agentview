// Frame counts for the test bridge's `frames`: an element around the whole window's content that times its layout,
// prepaint and paint (the views it holds render inside that), counts every draw and notes what asked for it.
use std::cell::RefCell;
use std::collections::{BTreeMap, VecDeque};
use std::rc::Rc;
use std::time::Instant;

use gpui_kit::*;
use serde_json::{Value, json};

// Frame times kept for the percentiles; the count has no limit.
const KEEP: usize = 600;

// What asked for a redraw. A frame counts once, for the first of these that asked since the frame before.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cause {
    Store,
    Clock,
    Page,
}

struct Sample {
    since: Instant,
    ms: VecDeque<f32>,
    frames: u64,
    // Frames per `Cause`, then the ones nothing here asked for (hover, focus, cursor blink, sidebar, status bar).
    by: [u64; 4],
    asked: [bool; 3],
    input: Option<Instant>,
    // How often each named view rendered.
    drew: BTreeMap<&'static str, u64>,
}

#[derive(Clone)]
pub struct Frames(Rc<RefCell<Sample>>);

impl Global for Frames {}

impl Default for Frames {
    fn default() -> Self {
        Self(Rc::new(RefCell::new(Sample {
            since: Instant::now(),
            ms: VecDeque::new(),
            frames: 0,
            by: [0; 4],
            asked: [false; 3],
            input: None,
            drew: BTreeMap::new(),
        })))
    }
}

// Marks the next frame as a clock tick's, for the timers that repaint a running clock.
pub fn clock(cx: &App) {
    if let Some(frames) = cx.try_global::<Frames>() {
        frames.ask(Cause::Clock);
    }
}

// Counts a render of the view `name`, so a check can tell what a frame drew again.
pub fn drew(name: &'static str, cx: &App) {
    if let Some(frames) = cx.try_global::<Frames>() {
        *frames.0.borrow_mut().drew.entry(name).or_default() += 1;
    }
}

impl Frames {
    pub fn ask(&self, cause: Cause) {
        self.0.borrow_mut().asked[cause as usize] = true;
    }

    pub fn input(&self) {
        self.0.borrow_mut().input = Some(Instant::now());
    }

    fn push(&self, ms: f32) {
        let mut s = self.0.borrow_mut();
        if s.ms.len() == KEEP {
            s.ms.pop_front();
        }
        s.ms.push_back(ms);
        s.frames += 1;
        let by = std::mem::take(&mut s.asked).iter().position(|a| *a).unwrap_or(3);
        s.by[by] += 1;
    }

    // Everything since the last call, which starts a new sample: the count of draws, the seconds it covers, the seconds
    // since the last key, click, scroll or pointer move, the frames per cause, the renders per view, and the frame times in ms.
    pub fn take(&self) -> Value {
        let mut s = self.0.borrow_mut();
        let now = Instant::now();
        let mut ms: Vec<f32> = s.ms.drain(..).collect();
        ms.sort_by(f32::total_cmp);
        let at = |p: f32| {
            ms.get(((ms.len() as f32 * p).ceil() as usize).saturating_sub(1))
                .copied()
        };
        let seconds = (now - std::mem::replace(&mut s.since, now)).as_secs_f64();
        let [store, clock, page, other] = std::mem::take(&mut s.by);
        json!({
            "frames": std::mem::take(&mut s.frames),
            "seconds": seconds,
            "sinceInput": s.input.map(|i| (now - i).as_secs_f64()),
            "by": { "store": store, "clock": clock, "page": page, "other": other },
            "drew": std::mem::take(&mut s.drew),
            "p50": at(0.5), "p95": at(0.95), "max": ms.last(),
        })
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
        let frames = self.frames.clone();
        window.on_mouse_event(move |_: &MouseMoveEvent, phase, _, _| seen(&frames, phase));
        let frames = self.frames.clone();
        window.on_mouse_event(move |_: &MouseDownEvent, phase, _, _| seen(&frames, phase));
        let frames = self.frames.clone();
        window.on_mouse_event(move |_: &ScrollEvent, phase, _, _| seen(&frames, phase));
        self.child.paint(window, cx);
        self.frames.push(start.elapsed().as_secs_f32() * 1000.);
    }
}

fn seen(frames: &Frames, phase: DispatchPhase) {
    if phase == DispatchPhase::Capture {
        frames.input();
    }
}

#[cfg(test)]
mod tests {
    use super::{Cause, Frames};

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

    #[test]
    fn counts_past_the_kept_times() {
        let f = Frames::default();
        for _ in 0..1500 {
            f.push(1.);
        }
        assert_eq!(f.take()["frames"], 1500);
    }

    #[test]
    fn a_frame_counts_once_for_its_first_cause() {
        let f = Frames::default();
        f.ask(Cause::Page);
        f.ask(Cause::Store);
        f.push(1.);
        f.push(1.);
        f.ask(Cause::Page);
        f.ask(Cause::Clock);
        f.push(1.);
        let v = f.take();
        assert_eq!(
            v["by"],
            serde_json::json!({ "store": 1, "clock": 1, "page": 0, "other": 1 })
        );
        assert!(v["sinceInput"].is_null());
        f.input();
        assert!(f.take()["sinceInput"].is_number());
    }
}
