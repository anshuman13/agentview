// The app's one line chart: series over real dates with three value lines, hover and keys, and the small line of a
// table row. The page that shows a chart holds its `Cursor`, so the number above the chart can follow the day under the
// mouse. Rules: docs/design-system.md, Charts.
use std::cmp::Reverse;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use jiff::civil::Date;

use super::Theme;
use super::tokens::{self, Colors};

actions!(chart, [DayBefore, DayAfter, WeekBefore, WeekAfter, Leave]);

const CONTEXT: &str = "Chart";
// From this width the chart is higher and has more dates.
const WIDE: Pixels = px(700.);
const TEXT_H: Pixels = px(16.);
const DATES_H: Pixels = px(24.);
const GUTTER: Pixels = px(8.);
// More days than this between two points is a hole in the line.
const GAP: i64 = 7;
// How close to a trade's triangle the mouse points at it.
const TRADE: Pixels = px(6.);
const AREA: f32 = 0.18;
const EPOCH: Date = jiff::civil::date(1970, 1, 1);

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("left", DayBefore, Some(CONTEXT)),
        KeyBinding::new("right", DayAfter, Some(CONTEXT)),
        KeyBinding::new("shift-left", WeekBefore, Some(CONTEXT)),
        KeyBinding::new("shift-right", WeekAfter, Some(CONTEXT)),
        KeyBinding::new("escape", Leave, Some(CONTEXT)),
    ]);
}

// The day a YYYY-MM-DD names, as days since 1970.
fn number(day: &str) -> Option<i64> {
    let day: Date = day.parse().ok()?;
    Some(day.duration_since(EPOCH).as_hours() / 24)
}

fn date(day: i64) -> Date {
    EPOCH.checked_add(jiff::Span::new().days(day)).unwrap_or(EPOCH)
}

// "14 Dec", or "14 Dec 2025", for the text beside a hovered day's number.
pub fn day_text(day: i64) -> String {
    crate::hub::time::day_text(&date(day).to_string(), crate::hub::now_ms())
}

// The day a chart points at. One per chart on screen: two at once would clear each other's.
pub struct Cursor {
    focus: FocusHandle,
    day: Option<i64>,
    // Set by the keys, so it stays while the mouse is elsewhere.
    keys: bool,
}

// A cursor for the page that shows the chart, which draws again when the day changes.
pub fn cursor<T: 'static>(cx: &mut Context<T>) -> Entity<Cursor> {
    let cursor = cx.new(|cx| Cursor {
        focus: cx.focus_handle().tab_index(0).tab_stop(true),
        day: None,
        keys: false,
    });
    cx.observe(&cursor, |_, _, cx| cx.notify()).detach();
    cursor
}

impl Cursor {
    pub fn day(&self) -> Option<i64> {
        self.day
    }

    fn set(&mut self, day: Option<i64>, keys: bool, cx: &mut Context<Self>) {
        if (self.day, self.keys) != (day, keys) {
            (self.day, self.keys) = (day, keys);
            cx.notify();
        }
    }
}

// A line: its name for the legend of two or more, its colour, and its points by day.
#[derive(Clone)]
pub struct Series {
    name: SharedString,
    color: Hsla,
    points: Vec<(i64, f64)>,
}

// What a series says at the pointed day, or at its end without one: the value, and the change since its first point.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Reading {
    pub day: Option<i64>,
    pub value: f64,
    pub change: f64,
    pub pct: Option<f64>,
}

impl Series {
    // `points` are YYYY-MM-DD days with their values, in any order.
    pub fn new(name: impl Into<SharedString>, color: Hsla, points: impl IntoIterator<Item = (String, f64)>) -> Self {
        let mut points: Vec<(i64, f64)> = points
            .into_iter()
            .filter(|(_, v)| v.is_finite())
            .filter_map(|(d, v)| Some((number(&d)?, v)))
            .collect();
        points.sort_by_key(|p| p.0);
        points.dedup_by_key(|p| p.0);
        Self {
            name: name.into(),
            color,
            points,
        }
    }

    pub fn read(&self, day: Option<i64>) -> Option<Reading> {
        let days: Vec<i64> = self.points.iter().map(|p| p.0).collect();
        let (_, first) = *self.points.first()?;
        let (at, value) = match day {
            Some(d) => self.points[nearest(&days, d as f64)?],
            None => *self.points.last()?,
        };
        Some(Reading {
            day: day.map(|_| at),
            value,
            change: value - first,
            pct: (first != 0.0).then(|| (value - first) / first.abs() * 100.0),
        })
    }

    // The point on `day`, or the last one before it when the series has no value that day.
    fn at(&self, day: i64) -> Option<(i64, f64)> {
        let i = self.points.partition_point(|p| p.0 <= day).checked_sub(1)?;
        Some(self.points[i]).filter(|p| day - p.0 <= GAP)
    }
}

// Every day any of the series has a value.
fn days(series: &[Series]) -> Vec<i64> {
    let mut days: Vec<i64> = series.iter().flat_map(|s| s.points.iter().map(|p| p.0)).collect();
    days.sort_unstable();
    days.dedup();
    days
}

// The index of the day closest to `at`, the earlier of two as close.
fn nearest(days: &[i64], at: f64) -> Option<usize> {
    let after = days.partition_point(|d| (*d as f64) < at);
    match (after.checked_sub(1), days.get(after)) {
        (Some(b), Some(a)) if *a as f64 - at < at - days[b] as f64 => Some(after),
        (Some(b), _) => Some(b),
        (None, a) => a.map(|_| after),
    }
}

// Where the keys go from `at`: the next day with a value, or about a week on. The last day when nothing is pointed at.
fn walk(days: &[i64], at: Option<i64>, by: i64) -> Option<i64> {
    let last = days.len().checked_sub(1)?;
    let Some(at) = at else { return Some(days[last]) };
    let i = nearest(days, at as f64)?;
    let next = if by < 0 { i.saturating_sub(1) } else { (i + 1).min(last) };
    if by.abs() == 1 {
        return Some(days[next]);
    }
    let far = nearest(days, (days[i] + by) as f64)?;
    Some(days[if by < 0 { far.min(next) } else { far.max(next) }])
}

// The day the mouse points at: a trade within `reach` days of it, else the nearest day with a value.
fn pointed(days: &[i64], trades: &[i64], at: f64, reach: f64) -> Option<i64> {
    let far = |day: i64| (day as f64 - at).abs();
    let near = trades.iter().copied().filter(|d| far(*d) <= reach);
    near.min_by(|a, b| far(*a).total_cmp(&far(*b)))
        .or_else(|| nearest(days, at).map(|i| days[i]))
}

fn ends(values: impl IntoIterator<Item = f64>) -> Option<(f64, f64)> {
    let (lo, hi) = values
        .into_iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| (lo.min(v), hi.max(v)));
    (lo <= hi).then_some((lo, hi))
}

// The lowest and highest value the chart shows: 8% air around the values, which span at least 2% of their size.
fn range(values: impl IntoIterator<Item = f64>, percent: bool) -> Option<(f64, f64)> {
    let (lo, hi) = ends(values)?;
    let size = lo.abs().max(hi.abs());
    let least = if percent || size == 0.0 { 2.0 } else { size * 0.02 };
    let room = (least - (hi - lo)).max(0.0) / 2.0;
    let air = (hi - lo + room * 2.0) * 0.08;
    Some((lo - room - air, hi + room + air))
}

// `range` for a log scale, with the same air in its height; none when a value is not above 0.
fn log_range(values: impl IntoIterator<Item = f64>) -> Option<(f64, f64)> {
    let (lo, hi) = ends(values).filter(|(lo, _)| *lo > 0.0)?;
    let span = (hi / lo).ln();
    let room = (1.02f64.ln() - span).max(0.0) / 2.0;
    let more = (room + (span + room * 2.0) * 0.08).exp();
    Some((lo / more, hi * more))
}

// Three values between `lo` and `hi` at the largest step of 1, 2, 2.5 or 5 times a power of ten that has three there.
// 0 is one of them when `zero` asks for it, else they are the middle ones.
fn steps(lo: f64, hi: f64, zero: bool) -> Vec<f64> {
    let span = hi - lo;
    if span <= 0.0 || !span.is_finite() {
        return vec![];
    }
    let top = span.log10().floor() as i32;
    for power in [top, top - 1, top - 2] {
        for part in [5.0, 2.5, 2.0, 1.0] {
            let step = part * 10f64.powi(power);
            let (a, b) = ((lo / step).ceil() as i64, (hi / step).floor() as i64);
            let rank = |i: i64| (zero && i <= 0 && i + 2 >= 0, Reverse((2 * i + 2 - a - b).abs()));
            if let Some(i) = (a..=b - 2).max_by_key(|i| rank(*i)) {
                return (i..=i + 2).map(|k| k as f64 * step).collect();
            }
        }
    }
    vec![]
}

// Three values for a log scale: the first and last of 1, 2 and 5 times a power of ten, with the one closest to halfway
// in height. A range too short for three takes even steps.
fn log_steps(lo: f64, hi: f64) -> Vec<f64> {
    let (from, to) = (lo.log10().floor() as i32, hi.log10().floor() as i32);
    let round: Vec<f64> = (from..=to)
        .flat_map(|power| [1.0, 2.0, 5.0].map(|n| n * 10f64.powi(power)))
        .filter(|v| (lo..=hi).contains(v))
        .collect();
    if let [first, inner @ .., last] = &round[..] {
        let gap = |v: f64| (v / *first).min(*last / v);
        if let Some(half) = inner.iter().max_by(|a, b| gap(**a).total_cmp(&gap(**b))) {
            return vec![*first, *half, *last];
        }
    }
    steps(lo, hi, false)
}

// Up to `n` evenly spread days from the first to the last with their words, each word once in a row.
fn dates(first: i64, last: i64, n: usize) -> Vec<(i64, String)> {
    let span = last - first;
    let part = |i: usize| i as f64 / (n.max(2) - 1) as f64;
    let mut days: Vec<i64> = (0..n).map(|i| first + (span as f64 * part(i)).round() as i64).collect();
    days.dedup();
    let words =
        |form: &str| -> Vec<(i64, String)> { days.iter().map(|d| (*d, date(*d).strftime(form).to_string())).collect() };
    let mut out = match span {
        ..=93 => words("%-d %b"),
        94..=732 => words("%b"),
        _ => words("%Y"),
    };
    // The same month of two years.
    if (94..=732).contains(&span) && out.windows(2).any(|w| w[0].1 == w[1].1 && w[1].0 - w[0].0 > 31) {
        out = words("%b %Y");
    }
    out.dedup_by(|b, a| a.1 == b.1);
    out
}

// The points in runs without a hole.
fn runs(points: &[(i64, f64)]) -> impl Iterator<Item = &[(i64, f64)]> {
    points.chunk_by(|a, b| b.0 - a.0 <= GAP)
}

// A run's outline on one side of `base`: what lies on the other side is flat on it.
fn one_side(run: &[(i64, f64)], base: f64, up: bool) -> Vec<(f64, f64)> {
    let mut out = vec![];
    let mut before: Option<(f64, f64)> = None;
    for (day, v) in run.iter().map(|p| (p.0 as f64, p.1)) {
        if let Some((d, w)) = before.filter(|b| (b.1 - base) * (v - base) < 0.0) {
            out.push((d + (day - d) * (base - w) / (v - w), base));
        }
        out.push((day, if up { v.max(base) } else { v.min(base) }));
        before = Some((day, v));
    }
    out
}

#[derive(IntoElement)]
pub struct Chart {
    id: ElementId,
    cursor: Entity<Cursor>,
    series: Vec<Series>,
    format: fn(f64) -> String,
    percent: bool,
    baseline: Option<f64>,
    within: Option<(f64, f64)>,
    log: bool,
    marks: Vec<(i64, bool)>,
}

// `format` writes a value beside a line and in the legend, with the decimals it needs.
pub fn chart(
    id: impl Into<ElementId>,
    cursor: &Entity<Cursor>,
    series: Vec<Series>,
    format: fn(f64) -> String,
) -> Chart {
    Chart {
        id: id.into(),
        cursor: cursor.clone(),
        series,
        format,
        percent: false,
        baseline: None,
        within: None,
        log: false,
        marks: vec![],
    }
}

impl Chart {
    // The values are percentages of change: 0% is drawn, and the area lies between it and the line.
    pub fn percent(mut self) -> Self {
        self.percent = true;
        self.baseline = Some(0.0);
        self
    }

    // A value that is always in view, with a line.
    pub fn baseline(mut self, value: f64) -> Self {
        self.baseline = Some(value);
        self
    }

    // The lowest and highest value it shows, whatever the values are: a share of a limit is read against the whole.
    pub fn within(mut self, lo: f64, hi: f64) -> Self {
        self.within = Some((lo, hi));
        self
    }

    // Equal heights are equal percentages. Values at or under 0 keep the even scale.
    pub fn log(mut self, on: bool) -> Self {
        self.log = on;
        self
    }

    // Trades on the first series, by YYYY-MM-DD day: true points up for a buy, false down for a sell.
    pub fn marks(mut self, trades: impl IntoIterator<Item = (String, bool)>) -> Self {
        self.marks = trades
            .into_iter()
            .filter_map(|(d, up)| Some((number(&d)?, up)))
            .collect();
        self
    }
}

impl RenderOnce for Chart {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let days: Rc<[i64]> = days(&self.series).into();
        let (focus, day) = {
            let k = self.cursor.read(cx);
            (k.focus.clone(), k.day)
        };
        let day = day.and_then(|d| nearest(&days, d as f64)).map(|i| days[i]);
        let legend = (self.series.len() > 1).then(|| legend(&self.series, day, self.format, &c));
        let go = |by: i64| {
            let (cursor, days) = (self.cursor.clone(), days.clone());
            move |cx: &mut App| {
                cursor.update(cx, |k, cx| {
                    let day = walk(&days, k.day, by);
                    k.set(day, true, cx);
                })
            }
        };
        let (day_back, day_on, week_back, week_on) = (go(-1), go(1), go(-7), go(7));
        let leave = self.cursor.clone();
        div()
            .id(self.id)
            .key_context(CONTEXT)
            .track_focus(&focus)
            .on_action(move |_: &DayBefore, _, cx| day_back(cx))
            .on_action(move |_: &DayAfter, _, cx| day_on(cx))
            .on_action(move |_: &WeekBefore, _, cx| week_back(cx))
            .on_action(move |_: &WeekAfter, _, cx| week_on(cx))
            .on_action(move |_: &Leave, _, cx| {
                let shown = leave.read(cx).day.is_some();
                if shown {
                    leave.update(cx, |k, cx| k.set(None, false, cx));
                } else {
                    cx.propagate();
                }
            })
            .flex()
            .flex_col()
            .flex_none()
            .w_full()
            .gap(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .focus_visible(|d| d.bg(c.list_hover))
            .children(legend)
            .child(Plot {
                cursor: self.cursor,
                series: self.series,
                days,
                day,
                format: self.format,
                percent: self.percent,
                baseline: self.baseline,
                within: self.within,
                log: self.log,
                marks: self.marks,
                c,
            })
    }
}

// Each series' name and value, at the pointed day with its date, else at the end.
fn legend(series: &[Series], day: Option<i64>, format: fn(f64) -> String, c: &Colors) -> Div {
    let items = series.iter().map(|s| {
        let value = match day {
            Some(d) => s.at(d),
            None => s.points.last().copied(),
        };
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_6)
            .child(div().flex_none().size(px(8.)).rounded_full().bg(s.color))
            .child(s.name.clone())
            .child(
                div()
                    .text_color(c.fg_strong)
                    .child(value.map_or("-".into(), |p| format(p.1))),
            )
    });
    div()
        .flex()
        .flex_wrap()
        .gap(tokens::SPACE_16)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .children(items)
        .children(day.map(day_text))
}

// The number over a chart with its change and the period, which become the pointed day's value, change and date.
pub fn head(
    value: impl Into<SharedString>,
    change: Option<(String, Hsla)>,
    when: impl Into<SharedString>,
    c: &Colors,
) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_2)
        .child(
            div()
                .text_size(tokens::TEXT_LARGE_TITLE)
                .line_height(px(32.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(value.into()),
        )
        .child(
            div()
                .flex()
                .flex_wrap()
                .gap(tokens::SPACE_8)
                .children(change.map(|(text, color)| div().text_color(color).child(text)))
                .child(div().text_color(c.fg_muted).child(when.into())),
        )
}

// The small line of a table row: green or red by the direction, muted when it is unknown.
pub fn spark(closes: &[f64], up: Option<bool>, c: &Colors) -> AnyElement {
    let closes = closes.to_vec();
    let color = match up {
        Some(true) => c.gain,
        Some(false) => c.loss,
        None => c.fg_muted,
    };
    canvas(
        |_, _, _| {},
        move |b, (), window, _| {
            let lo = closes.iter().copied().fold(f64::INFINITY, f64::min);
            let hi = closes.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let room = b.size.height - px(4.);
            let n = closes.len().saturating_sub(1).max(1);
            let at = |(i, v): (usize, &f64)| {
                // A flat line runs through the middle.
                let up = if hi > lo { (v - lo) / (hi - lo) } else { 0.5 };
                point(
                    b.left() + b.size.width * (i as f32 / n as f32),
                    b.bottom() - px(2.) - room * up as f32,
                )
            };
            let points: Vec<_> = closes.iter().enumerate().map(at).collect();
            line(&points, 1.5, color, window);
        },
    )
    .flex_none()
    .w(px(64.))
    .h(px(24.))
    .into_any_element()
}

fn line(points: &[Point<Pixels>], width: f32, color: Hsla, window: &mut Window) {
    let Some((first, rest)) = points.split_first().filter(|(_, r)| !r.is_empty()) else {
        return;
    };
    let mut path = PathBuilder::stroke(px(width)).with_style(PathStyle::Stroke(StrokeOptions {
        line_width: width,
        line_cap: LineCap::Round,
        line_join: LineJoin::Round,
        ..Default::default()
    }));
    path.move_to(*first);
    for p in rest {
        path.line_to(*p);
    }
    if let Ok(path) = path.build() {
        window.paint_path(path, color);
    }
}

fn dot(at: Point<Pixels>, r: Pixels, color: Hsla, window: &mut Window) {
    let bounds = Bounds::new(point(at.x - r, at.y - r), size(r * 2., r * 2.));
    window.paint_quad(fill(bounds, color).corner_radii(r));
}

// A trade: a triangle with a ring in the page's colour.
fn triangle(at: Point<Pixels>, up: bool, c: &Colors, window: &mut Window) {
    let way = if up { 1. } else { -1. };
    let corner = |x: f32, y: f32| point(at.x + px(x), at.y + px(y * way));
    let corners = [corner(0., -5.), corner(5., 4.), corner(-5., 4.)];
    line(&[corners[0], corners[1], corners[2], corners[0]], 4., c.surf_bg, window);
    let mut path = PathBuilder::fill();
    path.add_polygon(&corners, true);
    if let Ok(path) = path.build() {
        window.paint_path(path, c.fg);
    }
}

fn shape(text: String, font_size: Pixels, color: Hsla, window: &Window) -> ShapedLine {
    let mut run = window.text_style().to_run(text.len());
    run.color = color;
    window.text_system().shape_line(text.into(), font_size, &[run], None)
}

// Where days and values lie in the plot.
#[derive(Clone, Copy)]
struct Scale {
    plot: Bounds<Pixels>,
    first: i64,
    last: i64,
    lo: f64,
    hi: f64,
    log: bool,
}

impl Scale {
    fn at(&self, day: f64, value: f64) -> Point<Pixels> {
        let x = if self.last > self.first {
            (day - self.first as f64) / (self.last - self.first) as f64
        } else {
            0.5
        };
        let height = |v: f64| if self.log { v.ln() } else { v };
        let y = (height(self.hi) - height(value)) / (height(self.hi) - height(self.lo));
        point(
            self.plot.left() + self.plot.size.width * x as f32,
            self.plot.top() + self.plot.size.height * y as f32,
        )
    }

    fn day(&self, x: Pixels) -> f64 {
        let part = (x - self.plot.left()) / self.plot.size.width.max(px(1.));
        self.first as f64 + f64::from(part) * (self.last - self.first) as f64
    }
}

// The drawing. An element of its own, since its height and dates depend on the width it gets.
struct Plot {
    cursor: Entity<Cursor>,
    series: Vec<Series>,
    days: Rc<[i64]>,
    day: Option<i64>,
    format: fn(f64) -> String,
    percent: bool,
    baseline: Option<f64>,
    within: Option<(f64, f64)>,
    log: bool,
    marks: Vec<(i64, bool)>,
    c: Colors,
}

struct Frame {
    scale: Scale,
    hitbox: Hitbox,
    values: Vec<(f64, ShapedLine)>,
    dates: Vec<(i64, ShapedLine)>,
}

impl Plot {
    fn area(&self, s: &Series, scale: &Scale, base: f64, up: bool, window: &mut Window) {
        if !s.points.iter().any(|p| if up { p.1 > base } else { p.1 < base }) {
            return;
        }
        let mut path = PathBuilder::fill();
        for run in runs(&s.points).filter(|r| r.len() > 1) {
            path.move_to(scale.at(run[0].0 as f64, base));
            for (day, v) in one_side(run, base, up) {
                path.line_to(scale.at(day, v));
            }
            path.line_to(scale.at(run[run.len() - 1].0 as f64, base));
            path.close();
        }
        // The first stop is at the bottom.
        let (low, high) = if up { (0., AREA) } else { (AREA, 0.) };
        let shade = linear_gradient(
            0.,
            linear_color_stop(s.color.opacity(low), 0.),
            linear_color_stop(s.color.opacity(high), 1.),
        );
        if let Ok(path) = path.build() {
            window.paint_path(path, shade);
        }
    }

    fn series(&self, s: &Series, scale: &Scale, window: &mut Window) {
        let at = |p: &(i64, f64)| scale.at(p.0 as f64, p.1);
        for pair in s.points.windows(2).filter(|w| w[1].0 - w[0].0 > GAP) {
            let mut dash = PathBuilder::stroke(px(2.)).dash_array(&[px(4.), px(4.)]);
            dash.move_to(at(&pair[0]));
            dash.line_to(at(&pair[1]));
            if let Ok(path) = dash.build() {
                window.paint_path(path, self.c.chart_grid);
            }
        }
        for run in runs(&s.points) {
            match run {
                [one] => dot(at(one), px(if s.points.len() == 1 { 4. } else { 2. }), s.color, window),
                _ => line(&run.iter().map(at).collect::<Vec<_>>(), 2., s.color, window),
            }
        }
    }
}

impl Element for Plot {
    type RequestLayoutState = ();
    type PrepaintState = Option<Frame>;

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
        _: &mut App,
    ) -> (LayoutId, ()) {
        let mut style = Style {
            flex_shrink: 0.,
            ..Default::default()
        };
        style.size.width = relative(1.).into();
        let id = window.request_measured_layout(style, |known, room, _, _| {
            let w = known.width.unwrap_or(match room.width {
                AvailableSpace::Definite(w) => w,
                _ => px(0.),
            });
            size(w, px(if w >= WIDE { 240. } else { 180. }) + DATES_H)
        });
        (id, ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Option<Frame> {
        // A day left behind when the page scrolled, changed or lost the keys.
        let k = self.cursor.read(cx);
        let held = if k.keys {
            k.focus.is_focused(window)
        } else {
            bounds.contains(&window.mouse_position())
        };
        if k.day.is_some() && !held {
            let cursor = self.cursor.clone();
            window.defer(cx, move |_, cx| cursor.update(cx, |k, cx| k.set(None, false, cx)));
        }
        let (first, last) = (*self.days.first()?, *self.days.last()?);
        let points = self.series.iter().flat_map(|s| s.points.iter().map(|p| p.1));
        let shown: Vec<f64> = points.chain(self.baseline).collect();
        let on_log = self.log.then(|| log_range(shown.iter().copied())).flatten();
        let log = on_log.is_some();
        let (lo, hi) = on_log.or(self.within).or_else(|| range(shown, self.percent))?;
        let lines = if log {
            log_steps(lo, hi)
        } else {
            steps(lo, hi, self.percent)
        };
        let text = |t: String| shape(t, tokens::TEXT_META, self.c.fg_muted, window);
        let values: Vec<_> = lines.into_iter().map(|v| (v, text((self.format)(v)))).collect();
        let gutter = values.iter().map(|(_, t)| t.width()).fold(px(0.), Pixels::max) + GUTTER;
        let n = if bounds.size.width >= WIDE { 5 } else { 3 };
        let dates = dates(first, last, n).into_iter().map(|(d, t)| (d, text(t))).collect();
        let plot = size(
            (bounds.size.width - gutter).max(px(0.)),
            (bounds.size.height - DATES_H).max(px(0.)),
        );
        Some(Frame {
            scale: Scale {
                plot: Bounds::new(bounds.origin, plot),
                first,
                last,
                lo,
                hi,
                log,
            },
            hitbox: window.insert_hitbox(bounds, HitboxBehavior::Normal),
            values,
            dates,
        })
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        frame: &mut Option<Frame>,
        window: &mut Window,
        cx: &mut App,
    ) {
        let c = self.c;
        let Some(f) = frame.take() else {
            let text = shape(
                "No values for this period".into(),
                tokens::TEXT_SMALL,
                c.fg_muted,
                window,
            );
            let at = point(bounds.center().x - text.width() / 2., bounds.center().y - TEXT_H / 2.);
            let _ = text.paint(at, TEXT_H, TextAlign::Left, None, window, cx);
            return;
        };
        let (scale, plot) = (f.scale, f.scale.plot);
        let rule = |v: f64, window: &mut Window| {
            let y = scale.at(0., v).y.round();
            let bounds = Bounds::new(point(plot.left(), y), size(plot.size.width, px(1.)));
            window.paint_quad(fill(bounds, c.chart_grid));
        };
        for (v, text) in &f.values {
            rule(*v, window);
            let at = point(plot.right() + GUTTER, scale.at(0., *v).y - TEXT_H / 2.);
            let _ = text.paint(at, TEXT_H, TextAlign::Left, None, window, cx);
        }
        if let Some(v) = self.baseline {
            rule(v, window);
        }
        for (day, text) in &f.dates {
            let end = (plot.right() - text.width()).max(plot.left());
            let x = (scale.at(*day as f64, 0.).x - text.width() / 2.)
                .max(plot.left())
                .min(end);
            let at = point(x, bounds.bottom() - TEXT_H);
            let _ = text.paint(at, TEXT_H, TextAlign::Left, None, window, cx);
        }
        if let [s] = &self.series[..] {
            if self.percent {
                self.area(s, &scale, 0., true, window);
                self.area(s, &scale, 0., false, window);
            } else {
                self.area(s, &scale, scale.lo, true, window);
            }
        }
        for s in &self.series {
            self.series(s, &scale, window);
        }
        if let Some(day) = self.day {
            let x = scale.at(day as f64, 0.).x.round();
            let bounds = Bounds::new(point(x, plot.top()), size(px(1.), plot.size.height));
            window.paint_quad(fill(bounds, c.fg_muted));
            for s in &self.series {
                if let Some((d, v)) = s.at(day) {
                    let at = scale.at(d as f64, v);
                    dot(at, px(6.), c.surf_bg, window);
                    dot(at, px(4.), s.color, window);
                }
            }
        }
        // Over the pointed day's dot, so a trade stays visible while it is read.
        let mut trades = vec![];
        if let Some(s) = self.series.first() {
            for (day, up) in &self.marks {
                if let Some(p) = s.points.iter().find(|p| p.0 >= *day) {
                    triangle(scale.at(p.0 as f64, p.1), *up, &c, window);
                    trades.push(p.0);
                }
            }
        }
        let (cursor, days, hitbox) = (self.cursor.clone(), self.days.clone(), f.hitbox);
        window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, cx| {
            if phase != DispatchPhase::Bubble {
                return;
            }
            let over = hitbox.is_hovered(window);
            let at = scale.day(ev.position.x);
            let reach = scale.day(ev.position.x + TRADE) - at;
            let day = over.then(|| pointed(&days, &trades, at, reach)).flatten();
            cursor.update(cx, |k, cx| {
                if day.is_some() || !k.keys {
                    k.set(day, false, cx);
                }
            });
        });
        let cursor = self.cursor.clone();
        window.on_mouse_event(move |_: &MouseExitEvent, _, _, cx| {
            cursor.update(cx, |k, cx| {
                if !k.keys {
                    k.set(None, false, cx);
                }
            });
        });
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    fn series(points: &[(&str, f64)]) -> Series {
        Series::new(
            "",
            hsla(0., 0., 0., 1.),
            points.iter().map(|(d, v)| (d.to_string(), *v)),
        )
    }

    fn words(first: &str, last: &str, n: usize) -> Vec<String> {
        let day = |d| number(d).unwrap();
        dates(day(first), day(last), n).into_iter().map(|d| d.1).collect()
    }

    #[test]
    fn the_value_lines_are_three_round_steps() {
        assert_eq!(steps(390_000., 510_000., false), [400_000., 450_000., 500_000.]);
        assert_eq!(steps(-6.4, 86.4, false), [25., 50., 75.]);
        assert_eq!(steps(173.2, 181., false), [175., 177.5, 180.]);
        assert_eq!(steps(-31., 116., false), [0., 50., 100.]);
        assert_eq!(steps(-5., 36., false), [10., 20., 30.]);
        assert_eq!(steps(-5., 36., true), [0., 10., 20.]);
        assert!(steps(5., 5., false).is_empty());
        for (lo, hi) in [
            (1., 9.9),
            (0.3, 1.3),
            (173.2, 181.),
            (-0.02, 0.013),
            (99_000., 1_020_000.),
        ] {
            let s = steps(lo, hi, false);
            assert_eq!(s.len(), 3, "{lo} to {hi}");
            assert!(s[0] >= lo && s[2] <= hi, "{lo} to {hi}");
        }
    }

    #[test]
    fn a_log_scale_has_equal_heights_for_equal_percentages() {
        let near = |a: f64, b: f64| (a - b).abs() < 1e-6;
        let plot = Bounds::new(point(px(0.), px(0.)), size(px(100.), px(240.)));
        let (first, last) = (0, 10);
        let scale = |lo, hi, log| Scale {
            plot,
            first,
            last,
            lo,
            hi,
            log,
        };
        let y = |s: &Scale, v| f64::from(s.at(0., v).y);
        assert!((y(&scale(10., 1000., true), 100.) - 120.).abs() < 0.01);
        assert!((y(&scale(10., 1000., false), 505.) - 120.).abs() < 0.01);
        // 8% of the height above and below, also where 8% of the span would go under 0.
        let (lo, hi) = log_range([10., 1000.]).unwrap();
        assert!(lo > 0. && near(lo * hi, 10_000.));
        assert!(near((10. / lo).ln(), 100f64.ln() * 0.08));
        let (lo, hi) = log_range([100., 100.]).unwrap();
        assert!(hi / lo > 1.02);
        assert_eq!(log_range([0., 5.]), None);
        assert_eq!(log_range([]), None);
    }

    #[test]
    fn a_log_scale_has_three_round_value_lines() {
        let is = |lo, hi, want: [f64; 3]| {
            let got = log_steps(lo, hi);
            let same = got.len() == 3 && got.iter().zip(want).all(|(a, b)| (a / b - 1.).abs() < 1e-9);
            assert!(same, "{lo} to {hi}: {got:?}");
        };
        is(9., 1100., [10., 100., 1000.]);
        is(0.4, 6., [0.5, 2., 5.]);
        is(47., 213., [50., 100., 200.]);
        // Too short for three of 1, 2 and 5.
        is(60., 230., [100., 150., 200.]);
        is(173.2, 181., [175., 177.5, 180.]);
    }

    #[test]
    fn a_trade_close_to_the_mouse_is_the_pointed_day() {
        let days = [10, 11, 14, 21, 30];
        assert_eq!(pointed(&days, &[14, 21], 12.4, 2.), Some(14));
        assert_eq!(pointed(&days, &[14, 21], 12.4, 1.), Some(11));
        assert_eq!(pointed(&days, &[14, 21], 18., 5.), Some(21));
        assert_eq!(pointed(&days, &[], 29., 5.), Some(30));
        assert_eq!(pointed(&[], &[], 29., 5.), None);
    }

    #[test]
    fn equal_values_and_tiny_changes_do_not_fill_the_height() {
        let (lo, hi) = range([100., 100.], false).unwrap();
        assert!((hi - lo - 2.32).abs() < 1e-9 && (hi + lo - 200.).abs() < 1e-9);
        let (lo, hi) = range([100., 100.1], false).unwrap();
        assert!(hi - lo > 2.3);
        assert_eq!(range([0., 0.], false), Some((-1.16, 1.16)));
        assert_eq!(range([], false), None);
        assert_eq!(range([100., 200.], false), Some((92., 208.)));
    }

    #[test]
    fn dates_are_worded_by_the_length_of_the_period() {
        assert_eq!(words("2026-11-22", "2026-12-22", 3), ["22 Nov", "7 Dec", "22 Dec"]);
        assert_eq!(
            words("2025-12-22", "2026-12-22", 5),
            ["Dec", "Mar", "Jun", "Sep", "Dec"]
        );
        assert_eq!(
            words("2024-12-22", "2026-12-22", 3),
            ["Dec 2024", "Dec 2025", "Dec 2026"]
        );
        assert_eq!(words("2024-06-01", "2026-12-22", 5), ["2024", "2025", "2026"]);
        assert_eq!(words("2026-08-01", "2026-11-20", 5), ["Aug", "Sep", "Oct", "Nov"]);
        assert_eq!(words("2026-12-21", "2026-12-22", 5), ["21 Dec", "22 Dec"]);
        assert_eq!(words("2026-12-22", "2026-12-22", 5), ["22 Dec"]);
    }

    #[test]
    fn the_nearest_day_and_the_keys_land_on_days_with_values() {
        let days = [10, 11, 14, 21, 30];
        let near = |at| nearest(&days, at).map(|i| days[i]);
        assert_eq!(near(-5.), Some(10));
        assert_eq!(near(12.4), Some(11));
        assert_eq!(near(12.5), Some(11));
        assert_eq!(near(12.6), Some(14));
        assert_eq!(near(99.), Some(30));
        assert_eq!(nearest(&[], 1.), None);
        assert_eq!(walk(&days, None, -1), Some(30));
        assert_eq!(walk(&days, Some(14), -1), Some(11));
        assert_eq!(walk(&days, Some(30), 1), Some(30));
        assert_eq!(walk(&days, Some(14), 7), Some(21));
        assert_eq!(walk(&days, Some(21), 7), Some(30));
        assert_eq!(walk(&days, Some(30), -7), Some(21));
        assert_eq!(walk(&[], None, 1), None);
    }

    #[test]
    fn more_than_a_week_without_data_is_a_hole() {
        let s = series(&[
            ("2026-03-02", 1.),
            ("2026-03-09", 2.),
            ("2026-03-17", 3.),
            ("2026-03-18", 4.),
        ]);
        let lens: Vec<usize> = runs(&s.points).map(<[_]>::len).collect();
        assert_eq!(lens, [2, 2]);
        let day = |d| number(d).unwrap();
        assert_eq!(s.at(day("2026-03-16")), Some((day("2026-03-09"), 2.)));
        assert_eq!(s.at(day("2026-03-01")), None);
    }

    #[test]
    fn a_reading_is_the_change_since_the_first_day() {
        let s = series(&[("2026-03-04", 150.), ("2026-03-02", 200.), ("2026-03-03", 210.)]);
        let end = s.read(None).unwrap();
        assert_eq!(
            (end.day, end.value, end.change, end.pct),
            (None, 150., -50., Some(-25.))
        );
        let day = number("2026-03-03");
        let at = s.read(day).unwrap();
        assert_eq!((at.day, at.value, at.change, at.pct), (day, 210., 10., Some(5.)));
        let one = series(&[("2026-03-02", 200.)]).read(None).unwrap();
        assert_eq!((one.value, one.change), (200., 0.));
        assert_eq!(series(&[]).read(None), None);
    }

    #[test]
    fn the_area_around_zero_is_cut_where_the_line_crosses_it() {
        let run = [(0, 2.), (4, -2.)];
        assert_eq!(one_side(&run, 0., true), [(0., 2.), (2., 0.), (4., 0.)]);
        assert_eq!(one_side(&run, 0., false), [(0., 0.), (2., 0.), (4., -2.)]);
    }
}
