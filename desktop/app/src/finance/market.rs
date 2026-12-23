// The view logic of shared/finance/market.ts (as Android's MarketLogic.kt): sessions, series, key numbers, the
// watchlist, returns and the stock page prompt.
use std::collections::BTreeMap;

use jiff::Timestamp;
use jiff::tz::TimeZone;
use serde::{Deserialize, Serialize};

use super::data::{Bar, Earnings, FinanceData, Gauge, MarketData, OptionSide, OptionSnap, Quote, Snapshot, Txn};
use super::rules::{
    HoldingRow, SeriesPoint, Share, SyncFailure, add_days, current_holdings, holding_rows, round2, summary,
    sync_failure, value_series,
};
use crate::format::jround;

pub const VIX_SYMBOLS: [(&str, &str); 4] = [("VIX9D", "9D"), ("VIX", "30D"), ("VIX3M", "3M"), ("VIX6M", "6M")];
pub const INDEX_SYMBOLS: [&str; 2] = ["SPY", "QQQ"];
pub const TAX_RATE: f64 = 0.22 * 1.72;
pub const TAX_NOTE: &str = "Estimate: 22% × 1.72 on unrealised gain, ignoring ASK and shielding deduction";
pub const STRESS_NOTE: &str = "Stress: short end above 3M";
// The periods under the desktop's charts.
pub const PERIODS: [&str; 5] = ["1M", "3M", "YTD", "1Y", "All"];
pub const STOCK_PERIODS: [&str; 6] = ["1M", "6M", "YTD", "1Y", "5Y", "10Y"];

// Full-day exchange holidays, as New York and Frankfurt dates.
const NYSE_HOLIDAYS: [&str; 20] = [
    "2026-01-01",
    "2026-01-19",
    "2026-02-16",
    "2026-04-03",
    "2026-05-25",
    "2026-06-19",
    "2026-07-03",
    "2026-09-07",
    "2026-11-26",
    "2026-12-25",
    "2027-01-01",
    "2027-01-18",
    "2027-02-15",
    "2027-03-26",
    "2027-05-31",
    "2027-06-18",
    "2027-07-05",
    "2027-09-06",
    "2027-11-25",
    "2027-12-24",
];
const EUREX_HOLIDAYS: [&str; 12] = [
    "2026-01-01",
    "2026-04-03",
    "2026-04-06",
    "2026-05-01",
    "2026-12-24",
    "2026-12-25",
    "2026-12-31",
    "2027-01-01",
    "2027-03-26",
    "2027-03-29",
    "2027-12-24",
    "2027-12-31",
];
// NYSE half days, closing at 13:00 New York time.
const NYSE_EARLY_CLOSES: [&str; 3] = ["2026-11-27", "2026-12-24", "2027-11-26"];

pub fn breakeven(kind: &str, strike: f64, bid: Option<f64>, ask: Option<f64>) -> Option<f64> {
    let mid = (bid? + ask?) / 2.0;
    let v = if kind == "call" { strike + mid } else { strike - mid };
    Some(jround(v * 1e6) / 1e6)
}

fn zoned(at: i64, zone: &str) -> Option<jiff::Zoned> {
    let tz = TimeZone::get(zone).ok()?;
    Some(Timestamp::from_millisecond(at).ok()?.to_zoned(tz))
}

fn session_state(at: i64, zone: &str, holidays: &[&str], open: i32, close: i32, early: &[&str]) -> &'static str {
    let Some(t) = zoned(at, zone) else {
        return "closed";
    };
    let min = i32::from(t.hour()) * 60 + i32::from(t.minute());
    let day = t.date().to_string();
    let weekend = matches!(
        t.weekday(),
        jiff::civil::Weekday::Saturday | jiff::civil::Weekday::Sunday
    );
    if weekend || holidays.contains(&day.as_str()) || min < open {
        return "closed";
    }
    let close = if early.contains(&day.as_str()) { 780 } else { close };
    if min < close { "open" } else { "after hours" }
}

pub fn option_market(currency: &str) -> &'static str {
    if currency == "EUR" { "eurex" } else { "us" }
}

fn zone_of(currency: &str) -> &'static str {
    if option_market(currency) == "eurex" {
        "Europe/Berlin"
    } else {
        "America/New_York"
    }
}

fn market_session(at: i64, market: &str) -> &'static str {
    if market == "eurex" {
        session_state(at, "Europe/Berlin", &EUREX_HOLIDAYS, 540, 1050, &[])
    } else {
        session_state(at, "America/New_York", &NYSE_HOLIDAYS, 570, 960, &NYSE_EARLY_CLOSES)
    }
}

// The session a quote's time falls in, by the listing's market, so a price after the close can be marked.
pub fn quote_session(at: i64, currency: &str) -> &'static str {
    market_session(at, option_market(currency))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct QuotesAsOf {
    pub at: i64,
    pub session: String,
}

// The newest quote time on the watchlist and its listing's session.
pub fn quotes_as_of(market: &MarketData) -> Option<QuotesAsOf> {
    let (at, e) = market
        .watchlist
        .iter()
        .filter_map(|e| market.quotes.get(&e.symbol).map(|q| (q.at, e)))
        .filter(|(at, _)| *at > 0)
        .fold(None, |best: Option<(i64, _)>, x| match best {
            Some(b) if b.0 >= x.0 => Some(b),
            _ => Some(x),
        })?;
    Some(QuotesAsOf {
        at,
        session: quote_session(at, &e.currency).into(),
    })
}

// The market sync that failed, with the time of the newest price there is.
pub fn market_failure(m: &MarketData, now: i64) -> Option<SyncFailure> {
    let e = m.sync.last_error.as_ref()?;
    let at = quotes_as_of(m).map_or(m.sync.last_run, |q| q.at);
    Some(sync_failure("The market", &e.message, at, now))
}

pub fn iv_note(s: &OptionSnap, market: &str) -> Option<String> {
    let open = market_session(s.at, market) == "open";
    (s.call.iv.is_none() && s.put.iv.is_none() && !open).then(|| {
        format!(
            "IB gives implied volatility only while the {} market is open",
            if market == "eurex" { "Eurex" } else { "US" }
        )
    })
}

fn stock_range_days(range: &str) -> i64 {
    match range {
        "1M" => 30,
        "6M" => 182,
        "2Y" => 730,
        "5Y" => 1826,
        "10Y" => 3652,
        _ => 365,
    }
}

fn range_from(range: &str, today: &str) -> String {
    add_days(today, -stock_range_days(range))
}

fn by_day(mut bars: Vec<Bar>) -> Vec<Bar> {
    bars.sort_by(|a, b| a.day.cmp(&b.day));
    bars
}

// The closes with the quote's price appended as today's point while its market trades (or traded after the close).
pub fn chart_closes(rows: &[Bar], quote: Option<&Quote>, currency: &str) -> Vec<Bar> {
    let Some((last, q)) = quote.and_then(|q| q.last.map(|l| (l, q))) else {
        return rows.to_vec();
    };
    if q.at <= 0 || quote_session(q.at, currency) == "closed" {
        return rows.to_vec();
    }
    let Some(day) = zoned(q.at, zone_of(currency)).map(|z| z.date().to_string()) else {
        return rows.to_vec();
    };
    let mut out = rows.to_vec();
    if !rows.iter().any(|b| b.day >= day) {
        out.push(Bar { day, close: last });
    }
    out
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeMarker {
    pub day: String,
    pub kind: String,
    pub quantity: f64,
    pub price: f64,
    pub account_id: String,
}

pub fn trade_markers(txns: &[Txn], symbol: &str, range: &str, today: &str) -> Vec<TradeMarker> {
    let from = range_from(range, today);
    let mut t: Vec<&Txn> = txns
        .iter()
        .filter(|t| {
            (t.kind == "buy" || t.kind == "sell") && t.symbol == symbol && t.date >= from && t.date.as_str() <= today
        })
        .collect();
    t.sort_by(|a, b| a.date.cmp(&b.date));
    t.into_iter()
        .map(|t| TradeMarker {
            day: t.date.clone(),
            kind: t.kind.clone(),
            quantity: t.quantity.abs(),
            price: t.price,
            account_id: t.account_id.clone(),
        })
        .collect()
}

// A trade on a chart's line: the buys or the sells of one of its days, at their average price.
#[derive(Debug, Clone, PartialEq)]
pub struct Trade {
    pub day: String,
    pub buy: bool,
    pub quantity: f64,
    pub price: f64,
}

// The trades of the days `bars` cover, oldest day first. A day without a close, as in weekly history, counts for the
// next one, and a day after the last close for that one, up to a week.
pub fn trades_on(bars: &[Bar], trades: &[TradeMarker]) -> Vec<Trade> {
    let mut out: Vec<Trade> = vec![];
    let (Some(first), Some(last)) = (bars.first(), bars.last()) else {
        return out;
    };
    let end = add_days(&last.day, 7);
    for t in trades.iter().filter(|t| t.day >= first.day && t.day <= end) {
        let at = bars.partition_point(|b| b.day < t.day);
        let day = &bars.get(at).unwrap_or(last).day;
        let buy = t.kind == "buy";
        match out.iter_mut().find(|o| o.day == *day && o.buy == buy) {
            Some(o) => {
                let paid = o.price * o.quantity + t.price * t.quantity;
                o.quantity += t.quantity;
                if o.quantity > 0.0 {
                    o.price = paid / o.quantity;
                }
            }
            None => out.push(Trade {
                day: day.clone(),
                buy,
                quantity: t.quantity,
                price: t.price,
            }),
        }
    }
    out
}

// What a held share cost on average in its own currency, over all accounts. None when they hold it in two currencies.
pub fn average_cost(data: &FinanceData, symbol: &str) -> Option<f64> {
    let held: Vec<_> = current_holdings(data)
        .into_iter()
        .filter(|h| h.symbol == symbol && h.quantity != 0.0)
        .collect();
    let one = held.iter().all(|h| h.currency == held[0].currency);
    let cost: f64 = held.iter().map(|h| h.cost_local).sum();
    let quantity: f64 = held.iter().map(|h| h.quantity).sum();
    (one && cost != 0.0 && quantity != 0.0).then(|| cost / quantity)
}

// Where `last` lies between the low and the high of a year, from 0 to 1.
pub fn range_part(low: f64, high: f64, last: f64) -> Option<f32> {
    (high > low).then(|| ((last - low) / (high - low)).clamp(0.0, 1.0) as f32)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Position {
    pub quantity: f64,
    pub value_nok: Option<f64>,
    pub gain_nok: Option<f64>,
    pub gain_pct: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct KeyNumbers {
    pub last: Option<f64>,
    pub at: Option<i64>,
    pub day_abs: Option<f64>,
    pub day_pct: Option<f64>,
    pub ytd_pct: Option<f64>,
    pub high52: Option<f64>,
    pub low52: Option<f64>,
    pub from_high_pct: Option<f64>,
    pub from_low_pct: Option<f64>,
    pub div_yield: Option<f64>,
    pub hv: Option<f64>,
    pub iv: Option<f64>,
    pub iv_from_options: bool,
    pub position: Option<Position>,
}

fn sum_all(xs: impl Iterator<Item = Option<f64>>) -> Option<f64> {
    xs.sum()
}

// How far the price is from its high or low, in percent of that.
pub fn distance(last: Option<f64>, r: Option<f64>) -> Option<f64> {
    match (last, r) {
        (Some(l), Some(r)) if r != 0.0 => Some(round2((l - r) / r * 100.0)),
        _ => None,
    }
}

pub fn key_numbers(symbol: &str, q: Option<&Quote>, rows: &[HoldingRow], options: Option<&OptionSnap>) -> KeyNumbers {
    let held: Vec<&HoldingRow> = rows.iter().filter(|r| r.symbol == symbol).collect();
    let value_nok = sum_all(held.iter().map(|r| r.value_nok));
    let gain_nok = sum_all(held.iter().map(|r| r.gain_nok));
    let cost_nok = sum_all(held.iter().map(|r| r.cost_nok));
    let side_ivs: Vec<f64> = options
        .filter(|o| o.symbol == symbol)
        .map(|o| [o.call.iv, o.put.iv].into_iter().flatten().collect())
        .unwrap_or_default();
    let iv_from_options = q.and_then(|q| q.iv).is_none() && !side_ivs.is_empty();
    let (last, high, low) = (
        q.and_then(|q| q.last),
        q.and_then(|q| q.high52),
        q.and_then(|q| q.low52),
    );
    KeyNumbers {
        last,
        at: q.map(|q| q.at),
        day_abs: q.and_then(|q| q.day_abs),
        day_pct: q.and_then(|q| q.day_pct),
        ytd_pct: q.and_then(|q| q.ytd_pct),
        high52: high,
        low52: low,
        from_high_pct: distance(last, high),
        from_low_pct: distance(last, low),
        div_yield: q.and_then(|q| q.div_yield),
        hv: q.and_then(|q| q.hv),
        iv: if iv_from_options {
            Some(round2(side_ivs.iter().sum::<f64>() / side_ivs.len() as f64))
        } else {
            q.and_then(|q| q.iv)
        },
        iv_from_options,
        position: (!held.is_empty()).then(|| Position {
            quantity: held.iter().map(|r| r.quantity).sum(),
            value_nok,
            gain_nok,
            gain_pct: match (gain_nok, cost_nok) {
                (Some(g), Some(c)) if c != 0.0 => Some(round2(g / c.abs() * 100.0)),
                _ => None,
            },
        }),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchRow {
    pub symbol: String,
    pub name: String,
    pub source: String,
    pub last: Option<f64>,
    pub day_abs: Option<f64>,
    pub day_pct: Option<f64>,
    pub ytd_pct: Option<f64>,
    pub from_high_pct: Option<f64>,
}

// The watchlist by symbol; its table sorts it further.
pub fn watch_rows(market: &MarketData) -> Vec<WatchRow> {
    let mut rows: Vec<WatchRow> = market
        .watchlist
        .iter()
        .map(|e| {
            let q = market.quotes.get(&e.symbol);
            let last = q.and_then(|q| q.last);
            WatchRow {
                symbol: e.symbol.clone(),
                name: e.name.clone(),
                source: e.source.clone(),
                last,
                day_abs: q.and_then(|q| q.day_abs),
                day_pct: q.and_then(|q| q.day_pct),
                ytd_pct: q.and_then(|q| q.ytd_pct),
                from_high_pct: distance(last, q.and_then(|q| q.high52)),
            }
        })
        .collect();
    rows.sort_by(|a, b| a.symbol.cmp(&b.symbol));
    rows
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Spark {
    pub closes: Vec<f64>,
    pub up: Option<bool>,
}

pub fn sparkline(bars: &[Bar], today: &str) -> Spark {
    let from = add_days(today, -91);
    let closes: Vec<f64> = by_day(
        bars.iter()
            .filter(|b| b.day >= from && b.day.as_str() <= today)
            .cloned()
            .collect(),
    )
    .into_iter()
    .map(|b| b.close)
    .collect();
    let up = (closes.len() >= 2).then(|| closes[closes.len() - 1] >= closes[0]);
    Spark { closes, up }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Line {
    pub key: String,
    pub points: Vec<Bar>,
}

fn series_from(range: &str, today: &str) -> Option<String> {
    match range {
        "1M" => Some(add_days(today, -30)),
        "1Y" => Some(add_days(today, -365)),
        _ => None,
    }
}

// Each line as 100 on the latest first day the lines share in the range.
pub fn rebased(series: &[Line], range: &str, today: &str) -> Vec<Line> {
    let from = series_from(range, today).unwrap_or_default();
    let sorted: Vec<Line> = series
        .iter()
        .map(|s| Line {
            key: s.key.clone(),
            points: by_day(s.points.iter().filter(|p| p.day.as_str() <= today).cloned().collect()),
        })
        .collect();
    let Some(start) = sorted
        .iter()
        .filter_map(|s| s.points.iter().find(|p| p.day >= from).map(|p| p.day.clone()))
        .max()
    else {
        return sorted
            .into_iter()
            .map(|s| Line {
                key: s.key,
                points: vec![],
            })
            .collect();
    };
    sorted
        .into_iter()
        .map(|s| {
            let base = s.points.iter().rev().find(|p| p.day <= start).map(|p| p.close);
            let points = match base {
                Some(b) if b != 0.0 => std::iter::once(Bar {
                    day: start.clone(),
                    close: 100.0,
                })
                .chain(s.points.iter().filter(|p| p.day > start).map(|p| Bar {
                    day: p.day.clone(),
                    close: round2(p.close / b * 100.0),
                }))
                .collect(),
                _ => vec![],
            };
            Line { key: s.key, points }
        })
        .collect()
}

// `points` and the closes of an index from their first day on, 100 on the first day both have; none without two of each.
pub fn against(points: &[Bar], symbol: &str, index: &[Bar], today: &str) -> Option<Vec<Line>> {
    let from = points.first()?.day.as_str();
    let lines = [
        Line {
            key: String::new(),
            points: points.to_vec(),
        },
        Line {
            key: symbol.into(),
            points: cut(index, Some(from)),
        },
    ];
    Some(rebased(&lines, "All", today)).filter(|lines| lines.iter().all(|l| l.points.len() > 1))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PortfolioLine {
    pub source: String,
    pub points: Vec<Bar>,
}

// IB's time-weighted return (1 + twr, value-weighted over accounts on a day) when it covers the range and reaches the
// last snapshot day, else the summed NOK value series.
pub fn portfolio_line(snapshots: &[Snapshot], values: &[SeriesPoint], range: &str, today: &str) -> PortfolioLine {
    let from = series_from(range, today)
        .or_else(|| values.first().map(|v| v.day.clone()))
        .unwrap_or_default();
    let mut by: BTreeMap<&str, (f64, f64)> = BTreeMap::new();
    for s in snapshots {
        let Some(twr) = s.twr else { continue };
        if s.day.as_str() > today {
            continue;
        }
        let e = by.entry(&s.day).or_default();
        e.0 += s.value_nok;
        e.1 += (1.0 + twr) * s.value_nok;
    }
    let twr: Vec<Bar> = by
        .into_iter()
        .filter(|(_, (w, _))| *w > 0.0)
        .map(|(day, (w, v))| Bar {
            day: day.into(),
            close: v / w,
        })
        .collect();
    let last_value = values.last().map(|v| &v.day);
    if twr.len() >= 2 && twr[0].day <= from && last_value.is_some_and(|l| twr[twr.len() - 1].day >= *l) {
        return PortfolioLine {
            source: "twr".into(),
            points: twr,
        };
    }
    PortfolioLine {
        source: "value".into(),
        points: values
            .iter()
            .map(|v| Bar {
                day: v.day.clone(),
                close: v.value_nok,
            })
            .collect(),
    }
}

// The day the desktop measures a period from: the last one of the year before for YTD, none for All.
pub fn period_from(period: &str, today: &str) -> Option<String> {
    let days = match period {
        "1M" => 30,
        "3M" => 91,
        "6M" => 182,
        "1Y" => 365,
        "5Y" => 1826,
        "10Y" => 3652,
        "YTD" => {
            let year: i32 = today.get(..4)?.parse().ok()?;
            return Some(format!("{}-12-31", year - 1));
        }
        _ => return None,
    };
    Some(add_days(today, -days))
}

// The points from `from` on. A `from` without a value starts with the last one before it.
pub fn cut(points: &[Bar], from: Option<&str>) -> Vec<Bar> {
    let points = by_day(points.to_vec());
    let Some(from) = from else { return points };
    let at = points.partition_point(|p| p.day.as_str() < from);
    let mut out = points[at..].to_vec();
    if at > 0 && out.first().is_some_and(|p| p.day != from) {
        out.insert(
            0,
            Bar {
                day: from.into(),
                close: points[at - 1].close,
            },
        );
    }
    out
}

// The portfolio over one period: its value, and the line its return is read from, both from the same first day.
#[derive(Debug, Clone, PartialEq)]
pub struct Period {
    pub values: Vec<Bar>,
    pub line: PortfolioLine,
}

impl Period {
    pub fn new(snapshots: &[Snapshot], period: &str, today: &str) -> Self {
        let bar = |p: SeriesPoint| Bar {
            day: p.day,
            close: p.value_nok,
        };
        let all: Vec<Bar> = value_series(snapshots, "All", today).into_iter().map(bar).collect();
        let values = cut(&all, period_from(period, today).as_deref());
        // "All" counts from the first of the values it gets.
        let line = portfolio_line(snapshots, &points(&values), "All", today);
        Self { values, line }.since(None)
    }

    // From `day` on, or from its own first day.
    pub fn since(mut self, day: Option<&str>) -> Self {
        self.values = cut(&self.values, day);
        self.line.points = cut(&self.line.points, self.values.first().map(|p| p.day.as_str()));
        self
    }

    pub fn is_twr(&self) -> bool {
        self.line.source == "twr"
    }

    pub fn drawdown(&self) -> Drawdown {
        drawdown(&points(&self.values))
    }
}

fn points(bars: &[Bar]) -> Vec<SeriesPoint> {
    bars.iter()
        .map(|b| SeriesPoint {
            day: b.day.clone(),
            value_nok: b.close,
        })
        .collect()
}

// What the holdings gained or lost today in NOK, over those with a quote: `known` of all `held`.
#[derive(Debug, Clone, PartialEq)]
pub struct Today {
    pub change_nok: f64,
    pub pct: Option<f64>,
    pub known: usize,
    pub held: usize,
    // When the newest of the quotes is from.
    pub at: i64,
}

pub fn today_change(data: &FinanceData, quotes: &BTreeMap<String, Quote>) -> Option<Today> {
    let mut out = Today {
        change_nok: 0.0,
        pct: None,
        known: 0,
        held: 0,
        at: 0,
    };
    let mut value = 0.0;
    for h in current_holdings(data).into_iter().filter(|h| h.quantity != 0.0) {
        out.held += 1;
        let quote = quotes.get(&h.symbol).and_then(|q| Some((q.at, q.day_abs?)));
        let nok = h.value_nok.filter(|_| h.value_local != 0.0);
        let (Some((at, day)), Some(nok)) = (quote, nok) else {
            continue;
        };
        out.known += 1;
        out.at = out.at.max(at);
        out.change_nok += h.quantity * day * nok / h.value_local;
        value += nok;
    }
    let before = value - out.change_nok;
    out.pct = (before != 0.0).then(|| out.change_nok / before.abs() * 100.0);
    (out.known > 0).then_some(out)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Drawdown {
    pub current_pct: Option<f64>,
    pub max_pct: Option<f64>,
    pub peak_day: Option<String>,
    pub trough_day: Option<String>,
}

pub fn drawdown(series: &[SeriesPoint]) -> Drawdown {
    if series.len() < 2 {
        return Drawdown {
            current_pct: None,
            max_pct: None,
            peak_day: None,
            trough_day: None,
        };
    }
    let mut peak = &series[0];
    let (mut max, mut current) = (0.0, 0.0);
    let (mut peak_day, mut trough_day) = (None, None);
    for p in series {
        if p.value_nok > peak.value_nok {
            peak = p;
        }
        current = if peak.value_nok > 0.0 {
            (p.value_nok - peak.value_nok) / peak.value_nok * 100.0
        } else {
            0.0
        };
        if current < max {
            max = current;
            peak_day = Some(peak.day.clone());
            trough_day = Some(p.day.clone());
        }
    }
    // + 0.0 turns -0.0 into 0.0.
    Drawdown {
        current_pct: Some(round2(current) + 0.0),
        max_pct: Some(round2(max) + 0.0),
        peak_day,
        trough_day,
    }
}

// Holdings named by their watchlist entry (by conid, else symbol), since IB positions carry raw names like
// "NVD @IBIS"; unmatched keep theirs.
pub fn named_holdings(data: &FinanceData, watchlist: &[super::data::WatchEntry]) -> FinanceData {
    let name_of = |h: &super::data::Holding| {
        h.conid
            .and_then(|c| {
                watchlist
                    .iter()
                    .rev()
                    .find(|w| w.conid == Some(c) && !w.name.is_empty())
            })
            .or_else(|| {
                watchlist
                    .iter()
                    .rev()
                    .find(|w| w.symbol == h.symbol && !w.name.is_empty())
            })
            .map(|w| w.name.clone())
    };
    let mut out = data.clone();
    for h in &mut out.holdings {
        if let Some(n) = name_of(h) {
            h.name = n;
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GainBar {
    pub symbol: String,
    pub name: String,
    pub gain_nok: f64,
}

pub fn gain_bars(data: &FinanceData) -> Vec<GainBar> {
    let mut bars: Vec<GainBar> = Vec::new();
    for r in holding_rows(data, "value") {
        let Some(g) = r.gain_nok else { continue };
        match bars.iter_mut().find(|b| b.symbol == r.symbol) {
            Some(b) => {
                if b.name.is_empty() {
                    b.name = r.name.clone();
                }
                b.gain_nok += g;
            }
            None => bars.push(GainBar {
                symbol: r.symbol.clone(),
                name: r.name.clone(),
                gain_nok: g,
            }),
        }
    }
    for b in &mut bars {
        b.gain_nok = round2(b.gain_nok);
    }
    bars.sort_by(|a, b| b.gain_nok.total_cmp(&a.gain_nok).then_with(|| a.symbol.cmp(&b.symbol)));
    bars
}

pub fn sector_shares(data: &FinanceData, market: &MarketData) -> Vec<Share> {
    let total = summary(data).total_nok;
    let items = market.sectors.as_ref().map(|s| s.items.as_slice()).unwrap_or_default();
    let sum: f64 = items.iter().map(|i| i.weight).sum();
    if total == 0.0 {
        return vec![];
    }
    if sum == 0.0 {
        return vec![Share {
            key: "Unknown".into(),
            label: "Unknown".into(),
            value_nok: round2(total),
            share: 1.0,
        }];
    }
    let mut out: Vec<Share> = items
        .iter()
        .map(|i| Share {
            key: i.name.clone(),
            label: i.name.clone(),
            value_nok: round2(total * i.weight / sum),
            share: jround(i.weight / sum * 10_000.0) / 10_000.0,
        })
        .collect();
    out.sort_by(|a, b| b.value_nok.total_cmp(&a.value_nok).then_with(|| a.key.cmp(&b.key)));
    out
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RealisedRow {
    pub symbol: String,
    pub name: String,
    pub gain_nok: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Realised {
    pub total_nok: f64,
    pub rows: Vec<RealisedRow>,
    pub skipped: usize,
}

// Gain on sells against the running average NOK cost per account and symbol (fees count as cost), oldest trade
// first. Sells without a NOK amount or without earlier buys are skipped and counted.
pub fn realised_gain(txns: &[Txn]) -> Realised {
    realised(txns.iter())
}

// The gain on the sells of one year, none when it has no sell with a known cost.
pub fn realised_in(txns: &[Txn], year: &str) -> Option<f64> {
    fn of(t: &Txn) -> &str {
        t.date.get(..4).unwrap_or_default()
    }
    let sold = txns.iter().filter(|t| t.kind == "sell" && of(t) == year).count();
    let before = realised(txns.iter().filter(|t| of(t) < year));
    let with = realised(txns.iter().filter(|t| of(t) <= year));
    (sold > with.skipped - before.skipped).then(|| round2(with.total_nok - before.total_nok))
}

fn realised<'a>(txns: impl Iterator<Item = &'a Txn>) -> Realised {
    let mut pos: BTreeMap<(String, String), (f64, f64)> = BTreeMap::new();
    let mut gains: Vec<RealisedRow> = Vec::new();
    let mut skipped = 0;
    let mut trades: Vec<&Txn> = txns.filter(|t| t.kind == "buy" || t.kind == "sell").collect();
    trades.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| (a.kind != "buy").cmp(&(b.kind != "buy")))
    });
    for t in trades {
        let key = (t.account_id.clone(), t.symbol.clone());
        let (p_qty, p_cost) = pos.get(&key).copied().unwrap_or_default();
        let qty = t.quantity.abs();
        let rate = t.amount_nok.filter(|_| t.amount != 0.0).map(|n| n / t.amount);
        let fee_nok = rate.map_or(0.0, |r| t.fee * r.abs());
        if t.kind == "buy" {
            match t.amount_nok {
                None => {
                    pos.remove(&key);
                }
                Some(n) => {
                    pos.insert(key, (p_qty + qty, p_cost + n.abs() + fee_nok));
                }
            }
            continue;
        }
        let Some(n) = t.amount_nok.filter(|_| p_qty > 0.0 && qty <= p_qty + 1e-9) else {
            skipped += 1;
            let cost = if p_qty > qty { p_cost * (1.0 - qty / p_qty) } else { 0.0 };
            pos.insert(key, ((p_qty - qty).max(0.0), cost));
            continue;
        };
        let cost_out = p_cost / p_qty * qty;
        pos.insert(key, (p_qty - qty, p_cost - cost_out));
        let g = n.abs() - fee_nok - cost_out;
        match gains.iter_mut().find(|r| r.symbol == t.symbol) {
            Some(r) => {
                if r.name.is_empty() {
                    r.name = t.name.clone();
                }
                r.gain_nok += g;
            }
            None => gains.push(RealisedRow {
                symbol: t.symbol.clone(),
                name: t.name.clone(),
                gain_nok: g,
            }),
        }
    }
    for r in &mut gains {
        r.gain_nok = round2(r.gain_nok);
    }
    gains.sort_by(|a, b| b.gain_nok.total_cmp(&a.gain_nok).then_with(|| a.symbol.cmp(&b.symbol)));
    Realised {
        total_nok: round2(gains.iter().map(|r| r.gain_nok).sum()),
        rows: gains,
        skipped,
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxEstimate {
    pub gains_nok: f64,
    pub losses_nok: f64,
    pub net_nok: f64,
    pub tax_nok: f64,
    pub note: String,
}

pub fn tax_estimate(gains: &[Option<f64>]) -> TaxEstimate {
    let known = gains.iter().flatten();
    let gains_nok = round2(known.clone().filter(|g| **g > 0.0).sum());
    let losses_nok = round2(known.filter(|g| **g < 0.0).sum());
    let net_nok = round2(gains_nok + losses_nok).max(0.0);
    TaxEstimate {
        gains_nok,
        losses_nok,
        net_nok,
        tax_nok: round2(net_nok * TAX_RATE),
        note: TAX_NOTE.into(),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VixPoint {
    pub symbol: String,
    pub label: String,
    pub last: Option<f64>,
    pub prev: Option<f64>,
    pub day_abs: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VixTerm {
    pub points: Vec<VixPoint>,
    pub stress: bool,
    pub at: Option<i64>,
}

pub fn vix_term(gauges: &BTreeMap<String, Gauge>, history: &BTreeMap<String, Vec<Bar>>) -> VixTerm {
    let points: Vec<VixPoint> = VIX_SYMBOLS
        .iter()
        .map(|(symbol, label)| {
            let g = gauges.get(*symbol);
            let closes = by_day(history.get(*symbol).cloned().unwrap_or_default());
            let (mut last, mut prev) = (g.and_then(|g| g.last), None);
            if let Some(l) = last {
                prev = g.and_then(|g| g.day_abs).map(|d| round2(l - d));
            } else if let Some(b) = closes.last() {
                last = Some(b.close);
                prev = (closes.len() > 1).then(|| closes[closes.len() - 2].close);
            }
            VixPoint {
                symbol: (*symbol).into(),
                label: (*label).into(),
                last,
                prev,
                day_abs: last.zip(prev).map(|(l, p)| round2(l - p)),
            }
        })
        .collect();
    let level = |s: &str| points.iter().find(|p| p.symbol == s).and_then(|p| p.last);
    let stress = level("VIX3M").is_some_and(|m3| ["VIX9D", "VIX"].iter().any(|s| level(s).is_some_and(|l| l > m3)));
    let at = VIX_SYMBOLS
        .iter()
        .filter_map(|(s, _)| gauges.get(*s).map(|g| g.at))
        .max();
    VixTerm { points, stress, at }
}

pub fn fix2(n: f64) -> String {
    format!("{n:.2}")
}

pub fn signed(n: f64) -> String {
    format!("{}{}", if n >= 0.0 { "+" } else { "" }, fix2(n))
}

fn price(n: Option<f64>) -> String {
    n.map_or("n/a".into(), fix2)
}

fn iso_minute(at: i64) -> String {
    Timestamp::from_millisecond(at)
        .map(|t| t.strftime("%Y-%m-%dT%H:%M").to_string())
        .unwrap_or_default()
}

// The stored options snapshot in one line, the same text as web's optionsLine.
pub fn options_line(o: &OptionSnap, market: &str) -> String {
    let side = |s: &OptionSide| {
        [
            format!("bid {}", price(s.bid)),
            format!("ask {}", price(s.ask)),
            format!("IV {}", s.iv.map_or("n/a".into(), |v| format!("{}%", fix2(v)))),
            format!("delta {}", s.delta.map_or("n/a".into(), |v| format!("{v:.3}"))),
            format!("theta {}", s.theta.map_or("n/a".into(), |v| format!("{v:.3}"))),
            format!("break-even {}", price(s.break_even)),
        ]
        .join(", ")
    };
    let note = iv_note(o, market).map_or(String::new(), |n| format!(" {n}."));
    format!(
        "Options as of {}Z, expiry {}, strike {}: call {}; put {}.{note}",
        iso_minute(o.at),
        o.expiry,
        fix2(o.strike),
        side(&o.call),
        side(&o.put)
    )
}

fn whole(n: f64) -> String {
    if n == n.floor() && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        super::rules::js_num(round2(n))
    }
}

pub struct AskInput<'a> {
    pub symbol: &'a str,
    pub name: &'a str,
    pub currency: &'a str,
    pub hidden: bool,
}

// The Ask Claude prompt for a stock page, the same text as web's stockAsk; hidden leaves out the position and trades.
pub fn stock_ask(
    a: &AskInput,
    k: &KeyNumbers,
    txns: &[Txn],
    earnings: Option<&Earnings>,
    options: Option<&OptionSnap>,
) -> String {
    let title = if a.name.is_empty() {
        a.symbol.to_string()
    } else {
        format!("{} ({})", a.symbol, a.name)
    };
    let mut nums = Vec::new();
    if let Some(l) = k.last {
        let day = match (k.day_abs, k.day_pct) {
            (Some(d), Some(p)) => format!(" (day {}, {}%)", signed(d), signed(p)),
            _ => String::new(),
        };
        nums.push(format!("last {}{day}", fix2(l)));
    }
    if let Some(y) = k.ytd_pct {
        nums.push(format!("YTD {}%", signed(y)));
    }
    let from = |p: Option<f64>| p.map_or(String::new(), |p| format!(" ({}%)", signed(p)));
    if let Some(h) = k.high52 {
        nums.push(format!("52-week high {}{}", fix2(h), from(k.from_high_pct)));
    }
    if let Some(l) = k.low52 {
        nums.push(format!("52-week low {}{}", fix2(l), from(k.from_low_pct)));
    }
    if let Some(d) = k.div_yield {
        nums.push(format!("dividend yield {}%", fix2(d)));
    }
    if let Some(h) = k.hv {
        nums.push(format!("historical volatility {}%", fix2(h)));
    }
    if let Some(i) = k.iv {
        let from = if k.iv_from_options { " (from options)" } else { "" };
        nums.push(format!("implied volatility {}%{from}", fix2(i)));
    }
    let mut lines = vec![
        format!("Tell me about {title}."),
        if nums.is_empty() {
            "No quote yet.".into()
        } else {
            format!("Numbers: {}.", nums.join(", "))
        },
    ];
    match (&k.position, a.hidden) {
        (Some(p), false) => {
            let mut parts = vec![format!("{} shares", whole(p.quantity))];
            if let Some(v) = p.value_nok {
                parts.push(format!("value {} NOK", fix2(v)));
            }
            if let Some(g) = p.gain_nok {
                parts.push(format!("gain {} NOK{}", signed(g), from(p.gain_pct)));
            }
            lines.push(format!("My position: {}.", parts.join(", ")));
        }
        (None, false) => lines.push("I do not hold it.".into()),
        _ => {}
    }
    if !a.hidden {
        let mut trades: Vec<&Txn> = txns
            .iter()
            .filter(|t| (t.kind == "buy" || t.kind == "sell") && t.symbol == a.symbol)
            .collect();
        trades.sort_by(|x, y| x.date.cmp(&y.date));
        if !trades.is_empty() {
            let list: Vec<String> = trades
                .iter()
                .map(|t| {
                    format!(
                        "{} {} {} at {} {}",
                        t.date,
                        t.kind,
                        whole(t.quantity.abs()),
                        fix2(t.price),
                        t.currency
                    )
                })
                .collect();
            lines.push(format!("My trades: {}.", list.join("; ")));
        }
    }
    let next = earnings.and_then(|e| e.next_date.as_deref()).filter(|d| !d.is_empty());
    match earnings.filter(|e| next.is_some() || !e.summary.is_empty()) {
        Some(e) => {
            let mut parts = Vec::new();
            if let Some(d) = next {
                parts.push(format!("next report {d}"));
            }
            if !e.summary.is_empty() {
                let at =
                    e.at.as_deref()
                        .filter(|a| !a.is_empty())
                        .map_or(String::new(), |a| format!(" {a}"));
                parts.push(format!(
                    "latest {}{at}: {}",
                    e.kind.as_deref().unwrap_or("insight"),
                    e.summary
                ));
            }
            let text = format!("Earnings: {}", parts.join("; "));
            lines.push(if text.ends_with(['.', '!', '?']) {
                text
            } else {
                format!("{text}.")
            });
        }
        None => lines.push("No earnings insight.".into()),
    }
    if let Some(o) = options {
        lines.push(options_line(o, option_market(a.currency)));
    }
    lines.push("What matters for this stock now, and what should I watch?".into());
    lines.join("\n")
}
