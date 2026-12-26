// The chart page's examples: the eight cases every chart must handle, and the small line of a row.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Design;
use crate::finance::rules::add_days;
use crate::finance::view::{chart_color, nb, pct1, tone};
use crate::theme::chart::{self, Chart, Series};
use crate::theme::{Colors, Theme, kit, tokens};

pub const EXAMPLES: usize = 8;

const START: &str = "2025-12-22";

// Made-up closes over a year, every third day: a wave around a straight line from `from` to `to`.
fn wave(from: f64, to: f64, swing: f64) -> Vec<(String, f64)> {
    (0..=121i32)
        .map(|i| {
            let at = f64::from(i) / 121.0;
            let bend = (at * 19.0).sin() + (at * 47.0).sin() / 2.0;
            // The wave starts and ends on the line.
            let v = from + (to - from) * at + swing * bend * (at * std::f64::consts::PI).sin();
            (add_days(START, i64::from(i) * 3), v)
        })
        .collect()
}

fn number(v: f64) -> String {
    nb(v, 0, 2)
}

// A chart of one series under its number, as Finance shows it.
fn single(d: &Design, i: usize, line: Series, more: fn(Chart) -> Chart, cx: &App) -> Div {
    let c = Theme::of(cx).c;
    let head = line.read(d.charts[i].read(cx).day()).map(|r| {
        chart::head(
            nb(r.value, 2, 2),
            r.pct.map(|p| (pct1(p), tone(Some(r.change), &c))),
            r.day.map_or_else(|| "past year".to_string(), chart::day_text),
            &c,
        )
    });
    let id = ("ds-chart", i);
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_12)
        .children(head)
        .child(more(chart::chart(id, &d.charts[i], vec![line], number)))
}

fn example(name: &'static str, body: impl IntoElement, c: &Colors) -> Div {
    kit::group(kit::section(name, c), body)
}

pub fn charts(d: &Design, cx: &mut Context<Design>) -> AnyElement {
    let c = Theme::of(cx).c;
    let plain = |chart: Chart| chart;
    let rising = wave(140.0, 182.0, 9.0);
    let falling = wave(182.0, 141.0, 9.0);
    let mut holed = wave(140.0, 171.0, 9.0);
    holed.drain(50..68);
    let one = vec![(START.to_string(), 140.0)];
    let index = Series::new("Index", c.chart2, wave(0.0, 9.0, 3.0));
    let fund = Series::new("Fund", c.chart1, wave(0.0, 14.0, 4.0));
    let around = Series::new("", c.chart1, wave(0.0, -2.0, 6.0));
    let traded = Series::new("", c.fg_muted, rising.clone());
    let sparks = [Some(true), Some(false), None].map(|up| {
        let closes: Vec<f64> = if up == Some(false) { &falling } else { &rising }
            .iter()
            .map(|p| p.1)
            .collect();
        chart::spark(&closes, up, &c)
    });
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_24)
        .child(example(
            "Rising",
            single(d, 0, Series::new("", chart_color(Some(1.0), &c), rising), plain, cx),
            &c,
        ))
        .child(example(
            "Falling",
            single(d, 1, Series::new("", chart_color(Some(-1.0), &c), falling), plain, cx),
            &c,
        ))
        .child(example(
            "Two series",
            chart::chart(("ds-chart", 2usize), &d.charts[2], vec![fund, index], pct1).percent(),
            &c,
        ))
        .child(example(
            "With a gap",
            single(d, 3, Series::new("", c.chart1, holed), plain, cx),
            &c,
        ))
        .child(example(
            "One point",
            single(d, 4, Series::new("", c.chart1, one), plain, cx),
            &c,
        ))
        .child(example(
            "No values",
            single(d, 5, Series::new("", c.chart1, vec![]), plain, cx),
            &c,
        ))
        .child(example(
            "Percent around 0",
            chart::chart(("ds-chart", 6usize), &d.charts[6], vec![around], pct1).percent(),
            &c,
        ))
        .child(example(
            "With trades",
            single(
                d,
                7,
                traded,
                |chart| {
                    chart.marks([
                        (add_days(START, 60), true),
                        (add_days(START, 190), true),
                        (add_days(START, 280), false),
                    ])
                },
                cx,
            ),
            &c,
        ))
        .child(example(
            "In a row",
            div().flex().gap(tokens::SPACE_24).children(sparks),
            &c,
        ))
        .into_any_element()
}
