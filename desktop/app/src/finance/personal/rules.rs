// The sums behind Overview and its pages. The loan's split, the budget, cash and income follow shared/finance/personal.ts;
// the loan over its years, What if and what is worth a look are the desktop's own.
use std::collections::BTreeSet;

use jiff::Span;
use jiff::civil::Date;
use serde::Serialize;

use crate::finance::data::{BudgetLine, FinanceData, MarketData, Mortgage, Payslip, PersonalData, WorthDay};
use crate::finance::market::market_failure;
use crate::finance::portfolio::allocation::by_holding;
use crate::finance::rules::{accounts_failure, add_days, current_holdings};
use crate::finance::view::{nb, share};
use crate::format::jround;
use crate::time::{day_text, local};

fn round1(n: f64) -> f64 {
    jround(n * 10.0) / 10.0
}

// The same payment every month that brings a loan to 0 in `years`.
fn annuity(balance: f64, rate_pct: f64, years: f64) -> f64 {
    let (r, n) = (rate_pct / 100.0 / 12.0, years * 12.0);
    if r == 0.0 {
        balance / n
    } else {
        balance * r / (1.0 - (1.0 + r).powf(-n))
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MortgageSplit {
    pub payment: Option<f64>,
    pub interest: Option<f64>,
    pub principal: Option<f64>,
    pub ltv_pct: Option<f64>,
    pub equity: Option<f64>,
}

pub fn mortgage_split(m: &Mortgage) -> MortgageSplit {
    let interest = m.balance.zip(m.rate_pct).map(|(b, r)| b * r / 100.0 / 12.0);
    let payment = match (m.balance, m.rate_pct, m.term_years) {
        (Some(b), Some(rate), Some(t)) if t > 0.0 => Some(annuity(b, rate, t)),
        _ => None,
    };
    MortgageSplit {
        payment: payment.map(jround),
        interest: interest.map(jround),
        principal: payment.zip(interest).map(|(p, i)| jround(p) - jround(i)),
        ltv_pct: match (m.balance, m.property_value) {
            (Some(b), Some(v)) if v != 0.0 => Some(round1(b / v * 100.0)),
            _ => None,
        },
        equity: m.balance.zip(m.property_value).map(|(b, v)| v - b),
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct BudgetSummary {
    pub income: Option<f64>,
    pub lines: Vec<BudgetLine>,
    pub outgoings: f64,
    pub surplus: Option<f64>,
    pub savings_rate_pct: Option<f64>,
}

// The budget against the set income, else the average net pay of the last three payslips without holiday pay; the
// mortgage payment counts as an outgoing.
pub fn budget_summary(d: &PersonalData) -> BudgetSummary {
    let mut recent: Vec<_> = d
        .payslips
        .iter()
        .filter(|p| p.net.is_some() && !p.extras.iter().any(|e| e.label == "Holiday pay"))
        .collect();
    recent.sort_by(|a, b| b.month.cmp(&a.month));
    recent.truncate(3);
    let default =
        (!recent.is_empty()).then(|| jround(recent.iter().filter_map(|p| p.net).sum::<f64>() / recent.len() as f64));
    let income = d.budget.income.or(default);
    let mut lines = d.budget.lines.clone();
    if let Some(p) = mortgage_split(&d.mortgage).payment {
        lines.push(BudgetLine {
            id: "mortgage".into(),
            name: "Mortgage".into(),
            amount: p,
        });
    }
    let outgoings: f64 = lines.iter().map(|l| l.amount).sum();
    let surplus = income.map(|i| i - outgoings);
    BudgetSummary {
        income,
        lines,
        outgoings,
        surplus,
        savings_rate_pct: match (surplus, income) {
            (Some(s), Some(i)) if i != 0.0 => Some(round1(s / i * 100.0)),
            _ => None,
        },
    }
}

// Where a month's income goes. `left` is 0 when the outgoings are larger.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MonthParts {
    pub interest: f64,
    pub principal: f64,
    pub other: f64,
    pub left: f64,
}

pub fn month_parts(d: &PersonalData, b: &BudgetSummary) -> MonthParts {
    let m = mortgage_split(&d.mortgage);
    // Without a payment the budget has no line for the loan either.
    let (interest, principal) = m.interest.zip(m.principal).unwrap_or_default();
    MonthParts {
        interest,
        principal,
        other: b.outgoings - interest - principal,
        left: b.surplus.unwrap_or(0.0).max(0.0),
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CashSummary {
    pub total: f64,
    pub outgoings: f64,
    pub months_covered: Option<f64>,
}

pub fn cash_summary(d: &PersonalData) -> CashSummary {
    let total: f64 = d.cash.iter().map(|a| a.balance).sum();
    let outgoings = budget_summary(d).outgoings;
    CashSummary {
        total,
        outgoings,
        months_covered: (outgoings > 0.0).then(|| round1(total / outgoings)),
    }
}

// The parts of net worth today; None is one without data, which is not the same as 0.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Worth {
    pub home: Option<f64>,
    pub cash: Option<f64>,
    pub investments: Option<f64>,
    pub pension: Option<f64>,
}

impl Worth {
    pub fn of(d: &PersonalData, investments: Option<f64>) -> Self {
        // The sum of holdings without a value in NOK is 0 too.
        let investments = investments.filter(|n| *n != 0.0);
        Self {
            home: mortgage_split(&d.mortgage).equity,
            cash: (!d.cash.is_empty()).then(|| d.cash.iter().map(|a| a.balance).sum()),
            investments,
            pension: d.pension.balance,
        }
    }

    pub fn is_empty(self) -> bool {
        self == Self::default()
    }
}

// One part of a stored day.
type PartOf = fn(&mut WorthDay) -> &mut f64;

// The stored days in order, with today as it is now. A part without data is stored as 0, which would draw a jump on the
// day it got its first number. So a part that is not known today is left out of every day, and the line starts on the
// first day that has all the others.
pub fn worth_days(stored: &[WorthDay], now: Worth, today: &str) -> Vec<WorthDay> {
    if now.is_empty() {
        return vec![];
    }
    let mut days: Vec<WorthDay> = stored.iter().filter(|d| d.day.as_str() < today).cloned().collect();
    days.sort_by(|a, b| a.day.cmp(&b.day));
    days.push(WorthDay {
        day: today.into(),
        equity: now.home.unwrap_or(0.0),
        cash: now.cash.unwrap_or(0.0),
        investments: now.investments.unwrap_or(0.0),
        pension: now.pension.unwrap_or(0.0),
    });
    let mut start = 0;
    let parts: [(Option<f64>, PartOf); 4] = [
        (now.home, |d| &mut d.equity),
        (now.cash, |d| &mut d.cash),
        (now.investments, |d| &mut d.investments),
        (now.pension, |d| &mut d.pension),
    ];
    for (known, of) in parts {
        if known.is_some() {
            start = start.max(days.iter_mut().position(|d| *of(d) != 0.0).unwrap_or(0));
        } else {
            days.iter_mut().for_each(|d| *of(d) = 0.0);
        }
    }
    days.split_off(start)
}

// The stored day a period's change counts from: the last one up to `from`, as `cut` takes it, else the first.
pub fn start_day<'a>(days: &'a [WorthDay], from: Option<&str>) -> Option<&'a str> {
    let at = from.map_or(0, |from| days.partition_point(|d| d.day.as_str() <= from));
    days.get(at.saturating_sub(1)).map(|d| d.day.as_str())
}

// What was paid into the accounts after `start`, in NOK, below 0 when more was taken out. None without any, and when the
// sum may be wrong: an amount without kroner, an account whose transactions begin later, a payment or trade on `start`
// itself, which that day's value may have or not, or trades that differ from the sum by over 1%. Then the money still
// lies at the broker, which the value leaves out, or a payment is missing here.
pub fn paid_in(d: &FinanceData, start: &str, today: &str) -> Option<f64> {
    let held = d.holdings.iter().map(|h| &h.account_id);
    let accounts: BTreeSet<&String> = held.chain(d.txns.iter().map(|t| &t.account_id)).collect();
    let reaches = |id: &String| d.txns.iter().any(|t| t.account_id == *id && t.date.as_str() <= start);
    if !accounts.into_iter().all(reaches) {
        return None;
    }
    let (mut sum, mut traded) = (0.0, 0.0);
    for t in &d.txns {
        let (kind, day) = (t.kind.as_str(), t.date.as_str());
        if !matches!(kind, "deposit" | "withdrawal" | "buy" | "sell") || day < start || day > today {
            continue;
        }
        let amount = t.amount_nok.filter(|_| day != start)?;
        match kind {
            "deposit" => sum += amount,
            "withdrawal" => sum -= amount.abs(),
            _ => traded += amount,
        }
    }
    let invested = (sum + traded).abs() <= sum.abs() * 0.01;
    (jround(sum) != 0.0 && invested).then_some(sum)
}

// "20 000 deposited, 4 300 gain": the two add up to the change in the row above it.
pub fn paid_text(paid: f64, change: f64) -> String {
    let paid = jround(paid);
    let gain = jround(change) - paid;
    format!(
        "{} {}, {} {}",
        nb(paid.abs(), 0, 0),
        if paid < 0.0 { "withdrawn" } else { "deposited" },
        nb(gain.abs(), 0, 0),
        if gain < 0.0 { "loss" } else { "gain" }
    )
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomeTotal {
    pub year: i32,
    pub gross: Option<f64>,
    pub tax: Option<f64>,
    pub net: Option<f64>,
    pub months: usize,
    pub from_payslips: bool,
}

impl IncomeTotal {
    // An annual statement names no net, so payslips stand in for it only when they cover the whole year.
    pub fn known_net(&self) -> Option<f64> {
        self.net.filter(|_| self.from_payslips || self.months >= 12)
    }

    pub fn tax_pct(&self) -> Option<f64> {
        let gross = self.gross.filter(|g| *g != 0.0)?;
        Some(round1(self.tax? / gross * 100.0))
    }
}

// The sum of what is known, None when nothing is.
fn known_sum(values: impl IntoIterator<Item = Option<f64>>) -> Option<f64> {
    let known: Vec<f64> = values.into_iter().flatten().collect();
    (!known.is_empty()).then(|| known.iter().sum())
}

fn year_of(p: &Payslip) -> Option<i32> {
    p.month.get(..4)?.parse().ok()
}

// Every year with a payslip or an annual statement, the newest first.
pub fn income_totals(d: &PersonalData) -> Vec<IncomeTotal> {
    let years: BTreeSet<i32> = d
        .payslips
        .iter()
        .filter_map(year_of)
        .chain(d.annual.iter().map(|a| a.year))
        .collect();
    let total = |year: i32| {
        let slips: Vec<&Payslip> = d.payslips.iter().filter(|p| year_of(p) == Some(year)).collect();
        let months = IncomeTotal {
            year,
            gross: known_sum(slips.iter().map(|p| p.gross)),
            tax: known_sum(slips.iter().map(|p| p.tax)),
            net: known_sum(slips.iter().map(|p| p.net)),
            months: slips.len(),
            from_payslips: true,
        };
        match d.annual.iter().find(|a| a.year == year) {
            Some(a) => IncomeTotal {
                gross: known_sum([a.base, a.holiday_pay, a.overtime, a.hourly]),
                tax: a.tax.or(months.tax),
                from_payslips: false,
                ..months
            },
            None => months,
        }
    };
    years.into_iter().rev().map(total).collect()
}

// How much the net of `year` differs from the year before in percent, only when both know the same months: half a year
// beside a whole one says nothing.
pub fn net_change(payslips: &[Payslip], year: i32) -> Option<f64> {
    let of = |year: i32| -> (BTreeSet<&str>, f64) {
        let slips = payslips.iter().filter(|p| year_of(p) == Some(year));
        let known: Vec<(&str, f64)> = slips.filter_map(|p| Some((p.month.get(5..)?, p.net?))).collect();
        (known.iter().map(|k| k.0).collect(), known.iter().map(|k| k.1).sum())
    };
    let ((months, net), (before, last)) = (of(year), of(year - 1));
    (!months.is_empty() && months == before && last != 0.0).then(|| (net / last - 1.0) * 100.0)
}

// The `n` months up to the newest payslip, from the first of them that has one; a month without one keeps its place.
pub fn last_months(payslips: &[Payslip], n: i32) -> Vec<(String, Option<&Payslip>)> {
    let count = |month: &str| -> Option<i32> {
        let (year, month) = month.split_once('-')?;
        Some(year.parse::<i32>().ok()? * 12 + month.parse::<i32>().ok()? - 1)
    };
    let Some(newest) = payslips.iter().filter_map(|p| count(&p.month)).max() else {
        return vec![];
    };
    (newest - n + 1..=newest)
        .map(|k| {
            let month = format!("{:04}-{:02}", k.div_euclid(12), k.rem_euclid(12) + 1);
            let slip = payslips.iter().find(|p| p.month == month);
            (month, slip)
        })
        .skip_while(|(_, slip)| slip.is_none())
        .collect()
}

// A loan paid down to 0: what it costs a month, the interest still to pay, and what is left after each month, today
// first.
#[derive(Debug, Clone, PartialEq)]
pub struct Loan {
    pub payment: f64,
    pub interest: f64,
    pub left: Vec<f64>,
}

impl Loan {
    pub fn months(&self) -> usize {
        self.left.len() - 1
    }
}

// No loan runs longer; a term beyond it is a typing error.
const MAX_MONTHS: usize = 1200;

// The loan with `points` on its rate, which changes the payment and keeps the term, and `extra` paid every month, which
// ends it sooner. None without a balance, a rate or a term.
pub fn loan(m: &Mortgage, extra: f64, points: f64) -> Option<Loan> {
    let balance = m.balance.filter(|b| *b > 0.0)?;
    let years = m.term_years.filter(|t| *t > 0.0)?;
    let rate = (m.rate_pct? + points).max(0.0);
    let payment = annuity(balance, rate, years) + extra;
    let mut out = Loan {
        payment,
        interest: 0.0,
        left: vec![balance],
    };
    let mut left = balance;
    while left > 0.0 && out.months() < MAX_MONTHS {
        let interest = left * rate / 100.0 / 12.0;
        left += interest - payment.min(left + interest);
        // What rounding leaves of the last payment.
        if left < 0.01 {
            left = 0.0;
        }
        out.interest += interest;
        out.left.push(left);
    }
    Some(out)
}

// The day `months` after `today`.
pub fn months_on(today: &str, months: usize) -> Option<Date> {
    let day: Date = today.parse().ok()?;
    day.checked_add(Span::new().months(months as i64)).ok()
}

// What is left of a loan by day: a straight line between two months, a point a week, since the chart shows a hole where
// more than a week has no value.
pub fn loan_days(l: &Loan, today: &str) -> Vec<(String, f64)> {
    let mut out = vec![];
    for (i, pair) in l.left.windows(2).enumerate() {
        let (Some(from), Some(to)) = (months_on(today, i), months_on(today, i + 1)) else {
            break;
        };
        let days = to.duration_since(from).as_hours() / 24;
        for day in (0..days).step_by(7) {
            let part = day as f64 / days as f64;
            out.push((add_days(&from.to_string(), day), pair[0] + (pair[1] - pair[0]) * part));
        }
    }
    let end = months_on(today, l.months()).map(|d| d.to_string());
    out.extend(end.zip(l.left.last().copied()));
    out
}

// Where a line of Overview leads: a tab with one of its pages, "" for none, Portfolio on Overview's period, or a stock.
#[derive(Debug, Clone, PartialEq)]
pub enum To {
    Page(&'static str, &'static str),
    Portfolio,
    Stock(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Look {
    pub text: String,
    pub to: To,
}

// What there is to look at; the portfolio and the market may still load.
pub struct Known<'a> {
    pub mine: &'a PersonalData,
    pub portfolio: Option<&'a FinanceData>,
    pub market: Option<&'a MarketData>,
}

const LOOKS: usize = 3;
const OLD_DAYS: i64 = 45;
const LARGE_SHARE: f64 = 0.4;
const FEW_MONTHS: f64 = 3.0;
const SOON_DAYS: i64 = 14;

// The facts worth a look, the most urgent first and at most three. Facts only, never advice.
pub fn worth_a_look(k: &Known, now: i64) -> Vec<Look> {
    let today = local(now).date().to_string();
    let balances = balances(k.mine);
    [
        failed_sync(k, now),
        old_balance(&balances, &today, now),
        future_balance(&balances, &today, now),
        large_holding(k),
        little_cash(k.mine),
        earnings_soon(k, &today, now),
    ]
    .into_iter()
    .flatten()
    .take(LOOKS)
    .collect()
}

// Each opens the page that says it too.
fn failed_sync(k: &Known, now: i64) -> Option<Look> {
    let accounts = k.portfolio.and_then(|p| accounts_failure(&p.accounts, now));
    let market = || market_failure(k.market?, now);
    let look = |text, view| Look {
        text,
        to: To::Page(view, ""),
    };
    match accounts {
        Some(f) => Some(look(f.text, "portfolio")),
        None => market().map(|f| look(f.text, "watchlist")),
    }
}

struct Balance<'a> {
    name: &'a str,
    day: &'a str,
    page: &'static str,
}

// The balances with a date, the oldest first.
fn balances(d: &PersonalData) -> Vec<Balance<'_>> {
    let cash = d.cash.iter().map(|a| (a.name.as_str(), Some(a.as_of.as_str()), "cash"));
    let loan = d
        .mortgage
        .balance
        .map(|_| ("Loan", d.mortgage.as_of.as_deref(), "home"));
    let pension = d
        .pension
        .balance
        .map(|_| ("Pension", d.pension.as_of.as_deref(), "pension"));
    let mut out: Vec<Balance> = cash
        .chain(loan)
        .chain(pension)
        .filter_map(|(name, day, page)| Some(Balance { name, day: day?, page }))
        .filter(|b| b.day.parse::<Date>().is_ok())
        .collect();
    out.sort_by_key(|b| b.day);
    out
}

fn old_balance(all: &[Balance], today: &str, now: i64) -> Option<Look> {
    let from = add_days(today, -OLD_DAYS);
    let old = all.iter().filter(|b| b.day < from.as_str()).count();
    let first = all.first().filter(|_| old > 0)?;
    let day = day_text(first.day, now);
    Some(Look {
        text: if old == 1 {
            format!("{} last updated {day}", first.name)
        } else {
            format!("{old} balances are over {OLD_DAYS} days old, the oldest from {day}")
        },
        to: To::Page("overview", first.page),
    })
}

fn future_balance(all: &[Balance], today: &str, now: i64) -> Option<Look> {
    let last = all.last().filter(|b| b.day > today)?;
    Some(Look {
        text: format!(
            "{} is dated {}, which is still to come",
            last.name,
            day_text(last.day, now)
        ),
        to: To::Page("overview", last.page),
    })
}

fn large_holding(k: &Known) -> Option<Look> {
    let portfolio = k.portfolio?;
    let top = by_holding(portfolio)
        .into_iter()
        .next()
        .filter(|s| s.share > LARGE_SHARE)?;
    let has_page = portfolio.holdings.iter().any(|h| h.symbol == top.key);
    Some(Look {
        text: format!("{} is {} of the portfolio", top.label, share(Some(top.share))),
        to: if has_page {
            To::Stock(top.key)
        } else {
            To::Page("portfolio", "")
        },
    })
}

fn little_cash(d: &PersonalData) -> Option<Look> {
    let months = cash_summary(d).months_covered.filter(|m| *m < FEW_MONTHS)?;
    (!d.cash.is_empty()).then(|| Look {
        text: format!("Cash covers {} months of outgoings", nb(months, 1, 1)),
        to: To::Page("overview", "cash"),
    })
}

fn earnings_soon(k: &Known, today: &str, now: i64) -> Option<Look> {
    let earnings = &k.market?.earnings;
    let until = add_days(today, SOON_DAYS);
    let (day, held) = current_holdings(k.portfolio?)
        .into_iter()
        .filter(|h| h.quantity != 0.0)
        .filter_map(|h| Some((earnings.get(&h.symbol)?.next_date.as_deref()?, h)))
        .filter(|(day, _)| *day >= today && *day <= until.as_str())
        .min_by_key(|(day, _)| *day)?;
    let name = if held.name.is_empty() { &held.symbol } else { &held.name };
    Some(Look {
        text: format!("{name} reports earnings {}", day_text(day, now)),
        to: To::Stock(held.symbol.clone()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::finance::data::{Account, CashAccount, Earnings, Holding, SyncError};
    use crate::finance::rules::IB_NOT_CONNECTED;
    use crate::time::parse;

    fn mortgage(balance: f64, rate_pct: f64, term_years: f64) -> Mortgage {
        Mortgage {
            balance: Some(balance),
            rate_pct: Some(rate_pct),
            term_years: Some(term_years),
            ..Default::default()
        }
    }

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 0.01
    }

    #[test]
    fn a_loan_runs_down_as_counted_by_hand() {
        // 1% a month over three months: interest 12, 8.04 and 4.04.
        let l = loan(&mortgage(1200.0, 12.0, 0.25), 0.0, 0.0).unwrap();
        assert!(near(l.payment, 408.03), "{}", l.payment);
        assert!(near(l.interest, 24.08), "{}", l.interest);
        let want = [1200.0, 803.97, 403.99, 0.0];
        assert_eq!(l.left.len(), want.len());
        assert!(l.left.iter().zip(want).all(|(a, b)| near(*a, b)), "{:?}", l.left);
        // A whole term ends on its last month, without one more for what rounding leaves.
        assert_eq!(loan(&mortgage(3_000_000.0, 5.0, 25.0), 0.0, 0.0).unwrap().months(), 300);
    }

    #[test]
    fn a_loan_without_interest_is_paid_in_equal_parts() {
        let free = mortgage(1200.0, 0.0, 1.0);
        let l = loan(&free, 0.0, 0.0).unwrap();
        assert_eq!((l.payment, l.interest, l.months()), (100.0, 0.0, 12));
        assert_eq!(loan(&free, 100.0, 0.0).unwrap().months(), 6);
        // A rate does not go under 0.
        assert_eq!(loan(&free, 0.0, -1.0), Some(l));
    }

    #[test]
    fn an_extra_larger_than_the_loan_ends_it_in_a_month() {
        let l = loan(&mortgage(1200.0, 12.0, 0.25), 5000.0, 0.0).unwrap();
        assert_eq!(l.left, [1200.0, 0.0]);
        assert!(near(l.interest, 12.0));
        assert_eq!(loan(&mortgage(0.0, 5.0, 10.0), 0.0, 0.0), None);
    }

    #[test]
    fn the_loan_has_a_value_every_week() {
        let l = loan(&mortgage(1200.0, 0.0, 0.25), 0.0, 0.0).unwrap();
        let days = loan_days(&l, "2026-01-31");
        assert_eq!(days[0], ("2026-01-31".to_string(), 1200.0));
        assert_eq!(days[days.len() - 1], ("2026-04-30".to_string(), 0.0));
        let dates: Vec<Date> = days.iter().map(|d| d.0.parse().unwrap()).collect();
        let gap = |w: &[Date]| w[1].duration_since(w[0]).as_hours() / 24;
        assert!(dates.windows(2).all(|w| (1..=7).contains(&gap(w))), "{dates:?}");
    }

    fn slips(months: &[(&str, f64)]) -> Vec<Payslip> {
        let slip = |(month, net): &(&str, f64)| Payslip {
            month: (*month).into(),
            net: Some(*net),
            ..Default::default()
        };
        months.iter().map(slip).collect()
    }

    #[test]
    fn years_are_compared_over_the_same_months_only() {
        let mut two = slips(&[
            ("2025-01", 100.0),
            ("2025-02", 100.0),
            ("2026-01", 110.0),
            ("2026-02", 110.0),
        ]);
        let change = net_change(&two, 2026).unwrap();
        assert!(near(change, 10.0), "{change}");
        // The year before knows one month more.
        two.extend(slips(&[("2025-03", 100.0)]));
        assert_eq!(net_change(&two, 2026), None);
        // As many months, but others.
        two.extend(slips(&[("2026-04", 110.0)]));
        assert_eq!(net_change(&two, 2026), None);
        // A payslip whose net could not be read does not count as a month.
        let mut unread = slips(&[("2025-01", 100.0), ("2026-01", 110.0)]);
        unread[0].net = None;
        assert_eq!(net_change(&unread, 2026), None);
        assert_eq!(net_change(&[], 2026), None);
    }

    #[test]
    fn a_month_without_a_payslip_keeps_its_place() {
        let slips = slips(&[("2025-11", 1.0), ("2026-02", 2.0), ("2024-01", 3.0)]);
        let shown = last_months(&slips, 12);
        let months: Vec<(&str, bool)> = shown.iter().map(|(m, p)| (m.as_str(), p.is_some())).collect();
        assert_eq!(
            months,
            [
                ("2025-11", true),
                ("2025-12", false),
                ("2026-01", false),
                ("2026-02", true)
            ]
        );
    }

    #[test]
    fn today_replaces_its_stored_day_and_ends_the_line() {
        let day = |day: &str, cash: f64| WorthDay {
            day: day.into(),
            cash,
            ..Default::default()
        };
        let now = Worth {
            cash: Some(30.0),
            ..Default::default()
        };
        let stored = [day("2026-12-22", 25.0), day("2026-12-20", 20.0)];
        let days = worth_days(&stored, now, "2026-12-22");
        assert_eq!(days, [day("2026-12-20", 20.0), day("2026-12-22", 30.0)]);
        assert!(worth_days(&[], Worth::default(), "2026-12-22").is_empty());
    }

    #[test]
    fn a_part_without_data_draws_no_jump() {
        let day = |day: &str, cash: f64, pension: f64| WorthDay {
            day: day.into(),
            cash,
            pension,
            ..Default::default()
        };
        let stored = [
            day("2026-12-18", 20.0, 0.0),
            day("2026-12-19", 21.0, 500.0),
            // Spent, which is a real 0.
            day("2026-12-20", 0.0, 500.0),
        ];
        let today = "2026-12-22";
        let mut now = Worth {
            cash: Some(30.0),
            pension: Some(510.0),
            ..Default::default()
        };
        let days = worth_days(&stored, now, today);
        assert_eq!(days, [stored[1].clone(), stored[2].clone(), day(today, 30.0, 510.0)]);
        // Not known any more.
        now.pension = None;
        let totals: Vec<f64> = worth_days(&stored, now, today).iter().map(WorthDay::total).collect();
        assert_eq!(totals, [20.0, 21.0, 0.0, 30.0]);
        // Its first number is from today, or it is really 0.
        now.pension = Some(510.0);
        assert_eq!(worth_days(&stored[..1], now, today).len(), 1);
        now.pension = Some(0.0);
        assert_eq!(worth_days(&stored[..1], now, today).len(), 2);
    }

    // Everything there is to say at once, on 22 Dec 2026.
    fn all() -> (PersonalData, FinanceData, MarketData, i64) {
        let at = |s: &str| parse(s).unwrap();
        let cash = |name: &str, balance: f64, as_of: &str| CashAccount {
            name: name.into(),
            balance,
            as_of: as_of.into(),
            ..Default::default()
        };
        let mut mine = PersonalData {
            cash: vec![
                cash("Savings", 15_000.0, "2026-11-02"),
                cash("Spending", 5_000.0, "2027-01-03"),
            ],
            ..Default::default()
        };
        mine.budget.lines = vec![BudgetLine {
            id: "b1".into(),
            name: "Rent".into(),
            amount: 10_000.0,
        }];
        let holding = |symbol: &str, value: f64| Holding {
            symbol: symbol.into(),
            name: format!("{symbol} Inc"),
            quantity: 1.0,
            value_nok: Some(value),
            ..Default::default()
        };
        let portfolio = FinanceData {
            accounts: vec![Account {
                name: "Broker".into(),
                updated_at: at("2026-12-21T22:41:00"),
                last_error: Some(SyncError {
                    message: IB_NOT_CONNECTED.into(),
                    at: at("2026-12-22T07:00:00"),
                }),
                ..Default::default()
            }],
            holdings: vec![holding("ONE", 410.0), holding("TWO", 300.0), holding("SIX", 290.0)],
            ..Default::default()
        };
        let mut market = MarketData::default();
        let next = |day: &str| Earnings {
            next_date: Some(day.into()),
            ..Default::default()
        };
        market.earnings.insert("SIX".into(), next("2027-01-05"));
        market.earnings.insert("TWO".into(), next("2027-01-06"));
        // Not held.
        market.earnings.insert("TEN".into(), next("2026-12-23"));
        (mine, portfolio, market, at("2026-12-22T12:00:00"))
    }

    fn looks((mine, portfolio, market, now): &(PersonalData, FinanceData, MarketData, i64)) -> Vec<(String, To)> {
        let known = Known {
            mine,
            portfolio: Some(portfolio),
            market: Some(market),
        };
        let looks = worth_a_look(&known, *now);
        looks.into_iter().map(|l| (l.text, l.to)).collect()
    }

    #[test]
    fn at_most_three_facts_the_most_urgent_first() {
        let mut k = all();
        let is = |text: &str, to: To| (text.to_string(), to);
        let failed = is(
            "IB is not connected. Prices from 21 Dec 22:41",
            To::Page("portfolio", ""),
        );
        let old = is("Savings last updated 2 Nov", To::Page("overview", "cash"));
        let future = is(
            "Spending is dated 3 Jan 2027, which is still to come",
            To::Page("overview", "cash"),
        );
        let large = is("ONE Inc is 41% of the portfolio", To::Stock("ONE".into()));
        let few = is("Cash covers 2,0 months of outgoings", To::Page("overview", "cash"));
        let soon = is("SIX Inc reports earnings 5 Jan 2027", To::Stock("SIX".into()));
        assert_eq!(looks(&k), [failed, old.clone(), future.clone()]);
        k.1.accounts[0].last_error = None;
        assert_eq!(looks(&k), [old, future, large.clone()]);
        for a in &mut k.0.cash {
            a.as_of = "2026-12-22".into();
        }
        assert_eq!(looks(&k), [large, few, soon]);
    }

    #[test]
    fn each_limit_is_past_its_number() {
        let mut k = all();
        k.1.accounts[0].last_error = None;
        // 45 days, 40%, three months and 15 days.
        k.0.cash[0].as_of = "2026-11-07".into();
        k.0.cash[1].as_of = "2026-12-22".into();
        k.0.cash[0].balance = 25_000.0;
        k.1.holdings[0].value_nok = Some(400.0);
        k.1.holdings[1].value_nok = Some(310.0);
        k.2.earnings.remove("SIX");
        k.2.earnings.remove("TWO");
        assert!(looks(&k).is_empty());
        k.0.cash[0].as_of = "2026-11-06".into();
        assert_eq!(looks(&k).len(), 1);
        k.0.cash[1].as_of = "2026-10-01".into();
        assert_eq!(looks(&k)[0].0, "2 balances are over 45 days old, the oldest from 1 Oct");
        // Nothing is known, and nothing is said.
        let none = Known {
            mine: &PersonalData::default(),
            portfolio: None,
            market: None,
        };
        assert!(worth_a_look(&none, k.3).is_empty());
    }
}
