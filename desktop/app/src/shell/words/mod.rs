// What a test copy's window says and where, so the bridge can click a button or a row by its text, its tooltip or its
// icon. The words are put together from the drawn frame (`layer`), so whatever shows can be found and nothing else.
mod inspect;
mod layer;
pub mod sheet;

use std::cell::RefCell;

use gpui_kit::prelude::*;
use gpui_kit::*;

pub use inspect::inspect;
pub use layer::{TextLayer, WindowLayer};

#[derive(Debug, Clone, PartialEq)]
enum What {
    Text(String),
    Icon(String),
    Button,
}

// One glyph, icon or button in window points; `y` is a glyph's baseline and the middle of the others.
#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    what: What,
    x: f32,
    right: f32,
    y: f32,
    em: f32,
    // All of it, and the area it is cut to.
    ink: Bounds<f32>,
    clip: Bounds<f32>,
}

thread_local! {
    static TIPS: RefCell<Vec<(SharedString, Bounds<Pixels>)>> = const { RefCell::new(Vec::new()) };
}

// Notes where a tooltip's element was painted, as its child: a hidden one is not painted.
pub fn note(tip: SharedString) -> impl IntoElement {
    canvas(
        |_, _, _| {},
        move |bounds, (), window, _| {
            if window.content_mask().bounds.contains(&bounds.center()) {
                TIPS.with_borrow_mut(|t| t.push((tip, bounds)));
            }
        },
    )
    .absolute()
    .inset_0()
}

// A number for where all text and icons are, the same while nothing moves.
pub fn layout(window: &Window) -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    for m in layer::marks(window) {
        match &m.what {
            What::Text(s) | What::Icon(s) => s.hash(&mut h),
            What::Button => {}
        }
        (m.x.to_bits(), m.y.to_bits()).hash(&mut h);
    }
    h.finish()
}

// Every text and icon that shows, a line for each: left, top, width and height in window points, `text` or `icon`, and
// the text or the icon's file name in quotes. The phone's `/read` answers in the same form.
pub fn read(window: &mut Window, cx: &mut App) -> String {
    window.draw(cx).clear(cx);
    listing(&layer::marks(window))
}

// Where `label` shows. Draws every view again first, since one kept from the frame before does not note its tooltips.
pub fn locate(label: &str, window: &mut Window, cx: &mut App) -> Result<Hit, String> {
    TIPS.take();
    window.refresh();
    window.draw(cx).clear(cx);
    let marks = layer::marks(window);
    let tips = TIPS.take();
    let tips = tips
        .iter()
        .map(|(t, b)| (t.as_ref(), f32::from(b.center().x), f32::from(b.center().y)));
    find(label, &marks, &tips.collect::<Vec<_>>())
}

#[derive(Debug, Clone, PartialEq)]
pub struct Hit {
    pub x: f32,
    pub y: f32,
    // The whole line, tooltip or icon it was found in, and how many others fit the label as well.
    pub what: String,
    pub others: usize,
}

// Neighbouring glyphs on one baseline.
struct Line {
    chars: Vec<Char>,
}

struct Char {
    c: char,
    x: f32,
    right: f32,
    y: f32,
    em: f32,
    // A space stands before it.
    apart: bool,
}

impl Line {
    fn text(&self) -> String {
        let mut out = String::new();
        for (i, c) in self.chars.iter().enumerate() {
            if c.apart && i > 0 {
                out.push(' ');
            }
            out.push(c.c);
        }
        out
    }
}

fn lines(marks: &[Mark]) -> Vec<Line> {
    let mut glyphs: Vec<(&str, &Mark)> = marks
        .iter()
        .filter_map(|m| match &m.what {
            What::Text(s) if !s.trim().is_empty() => Some((s.as_str(), m)),
            _ => None,
        })
        .collect();
    let row = |m: &Mark| (m.y * 2.).round();
    glyphs.sort_by(|(_, a), (_, b)| row(a).total_cmp(&row(b)).then(a.x.total_cmp(&b.x)));
    let mut out: Vec<Line> = Vec::new();
    for (text, m) in glyphs {
        let last = out.last().and_then(|l| l.chars.last());
        let gap = last.filter(|c| (c.y - m.y).abs() < 0.6).map(|c| m.x - c.right);
        let em = last.map_or(m.em, |c| c.em.max(m.em));
        // Two texts a hair apart in height come one after the other, the second further left.
        if gap.is_none_or(|g| g > 0.8 * em || g < -em) {
            out.push(Line { chars: Vec::new() });
        }
        let line = out.last_mut().expect("a line was just pushed");
        line.chars.extend(
            text.chars()
                .filter(|c| !c.is_whitespace())
                .enumerate()
                .map(|(i, c)| Char {
                    c,
                    x: m.x,
                    right: m.right,
                    y: m.y,
                    em: m.em,
                    apart: i == 0 && gap.is_none_or(|g| g > 0.15 * em),
                }),
        );
    }
    out
}

// Middles this close, in points, stand on one row: an icon and the text beside it.
const ROW: f32 = 4.;

// Row by row from the top, each from left to right.
fn listing(marks: &[Mark]) -> String {
    struct Shown {
        area: Bounds<f32>,
        kind: &'static str,
        name: String,
    }
    let shown = |[x, right, top, height]: [f32; 4], kind, name| Shown {
        area: Bounds::new(point(x, top), size(right - x, height)),
        kind,
        name,
    };
    let texts = lines(marks).into_iter().map(|line| {
        let of = |f: fn(&Char) -> f32| line.chars.iter().map(f);
        let em = of(|c| c.em).fold(0., f32::max);
        let left = of(|c| c.x).fold(f32::MAX, f32::min);
        let right = of(|c| c.right).fold(f32::MIN, f32::max);
        // From the top of a tall letter to the bottom of a hanging one.
        shown([left, right, line.chars[0].y - 0.8 * em, em], "text", line.text())
    });
    let icons = marks.iter().filter_map(|m| match &m.what {
        What::Icon(name) => Some(shown([m.x, m.right, m.y - m.em / 2., m.em], "icon", name.clone())),
        What::Text(_) | What::Button => None,
    });
    let mut all: Vec<Shown> = texts.chain(icons).collect();
    let middle = |s: &Shown| s.area.origin.y + s.area.size.height / 2.;
    all.sort_by(|a, b| middle(a).total_cmp(&middle(b)));
    let mut out = Vec::new();
    let mut rest = all.as_mut_slice();
    while let Some(first) = rest.first().map(middle) {
        let (row, below) = rest.split_at_mut(rest.partition_point(|s| middle(s) - first <= ROW));
        row.sort_by(|a, b| a.area.origin.x.total_cmp(&b.area.origin.x));
        out.extend(row.iter().map(|Shown { area, kind, name }| {
            let (at, size) = (area.origin, area.size);
            let name = serde_json::Value::from(name.as_str());
            format!(
                "{:.0} {:.0} {:.0} {:.0} {kind} {name}",
                at.x, at.y, size.width, size.height
            )
        }));
        rest = below;
    }
    out.join("\n")
}

fn plain(s: &str) -> Vec<char> {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

// How well `line` holds `label`, lower is better, and the characters that do.
fn rank(label: &[char], line: &Line) -> Option<(u8, usize)> {
    let lower = |c: &Char| c.c.to_lowercase().next().unwrap_or(c.c);
    let n = label.len();
    let edge = |i: usize| line.chars.get(i).is_none_or(|c| c.apart || !c.c.is_alphanumeric());
    line.chars
        .windows(n)
        .enumerate()
        .filter(|(_, w)| w.iter().map(lower).eq(label.iter().copied()))
        .map(|(i, _)| match (i, edge(i + n)) {
            (0, true) if line.chars.len() == n => (0, i),
            (0, true) => (1, i),
            (i, true) if edge(i) => (2, i),
            _ => (4, i),
        })
        .min()
}

fn word(label: &[char], text: &str) -> Option<u8> {
    let text = plain(text);
    if text == label {
        Some(0)
    } else if text.starts_with(label) {
        Some(3)
    } else {
        None
    }
}

// The best fit, of equals the shortest text and then the first in reading order: the whole text or tooltip, then its first words, words in it,
// an icon's name, and last a part of a word.
fn find(label: &str, marks: &[Mark], tips: &[(&str, f32, f32)]) -> Result<Hit, String> {
    let want = plain(label);
    if want.is_empty() {
        return Err("an empty label".to_owned());
    }
    let lines = lines(marks);
    let mut hits: Vec<(u8, f32, f32, String)> = Vec::new();
    for line in &lines {
        if let Some((rank, at)) = rank(&want, line) {
            let (first, last) = (&line.chars[at], &line.chars[at + want.len() - 1]);
            let y = first.y - 0.35 * first.em;
            hits.push((rank, y, f32::midpoint(first.x, last.right), line.text()));
        }
    }
    for (tip, x, y) in tips {
        hits.extend(word(&want, tip).map(|r| (r, *y, *x, (*tip).to_owned())));
    }
    for m in marks {
        if let What::Icon(name) = &m.what
            && plain(name) == want
        {
            hits.push((3, m.y, f32::midpoint(m.x, m.right), format!("icon {name}")));
        }
    }
    hits.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then(a.3.len().cmp(&b.3.len()))
            .then(a.1.total_cmp(&b.1))
            .then(a.2.total_cmp(&b.2))
    });
    let Some((rank, y, x, what)) = hits.first().cloned() else {
        let shown: Vec<String> = lines
            .iter()
            .map(Line::text)
            .chain(tips.iter().map(|t| t.0.to_owned()))
            .collect();
        return Err(format!("nothing shows \"{label}\". Shown: {}", shown.join(" | ")));
    };
    let others = hits.iter().filter(|h| h.0 == rank).count() - 1;
    Ok(Hit { x, y, what, others })
}

#[cfg(test)]
mod tests {
    use gpui_kit::{Bounds, point, size};

    use super::{Hit, Mark, What, find, listing};

    // Cut by nothing.
    pub fn mark(what: What, x: f32, right: f32, y: f32, em: f32) -> Mark {
        let (top, height) = match what {
            What::Text(_) => (y - 10., 10.),
            _ => (y - em / 2., em),
        };
        Mark {
            what,
            x,
            right,
            y,
            em,
            ink: Bounds::new(point(x, top), size(right - x, height)),
            clip: Bounds::new(point(0., 0.), size(1000., 1000.)),
        }
    }

    // 13 pt text with 7 pt letters and 4 pt spaces.
    pub fn text(s: &str, x: f32, y: f32) -> Vec<Mark> {
        let mut at = x;
        let mut out = Vec::new();
        for c in s.chars() {
            let wide = if c == ' ' { 4. } else { 7. };
            if c != ' ' {
                out.push(mark(What::Text(c.to_string()), at, at + wide, y, 13.));
            }
            at += wide;
        }
        out
    }

    fn hit(x: f32, y: f32, what: &str, others: usize) -> Hit {
        Hit {
            x,
            y: y - 0.35 * 13.,
            what: what.into(),
            others,
        }
    }

    #[test]
    fn a_label_is_found_by_its_best_fit() {
        let marks = [
            text("Stop helper", 10., 20.),
            text("Nonstop", 10., 40.),
            text("Stop", 200., 60.),
            text("Next · 9", 10., 80.),
        ]
        .concat();
        let at = |label: &str| find(label, &marks, &[]);
        assert_eq!(at("Stop"), Ok(hit(214., 60., "Stop", 0)));
        assert_eq!(at("stop help"), Ok(hit(40., 20., "Stop helper", 0)));
        assert_eq!(at("helper"), Ok(hit(63., 20., "Stop helper", 0)));
        assert_eq!(at("Next"), Ok(hit(24., 80., "Next · 9", 0)));
        assert_eq!(at("nons"), Ok(hit(24., 40., "Nonstop", 0)));
    }

    #[test]
    fn far_text_on_one_line_is_two_labels_and_the_first_of_equals_wins() {
        let marks = [text("Open", 10., 20.), text("Open", 100., 20.), text("Open", 10., 50.)].concat();
        assert_eq!(find("Open", &marks, &[]), Ok(hit(24., 20., "Open", 2)));
        assert!(find("OpenOpen", &marks, &[]).is_err());
        let uneven = [text("Retry", 300., 20.), text("Not signed in", 10., 20.5)].concat();
        assert_eq!(find("Retry", &uneven, &[]).map(|h| h.what), Ok("Retry".into()));
        let rows = [text("Task 3: Home page", 10., 20.), text("3 Home page", 300., 90.)].concat();
        assert_eq!(find("Home page", &rows, &[]).map(|h| h.what), Ok("3 Home page".into()));
    }

    #[test]
    fn a_window_reads_row_by_row_with_its_places() {
        let icon = mark(What::Icon("ellipsis".into()), 200., 216., 34., 16.);
        let marks = [
            text("Second \"row\"", 10., 70.),
            vec![icon],
            text("Open", 240., 40.),
            text("Fix the bug", 10., 40.),
        ]
        .concat();
        let expected = [
            r#"10 30 71 13 text "Fix the bug""#,
            r#"200 26 16 16 icon "ellipsis""#,
            r#"240 30 28 13 text "Open""#,
            r#"10 60 81 13 text "Second \"row\"""#,
        ];
        assert_eq!(listing(&marks), expected.join("\n"));
        assert_eq!(listing(&[]), "");
    }

    #[test]
    fn tooltips_and_icons_are_labels_too() {
        let mut marks = text("Closed tasks", 10., 20.);
        let icon = |x: f32| mark(What::Icon("ellipsis".into()), x, x + 16., 30., 16.);
        marks.push(icon(80.));
        let found = |label: &str| find(label, &marks, &[("Close", 300., 12.)]).map(|h| (h.x, h.y, h.what));
        assert_eq!(found("Close"), Ok((300., 12., "Close".into())));
        assert_eq!(found("ellipsis"), Ok((88., 30., "icon ellipsis".into())));
        assert_eq!(
            found("Delete"),
            Err("nothing shows \"Delete\". Shown: Closed tasks | Close".into())
        );
    }
}
