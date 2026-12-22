// The portfolio view logic of shared/finance/finance.ts (as Android's FinanceLogic.kt), plus `money` from cost.ts.
// Parsing statements runs on the server, so only what the pages read is ported.
use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::{Deserialize, Serialize};

use super::data::{Account, FinanceData, Holding, Snapshot, Txn};
use crate::hub::time::{day, day_start, day_text, stamp};

pub const VIEWS: [(&str, &str); 4] = [
    ("overview", "Overview"),
    ("portfolio", "Portfolio"),
    ("watchlist", "Watchlist"),
    ("markets", "Markets"),
];
pub const TXN_TYPES: [&str; 9] = [
    "buy",
    "sell",
    "dividend",
    "fee",
    "interest",
    "deposit",
    "withdrawal",
    "tax",
    "other",
];

// The day of a price from before the day of `than`, "19 Dec". A heading says "Today" unless it gives one, and a row under
// that heading names its own.
pub fn older_day(at: Option<i64>, than: i64, now: i64) -> Option<String> {
    let at = at.filter(|at| *at > 0)?;
    (day_start(at) < day_start(than)).then(|| day(at, now))
}

// JS Math.round: halves go up.
pub fn jround(n: f64) -> f64 {
    (n + 0.5).floor()
}

pub fn round2(n: f64) -> f64 {
    jround(n * 100.0) / 100.0
}

// A number as JS prints it, for the prompt text.
pub fn js_num(n: f64) -> String {
    if n == 0.0 { "0".into() } else { format!("{n}") }
}

pub fn add_days(day: &str, n: i64) -> String {
    day.parse::<jiff::civil::Date>()
        .ok()
        .and_then(|d| d.checked_add(jiff::Span::new().days(n)).ok())
        .map_or_else(|| day.to_string(), |d| d.to_string())
}

fn plural(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

pub(super) fn current_holdings(data: &FinanceData) -> Vec<&Holding> {
    let mut last: HashMap<&str, &str> = HashMap::new();
    for h in &data.holdings {
        let e = last.entry(&h.account_id).or_insert("");
        if *e < h.day.as_str() {
            *e = &h.day;
        }
    }
    data.holdings
        .iter()
        .filter(|h| last.get(h.account_id.as_str()) == Some(&h.day.as_str()))
        .collect()
}

// For a held symbol with no buy in the transactions: the earliest synced transaction date (the holding's day when
// there are none). None when not held or a buy is there.
pub fn trade_gap(data: &FinanceData, symbol: &str) -> Option<String> {
    let held = current_holdings(data)
        .into_iter()
        .find(|h| h.symbol == symbol && h.quantity != 0.0)?;
    if data.txns.iter().any(|t| t.kind == "buy" && t.symbol == symbol) {
        return None;
    }
    Some(
        data.txns
            .iter()
            .map(|t| t.date.clone())
            .min()
            .unwrap_or_else(|| held.day.clone()),
    )
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    pub key: String,
    pub label: String,
    pub value_nok: f64,
    pub share: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub total_nok: f64,
    pub by_account: Vec<Share>,
    pub by_currency: Vec<Share>,
    pub missing_nok: usize,
    pub note: String,
}

pub fn summary(data: &FinanceData) -> Summary {
    let held = current_holdings(data);
    let valued: Vec<(&Holding, f64)> = held.iter().filter_map(|h| h.value_nok.map(|v| (*h, v))).collect();
    let total: f64 = valued.iter().map(|(_, v)| v).sum();
    let split = |key: &dyn Fn(&Holding) -> String, label: &dyn Fn(&str) -> String| {
        let mut order: Vec<String> = Vec::new();
        let mut sums: HashMap<String, f64> = HashMap::new();
        for (h, v) in &valued {
            let k = key(h);
            if !sums.contains_key(&k) {
                order.push(k.clone());
            }
            *sums.entry(k).or_default() += v;
        }
        let mut out: Vec<Share> = order
            .into_iter()
            .map(|k| {
                let v = sums[&k];
                Share {
                    label: label(&k),
                    key: k,
                    value_nok: v,
                    share: if total != 0.0 { v / total } else { 0.0 },
                }
            })
            .collect();
        out.sort_by(|a, b| b.value_nok.total_cmp(&a.value_nok));
        out
    };
    let names: HashMap<&str, &str> = data.accounts.iter().map(|a| (a.id.as_str(), a.name.as_str())).collect();
    let missing = held.len() - valued.len();
    Summary {
        total_nok: total,
        by_account: split(&|h| h.account_id.clone(), &|k| {
            names.get(k).map_or_else(|| k.to_string(), |n| n.to_string())
        }),
        by_currency: split(&|h| h.currency.clone(), &|k| k.to_string()),
        missing_nok: missing,
        note: if missing > 0 {
            format!("{} without NOK value", plural(missing, "holding"))
        } else {
            String::new()
        },
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldingRow {
    pub account_id: String,
    pub symbol: String,
    pub name: String,
    pub currency: String,
    pub quantity: f64,
    pub value_local: f64,
    pub cost_nok: Option<f64>,
    pub value_nok: Option<f64>,
    pub gain_nok: Option<f64>,
    pub gain_pct: Option<f64>,
    pub weight: Option<f64>,
}

// What the holdings gained since they were bought, over the `known` of all `held` that have a cost.
#[derive(Debug, Clone, PartialEq)]
pub struct Bought {
    pub gain_nok: f64,
    pub pct: Option<f64>,
    pub known: usize,
    pub held: usize,
}

pub fn since_purchase(data: &FinanceData) -> Option<Bought> {
    let rows = holding_rows(data, "value");
    let known: Vec<(f64, f64)> = rows.iter().filter_map(|r| r.gain_nok.zip(r.cost_nok)).collect();
    let gain: f64 = known.iter().map(|k| k.0).sum();
    let cost: f64 = known.iter().map(|k| k.1).sum();
    (!known.is_empty()).then(|| Bought {
        gain_nok: gain,
        pct: (cost != 0.0).then(|| gain / cost.abs() * 100.0),
        known: known.len(),
        held: rows.len(),
    })
}

pub fn holding_rows(data: &FinanceData, sort: &str) -> Vec<HoldingRow> {
    let total = summary(data).total_nok;
    let mut rows: Vec<HoldingRow> = current_holdings(data)
        .into_iter()
        .map(|h| {
            let rate = h.value_nok.filter(|_| h.value_local != 0.0).map(|v| v / h.value_local);
            let cost_nok = rate.map(|r| h.cost_local * r);
            let gain_nok = match (cost_nok, h.value_nok) {
                (Some(c), Some(v)) if h.cost_local != 0.0 => Some(v - c),
                _ => None,
            };
            HoldingRow {
                account_id: h.account_id.clone(),
                symbol: h.symbol.clone(),
                name: h.name.clone(),
                currency: h.currency.clone(),
                quantity: h.quantity,
                value_local: h.value_local,
                cost_nok,
                value_nok: h.value_nok,
                gain_nok,
                gain_pct: match (gain_nok, cost_nok) {
                    (Some(g), Some(c)) if c != 0.0 => Some(g / c.abs() * 100.0),
                    _ => None,
                },
                weight: h.value_nok.filter(|_| total != 0.0).map(|v| v / total),
            }
        })
        .collect();
    let by = |r: &HoldingRow| if sort == "gain" { r.gain_nok } else { r.value_nok };
    // Highest first, unknown values last.
    let key = |r: &HoldingRow| by(r).unwrap_or(f64::NEG_INFINITY);
    rows.sort_by(|a, b| key(b).total_cmp(&key(a)).then_with(|| a.name.cmp(&b.name)));
    rows
}

pub const IB_NOT_CONNECTED: &str = "IB connector not connected";

pub fn sync_error_hint(message: &str) -> &'static str {
    if message == IB_NOT_CONNECTED {
        "Sign in to the IB connector in claude.ai"
    } else {
        ""
    }
}

// A failed sync in words, with why it failed.
#[derive(Debug, Clone, PartialEq)]
pub struct SyncFailure {
    pub text: String,
    pub why: String,
    // The server's own words.
    pub error: String,
}

// `at` is when the data that still shows is from, 0 when there is none.
pub fn sync_failure(who: &str, error: &str, at: i64, now: i64) -> SyncFailure {
    let what = if error == IB_NOT_CONNECTED {
        "IB is not connected".to_string()
    } else {
        format!("{who} did not sync")
    };
    let hint = sync_error_hint(error);
    SyncFailure {
        text: if at > 0 {
            format!("{what}. Prices from {}", stamp(at, now))
        } else {
            what
        },
        why: if hint.is_empty() { error } else { hint }.into(),
        error: error.into(),
    }
}

// Of several accounts that failed, the one with the oldest data.
pub fn accounts_failure(accounts: &[Account], now: i64) -> Option<SyncFailure> {
    let failed = accounts.iter().filter_map(|a| Some((a, a.last_error.as_ref()?)));
    let (a, e) = failed.min_by_key(|(a, _)| a.updated_at)?;
    Some(sync_failure(&a.name, &e.message, a.updated_at, now))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Staleness {
    pub text: String,
    pub stale: bool,
}

const STALE_MS: i64 = 3 * 86_400_000;

// "Updated 2 h ago" for an account, stale when the last update is over 3 days old.
pub fn staleness(updated_at: i64, now: i64) -> Staleness {
    if updated_at == 0 {
        return Staleness {
            text: "Never updated".into(),
            stale: true,
        };
    }
    let min = (now - updated_at).div_euclid(60_000).max(0);
    let ago = match min {
        0 => "just now".to_string(),
        m if m < 60 => format!("{m} min ago"),
        m if m < 1440 => format!("{} h ago", m / 60),
        m => format!("{} d ago", m / 1440),
    };
    Staleness {
        text: format!("Updated {ago}"),
        stale: now - updated_at > STALE_MS,
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TxnFilter {
    pub account: String,
    pub kind: String,
    pub text: String,
    pub from: String,
    pub to: String,
}

impl TxnFilter {
    pub fn is_set(&self) -> bool {
        !(self.account.is_empty()
            && self.kind.is_empty()
            && self.text.trim().is_empty()
            && self.from.is_empty()
            && self.to.is_empty())
    }
}

// Transactions matching every set filter field, newest first; text matches symbol or name, from and to are inclusive.
pub fn filter_txns<'a>(txns: &'a [Txn], f: &TxnFilter) -> Vec<&'a Txn> {
    let text = f.text.trim().to_lowercase();
    let mut out: Vec<&Txn> = txns
        .iter()
        .filter(|t| {
            (f.account.is_empty() || t.account_id == f.account)
                && (f.kind.is_empty() || t.kind == f.kind)
                && (f.from.is_empty() || t.date >= f.from)
                && (f.to.is_empty() || t.date <= f.to)
                && (text.is_empty() || t.symbol.to_lowercase().contains(&text) || t.name.to_lowercase().contains(&text))
        })
        .collect();
    out.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| a.key.cmp(&b.key)));
    out
}

// The filter of the currency exchanges. They are stored as "other", with a pair such as USD.NOK as their symbol.
pub const EXCHANGE: &str = "exchange";

pub fn is_exchange(t: &Txn) -> bool {
    let code = |s: &str| s.len() == 3 && s.bytes().all(|b| b.is_ascii_uppercase());
    let pair = t.symbol.split_once('.');
    t.kind == "other" && pair.is_some_and(|(from, to)| code(from) && code(to))
}

// `filter_txns` without the currency exchanges, or with only them when the filter asks for those.
pub fn shown_txns<'a>(txns: &'a [Txn], f: &TxnFilter) -> Vec<&'a Txn> {
    let exchange = f.kind == EXCHANGE;
    let mut f = f.clone();
    if exchange {
        f.kind.clear();
    }
    let mut rows = filter_txns(txns, &f);
    rows.retain(|t| is_exchange(t) == exchange);
    rows
}

// The day of the last transaction. IB exchanges a few kroner by itself, which is not one.
pub fn last_txn(txns: &[Txn]) -> Option<&str> {
    txns.iter().filter(|t| !is_exchange(t)).map(|t| t.date.as_str()).max()
}

// The last buy or sell; of one day the one that stands first on the page.
pub fn last_trade(txns: &[Txn]) -> Option<&Txn> {
    let trades = txns.iter().filter(|t| t.kind == "buy" || t.kind == "sell");
    trades.min_by(|a, b| b.date.cmp(&a.date).then_with(|| a.key.cmp(&b.key)))
}

// Said when no buy or sell is known. The sync reaches back to its first row of any kind.
pub fn no_trades(txns: &[Txn], now: i64) -> Option<String> {
    if txns.iter().any(|t| t.kind == "buy" || t.kind == "sell") {
        return None;
    }
    let since = txns.iter().map(|t| t.date.as_str()).min();
    let since = since.map_or(" yet".into(), |day| format!(" since {}", day_text(day, now)));
    Some(format!("No buys or sells{since}. Older ones come from an IB statement"))
}

fn nok_rate(t: &Txn) -> Option<f64> {
    if t.currency == "NOK" {
        Some(1.0)
    } else {
        t.amount_nok.filter(|_| t.amount != 0.0).map(|n| n / t.amount)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YearTotals {
    pub year: String,
    pub dividends_nok: f64,
    pub tax_nok: f64,
    pub fees_nok: f64,
    pub interest_nok: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstrumentDividends {
    pub symbol: String,
    pub name: String,
    pub dividends_nok: f64,
    pub count: usize,
    pub last_date: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DividendsAndFees {
    pub years: Vec<YearTotals>,
    pub by_instrument: Vec<InstrumentDividends>,
    pub missing_nok: usize,
    pub note: String,
}

pub fn dividends_and_fees(data: &FinanceData) -> DividendsAndFees {
    let mut years: BTreeMap<String, YearTotals> = BTreeMap::new();
    let mut inst: Vec<(String, InstrumentDividends)> = Vec::new();
    let mut missing = 0;
    for t in &data.txns {
        if !["dividend", "tax", "fee", "interest"].contains(&t.kind.as_str()) && t.fee <= 0.0 {
            continue;
        }
        let Some(rate) = nok_rate(t) else {
            missing += 1;
            continue;
        };
        let year: String = t.date.chars().take(4).collect();
        let y = years.entry(year.clone()).or_insert_with(|| YearTotals {
            year,
            ..Default::default()
        });
        let nok = t.amount * rate;
        match t.kind.as_str() {
            "dividend" => {
                y.dividends_nok += nok;
                let k = if t.symbol.is_empty() { &t.name } else { &t.symbol };
                let i = match inst.iter().position(|(key, _)| key == k) {
                    Some(i) => i,
                    None => {
                        inst.push((
                            k.clone(),
                            InstrumentDividends {
                                symbol: t.symbol.clone(),
                                name: t.name.clone(),
                                ..Default::default()
                            },
                        ));
                        inst.len() - 1
                    }
                };
                let d = &mut inst[i].1;
                d.dividends_nok += nok;
                d.count += 1;
                if t.date > d.last_date {
                    d.last_date = t.date.clone();
                }
            }
            "interest" => y.interest_nok += nok,
            "tax" => y.tax_nok -= nok,
            "fee" => y.fees_nok -= nok,
            _ => {}
        }
        y.fees_nok += t.fee * rate;
    }
    let mut by_instrument: Vec<InstrumentDividends> = inst.into_iter().map(|(_, d)| d).collect();
    by_instrument.sort_by(|a, b| {
        b.dividends_nok
            .total_cmp(&a.dividends_nok)
            .then_with(|| a.name.cmp(&b.name))
    });
    DividendsAndFees {
        years: years.into_values().rev().collect(),
        by_instrument,
        missing_nok: missing,
        note: if missing > 0 {
            format!("{} without NOK value", plural(missing, "row"))
        } else {
            String::new()
        },
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesPoint {
    pub day: String,
    pub value_nok: f64,
}

fn range_days(range: &str) -> i64 {
    match range {
        "1M" => 30,
        "1Y" => 365,
        _ => 0,
    }
}

// The summed NOK value per snapshot day, each account carried forward, from the range start to today.
pub fn value_series(snapshots: &[Snapshot], range: &str, today: &str) -> Vec<SeriesPoint> {
    let n = range_days(range);
    let from = if n > 0 { add_days(today, -n) } else { String::new() };
    let mut days: BTreeSet<String> = snapshots.iter().map(|s| s.day.clone()).collect();
    if !from.is_empty() && days.first().is_some_and(|d| *d < from) {
        days.insert(from.clone());
    }
    let mut sorted: Vec<&Snapshot> = snapshots.iter().collect();
    sorted.sort_by(|a, b| a.day.cmp(&b.day));
    let mut latest: Vec<(&str, f64)> = Vec::new();
    let mut points = Vec::new();
    let mut i = 0;
    for day in days {
        while i < sorted.len() && sorted[i].day <= day {
            let s = sorted[i];
            match latest.iter_mut().find(|(a, _)| *a == s.account_id) {
                Some(e) => e.1 = s.value_nok,
                None => latest.push((&s.account_id, s.value_nok)),
            }
            i += 1;
        }
        if day >= from && day.as_str() <= today {
            points.push(SeriesPoint {
                day,
                value_nok: latest.iter().map(|(_, v)| v).sum(),
            });
        }
    }
    points
}

pub fn nok_text(n: f64) -> String {
    format!("{} NOK", js_num(jround(n)))
}

fn pct_text(share: f64) -> String {
    format!("{}%", js_num(jround(share * 100.0)))
}

fn qty(n: f64) -> String {
    js_num(jround(n * 10_000.0) / 10_000.0)
}

fn holding_line(r: &HoldingRow) -> String {
    let named = if !r.symbol.is_empty() && !r.name.is_empty() {
        format!(" {}", r.name)
    } else {
        String::new()
    };
    let id = if r.symbol.is_empty() { &r.name } else { &r.symbol };
    let head = format!("- {} {id}{named}: {}", r.account_id, qty(r.quantity));
    let Some(value) = r.value_nok else {
        return format!("{head}, {} {} (no NOK value)", qty(r.value_local), r.currency);
    };
    let gain = r.gain_nok.map_or(String::new(), |g| {
        let p = r
            .gain_pct
            .map_or(String::new(), |p| format!(" ({}%)", js_num(jround(p))));
        format!(", gain {}{p}", nok_text(g))
    });
    let cost = r.cost_nok.map_or(String::new(), |c| format!(", cost {}", nok_text(c)));
    format!(
        "{head}, {} ({}), {}{cost}{gain}",
        nok_text(value),
        pct_text(r.weight.unwrap_or(0.0)),
        r.currency
    )
}

fn account_label(a: &Account) -> String {
    if a.name == a.id {
        a.id.clone()
    } else {
        format!("{} [{}]", a.name, a.id)
    }
}

// The portfolio as plain text for Claude, the same as financeText on the server.
pub fn finance_text(data: &FinanceData, now: i64) -> String {
    if data.accounts.is_empty() {
        return "No finance data yet.".into();
    }
    let s = summary(data);
    let note = if s.note.is_empty() {
        String::new()
    } else {
        format!(" ({})", s.note)
    };
    let mut lines = vec![format!("Total: {}{note}", nok_text(s.total_nok)), "Accounts:".into()];
    for a in &data.accounts {
        let held = s
            .by_account
            .iter()
            .find(|v| v.key == a.id)
            .map_or("no holdings".to_string(), |v| {
                format!("{}, {}", nok_text(v.value_nok), pct_text(v.share))
            });
        let err = a
            .last_error
            .as_ref()
            .map_or(String::new(), |e| format!("; last sync failed: {}", e.message));
        lines.push(format!(
            "- {}: {held}; {} from {}{err}",
            account_label(a),
            staleness(a.updated_at, now).text,
            a.source
        ));
    }
    if !s.by_currency.is_empty() {
        let split: Vec<String> = s
            .by_currency
            .iter()
            .map(|c| format!("{} {} {}", c.label, nok_text(c.value_nok), pct_text(c.share)))
            .collect();
        lines.push(format!("By currency: {}", split.join(", ")));
    }
    let rows = holding_rows(data, "value");
    if !rows.is_empty() {
        lines.push("Holdings:".into());
        lines.extend(rows.iter().map(holding_line));
    }
    let df = dividends_and_fees(data);
    if !df.years.is_empty() {
        let note = if df.note.is_empty() {
            String::new()
        } else {
            format!(" ({})", df.note)
        };
        lines.push(format!("Dividends and fees per year{note}:"));
        for y in &df.years {
            lines.push(format!(
                "- {}: dividends {}, tax {}, fees {}, interest {}",
                y.year,
                nok_text(y.dividends_nok),
                nok_text(y.tax_nok),
                nok_text(y.fees_nok),
                nok_text(y.interest_nok)
            ));
        }
    }
    if !data.txns.is_empty() {
        let first = data.txns.iter().map(|t| &t.date).min().cloned().unwrap_or_default();
        let last = data.txns.iter().map(|t| &t.date).max().cloned().unwrap_or_default();
        lines.push(format!("Transactions: {}, {first} to {last}", data.txns.len()));
    }
    lines.join("\n")
}

// The Ask Claude prompt with the portfolio hidden, web's MARKETS_ASK.
pub const MARKETS_ASK: [&str; 6] = [
    "Give me a short read of world markets today. Check with mcp__agentview__finance (action markets), the IB connector's research tools and web search rather than guess.",
    "1. What moved: the regions, indexes and biggest companies with the largest moves, and why.",
    "2. Macro: what rates, oil, gold, bitcoin, the dollar and VIX say about risk.",
    "3. What to watch next: earnings, central banks and data due this week.",
    "Leave my portfolio out: do not look up or mention my holdings, values or trades.",
    "Do not place, draft or change any order, alert or watchlist.",
];

// The Ask Claude prompt, the same text as web's financeAsk; hidden, the markets prompt.
pub fn finance_ask(data: &FinanceData, now: i64, hidden: bool) -> String {
    if hidden {
        return MARKETS_ASK.join("\n");
    }
    [
        "Research my portfolio and give me a short, practical read. Check with the IB connector's research tools and web search rather than guess, and use mcp__agentview__finance for my holdings and transactions.",
        "1. Concentration: the largest positions and accounts, and how much of the total the top five hold.",
        "2. Currency exposure: the split per currency and what it means for an investor who spends NOK.",
        "3. Fees: what I paid per year in commissions and fees, and where they could be lower.",
        "4. Dividend history per year and per instrument, and dividends coming up on what I hold.",
        "5. Earnings and news on the largest positions: upcoming earnings dates and recent news that matters.",
        "If history is missing (old dividends, fees or trades), say which IB activity statement to upload, or add rows you can read with mcp__agentview__finance.",
        "Do not place, draft or change any order, alert or watchlist; leave every trade decision to me.",
        "",
        &finance_text(data, now),
    ]
    .join("\n")
}

// The value line's colour for the selected period: "ok", "err" or "accent".
pub fn line_tone(change: f64) -> &'static str {
    if change > 0.0 {
        "ok"
    } else if change < 0.0 {
        "err"
    } else {
        "accent"
    }
}

// A cost as the run card shows it (shared/finance/cost.ts `money`).
pub fn money(n: f64, billing: &str) -> String {
    match billing {
        "plan" => "Plan".into(),
        "none" => "-".into(),
        _ if n > 0.0 && n < 0.005 => "<$0.01".into(),
        _ if n < 10.0 => format!("${n:.2}"),
        _ => format!("${}", js_num(jround(n))),
    }
}

// Whether a reply is still for the page shown: a stock or instrument reply counts only while that one is open.
pub fn still_shown(path: &str, query: &[(&str, String)], open: Option<&str>) -> bool {
    let detail = matches!(path, "/api/finance/stock" | "/api/finance/instrument");
    !detail || query.first().is_some_and(|(_, key)| Some(key.as_str()) == open)
}

// How often a stock page asks again, 5 s apart, for prices the server does not have yet.
const STOCK_TRIES: u32 = 6;

// Whether a reply that is still waiting for data is asked for again. The server ends every other wait itself, while a
// stock IB has no prices for would wait for as long as it is open.
pub fn ask_again(path: &str, tries: u32) -> bool {
    path != "/api/finance/stock" || tries < STOCK_TRIES
}
