// The two-finger swipe that goes back (fingers to the right) or forward. The shell feeds it every scroll event before the
// page sees it; what can scroll sideways under the pointer says so and keeps the gesture.
use std::time::Instant;

use gpui_kit::base::last_horizontal_scroll_claim;
use gpui_kit::component::input::EditorState;
use gpui_kit::*;

// The first pixels tell a swipe from a scroll, and this many in all make it act.
const TELL: Pixels = px(12.);
const ACT: Pixels = px(80.);

#[derive(Default)]
pub struct Swipe {
    // Fingers are on the trackpad: what comes after they lift is momentum.
    live: bool,
    since: Option<Instant>,
    sum: Point<Pixels>,
    // Whether the gesture goes sideways, once `TELL` pixels have told.
    side: Option<bool>,
    // It had not been told before the event under way, so scrollers may still speak up.
    fresh: bool,
    // Something under the pointer can scroll that way: back, forward.
    room: [bool; 2],
    // The sideways position of the text under the pointer when the gesture began.
    text: Option<(EntityId, Pixels)>,
    // This gesture went back or forward, so its momentum is not the new page's.
    went: bool,
}

impl Global for Swipe {}

impl Swipe {
    pub fn feed(&mut self, delta: ScrollDelta, phase: TouchPhase) {
        let ScrollDelta::Pixels(by) = delta else {
            return;
        };
        match phase {
            TouchPhase::Started => {
                *self = Self {
                    live: true,
                    since: Some(Instant::now()),
                    ..Self::default()
                }
            }
            TouchPhase::Cancelled => *self = Self::default(),
            TouchPhase::Moved | TouchPhase::Ended => {}
        }
        if !self.live {
            return;
        }
        self.hear_claim();
        self.live = phase != TouchPhase::Ended;
        self.sum = self.sum + by;
        self.fresh = self.side.is_none();
        let (x, y) = (self.sum.x.abs(), self.sum.y.abs());
        if self.fresh && x.max(y) >= TELL {
            self.side = Some(x > y * 2.);
        }
    }

    // The way it goes if the fingers lift now: true for back.
    pub fn way(&self) -> Option<bool> {
        let back = self.sum.x > px(0.);
        let free = !self.room[usize::from(!back)];
        (self.side == Some(true) && self.sum.x.abs() >= ACT && free).then_some(back)
    }

    // The way while the fingers are down, for the arrow.
    pub fn edge(&self) -> Option<bool> {
        self.way().filter(|_| self.live)
    }

    // A code block or table in a rendered text moved sideways.
    fn hear_claim(&mut self) {
        if let (Some(since), Some(claim)) = (self.since, last_horizontal_scroll_claim())
            && claim.at() >= since
        {
            self.take();
        }
    }

    // The way to go once the fingers have lifted.
    pub fn finish(&mut self) -> Option<bool> {
        self.hear_claim();
        let way = self.way().filter(|_| !self.live && !self.went);
        self.went |= way.is_some();
        way
    }

    // Momentum of a gesture that already went somewhere.
    pub fn is_spent(&self, delta: ScrollDelta) -> bool {
        matches!(delta, ScrollDelta::Pixels(by) if self.went && by.x.abs() > by.y.abs())
    }

    // What lies under the pointer can scroll sideways this far: only at its end does a swipe leave the page.
    pub fn over(&mut self, scroll: &ScrollHandle) {
        let (x, max) = (scroll.offset().x, scroll.max_offset().x);
        self.has_room(x < px(-0.5), x > px(0.5) - max);
    }

    fn has_room(&mut self, back: bool, forward: bool) {
        if self.fresh {
            self.room = [self.room[0] || back, self.room[1] || forward];
        }
    }

    // The gesture moves something sideways, so it is not a swipe.
    fn take(&mut self) {
        self.room = [true, true];
    }

    // As `over` for text that does not tell its width: it keeps the gesture once it moved sideways.
    fn over_text(&mut self, id: EntityId, x: Pixels) {
        match self.text {
            Some((seen, from)) if seen == id && from != x => self.take(),
            Some(_) => {}
            None => self.text = Some((id, x)),
        }
    }
}

// Watches a code editor, which scrolls a long line sideways by itself.
pub fn watch_editor(view: &Entity<EditorState>) -> impl IntoElement + use<> {
    let view = view.clone();
    canvas(
        |_, _, _| (),
        move |bounds, (), window, _| {
            window.on_mouse_event(move |ev: &ScrollEvent, phase, _, cx| {
                if phase == DispatchPhase::Capture && bounds.contains(&ev.position) {
                    let x = view.read(cx).scroll_offset().x;
                    cx.default_global::<Swipe>().over_text(view.entity_id(), x);
                }
            });
        },
    )
    .absolute()
    .inset_0()
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    fn by(x: f32, y: f32) -> ScrollDelta {
        ScrollDelta::Pixels(point(px(x), px(y)))
    }

    fn drawn(moves: &[(f32, f32)]) -> Swipe {
        let mut s = Swipe::default();
        s.feed(by(0., 0.), TouchPhase::Started);
        for (x, y) in moves {
            s.feed(by(*x, *y), TouchPhase::Moved);
        }
        s
    }

    fn done(mut s: Swipe) -> Option<bool> {
        s.feed(by(0., 0.), TouchPhase::Ended);
        s.finish()
    }

    #[test]
    fn a_sideways_swipe_goes_once_the_fingers_lift() {
        let mut s = drawn(&[(20., 2.), (70., 30.)]);
        assert_eq!((s.way(), s.finish()), (Some(true), None));
        s.feed(by(0., 0.), TouchPhase::Ended);
        assert_eq!((s.finish(), s.finish()), (Some(true), None));
        assert_eq!(done(drawn(&[(-20., 2.), (-70., 0.)])), Some(false));
    }

    #[test]
    fn an_upright_or_slanted_start_stays_a_scroll() {
        assert_eq!(done(drawn(&[(2., 20.), (200., 0.)])), None);
        assert_eq!(done(drawn(&[(20., 11.), (200., 0.)])), None);
    }

    #[test]
    fn short_or_taken_back_is_nothing() {
        assert_eq!(done(drawn(&[(79., 0.)])), None);
        assert_eq!(done(drawn(&[(90., 0.), (-30., 0.)])), None);
    }

    #[test]
    fn momentum_does_not_count() {
        let mut s = drawn(&[(50., 0.)]);
        s.feed(by(0., 0.), TouchPhase::Ended);
        s.feed(by(60., 0.), TouchPhase::Moved);
        assert_eq!((s.way(), s.finish()), (None, None));
        let mut s = drawn(&[(90., 0.)]);
        s.feed(by(0., 0.), TouchPhase::Ended);
        s.finish();
        assert!(s.is_spent(by(60., 0.)) && !s.is_spent(by(0., 60.)));
    }

    #[test]
    fn a_wheels_lines_do_not_count() {
        let mut s = drawn(&[]);
        s.feed(ScrollDelta::Lines(point(100., 0.)), TouchPhase::Moved);
        assert_eq!(done(s), None);
    }

    #[test]
    fn what_scrolls_that_way_keeps_the_gesture() {
        let over = |back, forward, x: f32| {
            let mut s = drawn(&[]);
            s.has_room(back, forward);
            s.feed(by(x, 0.), TouchPhase::Moved);
            // Told by now: reaching the end on the way does not free it, nor does room found later take it.
            s.feed(by(x, 0.), TouchPhase::Moved);
            s.has_room(true, true);
            done(s)
        };
        assert_eq!(over(true, false, 60.), None);
        assert_eq!(over(true, false, -60.), Some(false));
        assert_eq!(over(false, true, 60.), Some(true));
        let mut s = drawn(&[(90., 0.)]);
        s.take();
        assert_eq!(done(s), None);
    }
}
