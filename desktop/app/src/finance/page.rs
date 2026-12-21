// The page pieces Travel, Finance, Usage and Settings share, after web's PageHeader, SectionHeader,
// SegmentedControl, Button, IconButton, SettingsRow and EmptyState.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::tokens::Colors;
use crate::theme::{icons, tokens};

pub const INSET: Pixels = px(16.);
const H_BUTTON: Pixels = px(22.);

pub fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    svg().path(icons::path(name)).size(size).flex_none().text_color(color)
}

// The 35px header: an optional lead (a back button), the 16px semibold title, then the actions at the end.
pub fn header(lead: Option<AnyElement>, title: impl Into<SharedString>, end: Vec<AnyElement>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_HEADER)
        .px(INSET)
        .children(lead)
        .child(
            div()
                .flex_none()
                .max_w(px(480.))
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_size(tokens::TEXT_TITLE)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(c.fg)
                .child(title.into()),
        )
        .child(
            div()
                .flex()
                .flex_1()
                .min_w_0()
                .items_center()
                .justify_end()
                .gap(tokens::SPACE_6)
                .children(end),
        )
}

// The scrolling body: sections 16px apart on the page inset, at most 1152px wide.
pub fn body(id: impl Into<ElementId>, children: impl IntoIterator<Item = AnyElement>) -> Stateful<Div> {
    div().id(id).flex_1().min_h_0().overflow_y_scroll().child(
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .w_full()
            .max_w(px(1152.))
            .pt(tokens::SPACE_8)
            .px(INSET)
            .pb(px(48.))
            .children(children),
    )
}

// A section: its header 12px below the one before, then its rows.
pub fn section(head: impl IntoElement) -> Div {
    div().flex().flex_col().mt(tokens::SPACE_12).child(head)
}

pub fn count_pill(n: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .h(px(18.))
        .min_w(px(18.))
        .px(tokens::SPACE_6)
        .rounded(px(9.))
        .bg(c.list_selected)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg)
        .child(n.into())
}

// The 22px section header: a chevron when it folds, the 11px semibold label, muted meta, then the count.
pub fn section_head(
    id: impl Into<ElementId>,
    label: &str,
    count: Option<String>,
    meta: Option<AnyElement>,
    open: Option<bool>,
    c: &Colors,
) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(tokens::H_TREE)
        .when(open.is_some(), |d| d.cursor_pointer())
        .child(
            div()
                .flex()
                .flex_1()
                .min_w_0()
                .items_center()
                .children(open.map(|o| {
                    div().w(INSET).flex().flex_none().child(icon(
                        if o { "chevron-down" } else { "chevron-right" },
                        px(14.),
                        c.fg,
                    ))
                }))
                .child(
                    div()
                        .text_size(tokens::TEXT_META)
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(c.fg)
                        .child(label.to_uppercase()),
                ),
        )
        .children(meta.map(|m| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .whitespace_nowrap()
                .child(m)
        }))
        .children(count.map(|n| count_pill(n, c)))
}

pub fn seg_track(items: impl IntoIterator<Item = Stateful<Div>>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .h(tokens::H_CONTROL)
        .p(tokens::SPACE_2)
        .gap(tokens::SPACE_2)
        .rounded(tokens::R_CONTROL)
        .bg(c.list_hover)
        .children(items)
}

pub fn seg_thumb(c: &Colors) -> Hsla {
    c.list_hover.blend(c.fg.opacity(0.12))
}

pub fn seg_item(id: impl Into<ElementId>, label: impl Into<SharedString>, on: bool, c: &Colors) -> Stateful<Div> {
    let fg = c.fg;
    div()
        .id(id)
        .flex()
        .items_center()
        .justify_center()
        .px(tokens::SPACE_8)
        .rounded(px(3.))
        .text_size(tokens::TEXT_SMALL)
        .whitespace_nowrap()
        .when(on, |d| d.bg(seg_thumb(c)).text_color(c.fg))
        .when(!on, |d| d.text_color(c.fg_muted).hover(move |d| d.text_color(fg)))
        .child(label.into())
}

// A 22px button: filled with the accent when primary, else the quiet grey fill.
pub fn button(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    lead: Option<&str>,
    primary: bool,
    c: &Colors,
) -> Stateful<Div> {
    let (bg, fg) = if primary {
        (c.accent_fill, c.on_accent)
    } else {
        (c.list_selected, c.fg)
    };
    let hover = bg.blend(c.fg.opacity(0.08));
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(H_BUTTON)
        .px(tokens::SPACE_6)
        .rounded(tokens::R_CONTROL)
        .bg(bg)
        .hover(move |d| d.bg(hover))
        .text_size(tokens::TEXT_SMALL)
        .text_color(fg)
        .whitespace_nowrap()
        .children(lead.map(|n| icon(n, px(14.), fg)))
        .child(label.into())
}

// A 20px icon button that shows its fill on hover.
pub fn icon_button(id: impl Into<ElementId>, name: &str, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(20.))
        .rounded(tokens::R_CONTROL)
        .hover(move |d| d.bg(hover))
        .child(icon(name, px(16.), c.fg))
}

// A 28px row as web's SettingsRow: the label, then a control or a chevron at the end.
pub fn nav_row(id: impl Into<ElementId>, label: impl Into<SharedString>, selected: bool, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .h(tokens::H_NAV)
        .px(INSET)
        .rounded(tokens::R_CONTROL)
        .when(selected, |d| d.bg(c.list_selected))
        .when(!selected, |d| d.hover(move |d| d.bg(hover)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_color(c.fg)
                .child(label.into()),
        )
}

pub fn chevron(c: &Colors) -> Svg {
    icon("chevron-right", px(14.), c.fg_muted)
}

pub fn empty_line(text: impl Into<SharedString>, c: &Colors) -> Div {
    div().py(tokens::SPACE_8).text_color(c.fg_muted).child(text.into())
}

pub fn meta(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .whitespace_nowrap()
        .child(text.into())
}

// A menu that drops below its trigger's end; put it as a child of the `relative` wrapper around the trigger.
pub fn menu(items: impl IntoIterator<Item = Stateful<Div>>, c: &Colors) -> impl IntoElement {
    deferred(
        div()
            .absolute()
            .top(px(24.))
            .right_0()
            .flex()
            .flex_col()
            .min_w(px(180.))
            .p(tokens::SPACE_4)
            .rounded(tokens::R_MENU)
            .border_1()
            .border_color(c.border)
            .bg(c.surf_overlay)
            .shadow_lg()
            .occlude()
            .children(items),
    )
    .with_priority(1)
}

pub fn menu_item(id: impl Into<ElementId>, lead: &str, label: impl Into<SharedString>, c: &Colors) -> Stateful<Div> {
    let hover = c.list_focus_selected;
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_CONTROL)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .hover(move |d| d.bg(hover))
        .text_color(c.fg)
        .whitespace_nowrap()
        .child(icon(lead, px(16.), c.fg))
        .child(label.into())
}

// A 28px list row as web's ListRow: a muted icon, the label with its muted description on the same line, then the
// trailing pieces. It spans the page inset so its hover fill reaches the pane edges.
pub fn list_row(
    id: impl Into<ElementId>,
    lead: Option<&str>,
    label: impl Into<SharedString>,
    desc: Option<AnyElement>,
    trail: Vec<AnyElement>,
    c: &Colors,
) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id)
        .flex()
        .items_center()
        .min_h(tokens::H_NAV)
        .mx(-INSET)
        .px(INSET)
        .hover(move |d| d.bg(hover))
        .children(lead.map(|n| div().mr(tokens::SPACE_6).child(icon(n, px(16.), c.fg_muted))))
        .child(
            div()
                .flex()
                .flex_1()
                .min_w_0()
                .items_baseline()
                .overflow_hidden()
                .whitespace_nowrap()
                .child(div().flex_none().text_color(c.fg).child(label.into()))
                .children(desc.map(|d| {
                    div()
                        .flex()
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .pl(tokens::SPACE_6)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(d)
                })),
        )
        .when(!trail.is_empty(), |d| {
            d.child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .pl(tokens::SPACE_6)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .children(trail),
            )
        })
}

// The chart and gain/loss colours from tokens.css, for the theme `c` belongs to.
pub struct Marks {
    pub grid: Hsla,
    pub one: Hsla,
    pub six: Hsla,
    pub gain: Hsla,
    pub loss: Hsla,
}

pub fn marks(c: &Colors) -> Marks {
    let dark = c.surf_bg.l < 0.5;
    let pick = |d: u32, l: u32| -> Hsla { rgb(if dark { d } else { l }).into() };
    Marks {
        grid: pick(0x3a3a3a, 0xdcdcdc),
        one: pick(0x3987e5, 0x2a78d6),
        six: pick(0x9085e9, 0x6250d6),
        gain: pick(0x3fb950, 0x1a7f37),
        loss: pick(0xf47067, 0xc4362c),
    }
}

pub struct Series {
    pub label: String,
    pub color: Hsla,
    pub points: Vec<(String, f64)>,
}

// Web's LineChart: the lines over the days, a baseline, each series' name at its last value, the high and low on
// the right and the first and last day below.
pub fn line_chart(
    series: Vec<Series>,
    baseline: Option<f64>,
    format: fn(f64) -> String,
    day_text: fn(&str) -> String,
    c: &Colors,
) -> Div {
    let mut days: Vec<String> = series
        .iter()
        .flat_map(|s| s.points.iter().map(|p| p.0.clone()))
        .collect();
    days.sort();
    days.dedup();
    if days.is_empty() {
        return empty_line("No values in this range", c);
    }
    let values: Vec<f64> = series
        .iter()
        .flat_map(|s| s.points.iter().map(|p| p.1))
        .chain(baseline)
        .collect();
    let lo = values.iter().copied().fold(f64::MAX, f64::min);
    let hi = values.iter().copied().fold(f64::MIN, f64::max);
    let span = if hi > lo { hi - lo } else { 1.0 };
    let yf = move |v: f64| (95.0 - (v - lo) / span * 90.0) / 100.0;
    let n = days.len();
    let xf = {
        let days = days.clone();
        move |d: &str| {
            let i = days.iter().position(|x| x == d).unwrap_or(0);
            if n > 1 { i as f64 / (n - 1) as f64 } else { 0.5 }
        }
    };
    let h = px(140.);
    let grid = marks(c).grid;
    let base_y = yf(baseline.unwrap_or(lo));
    let lines: Vec<(Hsla, Vec<(f64, f64)>)> = series
        .iter()
        .map(|s| (s.color, s.points.iter().map(|(d, v)| (xf(d), yf(*v))).collect()))
        .collect();
    let area = canvas(
        |_, _, _| {},
        move |b, _, window, _| {
            let (w, hh) = (f32::from(b.size.width), f32::from(b.size.height));
            let at = |x: f64, y: f64| point(b.origin.x + px(x as f32 * w), b.origin.y + px(y as f32 * hh));
            let mut base = PathBuilder::stroke(px(1.));
            base.move_to(at(0.0, base_y));
            base.line_to(at(1.0, base_y));
            if let Ok(p) = base.build() {
                window.paint_path(p, grid);
            }
            for (color, pts) in &lines {
                if pts.len() < 2 {
                    continue;
                }
                let mut p = PathBuilder::stroke(px(2.));
                p.move_to(at(pts[0].0, pts[0].1));
                for (x, y) in pts.iter().skip(1) {
                    p.line_to(at(*x, *y));
                }
                if let Ok(path) = p.build() {
                    window.paint_path(path, *color);
                }
            }
        },
    )
    .size_full();
    // End labels sit at their series' last value, pushed at least 13% apart.
    let mut ends: Vec<(f64, &Series)> = series
        .iter()
        .filter(|s| !s.label.is_empty())
        .filter_map(|s| s.points.last().map(|p| (yf(p.1) * 100.0, s)))
        .collect();
    ends.sort_by(|a, b| a.0.total_cmp(&b.0));
    for k in 1..ends.len() {
        ends[k].0 = ends[k].0.max(ends[k - 1].0 + 13.0);
    }
    let labels = ends.into_iter().map(|(y, s)| {
        div()
            .absolute()
            .top(relative((y / 100.0) as f32))
            .mt(px(-8.))
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_2)
            .rounded(tokens::R_CONTROL)
            .text_size(tokens::TEXT_META)
            .text_color(c.fg_muted)
            .whitespace_nowrap()
            .child(div().size(px(8.)).rounded(px(4.)).bg(s.color))
            .child(s.label.clone())
    });
    let axis = |d: Div| {
        d.text_size(tokens::TEXT_META)
            .text_color(c.fg_muted)
            .whitespace_nowrap()
    };
    div()
        .flex()
        .items_start()
        .gap(tokens::SPACE_6)
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .gap(tokens::SPACE_4)
                .child(div().h(h).child(area))
                .child(
                    axis(div())
                        .flex()
                        .justify_between()
                        .child(day_text(&days[0]))
                        .child(day_text(&days[n - 1])),
                ),
        )
        .when(series.iter().any(|s| !s.label.is_empty()), |d| {
            d.child(div().relative().h(h).min_w(px(54.)).children(labels))
        })
        .child(
            axis(div())
                .flex()
                .flex_col()
                .justify_between()
                .items_end()
                .h(h)
                .child(format(hi))
                .child(format(lo)),
        )
}

// "Dec 21, 2026" for a YYYY-MM-DD day.
pub fn long_day(day: &str) -> String {
    day.parse::<jiff::civil::Date>()
        .map(|d| d.strftime("%b %-d, %Y").to_string())
        .unwrap_or_else(|_| day.to_string())
}
