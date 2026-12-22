// Dividends and fees, behind Portfolio: a bar per year, then what every holding paid.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::FinanceData;
use super::portfolio::today;
use super::rules::{InstrumentDividends, YearTotals, dividends_and_fees, jround};
use super::table::number;
use super::view::{nb, nok, note, section};
use crate::hub::now_ms;
use crate::hub::time::day_text;
use crate::hub::wiki::index::plural;
use crate::theme::kit::Tip as _;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const YEARS: i32 = 6;
const BARS_H: f32 = 160.;

// The last six years up to `this` from the first that has something, with a year without anything as zeros.
fn last_years(years: &[YearTotals], this: i32) -> Vec<YearTotals> {
    let of = |n: i32| years.iter().find(|y| y.year == n.to_string()).cloned();
    (this - YEARS + 1..=this)
        .skip_while(|n| of(*n).is_none())
        .map(|n| {
            of(n).unwrap_or_else(|| YearTotals {
                year: n.to_string(),
                ..Default::default()
            })
        })
        .collect()
}

// What the mouse gets to read on a year.
fn costs(y: &YearTotals) -> String {
    let interest = (jround(y.interest_nok) != 0.0).then(|| format!("interest {}", nok(Some(y.interest_nok))));
    let parts = [
        Some(format!("Tax {}", nok(Some(y.tax_nok)))),
        Some(format!("fees {}", nok(Some(y.fees_nok)))),
        interest,
    ];
    parts.into_iter().flatten().collect::<Vec<_>>().join(", ")
}

// The year's sum over its bar, and the year under it. The columns touch, so their lower edges make one line.
fn year_bars(years: &[YearTotals], c: &Colors) -> Div {
    let top = years.iter().map(|y| y.dividends_nok).fold(1.0, f64::max);
    let columns = years.iter().map(|y| {
        let h = (y.dividends_nok.max(0.0) / top) as f32 * BARS_H;
        div()
            .id(SharedString::from(format!("fn-year-{}", y.year)))
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .justify_end()
            .items_center()
            .child(
                div()
                    .pb(tokens::SPACE_4)
                    .whitespace_nowrap()
                    .text_color(c.fg_strong)
                    .child(nb(jround(y.dividends_nok), 0, 0)),
            )
            .child(
                div()
                    .w(px(56.))
                    .max_w(relative(0.8))
                    .h(px(h))
                    .rounded_t(px(4.))
                    .bg(c.chart1),
            )
            .child(div().w_full().h(px(1.)).bg(c.chart_grid))
            .child(
                div()
                    .pt(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(y.year.clone()),
            )
            .tip(costs(y))
    });
    div().flex().w_full().children(columns)
}

impl Finance {
    pub(super) fn dividends_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let all = dividends_and_fees(d);
        if all.years.is_empty() {
            return kit::empty("No dividends or fees", &c).into_any_element();
        }
        let this: i32 = today().get(..4).and_then(|y| y.parse().ok()).unwrap_or_default();
        let years = last_years(&all.years, this);
        let bars = (!years.is_empty()).then(|| {
            let missing = (!all.note.is_empty()).then(|| note(all.note.clone(), &c).p_0());
            let body = div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_8)
                .child(year_bars(&years, &c))
                .children(missing);
            kit::group(section("Dividends per year, NOK", None, &c), body)
        });
        let n = all.by_instrument.len();
        let shown = if self.all_rows { n } else { n.min(kit::FOLD) };
        let holdings = (n > 0).then(|| {
            let mut rows: Vec<AnyElement> = vec![];
            for i in &all.by_instrument[..shown] {
                rows.push(self.dividend_row(i, cx).into_any_element());
            }
            if shown < n {
                rows.push(self.all_row(n, cx).into_any_element());
            }
            kit::group(
                section("Per holding, all years", None, &c),
                kit::list(rows, kit::ROW_PAD, &c),
            )
        });
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .children(bars)
            .children(holdings)
            .into_any_element()
    }

    fn dividend_row(&self, i: &InstrumentDividends, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let name = if i.name.is_empty() { &i.symbol } else { &i.name };
        let last = day_text(&i.last_date, now_ms());
        let row = div()
            .id(SharedString::from(format!("fn-div-{}{}", i.symbol, i.name)))
            .flex()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(px(52.))
            .px(kit::ROW_PAD)
            .child(kit::lines(
                name.clone(),
                Some(format!("{}, last {last}", plural(i.count, "payment"))),
                &c,
            ))
            .child(
                div()
                    .flex_none()
                    .child(number(nok(Some(i.dividends_nok)), c.fg_strong, None, &c)),
            );
        self.to_stock(row, &i.symbol, cx)
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    #[test]
    fn a_year_without_dividends_keeps_its_place() {
        let year = |year: &str, dividends_nok| YearTotals {
            year: year.into(),
            dividends_nok,
            ..Default::default()
        };
        let sums = |years: &[YearTotals], this| -> Vec<(String, f64)> {
            let years = last_years(years, this);
            years.into_iter().map(|y| (y.year, y.dividends_nok)).collect()
        };
        let of = |y: &str, n: f64| (y.to_string(), n);
        // Newest first, as `dividends_and_fees` gives them.
        let paid = [year("2026", 30.0), year("2024", 10.0), year("2019", 5.0)];
        assert_eq!(sums(&paid, 2026), [of("2024", 10.0), of("2025", 0.0), of("2026", 30.0)]);
        assert_eq!(sums(&paid[2..], 2024)[0], of("2019", 5.0));
        assert_eq!(sums(&paid[2..], 2024).len(), 6);
        assert!(sums(&paid[2..], 2026).is_empty());
    }

    #[test]
    fn a_year_says_its_tax_and_fees() {
        let mut y = YearTotals {
            tax_nok: 120.4,
            fees_nok: 35.0,
            ..Default::default()
        };
        assert_eq!(costs(&y), "Tax 120 NOK, fees 35 NOK");
        y.interest_nok = 42.0;
        assert_eq!(costs(&y), "Tax 120 NOK, fees 35 NOK, interest 42 NOK");
    }
}
