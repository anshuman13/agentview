// Returns, behind Portfolio: the return beside two indexes, what was gained and lost, and the gain per holding.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{INDEXES, periods};
use crate::finance::data::FinanceData;
use crate::finance::market::{
    GainBar, Line, Period, cut, gain_bars, period_from, realised_gain, realised_in, rebased, tax_estimate,
};
use crate::finance::rules::{holding_rows, trade_gap};
use crate::finance::view::{nok, pct1, section, signed_nok, stat, stats, today, tone};
use crate::finance::{Finance, page};
use crate::format::plural;
use crate::theme::chart::{self, Series};
use crate::theme::kit::Tip as _;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{day_text, now_ms};

// The `n` holdings that gained or lost most, still from the best to the worst.
fn largest(mut bars: Vec<GainBar>, n: usize) -> Vec<GainBar> {
    bars.sort_by(|a, b| b.gain_nok.abs().total_cmp(&a.gain_nok.abs()));
    bars.truncate(n);
    bars.sort_by(|a, b| b.gain_nok.total_cmp(&a.gain_nok));
    bars
}

// Where 0 lies between the lowest and the highest of some values, and how long a bar of 1 is, in parts of the width.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Zero {
    at: f64,
    one: f64,
}

impl Zero {
    fn of(values: impl IntoIterator<Item = f64>) -> Self {
        let (lo, hi) = values
            .into_iter()
            .fold((0.0_f64, 0.0_f64), |(lo, hi), v| (lo.min(v), hi.max(v)));
        let span = hi - lo;
        if span <= 0.0 {
            return Self { at: 0.0, one: 0.0 };
        }
        Self {
            at: -lo / span,
            one: 1.0 / span,
        }
    }

    // A row's bar: a gain to the right of the line and a loss to its left.
    fn bar(self, value: f64, c: &Colors) -> Div {
        let line = div()
            .absolute()
            .top_0()
            .bottom_0()
            .left(relative(self.at as f32))
            .w(px(1.))
            .bg(page::marks(c).grid);
        let bar = div()
            .absolute()
            .top(px(3.))
            .h(px(12.))
            .w(relative((value.abs() * self.one) as f32))
            .bg(tone(Some(value), c))
            .when(value >= 0.0, |d| d.left(relative(self.at as f32)).rounded_r(px(4.)))
            .when(value < 0.0, |d| {
                d.right(relative(1.0 - self.at as f32)).rounded_l(px(4.))
            });
        div().relative().flex_1().h(px(18.)).child(line).child(bar)
    }
}

impl Finance {
    pub(super) fn returns_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let today = today();
        let p = Period::new(&d.snapshots, self.range, &today);
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(self.lines_el(&p, &today, cx))
            .children(self.gains_el(d, &p, &today, cx))
            .children(self.gain_bars_el(d, cx))
            .into_any_element()
    }

    fn lines_el(&self, p: &Period, today: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let first = p.values.first().map(|b| b.day.clone());
        let from = first.or_else(|| period_from(self.range, today));
        let mut all = vec![Line {
            key: "Portfolio".into(),
            points: p.line.points.clone(),
        }];
        all.extend(INDEXES.iter().map(|(symbol, name)| Line {
            key: (*name).into(),
            points: cut(self.closes(symbol), from.as_deref()),
        }));
        let lines = rebased(&all, "All", today);
        let missing: Vec<&str> = lines
            .iter()
            .filter(|l| l.points.len() < 2)
            .map(|l| l.key.as_str())
            .collect();
        let series: Vec<Series> = lines
            .iter()
            .zip([c.chart1, c.chart2, c.chart3])
            .filter(|(l, _)| l.points.len() > 1)
            .map(|(l, color)| {
                let points = l.points.iter().map(|p| (p.day.clone(), p.close - 100.0));
                Series::new(l.key.clone(), color, points)
            })
            .collect();
        let own = lines[0].points.len() > 1;
        let source = if p.is_twr() {
            "Time-weighted return, deposits excluded"
        } else {
            "NOK value, deposits count as gains"
        };
        let picker = self.seg(
            "fn-rrange",
            &periods(),
            self.range,
            |f, v, cx| {
                f.range = v;
                cx.notify();
            },
            cx,
        );
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .children((!series.is_empty()).then(|| chart::chart("fn-returns", &self.chart, series, pct1).percent()))
            .child(picker)
            .when(own, |d| d.child(kit::note_line(source, &c).p_0()))
            .when(!missing.is_empty(), |d| {
                d.child(kit::note_line(format!("No history for {} yet", missing.join(" and ")), &c).p_0())
            })
    }

    // What was realised, what is not yet, the largest drop of the period and the tax on it all. Four fit in one row. A
    // number that is not known is left out, since 0 would read as no gain.
    fn gains_el(&self, d: &FinanceData, p: &Period, today: &str, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let rows = holding_rows(d, "value");
        let gains: Vec<Option<f64>> = rows.iter().map(|r| r.gain_nok).collect();
        let tax = tax_estimate(&gains);
        let unrealised = tax.gains_nok + tax.losses_nok;
        let drop = p.drawdown();
        let days = drop
            .peak_day
            .as_deref()
            .zip(drop.trough_day.as_deref())
            .map(|(from, to)| {
                let days = format!("{} to {}", day_text(from, now_ms()), day_text(to, now_ms()));
                match drop.current_pct {
                    Some(n) if n < 0.0 => format!("{days}, now {}", pct1(n)),
                    _ => days,
                }
            });
        let all = realised_gain(&d.txns);
        let year = today.get(..4).unwrap_or_default();
        // The number of the row that opens this page.
        let some_sold = !all.rows.is_empty();
        let realised = match realised_in(&d.txns, year) {
            Some(gain) => Some(stat(
                &format!("Realised in {year}"),
                signed_nok(Some(gain)),
                Some(gain),
                Some(format!("{} in all years", signed_nok(Some(all.total_nok)))),
                &c,
            )),
            None => some_sold.then(|| {
                stat(
                    "Realised, all years",
                    signed_nok(Some(all.total_nok)),
                    Some(all.total_nok),
                    None,
                    &c,
                )
            }),
        };
        let gap = rows.iter().find_map(|r| trade_gap(d, &r.symbol));
        let left_out = match (gap, all.skipped) {
            (Some(day), _) => Some(format!(
                "Trades before {} come from an IB statement",
                day_text(&day, now_ms())
            )),
            (None, 0) => None,
            (None, n) => Some(format!(
                "Realised gain leaves out {} without a known cost",
                plural(n, "sell")
            )),
        };
        let held = gains.iter().any(Option::is_some);
        let numbers: Vec<Div> = [
            realised,
            held.then(|| {
                stat(
                    "Unrealised",
                    signed_nok(Some(unrealised)),
                    Some(unrealised),
                    Some("Current holdings".into()),
                    &c,
                )
            }),
            drop.max_pct
                .map(|n| stat(&format!("Largest drop, {}", self.range), pct1(n), Some(n), days, &c)),
            held.then(|| {
                let tile = stat(
                    "Tax estimate",
                    nok(Some(tax.tax_nok)),
                    None,
                    Some("If all is sold today".into()),
                    &c,
                );
                // A tile has no id, which a tooltip needs, so the frame takes its place in the row.
                div().flex().flex_1().min_w(px(140.)).child(
                    tile.id("fn-tax")
                        .tip("22% × 1,72 of unrealised gain, without ASK and shielding"),
                )
            }),
        ]
        .into_iter()
        .flatten()
        .collect();
        if numbers.is_empty() {
            return left_out.map(|text| kit::card(&c).child(kit::note_line(text, &c)));
        }
        Some(kit::card(&c).child(stats(numbers)).children(left_out.map(|text| {
            kit::note_line(text, &c)
                .pt_0()
                .pb(tokens::SPACE_12)
                .px(tokens::SPACE_16)
        })))
    }

    fn gain_bars_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let all = gain_bars(d);
        let n = all.len();
        if n == 0 {
            return None;
        }
        let shown = if self.all_rows { n } else { kit::FOLD };
        let bars = largest(all, shown);
        let zero = Zero::of(bars.iter().map(|b| b.gain_nok));
        let mut card = kit::card(&c).py(tokens::SPACE_6);
        for b in &bars {
            let name = if b.name.is_empty() { &b.symbol } else { &b.name };
            let row = div()
                .id(SharedString::from(format!("fn-gain-{}{}", b.symbol, b.name)))
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .h(tokens::ROW_H)
                .px(kit::ROW_PAD)
                .child(kit::cut(name.clone()).flex_none().w(px(160.)).text_color(c.fg_strong))
                .child(zero.bar(b.gain_nok, &c))
                .child(kit::end(signed_nok(Some(b.gain_nok)), tone(Some(b.gain_nok), &c)));
            card = card.child(self.to_stock(row, &b.symbol, cx));
        }
        let card = card.children((bars.len() < n).then(|| self.all_row(n, cx)));
        Some(kit::group(section("Gain per holding", None, &c), card))
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    #[test]
    fn the_fold_keeps_the_largest_gains_and_losses() {
        let bar = |gain_nok: f64| GainBar {
            symbol: String::new(),
            name: String::new(),
            gain_nok,
        };
        let gains = |n| -> Vec<f64> {
            let bars = [900.0, 40.0, 5.0, -30.0, -700.0].map(bar).to_vec();
            largest(bars, n).iter().map(|b| b.gain_nok).collect()
        };
        assert_eq!(gains(3), [900.0, 40.0, -700.0]);
        assert_eq!(gains(7), [900.0, 40.0, 5.0, -30.0, -700.0]);
    }

    #[test]
    fn gains_and_losses_share_one_scale() {
        let zero = |values: &[f64]| Zero::of(values.iter().copied());
        assert_eq!(zero(&[300.0, -100.0]), Zero { at: 0.25, one: 0.0025 });
        assert_eq!(zero(&[4.0, 2.0]), Zero { at: 0.0, one: 0.25 });
        assert_eq!(zero(&[-4.0]), Zero { at: 1.0, one: 0.25 });
        assert_eq!(zero(&[0.0]), Zero { at: 0.0, one: 0.0 });
    }
}
