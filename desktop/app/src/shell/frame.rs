// The window's last frame, kept in `gpui-window.json` beside the Tauri app's `window.json`. Values are logical
// points in GPUI's display space, so a frame and a display compare directly. Same rules as
// `app/src-tauri/src/frame.rs`.

use serde_json::{Value, json};

pub const FILE: &str = "gpui-window.json";
pub const DEFAULT: Rect = Rect {
    x: 0.0,
    y: 0.0,
    w: 1440.0,
    h: 900.0,
};
pub const MIN_W: f64 = 800.0;
pub const MIN_H: f64 = 500.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    fn overlap(&self, o: &Rect) -> f64 {
        let w = (self.x + self.w).min(o.x + o.w) - self.x.max(o.x);
        let h = (self.y + self.h).min(o.y + o.h) - self.y.max(o.y);
        if w > 0.0 && h > 0.0 { w * h } else { 0.0 }
    }

    fn finite(&self) -> bool {
        [self.x, self.y, self.w, self.h].iter().all(|v| v.is_finite())
    }
}

// The saved frame moved onto the display it overlaps most (or the primary, the first display), clamped to fit.
// Without a saved frame the default size is centred on the primary.
pub fn place(saved: Option<Rect>, displays: &[Rect]) -> Option<Rect> {
    let primary = *displays.first()?;
    let saved = saved.filter(Rect::finite);
    let best = saved.and_then(|f| {
        displays
            .iter()
            .map(|d| (f.overlap(d), *d))
            .filter(|(a, _)| *a > 0.0)
            .max_by(|a, b| a.0.total_cmp(&b.0))
            .map(|(_, d)| d)
    });
    let frame = saved.unwrap_or(DEFAULT);
    let display = best.unwrap_or(primary);
    let w = frame.w.max(MIN_W).min(display.w);
    let h = frame.h.max(MIN_H).min(display.h);
    let (x, y) = if best.is_none() {
        (display.x + (display.w - w) / 2.0, display.y + (display.h - h) / 2.0)
    } else {
        (
            frame.x.clamp(display.x, display.x + display.w - w),
            frame.y.clamp(display.y, display.y + display.h - h),
        )
    };
    Some(Rect { x, y, w, h })
}

pub fn parse(text: &str) -> Option<Rect> {
    let v = serde_json::from_str::<Value>(text).ok()?;
    let num = |k: &str| v.get(k).and_then(Value::as_f64);
    match (num("x"), num("y"), num("width"), num("height")) {
        (Some(x), Some(y), Some(w), Some(h)) if w > 0.0 && h > 0.0 => Some(Rect { x, y, w, h }),
        _ => None,
    }
}

pub fn render(f: &Rect) -> String {
    json!({ "x": f.x, "y": f.y, "width": f.w, "height": f.h }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: Rect = Rect {
        x: 0.0,
        y: 25.0,
        w: 1512.0,
        h: 920.0,
    };
    const SIDE: Rect = Rect {
        x: 1512.0,
        y: 0.0,
        w: 2560.0,
        h: 1415.0,
    };

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn a_frame_that_fits_stays_where_it_was() {
        let f = r(2000.0, 100.0, 1200.0, 800.0);
        assert_eq!(place(Some(f), &[MAIN, SIDE]), Some(f));
    }

    #[test]
    fn a_frame_on_a_removed_display_moves_to_the_primary() {
        let on_side = r(2000.0, 100.0, 1200.0, 800.0);
        assert_eq!(place(Some(on_side), &[MAIN]), Some(r(156.0, 85.0, 1200.0, 800.0)));
    }

    #[test]
    fn a_frame_is_clamped_to_its_display() {
        assert_eq!(place(Some(r(-50.0, 0.0, 2400.0, 1400.0)), &[MAIN]), Some(MAIN));
        assert_eq!(
            place(Some(r(1400.0, 500.0, 1000.0, 700.0)), &[MAIN, SIDE]),
            Some(r(1512.0, 500.0, 1000.0, 700.0))
        );
        assert_eq!(
            place(Some(r(10.0, 30.0, 100.0, 50.0)), &[MAIN]),
            Some(r(10.0, 30.0, MIN_W, MIN_H))
        );
    }

    #[test]
    fn without_a_saved_frame_the_default_is_centred_on_the_primary() {
        assert_eq!(place(None, &[SIDE, MAIN]), Some(r(2072.0, 257.5, 1440.0, 900.0)));
        assert_eq!(place(None, &[]), None);
    }

    #[test]
    fn the_file_round_trips_and_bad_input_falls_back() {
        let f = r(1.5, -20.0, 1000.0, 700.0);
        assert_eq!(parse(&render(&f)), Some(f));
        assert_eq!(parse("not json"), None);
        assert_eq!(parse(r#"{"x":1,"y":2,"width":0,"height":5}"#), None);
    }
}
