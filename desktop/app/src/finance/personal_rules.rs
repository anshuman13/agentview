// My finances sums from shared/finance/personal.ts: the mortgage split, the budget and net worth.
use super::data::{BudgetLine, Mortgage, PersonalData};
use super::rules::jround;

fn round1(n: f64) -> f64 {
    jround(n * 10.0) / 10.0
}

#[derive(Debug, Clone, Default, PartialEq)]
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
        (Some(b), Some(rate), Some(t)) if t > 0.0 => {
            let (r, n) = (rate / 100.0 / 12.0, t * 12.0);
            Some(if r == 0.0 {
                b / n
            } else {
                b * r / (1.0 - (1.0 + r).powf(-n))
            })
        }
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

#[derive(Debug, Clone, Default, PartialEq)]
pub struct NetWorth {
    pub cash: f64,
    pub investments: f64,
    pub equity: f64,
    pub pension: f64,
    pub total: f64,
}

pub fn net_worth(d: &PersonalData, investments: Option<f64>) -> NetWorth {
    let cash: f64 = d.cash.iter().map(|a| a.balance).sum();
    let equity = mortgage_split(&d.mortgage).equity.unwrap_or(0.0);
    let pension = d.pension.balance.unwrap_or(0.0);
    let inv = investments.unwrap_or(0.0);
    NetWorth {
        cash,
        investments: inv,
        equity,
        pension,
        total: cash + inv + equity + pension,
    }
}
