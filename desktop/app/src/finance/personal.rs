// My finances: net worth, income per year, cash, mortgage, budget and pension, read only. Hidden with the portfolio.
use std::collections::BTreeMap;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::personal_rules::{budget_summary, mortgage_split, net_worth};
use super::view::{Row, error_line, group, nb, nok, note, section, stat, stats, value_row};
use crate::hub::wiki::index::small;
use crate::theme::Theme;

fn pct1(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{}%", nb(n, 0, 1)))
}

fn as_of(d: &Option<String>) -> Option<String> {
    d.as_ref().map(|d| format!("as of {d}"))
}

impl Finance {
    pub(super) fn personal_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if !self.mine() {
            return div()
                .flex()
                .items_center()
                .child(note("My finances hidden", &c))
                .child(small("fn-show-personal", "Show").on_click(cx.listener(|f, _, _, cx| f.set_mine(true, cx))));
        }
        let Some(page) = &self.personal.data else {
            return match &self.personal.error {
                Some(e) => error_line(format!("Could not load my finances: {e}"), &c),
                None => note("Loading…", &c),
            };
        };
        let d = &page.data;
        let w = net_worth(d, page.investments);
        let m = mortgage_split(&d.mortgage);
        let b = budget_summary(d);
        let mut years: BTreeMap<String, (f64, f64, f64)> = BTreeMap::new();
        for p in &d.payslips {
            let y = years.entry(p.month.chars().take(4).collect()).or_default();
            y.0 += p.gross.unwrap_or(0.0);
            y.1 += p.tax.unwrap_or(0.0);
            y.2 += p.net.unwrap_or(0.0);
        }
        let income: Vec<Stateful<Div>> = years
            .iter()
            .rev()
            .map(|(year, (gross, tax, net))| {
                value_row(
                    SharedString::from(format!("fn-income-{year}")),
                    Row {
                        label: year.clone(),
                        meta: format!("Gross {} · Tax {}", nok(Some(*gross)), nok(Some(*tax))),
                        value: nok(Some(*net)),
                        change: None,
                        tone: None,
                    },
                    None,
                    &c,
                )
            })
            .collect();
        let cash: Vec<Stateful<Div>> = d
            .cash
            .iter()
            .map(|a| {
                value_row(
                    SharedString::from(format!("fn-cash-{}", a.id)),
                    Row {
                        label: a.name.clone(),
                        meta: [a.bank.clone(), format!("as of {}", a.as_of)]
                            .into_iter()
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<_>>()
                            .join(" · "),
                        value: nok(Some(a.balance)),
                        change: None,
                        tone: None,
                    },
                    None,
                    &c,
                )
            })
            .collect();
        let lines: Vec<Stateful<Div>> = b
            .lines
            .iter()
            .map(|l| {
                value_row(
                    SharedString::from(format!("fn-budget-{}", l.id)),
                    Row {
                        label: l.name.clone(),
                        meta: String::new(),
                        value: nok(Some(l.amount)),
                        change: None,
                        tone: None,
                    },
                    None,
                    &c,
                )
            })
            .collect();
        div()
            .flex()
            .flex_col()
            .child(group([
                section("Net worth", None, &c),
                stats([
                    stat("Total", nok(Some(w.total)), None, None, &c),
                    stat("Cash", nok(Some(w.cash)), None, None, &c),
                    stat(
                        "Investments",
                        nok(page.investments.map(|_| w.investments)),
                        None,
                        None,
                        &c,
                    ),
                    stat("Home equity", nok(Some(w.equity)), None, None, &c),
                    stat("Pension", nok(Some(w.pension)), None, None, &c),
                ]),
            ]))
            .child(
                group([section("Income per year", None, &c)])
                    .when(income.is_empty(), |el| el.child(note("No payslips yet", &c)))
                    .children(income),
            )
            .child(group([section("Cash", None, &c)]).children(cash))
            .child(group([
                section("Mortgage", None, &c),
                stats([
                    stat(
                        "Property value",
                        nok(d.mortgage.property_value),
                        None,
                        as_of(&d.mortgage.value_as_of),
                        &c,
                    ),
                    stat("Balance", nok(d.mortgage.balance), None, as_of(&d.mortgage.as_of), &c),
                    stat(
                        "Equity",
                        nok(m.equity),
                        None,
                        Some(format!("loan to value {}", pct1(m.ltv_pct))),
                        &c,
                    ),
                    stat("Monthly payment", nok(m.payment), None, None, &c),
                    stat("Interest this month", nok(m.interest), None, None, &c),
                    stat("Principal this month", nok(m.principal), None, None, &c),
                ]),
            ]))
            .child(
                group([
                    section("Budget", None, &c),
                    stats([
                        stat("Monthly income", nok(b.income), None, None, &c),
                        stat("Outgoings", nok(Some(b.outgoings)), None, None, &c),
                        stat(
                            "Surplus",
                            nok(b.surplus),
                            b.surplus,
                            Some(format!("savings rate {}", pct1(b.savings_rate_pct))),
                            &c,
                        ),
                    ]),
                ])
                .children(lines),
            )
            .child(group([
                section("Pension", None, &c),
                stats([
                    stat("Balance", nok(d.pension.balance), None, as_of(&d.pension.as_of), &c),
                    stat("Employer rate", pct1(d.pension.rate_pct), None, None, &c),
                ]),
            ]))
            .child(note("Editing and payslip import are on the web app", &c))
    }
}
