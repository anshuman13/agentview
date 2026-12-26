// Home, behind Overview: what of it is yours, the monthly payment, and the loan down to 0 with What if. What if is kept
// only while the page is open.
use gpui_kit::component::Sizable;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::edit::{Edit, amount};
use super::rules::{Loan, loan, loan_days, months_on, mortgage_split};
use crate::finance::Finance;
use crate::finance::data::{Mortgage, PersonalData};
use crate::finance::view::{empty_with, nb, nok, section, stat, stats, today, whole};
use crate::format::plural;
use crate::theme::Colors;
use crate::theme::chart::{self, Part, Series};
use crate::theme::{Theme, kit, tokens};
use crate::time::{day_text, now_ms};

const OWN: &str = "own";
const EXTRAS: [(&str, &str); 5] = [
    ("0", "0"),
    ("1000", "1 000"),
    ("2500", "2 500"),
    ("5000", "5 000"),
    (OWN, "Other"),
];
const POINTS: [(&str, &str); 4] = [("-1", "−1"), ("0", "0"), ("1", "+1"), ("2", "+2")];

// The chosen extra payment and change of the rate, as the keys of `EXTRAS` and `POINTS`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct WhatIf {
    extra: &'static str,
    points: &'static str,
}

impl Default for WhatIf {
    fn default() -> Self {
        Self {
            extra: "0",
            points: "0",
        }
    }
}

// An extra payment, read as the forms read an amount, also with NOK after it; 0 for what is no amount to pay.
fn kroner(text: &str) -> f64 {
    let text = text.trim().trim_end_matches("NOK");
    amount(text).unwrap_or(0.0).max(0.0)
}

// "7 years 9 months".
fn span(months: usize) -> String {
    let parts = [(months / 12, "year"), (months % 12, "month")];
    let words = parts
        .into_iter()
        .filter(|(n, _)| *n > 0)
        .map(|(n, word)| plural(n, word));
    words.collect::<Vec<_>>().join(" ")
}

fn paid_off(l: &Loan, today: &str) -> String {
    months_on(today, l.months()).map_or("-".into(), |d| d.strftime("%b %Y").to_string())
}

fn as_of(day: Option<&String>) -> Option<String> {
    let day = day.filter(|d| !d.is_empty())?;
    Some(format!("as of {}", day_text(day, now_ms())))
}

// What What if changes, beside the loan as it is.
fn result(now: &Loan, then: &Loan, today: &str, c: &Colors) -> Div {
    let more = then.payment - now.payment;
    let sign = if more > 0.0 { "+" } else { "" };
    let sooner = now.months().abs_diff(then.months());
    let way = if then.months() < now.months() {
        "sooner"
    } else {
        "later"
    };
    let saved = now.interest - then.interest;
    let label = if saved < 0.0 { "More interest" } else { "Interest saved" };
    stats([
        stat(
            "Each month",
            nok(Some(then.payment)),
            None,
            Some(format!("{sign}{}", nok(Some(more)))),
            c,
        ),
        stat(
            "Paid off",
            paid_off(then, today),
            None,
            (sooner > 0).then(|| format!("{} {way}", span(sooner))),
            c,
        ),
        stat(label, nok(Some(saved.abs())), None, None, c),
    ])
}

impl Finance {
    pub(super) fn home_el(&self, d: &PersonalData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let m = &d.mortgage;
        let split = mortgage_split(m);
        let owned = split.equity.zip(m.balance).map(|(equity, balance)| {
            let share = split.ltv_pct.map(|n| format!("Loan to value {}%", nb(n, 0, 1)));
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_16)
                .pb(tokens::SPACE_16)
                .child(chart::split_bar(&[
                    Part::new("Equity", equity, c.chart1),
                    Part::new("Loan", balance, c.chart2),
                ]))
                .children(share.map(|s| div().text_color(c.fg_muted).child(s)))
        });
        let worth = kit::card(&c)
            .child(stats(
                [
                    ("Equity", split.equity, None),
                    ("Loan", m.balance, as_of(m.as_of.as_ref())),
                    ("Value", m.property_value, as_of(m.value_as_of.as_ref())),
                ]
                .into_iter()
                .filter_map(|(label, n, day)| Some(stat(label, nok(Some(n?)), None, day, &c))),
            ))
            .children(owned);
        let payment = split.payment.zip(split.interest).zip(split.principal);
        let payment = payment.map(|((payment, interest), principal)| {
            let parts = [
                Part::new("Interest", interest, c.chart3),
                Part::new("Principal", principal, c.chart4),
            ];
            let body = kit::card(&c)
                .child(stats([stat("Payment", nok(Some(payment)), None, None, &c)]).pb_0())
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_8)
                        .p(tokens::SPACE_16)
                        .child(chart::split_bar(&parts))
                        .child(chart::split_legend(&parts, whole, &c)),
                );
            kit::group(section("Monthly payment", None, &c), body)
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(worth)
            .children(payment)
            .children(self.loan_el(m, cx))
            .into_any_element()
    }

    fn loan_el(&self, m: &Mortgage, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        m.balance.filter(|b| *b > 0.0)?;
        let Some(now) = loan(m, 0.0, 0.0) else {
            let add = kit::button("fn-loan-add", "Add", &c)
                .on_click(cx.listener(|f, _, window, cx| f.start_edit(Edit::Home, window, cx)));
            let none = empty_with("The rate or the years left are missing", add, &c);
            return Some(kit::group(section("Loan", None, &c), none));
        };
        let today = today();
        let extra = match self.what_if.extra {
            OWN => kroner(&self.extra_text.read(cx).value()),
            key => kroner(key),
        };
        let points: f64 = self.what_if.points.parse().unwrap_or(0.0);
        let then = loan(m, extra, points).filter(|then| *then != now);
        // The loan as it is keeps its colour beside the changed one.
        let line = |name: &str, l: &Loan, color| {
            let name = format!("{name}, paid off {}", paid_off(l, &today));
            Series::new(name, color, loan_days(l, &today))
        };
        let mut lines = vec![line("Now", &now, c.chart2)];
        let pointed = self.chart.read(cx).day().and_then(|day| lines[0].read(Some(day)));
        lines.extend(then.as_ref().map(|then| line("What if", then, c.chart1)));
        let (left, words) = match pointed.and_then(|r| Some((r.value, r.day?))) {
            Some((value, day)) => (value, chart::day_text(day)),
            None => {
                let interest = nok(Some(now.interest));
                let words = format!("paid off {}, {interest} interest still to pay", paid_off(&now, &today));
                (now.left[0], words)
            }
        };
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(chart::head(nok(Some(left)), None, words, &c))
            .child(chart::chart("fn-loan", &self.chart, lines, |n| nb(n, 0, 0)).within(0.0, now.left[0] * 1.04))
            .child(
                kit::card(&c)
                    .child(self.what_if_el(m, cx))
                    .children(then.map(|then| result(&now, &then, &today, &c))),
            )
            .child(kit::hint_line("Annuity loan, fixed rate, before tax relief", &c).p_0());
        Some(kit::group(section("Loan", None, &c), body))
    }

    // The two choices: what to pay on top each month, and what the rate does.
    fn what_if_el(&self, m: &Mortgage, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let own = self.what_if.extra == OWN;
        let extras = EXTRAS.map(|(key, label)| {
            kit::seg_item(
                SharedString::from(format!("fn-extra-{key}")),
                label,
                key == self.what_if.extra,
                &c,
            )
            .on_click(cx.listener(move |f, _, window, cx| {
                f.what_if.extra = key;
                if key == OWN {
                    f.extra_text.update(cx, |i, cx| i.focus(window, cx));
                }
                cx.notify();
            }))
        });
        let field = own.then(|| {
            let input = Input::new(&self.extra_text).appearance(false).small();
            kit::field(&c)
                .h(tokens::H_CONTROL)
                .w(px(120.))
                .rounded(tokens::R_CONTROL)
                .child(div().flex_1().min_w_0().child(input))
        });
        let points = self.seg(
            "fn-points",
            &POINTS,
            self.what_if.points,
            |f, v, cx| {
                f.what_if.points = v;
                cx.notify();
            },
            cx,
        );
        let changed = self.what_if.points.parse::<f64>().ok().filter(|p| *p != 0.0);
        let rate = m.rate_pct.zip(changed).map(|(rate, points)| {
            let text = format!("{}%", nb((rate + points).max(0.0), 0, 2));
            div().text_color(c.fg_muted).child(text)
        });
        let line = |label: &'static str| {
            div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(div().flex_none().w(px(152.)).child(label))
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .p(tokens::SPACE_16)
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child("What if"),
            )
            .child(
                line("Extra each month")
                    .child(div().flex().child(kit::segmented(extras, &c)))
                    .children(field),
            )
            .child(line("Rate, points").child(points).children(rate))
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    #[test]
    fn an_own_amount_is_read_as_it_is_written_here() {
        let read = [
            "2500",
            "2 500",
            "2\u{a0}500 NOK",
            "2.500",
            "2.500,50",
            "2.5",
            "",
            "some",
            "-500",
        ]
        .map(kroner);
        assert_eq!(read, [2500.0, 2500.0, 2500.0, 2500.0, 2500.5, 2.5, 0.0, 0.0, 0.0]);
        assert_eq!(span(93), "7 years 9 months");
        assert_eq!(span(12), "1 year");
    }
}
