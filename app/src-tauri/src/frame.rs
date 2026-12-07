// The desktop window's last frame and zoom (DESK-09), kept in `window.json` in the app data dir. Every value is in
// logical points: macOS lays all displays out in one point space, so a frame and a display compare directly.

use serde_json::{json, Value};

pub const FILE: &str = "window.json";
pub const DEFAULT: Rect = Rect {
    x: 0.0,
    y: 0.0,
    w: 1440.0,
    h: 900.0,
};
pub const MIN_W: f64 = 800.0;
pub const MIN_H: f64 = 500.0;
pub const MIN_ZOOM: f64 = 0.2;
pub const MAX_ZOOM: f64 = 10.0;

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
        if w > 0.0 && h > 0.0 {
            w * h
        } else {
            0.0
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Saved {
    pub frame: Option<Rect>,
    pub zoom: f64,
}

impl Default for Saved {
    fn default() -> Self {
        Saved { frame: None, zoom: 1.0 }
    }
}

/// A zoom level the webview accepts: 1 for anything unreadable, else held to 20% to 1000%.
pub fn zoom(z: f64) -> f64 {
    if z.is_finite() {
        z.clamp(MIN_ZOOM, MAX_ZOOM)
    } else {
        1.0
    }
}

/// The zoom after a hotkey: "in" and "out" move 20%, anything else resets to 100%. Rounded so steps do not drift.
pub fn step(z: f64, step: &str) -> f64 {
    let next = match step {
        "in" => z + 0.2,
        "out" => z - 0.2,
        _ => 1.0,
    };
    zoom((next * 10.0).round() / 10.0)
}

/// Where the window opens, given the displays' work areas (the primary first). The saved frame goes to the display it
/// overlaps most, or the primary when its display is gone; without one the default size is centred on the primary.
/// The frame then shrinks to fit that display and moves inside it. None only when no display is known.
pub fn place(saved: Option<Rect>, displays: &[Rect]) -> Option<Rect> {
    let primary = *displays.first()?;
    let (frame, display) =
        match saved.filter(|f| f.w.is_finite() && f.h.is_finite() && f.x.is_finite() && f.y.is_finite()) {
            Some(f) => {
                let best = displays
                    .iter()
                    .map(|d| (f.overlap(d), *d))
                    .fold((0.0, None), |acc, (a, d)| if a > acc.0 { (a, Some(d)) } else { acc });
                match best.1 {
                    Some(d) => (f, d),
                    None => (
                        Rect {
                            x: f64::NAN,
                            y: f64::NAN,
                            ..f
                        },
                        primary,
                    ),
                }
            }
            None => (
                Rect {
                    x: f64::NAN,
                    y: f64::NAN,
                    ..DEFAULT
                },
                primary,
            ),
        };
    let w = frame.w.max(MIN_W).min(display.w);
    let h = frame.h.max(MIN_H).min(display.h);
    let (x, y) = if frame.x.is_nan() {
        (display.x + (display.w - w) / 2.0, display.y + (display.h - h) / 2.0)
    } else {
        (
            frame.x.clamp(display.x, display.x + display.w - w),
            frame.y.clamp(display.y, display.y + display.h - h),
        )
    };
    Some(Rect { x, y, w, h })
}

pub fn parse(text: &str) -> Saved {
    let Ok(v) = serde_json::from_str::<Value>(text) else {
        return Saved::default();
    };
    let num = |k: &str| v.get(k).and_then(Value::as_f64);
    let frame = match (num("x"), num("y"), num("width"), num("height")) {
        (Some(x), Some(y), Some(w), Some(h)) if w > 0.0 && h > 0.0 => Some(Rect { x, y, w, h }),
        _ => None,
    };
    Saved {
        frame,
        zoom: zoom(num("zoom").unwrap_or(1.0)),
    }
}

pub fn render(s: &Saved) -> String {
    let mut v = json!({ "zoom": s.zoom });
    if let Some(f) = s.frame {
        v["x"] = json!(f.x);
        v["y"] = json!(f.y);
        v["width"] = json!(f.w);
        v["height"] = json!(f.h);
    }
    v.to_string()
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
        assert_eq!(
            place(Some(r(2000.0, 100.0, 1200.0, 800.0)), &[MAIN, SIDE]),
            Some(r(2000.0, 100.0, 1200.0, 800.0))
        );
        assert_eq!(
            place(Some(r(40.0, 60.0, 1000.0, 700.0)), &[MAIN, SIDE]),
            Some(r(40.0, 60.0, 1000.0, 700.0))
        );
    }

    #[test]
    fn a_frame_on_a_removed_display_moves_to_the_primary() {
        let on_side = r(2000.0, 100.0, 1200.0, 800.0);
        assert_eq!(place(Some(on_side), &[MAIN]), Some(r(156.0, 85.0, 1200.0, 800.0)));
    }

    #[test]
    fn a_frame_larger_than_the_screen_shrinks_to_it() {
        assert_eq!(place(Some(r(-50.0, 0.0, 2400.0, 1400.0)), &[MAIN]), Some(MAIN));
        let small = r(0.0, 0.0, 1280.0, 775.0);
        assert_eq!(place(None, &[small]), Some(r(0.0, 0.0, 1280.0, 775.0)));
    }

    #[test]
    fn a_frame_hanging_off_its_display_is_pulled_back_in() {
        assert_eq!(
            place(Some(r(1400.0, 500.0, 1000.0, 700.0)), &[MAIN, SIDE]),
            Some(r(1512.0, 500.0, 1000.0, 700.0))
        );
        assert_eq!(
            place(Some(r(1000.0, 600.0, 1000.0, 700.0)), &[MAIN]),
            Some(r(512.0, 245.0, 1000.0, 700.0))
        );
    }

    #[test]
    fn without_a_saved_frame_the_default_is_centred_on_the_primary() {
        assert_eq!(place(None, &[SIDE, MAIN]), Some(r(2072.0, 257.5, 1440.0, 900.0)));
        assert_eq!(place(None, &[]), None);
    }

    #[test]
    fn a_tiny_frame_grows_to_the_minimum_size() {
        assert_eq!(
            place(Some(r(10.0, 30.0, 100.0, 50.0)), &[MAIN]),
            Some(r(10.0, 30.0, MIN_W, MIN_H))
        );
    }

    #[test]
    fn the_file_round_trips_and_bad_input_falls_back() {
        let s = Saved {
            frame: Some(r(1.5, -20.0, 1000.0, 700.0)),
            zoom: 1.2,
        };
        assert_eq!(parse(&render(&s)), s);
        assert_eq!(parse("not json"), Saved::default());
        assert_eq!(
            parse(r#"{"x":1,"y":2,"width":0,"height":5,"zoom":40}"#),
            Saved {
                frame: None,
                zoom: MAX_ZOOM
            }
        );
        assert_eq!(zoom(f64::NAN), 1.0);
    }

    #[test]
    fn zoom_steps_by_a_fifth_within_bounds() {
        assert_eq!(step(1.0, "in"), 1.2);
        assert_eq!(step(step(step(1.0, "in"), "in"), "out"), 1.2);
        assert_eq!(step(0.2, "out"), MIN_ZOOM);
        assert_eq!(step(10.0, "in"), MAX_ZOOM);
        assert_eq!(step(3.4, "reset"), 1.0);
    }
}
