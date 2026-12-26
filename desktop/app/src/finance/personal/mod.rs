// Cash, Income, Budget and Pension, behind Overview (`overview.rs`). `edit.rs` has their forms, `home_loan.rs` is Home.
pub(super) mod edit;
pub(super) mod home_loan;
pub(super) mod overview;
pub mod rules;

use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::finance::Finance;
use crate::finance::data::{Payslip, PersonalData};
use crate::finance::table::{self, Column, ROW_H, Sort, number, table};
use crate::finance::view::{link, nb, nok, pct1, section, share, tone, whole};
use crate::format::plural;
use crate::theme::Colors;
use crate::theme::chart;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, kit, tokens};
use crate::time::{day_text, now_ms};
use edit::Edit;
use overview::month_el;
use rules::{IncomeTotal, budget_summary, cash_summary, income_totals, last_months, net_change};

const MONTHS: i32 = 12;
const BARS_H: f32 = 160.;
const YEARS: [Column; 5] = [
    Column::first("Year", ""),
    Column::new("Gross", "", px(96.)),
    Column::new("Tax", "", px(96.)).wide_only(),
    Column::new("Net", "", px(96.)),
    Column::new("Tax rate", "", px(72.)),
];

// "Dec 2026", or "Dec", for a YYYY-MM month.
fn month_text(month: &str, form: &str) -> String {
    let day = format!("{month}-01").parse::<jiff::civil::Date>();
    day.map_or_else(|_| month.to_string(), |d| d.strftime(form).to_string())
}

// A row of two lines with its number at the end.
fn line(id: String, name: &str, under: Option<String>, end: AnyElement, c: &Colors) -> Stateful<Div> {
    div()
        .id(SharedString::from(id))
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .min_h(ROW_H)
        .px(kit::ROW_PAD)
        .py(tokens::SPACE_6)
        .child(kit::lines(name.to_string(), under, c))
        .child(div().flex_none().child(end))
}

// What the mouse gets to read on a month.
fn slip_text(p: &Payslip) -> String {
    let parts = [("gross", p.gross), ("tax", p.tax), ("net", p.net)];
    let known = parts
        .into_iter()
        .filter_map(|(name, n)| Some(format!("{name} {}", nok(Some(n?)))));
    format!(
        "{}: {}",
        month_text(&p.month, "%b %Y"),
        known.collect::<Vec<_>>().join(", ")
    )
}

// A column per month with the net in front of the gross. The columns touch, so their lower edges make one line.
fn month_bars(months: &[(String, Option<&Payslip>)], c: &Colors) -> Div {
    let slips = months.iter().filter_map(|(_, p)| *p);
    let top = slips.flat_map(|p| [p.gross, p.net]).flatten().fold(1.0, f64::max);
    let columns = months.iter().map(|(month, slip)| {
        let bar = |n: Option<f64>, color: Hsla| {
            let h = (n.unwrap_or(0.0).max(0.0) / top) as f32 * BARS_H;
            div()
                .absolute()
                .bottom_0()
                .left_0()
                .w_full()
                .h(px(h))
                .rounded_t(tokens::R_ROW)
                .bg(color)
        };
        let bars = slip.map(|p| {
            div()
                .relative()
                .w(tokens::H_LIST)
                .max_w(relative(0.8))
                .h_full()
                .child(bar(p.gross, c.chart2))
                .child(bar(p.net, c.chart1))
        });
        div()
            .id(SharedString::from(format!("fn-month-{month}")))
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .items_center()
            .child(div().flex().justify_center().w_full().h(px(BARS_H)).children(bars))
            .child(div().w_full().h(tokens::LINE).bg(c.chart_grid))
            .child(
                div()
                    .pt(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(month_text(month, "%b")),
            )
            .when_some(*slip, |d, p| d.tip(slip_text(p)))
    });
    div().flex().w_full().children(columns)
}

fn year_row(y: &IncomeTotal, c: &Colors) -> table::Row {
    let from = if y.from_payslips {
        plural(y.months, "payslip")
    } else {
        "Annual statement".to_string()
    };
    let amount = |n: Option<f64>| number(n.map_or("-".into(), whole), c.fg_strong, None, c);
    let rate = y.tax_pct().map_or("-".into(), |n| format!("{}%", nb(n, 1, 1)));
    table::Row {
        frame: div().id(SharedString::from(format!("fn-income-{}", y.year))).into(),
        cells: vec![
            kit::lines(y.year.to_string(), Some(from), c).into_any_element(),
            amount(y.gross),
            amount(y.tax),
            amount(y.known_net()),
            number(rate, c.fg_muted, None, c),
        ],
    }
}

fn page() -> Div {
    div().flex().flex_col().gap(tokens::SPACE_24)
}

impl Finance {
    pub(super) fn cash_el(&self, d: &PersonalData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let s = cash_summary(d);
        let words = s
            .months_covered
            .map_or(String::new(), |n| format!("covers {} months of outgoings", nb(n, 0, 1)));
        let mut accounts = d.cash.clone();
        accounts.sort_by(|a, b| b.balance.total_cmp(&a.balance));
        let rows = accounts
            .iter()
            .map(|a| {
                let day = (!a.as_of.is_empty()).then(|| day_text(&a.as_of, now_ms()));
                let bank = (!a.bank.is_empty()).then(|| a.bank.clone());
                let under = [bank, day].into_iter().flatten().collect::<Vec<_>>().join(", ");
                let end = number(whole(a.balance), c.fg_strong, None, &c);
                let row = line(format!("fn-cash-{}", a.id), &a.name, Some(under), end, &c);
                let edit = Edit::Cash(Some(a.clone()));
                link(row, &c, cx)
                    .on_click(cx.listener(move |f, _, window, cx| f.start_edit(edit.clone(), window, cx)))
                    .into_any_element()
            })
            .collect();
        page()
            .child(chart::head(nok(Some(s.total)), None, words, &c))
            .child(kit::list(rows, kit::ROW_PAD, &c))
            .into_any_element()
    }

    pub(super) fn income_el(&self, d: &PersonalData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let years = income_totals(d);
        let Some(newest) = years.first() else {
            return kit::empty(
                "No payslips yet. Add a month in the phone app, or ask an agent to import them",
                &c,
            )
            .into_any_element();
        };
        let change = net_change(&d.payslips, newest.year);
        let words = match change {
            Some(_) => format!("net in {}, from {}", newest.year, newest.year - 1),
            None => format!("net in {}", newest.year),
        };
        let change = change.map(|n| (pct1(n), tone(Some(n), &c)));
        let head = newest
            .known_net()
            .map(|net| chart::head(nok(Some(net)), change, words, &c));
        let months = last_months(&d.payslips, MONTHS);
        let paid = |p: &Payslip| p.gross.is_some() || p.net.is_some();
        let bars = months.iter().any(|(_, p)| p.is_some_and(paid)).then(|| {
            let key = |label: &'static str, color: Hsla| {
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .child(div().size(tokens::SPACE_8).rounded_full().bg(color))
                    .child(label)
            };
            let keys = div()
                .flex()
                .gap(tokens::SPACE_16)
                .child(key("Net", c.chart1))
                .child(key("Gross", c.chart2));
            let head = section("Per month", Some(keys.into_any_element()), &c);
            kit::group(head, month_bars(&months, &c))
        });
        let n = years.len();
        let per_year = table(
            "fn-income-years",
            &YEARS,
            Sort::down("year"),
            |_, _, _| {},
            n,
            move |i, _, _| year_row(&years[i], &c),
        );
        page().children(head).children(bars).child(per_year).into_any_element()
    }

    pub(super) fn budget_el(&self, d: &PersonalData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let mut b = budget_summary(d);
        b.lines.sort_by(|a, b| b.amount.total_cmp(&a.amount));
        let income = b.income.filter(|i| *i > 0.0);
        let rows: Vec<AnyElement> = b
            .lines
            .iter()
            .map(|l| {
                let part = income.map(|i| share(Some(l.amount / i)));
                let end = number(whole(l.amount), c.fg_strong, part, &c);
                line(format!("fn-budget-{}", l.id), &l.name, None, end, &c).into_any_element()
            })
            .collect();
        let average = d.budget.income.is_none() && b.income.is_some();
        page()
            .child(month_el(d, &b, &c))
            .children((!rows.is_empty()).then(|| {
                let label = if income.is_some() {
                    "Outgoings and their share of the income"
                } else {
                    "Outgoings"
                };
                kit::group(section(label, None, &c), kit::list(rows, kit::ROW_PAD, &c))
            }))
            .children(average.then(|| {
                kit::hint_line(
                    "Income is the average net of the last three payslips, holiday pay left out",
                    &c,
                )
                .p_0()
            }))
            .into_any_element()
    }

    pub(super) fn pension_el(&self, d: &PersonalData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let p = &d.pension;
        let head = p.balance.map(|n| {
            let day = p.as_of.as_ref().filter(|d| !d.is_empty());
            let words = day.map_or(String::new(), |d| format!("as of {}", day_text(d, now_ms())));
            chart::head(nok(Some(n)), None, words, &c)
        });
        let rate = p.rate_pct.map(|n| {
            let end = number(format!("{}%", nb(n, 0, 1)), c.fg_strong, None, &c);
            let row = line(
                "fn-pension-rate".into(),
                "Employer pays",
                Some("Of your salary".into()),
                end,
                &c,
            );
            kit::list(vec![row.into_any_element()], kit::ROW_PAD, &c)
        });
        page().children(head).children(rate).into_any_element()
    }
}
