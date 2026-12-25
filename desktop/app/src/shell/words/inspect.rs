// What is wrong with the layout on show: text that is cut, texts over each other, and text or controls past the
// window's edge. `problems` holds the rules, the phone's too (`shared/fixtures/layout-problems.json`); the rest puts
// together from the drawn frame what they look at.
use std::collections::BTreeMap;

use gpui_kit::*;

use super::{Mark, What, layer};
use crate::shell::move_mouse;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Side {
    Left,
    Top,
    Right,
    Bottom,
}

const SIDES: [Side; 4] = [Side::Left, Side::Top, Side::Right, Side::Bottom];

impl Side {
    fn name(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Top => "top",
            Self::Right => "right",
            Self::Bottom => "bottom",
        }
    }

    // How far `area` reaches past this side of `clip`.
    fn past(self, area: &Bounds<f32>, clip: &Bounds<f32>) -> f32 {
        match self {
            Self::Left => clip.left() - area.left(),
            Self::Top => clip.top() - area.top(),
            Self::Right => area.right() - clip.right(),
            Self::Bottom => area.bottom() - clip.bottom(),
        }
    }

    // The scroll that brings in what is past this side.
    fn toward(self) -> Point<f32> {
        match self {
            Self::Left => point(ACROSS, 0.),
            Self::Top => point(0., DOWN),
            Self::Right => point(-ACROSS, 0.),
            Self::Bottom => point(0., -DOWN),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Shown {
    text: String,
    // The whole of it, also what is cut.
    area: Bounds<f32>,
    clip: Bounds<f32>,
    // The sides to which its area scrolls on.
    scrolls: Vec<Side>,
    // An icon or a button.
    control: bool,
    shortened: bool,
}

// In points: less is rounding or the soft edge of a letter.
const SLACK: f32 = 1.;

impl Shown {
    // The sides where it is cut, and those where the window's edge does it, whether or not it can be scrolled in.
    fn cuts(&self, window: &Bounds<f32>) -> (Vec<Side>, Vec<Side>) {
        let (outside, cut): (Vec<Side>, Vec<Side>) = SIDES
            .into_iter()
            .filter(|s| s.past(&self.area, &self.clip) > SLACK)
            .partition(|s| s.past(&self.clip, window) >= -SLACK);
        (if self.control { Vec::new() } else { cut }, outside)
    }

    fn visible(&self) -> Bounds<f32> {
        self.area.intersect(&self.clip)
    }

    fn told(&self) -> String {
        let n = |v: f32| v.round() as i64;
        let (at, size) = (self.area.origin, self.area.size);
        let text = serde_json::Value::from(self.text.as_str());
        format!("{} {} {} {} {text}", n(at.x), n(at.y), n(size.width), n(size.height))
    }

    fn is_copy_of(&self, other: &Self) -> bool {
        let by = self.area.origin - other.area.origin;
        self.text == other.text && by.x.abs() < SLACK && by.y.abs() < SLACK
    }

    fn overlaps(&self, other: &Self) -> bool {
        let both = self.visible().intersect(&other.visible()).size;
        let low = self.area.size.height.min(other.area.size.height);
        both.width > 2. && both.height > low / 4.
    }
}

// A line for each: first what is cut, then overlaps, what is past the window's edge and what is shortened.
fn problems(window: &Bounds<f32>, shown: &[Shown]) -> Vec<String> {
    let mut seen: Vec<&Shown> = Vec::new();
    for s in shown {
        let size = s.visible().size;
        if size.width >= SLACK && size.height >= SLACK && !seen.iter().any(|o| s.is_copy_of(o)) {
            seen.push(s);
        }
    }
    let [mut cut, mut overlap, mut outside, mut shortened] = [const { Vec::new() }; 4];
    for (i, s) in seen.iter().enumerate() {
        let (at_box, at_window) = s.cuts(window);
        for (kind, sides, out) in [("cut", at_box, &mut cut), ("outside", at_window, &mut outside)] {
            let sides: Vec<&str> = sides
                .into_iter()
                .filter(|side| !s.scrolls.contains(side))
                .map(Side::name)
                .collect();
            if !sides.is_empty() {
                out.push(format!("{kind} {} {}", s.told(), sides.join(" ")));
            }
        }
        if s.control {
            continue;
        }
        let over = seen[i + 1..].iter().filter(|o| !o.control && s.overlaps(o));
        overlap.extend(over.map(|o| format!("overlap {} with {}", s.told(), o.told())));
        if s.shortened {
            shortened.push(format!("shortened {}", s.told()));
        }
    }
    [cut, overlap, outside, shortened].concat()
}

// Every line of text the app had laid out, by its font size and its characters without spaces: the whole text and its
// width. A cut text's hidden end is not in the drawn frame.
#[derive(Default)]
pub struct Laid(BTreeMap<(u32, String), (String, f32)>);

fn bare(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).collect()
}

impl Laid {
    pub fn add(&mut self, text: &str, em: f32, width: f32) {
        let key = bare(text);
        if !key.is_empty() {
            self.0.insert((em.to_bits(), key), (text.trim().to_owned(), width));
        }
    }

    // The shortest text that starts with `start`, itself when that was laid out.
    fn starting(&self, start: &str, em: f32) -> Option<(&str, &(String, f32))> {
        let ((bits, key), whole) = self.0.range((em.to_bits(), start.to_owned())..).next()?;
        (*bits == em.to_bits() && key.starts_with(start)).then_some((key, whole))
    }

    // A text with `part` anywhere in it, as a line of one that wraps. `last` is the likely one.
    fn holding<'a>(&'a self, part: &str, em: f32, last: &'a str) -> Option<&'a str> {
        if last.contains(part) {
            return Some(last);
        }
        self.0
            .range((em.to_bits(), String::new())..)
            .take_while(|((bits, _), _)| *bits == em.to_bits())
            .map(|((_, key), _)| key.as_str())
            .find(|key| key.contains(part))
    }
}

// A line of glyphs, or an icon or button.
struct Piece {
    shown: Shown,
    // One of its marks, to see whether it moves.
    mark: Mark,
}

struct Run<'a> {
    marks: Vec<&'a Mark>,
    text: String,
    bare: String,
    // The laid out text it was last found in.
    of: &'a str,
}

// How sure it is that a glyph belongs to a run, the surest first.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Fit {
    Starts,
    Within,
    Unknown,
}

// Glyphs that follow each other on one baseline, in one size and area. Texts drawn over each other stay apart, by
// where the next glyph is due and by what was laid out.
fn runs<'a>(marks: &'a [Mark], laid: &'a Laid) -> Vec<Run<'a>> {
    let mut glyphs: Vec<(&str, &Mark)> = marks
        .iter()
        .filter_map(|m| match &m.what {
            What::Text(s) if !s.trim().is_empty() => Some((s.as_str(), m)),
            _ => None,
        })
        .collect();
    glyphs.sort_by(|(_, a), (_, b)| a.x.total_cmp(&b.x));
    let mut out: Vec<Run> = Vec::new();
    for (text, m) in glyphs {
        let next = out
            .iter_mut()
            .filter_map(|run| {
                let last = run.marks.last()?;
                let gap = m.x - last.right;
                let near = (last.y - m.y).abs() < 0.6
                    && last.em.to_bits() == m.em.to_bits()
                    && last.clip == m.clip
                    && (-0.2 * m.em..0.8 * m.em).contains(&gap);
                if !near {
                    return None;
                }
                let longer = run.bare.clone() + &bare(text);
                let (fit, of) = if let Some((key, _)) = laid.starting(&longer, m.em) {
                    (Fit::Starts, key)
                } else if let Some(key) = laid.holding(&longer, m.em, run.of) {
                    (Fit::Within, key)
                } else {
                    (Fit::Unknown, "")
                };
                let ended = fit == Fit::Unknown && laid.starting(&run.bare, m.em).is_some();
                (!ended).then_some((fit, gap, of, run))
            })
            .min_by(|a, b| a.0.cmp(&b.0).then(a.1.abs().total_cmp(&b.1.abs())));
        if let Some((_, gap, of, run)) = next {
            if gap > 0.15 * m.em {
                run.text.push(' ');
            }
            run.text.push_str(text.trim());
            run.bare.push_str(&bare(text));
            run.marks.push(m);
            run.of = of;
        } else {
            out.push(Run {
                marks: vec![m],
                text: text.trim().to_owned(),
                bare: bare(text),
                of: "",
            });
        }
    }
    out
}

// The whole text and its width, when the end of `run` was cut away. A text that wraps goes on in a line below.
fn whole<'a>(run: &Run, all: &[Run], laid: &'a Laid) -> Option<&'a (String, f32)> {
    let (first, last) = (run.marks.first()?, run.marks.last()?);
    let (key, whole) = laid.starting(&run.bare, first.em)?;
    let rest = &key[run.bare.len()..];
    let at_edge = last.clip.right() - last.ink.right() < 0.5 * last.em;
    let wraps = || {
        all.iter().any(|r| {
            let below = r.marks[0].y - first.y;
            below > 0.6 && below < 3. * first.em && (rest.starts_with(&r.bare) || r.bare.starts_with(rest))
        })
    };
    (!rest.is_empty() && at_edge && !wraps()).then_some(whole)
}

fn pieces(marks: &[Mark], laid: &Laid) -> Vec<Piece> {
    let runs = runs(marks, laid);
    let texts = runs.iter().map(|run| {
        let mark = run.marks[run.marks.len() / 2];
        let ink = run.marks.iter().map(|m| m.ink).reduce(|a, b| a.union(&b));
        let mut area = ink.unwrap_or(mark.ink);
        let mut text = run.text.clone();
        if let Some((full, width)) = whole(run, &runs, laid) {
            text.clone_from(full);
            area.size.width = area.size.width.max(run.marks[0].x + width - area.left());
        }
        // An ellipsis the app put there stands at the end of the room.
        let shortened = text.contains('…') && mark.clip.right() - area.right() < 1.5 * mark.em;
        Piece {
            shown: Shown {
                text,
                area,
                clip: mark.clip,
                scrolls: Vec::new(),
                control: false,
                shortened,
            },
            mark: mark.clone(),
        }
    });
    let mut out: Vec<Piece> = texts.collect();
    let control = |mark: &Mark, text: String| Piece {
        shown: Shown {
            text,
            area: mark.ink,
            clip: mark.clip,
            scrolls: Vec::new(),
            control: true,
            shortened: false,
        },
        mark: mark.clone(),
    };
    for m in marks {
        if let What::Icon(name) = &m.what {
            out.push(control(m, format!("icon {name}")));
        }
    }
    let inner = out.len();
    for m in marks.iter().filter(|m| m.what == What::Button) {
        let inside: Vec<&Shown> = out[..inner]
            .iter()
            .map(|p| &p.shown)
            .filter(|s| m.ink.contains(&s.visible().center()))
            .collect();
        // What is in it says so itself.
        if inside
            .iter()
            .any(|i| SIDES.iter().any(|s| s.past(&i.area, &i.clip) > SLACK))
        {
            continue;
        }
        let names: Vec<&str> = inside.iter().map(|s| s.text.as_str()).collect();
        let name = if names.is_empty() {
            "a button without text".to_owned()
        } else {
            names.join(" ")
        };
        out.push(control(m, name));
    }
    out
}

// The test scroll, in points. Sideways it is less than the space between two equal letters. A chat at its end goes back
// there after a scroll of one point.
const ACROSS: f32 = 1.;
const DOWN: f32 = 2.;

fn scroll(at: Point<f32>, by: Point<f32>, window: &mut Window, cx: &mut App) -> Vec<Mark> {
    window.dispatch_event(
        PlatformInput::Scroll(ScrollEvent {
            position: at.map(px),
            delta: ScrollDelta::Pixels(by.map(px)),
            ..Default::default()
        }),
        cx,
    );
    window.refresh();
    window.draw(cx).clear(cx);
    layer::drawn(window)
}

// The same mark, `step` further at most.
fn again(mark: &Mark, marks: &[Mark], step: f32) -> Option<Mark> {
    let by = |m: &Mark| {
        let by = m.ink.origin - mark.ink.origin;
        by.x.abs().max(by.y.abs())
    };
    marks
        .iter()
        .filter(|m| m.what == mark.what && m.em.to_bits() == mark.em.to_bits() && by(m) < 1.6 * step)
        .min_by(|a, b| by(a).total_cmp(&by(b)))
        .cloned()
}

// Whether a scroll brings in what is cut on that side. The frame does not tell a scrolling area from a box that cuts,
// so this scrolls a little there and back. A box that moves along with its text still cuts it.
fn scrolls_on(mark: &Mark, side: Side, window: &mut Window, cx: &mut App) -> bool {
    let at = mark.ink.intersect(&mark.clip).center();
    move_mouse(at.x, at.y, window, cx);
    let Some(before) = again(mark, &layer::drawn(window), ACROSS) else {
        return false;
    };
    let by = side.toward();
    let Some(after) = again(&before, &scroll(at, by, window, cx), by.x.abs().max(by.y.abs())) else {
        scroll(at, point(-by.x, -by.y), window, cx);
        return false;
    };
    let back = before.ink.origin - after.ink.origin;
    if back != Point::default() {
        scroll(at, back, window, cx);
    }
    side.past(&before.ink, &before.clip) - side.past(&after.ink, &after.clip) > 0.4
}

// The problems of the window as it shows now, a line for each, and nothing when there are none.
pub fn inspect(window: &mut Window, cx: &mut App) -> String {
    window.draw(cx).clear(cx);
    let marks = layer::drawn(window);
    let mut pieces = layer::with_laid(|laid| pieces(&marks, laid));
    let room = window.viewport_size();
    let frame = Bounds::new(point(0., 0.), size(f32::from(room.width), f32::from(room.height)));
    let mouse = window.mouse_position();
    let mut known: Vec<(Bounds<f32>, Side, bool)> = Vec::new();
    for Piece { shown, mark } in &mut pieces {
        let (cut, outside) = shown.cuts(&frame);
        for side in cut.into_iter().chain(outside) {
            let old = known.iter().find(|(clip, s, _)| *clip == shown.clip && *s == side);
            let on = old.map(|k| k.2).unwrap_or_else(|| {
                let on = scrolls_on(mark, side, window, cx);
                known.push((shown.clip, side, on));
                on
            });
            if on {
                shown.scrolls.push(side);
            }
        }
    }
    if !known.is_empty() {
        move_mouse(mouse.x.into(), mouse.y.into(), window, cx);
    }
    let shown: Vec<Shown> = pieces.into_iter().map(|p| p.shown).collect();
    problems(&frame, &shown).join("\n")
}

#[cfg(test)]
mod tests {
    use gpui_kit::prelude::*;
    use gpui_kit::{
        Bounds, Context, FollowMode, ListAlignment, ListState, Point, ScrollDelta, ScrollEvent, Size, TestAppContext,
        VisualTestContext, Window, div, list, point, px, size,
    };
    use serde_json::Value;

    use super::super::tests::{mark, text};
    use super::{Laid, Mark, SIDES, Shown, Side, What, pieces, problems};

    fn numbers(v: &Value) -> Vec<f32> {
        serde_json::from_value(v.clone()).unwrap()
    }

    fn area(v: &Value) -> Bounds<f32> {
        let n = numbers(v);
        Bounds::new(point(n[0], n[1]), size(n[2], n[3]))
    }

    // The cases the phone runs too.
    #[test]
    fn the_shared_list_of_layout_problems() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../shared/fixtures/layout-problems.json"
        );
        let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let window = numbers(&all["window"]);
        let window = Bounds::new(point(0., 0.), size(window[0], window[1]));
        for case in all["cases"].as_array().unwrap() {
            let shown = |s: &Value| Shown {
                text: s["text"].as_str().unwrap().to_owned(),
                area: area(&s["box"]),
                clip: s.get("clip").map_or(window, area),
                scrolls: SIDES
                    .into_iter()
                    .filter(|side| {
                        let on = s["scrolls"].as_array();
                        on.is_some_and(|on| on.iter().any(|o| o == side.name()))
                    })
                    .collect(),
                control: s["control"] == true,
                shortened: s["shortened"] == true,
            };
            let shown: Vec<Shown> = case["shown"].as_array().unwrap().iter().map(shown).collect();
            assert_eq!(
                Value::from(problems(&window, &shown)),
                case["expected"],
                "{}",
                case["name"]
            );
        }
    }

    const WINDOW: Bounds<f32> = Bounds {
        origin: Point { x: 0., y: 0. },
        size: Size {
            width: 400.,
            height: 300.,
        },
    };

    // What is found in these marks, with these texts laid out in 13 points.
    fn found(marks: &[Vec<Mark>], laid: &[(&str, f32)]) -> Vec<String> {
        let mut all = Laid::default();
        for (text, width) in laid {
            all.add(text, 13., *width);
        }
        let shown: Vec<Shown> = pieces(&marks.concat(), &all).into_iter().map(|p| p.shown).collect();
        problems(&WINDOW, &shown)
    }

    // Drawn in an area this wide from `x`: glyphs past it are not in the frame.
    fn within(marks: Vec<Mark>, x: f32, width: f32) -> Vec<Mark> {
        let clip = Bounds::new(point(x, 0.), size(width, 300.));
        let drawn = marks.into_iter().filter(|m| m.x < clip.right());
        drawn.map(|m| Mark { clip, ..m }).collect()
    }

    #[test]
    fn a_text_cut_between_two_letters_is_known_by_what_was_laid_out() {
        let cut = within(text("Fix the bug", 10., 40.), 10., 46.);
        let laid = [("Fix the bug", 71.)];
        assert_eq!(
            found(std::slice::from_ref(&cut), &laid),
            [r#"cut 10 30 71 10 "Fix the bug" right"#]
        );
        // That text is drawn as it is elsewhere.
        assert_eq!(found(&[cut], &[("Fix the", 46.), laid[0]]), [""; 0]);
        // It wraps.
        let lines = [text("Fix the", 10., 40.), text("bug", 10., 56.)].map(|l| within(l, 10., 48.));
        assert_eq!(found(&lines, &laid), [""; 0]);
    }

    #[test]
    fn texts_over_each_other_are_told_apart() {
        let marks = [text("Fix the bug", 10., 40.), text("Open", 62.5, 40.)];
        let laid = [("Fix the bug", 71.), ("Open", 28.)];
        assert_eq!(
            found(&marks, &laid),
            [r#"overlap 10 30 71 10 "Fix the bug" with 63 30 28 10 "Open""#]
        );
    }

    #[test]
    fn a_wrapped_line_that_begins_like_another_text_is_one() {
        let lines = [text("Count", 10., 40.), text("the till", 10., 56.)];
        let laid = [("Count the till", 90.), ("test it", 46.)];
        assert_eq!(found(&lines, &laid), [""; 0]);
    }

    #[gpui_kit::test]
    fn a_list_that_follows_its_end_moves_with_the_test_scroll(cx: &mut TestAppContext) {
        let state = ListState::new(9, ListAlignment::Top, px(10.)).measure_all();
        state.set_follow_mode(FollowMode::Tail);
        let cx = cx.add_empty_window();
        struct Page(ListState);
        impl Render for Page {
            fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
                let rows = list(self.0.clone(), |_, _, _| div().h(px(10.)).w_full().into_any());
                rows.w_full().h_full()
            }
        }
        let draw = |cx: &mut VisualTestContext| {
            cx.draw(point(px(0.), px(0.)), size(px(100.), px(35.)), |_, cx| {
                cx.new(|_| Page(state.clone())).into_any_element()
            });
            state.logical_scroll_top().offset_in_item
        };
        let end = draw(cx);
        cx.simulate_event(ScrollEvent {
            position: point(px(5.), px(5.)),
            delta: ScrollDelta::Pixels(Side::Top.toward().map(px)),
            ..Default::default()
        });
        // It goes back in the second drawing.
        draw(cx);
        assert_eq!(end - draw(cx), px(2.));
    }

    #[test]
    fn a_button_past_the_window_is_named_by_its_text() {
        let button = |x: f32| within(vec![mark(What::Button, x, x + 60., 40., 20.)], 0., 400.);
        let save = |x: f32| within(text("Save", x, 40.), 0., 400.);
        let one = found(&[button(350.), save(366.)], &[]);
        assert_eq!(one, [r#"outside 350 30 60 20 "Save" right"#]);
        let one = found(&[button(370.), save(386.)], &[("Save", 28.)]);
        assert_eq!(one, [r#"outside 386 30 28 10 "Save" right"#]);
    }

    #[test]
    fn an_ellipsis_at_the_end_of_its_room_is_shortened() {
        let end = within(text("Fix the…", 10., 40.), 10., 60.);
        assert_eq!(found(&[end], &[]), [r#"shortened 10 30 53 10 "Fix the…""#]);
        let placeholder = within(text("Search…", 10., 40.), 10., 200.);
        assert_eq!(found(&[placeholder], &[]), [""; 0]);
    }
}
