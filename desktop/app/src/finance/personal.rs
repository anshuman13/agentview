// Overview, your own finances: income, cash, mortgage, budget, pension and net worth, read only. Hidden with the
// portfolio.
use std::collections::BTreeMap;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::page;
use super::personal_rules::{budget_summary, mortgage_split, net_worth};
use super::view::{Row, card_group, nb, nok, note, section, stat, stats, value_row};
use crate::hub::now_ms;
use crate::hub::time::day_text;
use crate::theme::{Theme, kit, tokens};

fn pct1(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{}%", nb(n, 0, 1)))
}

fn as_of(d: &Option<String>) -> Option<String> {
    d.as_ref().map(|d| format!("as of {}", day_text(d, now_ms())))
}

impl Finance {
    pub(super) fn personal_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if !self.mine() {
            return kit::list(
                vec![
                    self.hidden_row("fn-hidden-personal", "My finances hidden", cx)
                        .into_any_element(),
                ],
                kit::ROW_PAD,
                &c,
            );
        }
        let Some(page) = &self.personal.data else {
            return match &self.personal.error {
                Some(e) => self.failed(format!("Could not load my finances: {e}"), cx),
                None => kit::loading("fn-personal-loading", 6),
            };
        };
        let d = &page.data;
        let w = net_worth(d, page.investments);
        let m = mortgage_split(&d.mortgage);
        let b = budget_summary(d);
        let year = crate::hub::time::local(now_ms()).year().to_string();
        let mut years: BTreeMap<String, (f64, f64, f64, usize)> = BTreeMap::new();
        for p in &d.payslips {
            let y = years.entry(p.month.chars().take(4).collect()).or_default();
            y.0 += p.gross.unwrap_or(0.0);
            y.1 += p.tax.unwrap_or(0.0);
            y.2 += p.net.unwrap_or(0.0);
            y.3 += 1;
        }
        let amount = |n: Option<f64>| n.map_or("-".into(), |n| nb(n.round(), 0, 0));
        let plural = |n: usize| format!("{n} {}", if n == 1 { "month" } else { "months" });
        let row = |id: String, label: String, meta: String, value: String| {
            value_row(
                SharedString::from(id),
                Row {
                    label,
                    meta,
                    value,
                    change: None,
                    tone: None,
                },
                None,
                &c,
            )
        };
        let ytd = years.get(&year).copied().unwrap_or_default();
        let per_year: Vec<Stateful<Div>> = years
            .iter()
            .rev()
            .map(|(y, (gross, _, net, n))| {
                row(
                    format!("fn-income-{y}"),
                    y.clone(),
                    format!("Net {} · from payslips, {}", amount(Some(*net)), plural(*n)),
                    amount(Some(*gross)),
                )
            })
            .collect();
        let mut months = d.payslips.clone();
        months.sort_by(|a, b| b.month.cmp(&a.month));
        let month_rows: Vec<Stateful<Div>> = months
            .iter()
            .map(|p| {
                let meta = [
                    p.pay_date.as_ref().map(|d| format!("paid {d}")),
                    Some(format!("net {}", amount(p.net))),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · ");
                row(
                    format!("fn-month-{}", p.month),
                    month_label(&p.month),
                    meta,
                    amount(p.gross),
                )
            })
            .collect();
        let recent: Vec<_> = months.iter().take(12).rev().collect();
        let marks = page::marks(&c);
        let (one, two) = (marks.one, marks.six);
        let top = recent
            .iter()
            .flat_map(|p| [p.gross, p.net])
            .flatten()
            .fold(0.0, f64::max)
            .max(1.0);
        let grid = page::marks(&c).grid;
        let bars = recent.iter().map(|p| {
            let bar = |v: Option<f64>, col: Hsla| {
                div()
                    .h(px(6.))
                    .w(relative((v.unwrap_or(0.0) / top) as f32))
                    .rounded_r(px(4.))
                    .bg(col)
            };
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .child(
                    div()
                        .w(px(96.))
                        .flex_none()
                        .text_size(tokens::TEXT_SMALL)
                        .child(month_label(&p.month)),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .flex_1()
                        .gap(tokens::SPACE_2)
                        .border_l_1()
                        .border_color(grid)
                        .child(bar(p.gross, one))
                        .child(bar(p.net, two)),
                )
        });
        let swatch = |label: &'static str, col: Hsla| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .child(div().size(px(8.)).rounded(px(4.)).bg(col))
                .child(label)
        };
        let pairs = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_2)
            .p(tokens::SPACE_16)
            .child(
                div()
                    .flex()
                    .gap(tokens::SPACE_8)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(swatch("Gross", one))
                    .child(swatch("Net", two)),
            )
            .children(bars);
        let income = if d.payslips.is_empty() {
            div().child(card_group([section("Income", None, &c)]).child(note(
                "No payslips yet. Import them with the finance tool's import_payslips.",
                &c,
            )))
        } else {
            div()
                .flex()
                .flex_col()
                .gap(px(28.))
                .child(card_group([
                    section("Income", None, &c),
                    stats([
                        stat(
                            &format!("Gross {year}"),
                            nok(Some(ytd.0)),
                            None,
                            Some(plural(ytd.3)),
                            &c,
                        ),
                        stat(&format!("Tax {year}"), nok(Some(ytd.1)), None, None, &c),
                        stat(&format!("Net {year}"), nok(Some(ytd.2)), None, None, &c),
                    ]),
                ]))
                .child(card_group([section("Last 12 months", None, &c), pairs]))
                .child(card_group([section("Per year", None, &c)]).children(per_year))
                .child(card_group([section("Months", None, &c)]).children(month_rows))
        };
        let cash_total: f64 = d.cash.iter().map(|a| a.balance).sum();
        let cash: Vec<Stateful<Div>> = d
            .cash
            .iter()
            .map(|a| {
                let meta = [a.bank.clone(), format!("as of {}", day_text(&a.as_of, now_ms()))]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" · ");
                row(format!("fn-cash-{}", a.id), a.name.clone(), meta, nok(Some(a.balance)))
            })
            .collect();
        let lines: Vec<Stateful<Div>> = b
            .lines
            .iter()
            .map(|l| {
                row(
                    format!("fn-budget-{}", l.id),
                    l.name.clone(),
                    String::new(),
                    nok(Some(l.amount)),
                )
            })
            .collect();
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(income)
            .child(
                card_group([
                    section("Cash", None, &c),
                    stats([stat("Total cash", nok(Some(cash_total)), None, None, &c)]),
                ])
                .children(cash),
            )
            .child(card_group([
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
                card_group([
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
            .child(card_group([
                section("Pension", None, &c),
                stats([
                    stat("Balance", nok(d.pension.balance), None, as_of(&d.pension.as_of), &c),
                    stat("Employer rate", pct1(d.pension.rate_pct), None, None, &c),
                ]),
            ]))
            .child(card_group([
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
    }
}

// "Dec 2026" for a YYYY-MM month.
fn month_label(month: &str) -> String {
    format!("{month}-01")
        .parse::<jiff::civil::Date>()
        .map(|d| d.strftime("%b %Y").to_string())
        .unwrap_or_else(|_| month.to_string())
}
