use std::collections::BTreeMap;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use super::data::{Bar, FinanceData, Gauge, Holding, MarketData, OptionSide, OptionSnap, Quote, Snapshot, Txn};
use super::market::{self, AskInput, KeyNumbers, Line};
use super::rules::{self, HoldingRow, SeriesPoint, TxnFilter};
use super::world;

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn cases(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

fn de<T: DeserializeOwned>(v: &Value) -> T {
    serde_json::from_value(v.clone()).unwrap()
}

fn name(c: &Value) -> &str {
    c["name"].as_str().unwrap_or("")
}

// Numbers match within rounding (fixtures round to 6 places); a missing key reads as null.
fn same(got: &Value, want: &Value) -> bool {
    match (got, want) {
        (Value::Number(a), Value::Number(b)) => (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 1e-5,
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same(x, y)),
        (Value::Object(a), Value::Object(b)) => a
            .keys()
            .chain(b.keys())
            .all(|k| same(a.get(k).unwrap_or(&Value::Null), b.get(k).unwrap_or(&Value::Null))),
        _ => got == want,
    }
}

fn check(case: &str, got: impl Serialize, want: &Value) {
    let got = serde_json::to_value(got).unwrap();
    assert!(same(&got, want), "{case}\n got: {got}\nwant: {want}");
}

fn series(v: &Value) -> Vec<SeriesPoint> {
    de(v)
}

#[test]
fn finance_views() {
    let f = fixture("finance");
    let v = &f["views"];
    let data: FinanceData = de(&v["data"]);
    check("summary", rules::summary(&data), &v["summary"]);
    let want = &v["holdingRows"];
    for (sort, _) in rules::HOLDING_SORTS {
        let got: Vec<String> = rules::holding_rows(&data, sort).into_iter().map(|r| r.symbol).collect();
        check(sort, got, &want[sort]);
    }
    for r in rules::holding_rows(&data, "value") {
        check(&r.symbol.clone(), &r, &want["rows"][&r.symbol]);
    }
}

#[test]
fn finance_trade_gap_and_staleness() {
    let f = fixture("finance");
    let g = &f["tradeGap"];
    let mut data: FinanceData = de(&g["data"]);
    for c in cases(&g["cases"]) {
        let got = rules::trade_gap(&data, c["symbol"].as_str().unwrap());
        check(name(c), got, &c["expected"]);
    }
    data.txns.clear();
    check(
        "no txns",
        rules::trade_gap(&data, g["noTxns"]["symbol"].as_str().unwrap()),
        &g["noTxns"]["expected"],
    );
    for c in cases(&f["staleness"]) {
        let got = rules::staleness(c["updatedAt"].as_i64().unwrap(), c["now"].as_i64().unwrap());
        check(name(c), got, &c["expected"]);
    }
}

#[test]
fn finance_txn_views() {
    let f = fixture("finance");
    let t = &f["txnViews"];
    let txns: Vec<Txn> = de(&t["txns"]);
    for c in cases(&t["filterTxns"]) {
        let fl = &c["filter"];
        let s = |k: &str| fl[k].as_str().unwrap_or("").to_string();
        let filter = TxnFilter {
            account: s("account"),
            kind: s("type"),
            text: s("text"),
            from: s("from"),
            to: s("to"),
        };
        let got: Vec<&str> = rules::filter_txns(&txns, &filter)
            .iter()
            .map(|t| t.key.as_str())
            .collect();
        check(name(c), got, &c["keys"]);
    }
    let data = FinanceData {
        txns,
        ..Default::default()
    };
    check(
        "dividendsAndFees",
        rules::dividends_and_fees(&data),
        &t["dividendsAndFees"],
    );
}

#[test]
fn finance_value_series_tone_and_ask() {
    let f = fixture("finance");
    let vs = &f["valueSeries"];
    let snaps: Vec<Snapshot> = de(&vs["snapshots"]);
    let today = vs["today"].as_str().unwrap();
    for c in cases(&vs["cases"]) {
        let got = rules::value_series(&snaps, c["range"].as_str().unwrap(), today);
        check(name(c), got, &c["points"]);
    }
    for c in cases(&f["lineTone"]) {
        assert_eq!(rules::line_tone(c["change"].as_f64().unwrap()), c["expected"]);
    }
    for c in cases(&f["financeAsk"]) {
        let data: FinanceData = de(&c["data"]);
        let hidden = c["hidden"].as_bool().unwrap_or(false);
        let got = rules::finance_ask(&data, c["now"].as_i64().unwrap(), hidden);
        assert_eq!(got, c["expected"].as_str().unwrap(), "{}", name(c));
    }
}

#[test]
fn money_matches_web() {
    for c in cases(&fixture("money")) {
        let got = rules::money(c["n"].as_f64().unwrap(), c["billing"].as_str().unwrap());
        assert_eq!(got, c["expected"].as_str().unwrap(), "{}", name(c));
    }
}

#[test]
fn market_sessions() {
    let m = fixture("market");
    for c in cases(&m["quoteSession"]) {
        let got = market::quote_session(c["at"].as_i64().unwrap(), c["currency"].as_str().unwrap());
        assert_eq!(got, c["expected"].as_str().unwrap(), "{}", name(c));
    }
    for c in cases(&m["quotesAsOf"]) {
        let data = MarketData {
            watchlist: de(&c["watchlist"]),
            quotes: de(&c["quotes"]),
            ..Default::default()
        };
        check(name(c), market::quotes_as_of(&data), &c["expected"]);
    }
    for c in cases(&m["chartCloses"]) {
        let rows: Vec<Bar> = de(&c["rows"]);
        let quote: Option<Quote> = de(&c["quote"]);
        let got = market::chart_closes(&rows, quote.as_ref(), c["currency"].as_str().unwrap());
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&m["ivNote"]) {
        let snap = OptionSnap {
            call: OptionSide {
                iv: c["callIv"].as_f64(),
                ..Default::default()
            },
            put: OptionSide {
                iv: c["putIv"].as_f64(),
                ..Default::default()
            },
            at: c["at"].as_i64().unwrap(),
            ..Default::default()
        };
        let got = market::iv_note(&snap, c["market"].as_str().unwrap_or("us"));
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&m["breakEven"]) {
        let got = market::breakeven(
            c["kind"].as_str().unwrap(),
            c["strike"].as_f64().unwrap(),
            c["bid"].as_f64(),
            c["ask"].as_f64(),
        );
        check(name(c), got, &c["expected"]);
    }
}

#[test]
fn market_series() {
    let m = fixture("market");
    let s = |c: &Value, k: &str| c[k].as_str().unwrap().to_string();
    for c in cases(&m["priceSeries"]) {
        let bars: Vec<Bar> = de(&c["bars"]);
        check(
            name(c),
            market::price_series(&bars, &s(c, "range"), &s(c, "today")),
            &c["expected"],
        );
    }
    for c in cases(&m["tradeMarkers"]) {
        let txns: Vec<Txn> = de(&c["txns"]);
        let got = market::trade_markers(&txns, &s(c, "symbol"), &s(c, "range"), &s(c, "today"));
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&m["sparkline"]) {
        let bars: Vec<Bar> = de(&c["bars"]);
        check(name(c), market::sparkline(&bars, &s(c, "today")), &c["expected"]);
    }
    for c in cases(&m["rebased"]) {
        let lines: Vec<Line> = de(&c["series"]);
        check(
            name(c),
            market::rebased(&lines, &s(c, "range"), &s(c, "today")),
            &c["expected"],
        );
    }
    for c in cases(&m["portfolioLine"]) {
        let snaps: Vec<Snapshot> = de(&c["snapshots"]);
        let got = market::portfolio_line(&snaps, &series(&c["values"]), &s(c, "range"), &s(c, "today"));
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&m["drawdown"]) {
        check(name(c), market::drawdown(&series(&c["series"])), &c["expected"]);
    }
}

#[test]
fn market_numbers_and_watchlist() {
    let m = fixture("market");
    for c in cases(&m["keyNumbers"]) {
        let rows: Vec<HoldingRow> = de(&c["rows"]);
        let quote: Option<Quote> = de(&c["quote"]);
        let options: Option<OptionSnap> = de(&c["options"]);
        let got = market::key_numbers(c["symbol"].as_str().unwrap(), quote.as_ref(), &rows, options.as_ref());
        check(name(c), got, &c["expected"]);
    }
    let mut sorts: Vec<&str> = Vec::new();
    for c in cases(&m["watchRows"]) {
        let data: MarketData = de(&c["market"]);
        let sort = c["sort"].as_str().unwrap();
        sorts.push(sort);
        check(name(c), market::watch_rows(&data, sort), &c["expected"]);
    }
    sorts.sort_unstable();
    let mut all: Vec<&str> = market::WATCH_SORTS.iter().map(|(s, _)| *s).collect();
    all.sort_unstable();
    assert_eq!(sorts, all);
}

#[test]
fn market_returns() {
    let m = fixture("market");
    for c in cases(&m["namedHoldings"]) {
        let data = FinanceData {
            holdings: de::<Vec<Holding>>(&c["holdings"]),
            ..Default::default()
        };
        let got = market::named_holdings(&data, &de::<Vec<_>>(&c["watchlist"])).holdings;
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&m["gainBars"]) {
        check(name(c), market::gain_bars(&de(&c["data"])), &c["expected"]);
    }
    for c in cases(&m["sectorShares"]) {
        let got = market::sector_shares(&de(&c["data"]), &de(&c["market"]));
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&m["realisedGain"]) {
        check(
            name(c),
            market::realised_gain(&de::<Vec<Txn>>(&c["txns"])),
            &c["expected"],
        );
    }
    for c in cases(&m["taxEstimate"]) {
        let gains: Vec<Option<f64>> = cases(&c["rows"]).iter().map(|r| r["gainNok"].as_f64()).collect();
        check(name(c), market::tax_estimate(&gains), &c["expected"]);
    }
    for c in cases(&m["vixTerm"]) {
        let gauges: BTreeMap<String, Gauge> = de(&c["gauges"]);
        let history: BTreeMap<String, Vec<Bar>> = if c["history"].is_null() {
            BTreeMap::new()
        } else {
            de(&c["history"])
        };
        check(name(c), market::vix_term(&gauges, &history), &c["expected"]);
    }
}

#[test]
fn market_stock_ask() {
    let m = fixture("market");
    for c in cases(&m["stockAsk"]) {
        let e = &c["entry"];
        let k: KeyNumbers = de(&c["keyNumbers"]);
        let txns: Vec<Txn> = de(&c["txns"]);
        let earnings = de::<Option<_>>(&c["earnings"]);
        let options: Option<OptionSnap> = de(&c["options"]);
        let a = AskInput {
            symbol: e["symbol"].as_str().unwrap(),
            name: e["name"].as_str().unwrap_or(""),
            currency: e["currency"].as_str().unwrap_or(""),
            hidden: c["hidden"].as_bool().unwrap_or(false),
        };
        let got = market::stock_ask(&a, &k, &txns, earnings.as_ref(), options.as_ref());
        assert_eq!(got, c["expected"].as_str().unwrap(), "{}", name(c));
    }
}

#[test]
fn world_rules() {
    let w = fixture("world");
    for c in cases(&w["heatStep"]) {
        assert_eq!(
            world::heat_step(c["dayPct"].as_f64()),
            c["expected"].as_i64().unwrap() as i32,
            "{}",
            name(c)
        );
    }
    for c in cases(&w["noDataText"]) {
        let got = world::no_data_text(c["status"].as_str().unwrap(), c["reason"].as_str());
        assert_eq!(got, c["expected"].as_str().unwrap(), "{}", name(c));
    }
    for c in cases(&w["movers"]) {
        let (up, down) = world::movers(
            &de::<Vec<_>>(&c["companies"]),
            c["n"].as_u64().unwrap() as usize,
            &de::<Vec<_>>(&c["watchlist"]),
        );
        let keys = |r: Vec<super::data::WorldRow>| r.into_iter().map(|r| r.key).collect::<Vec<_>>();
        check(
            name(c),
            (keys(up), keys(down)),
            &serde_json::json!([c["expected"]["gainers"], c["expected"]["losers"]]),
        );
    }
    for c in cases(&w["sectorRows"]) {
        let view = super::data::WorldView {
            sectors: super::data::WorldSection {
                rows: de(&c["sectors"]),
                ..Default::default()
            },
            ..Default::default()
        };
        let got: Vec<Value> = world::sector_rows(&view, c["range"].as_str().unwrap())
            .into_iter()
            .map(|(r, v)| serde_json::json!({ "key": r.key, "symbol": r.symbol, "name": r.name, "value": v }))
            .collect();
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&w["treemap"]) {
        let tiles: Vec<(String, f64)> = c["tiles"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| (t["key"].as_str().unwrap().to_string(), t["value"].as_f64().unwrap()))
            .collect();
        let got = world::treemap(&tiles, c["width"].as_f64().unwrap(), c["height"].as_f64().unwrap());
        check(name(c), got, &c["expected"]);
    }
    for c in cases(&w["marketsAsk"]) {
        let view: Option<super::data::WorldView> = de(&c["view"]);
        assert_eq!(
            world::markets_ask(view.as_ref()),
            c["expected"].as_str().unwrap(),
            "{}",
            name(c)
        );
    }
}

#[test]
fn a_late_reply_for_another_stock_is_dropped() {
    let q = |k: &str| vec![("symbol", k.to_string())];
    assert!(rules::still_shown("/api/finance/stock", &q("AAPL"), Some("AAPL")));
    assert!(!rules::still_shown("/api/finance/stock", &q("AAPL"), Some("NVDA")));
    assert!(!rules::still_shown("/api/finance/instrument", &q("SPX"), None));
    assert!(rules::still_shown("/api/finance", &[], Some("NVDA")));
}

#[test]
fn a_stock_without_prices_stops_asking() {
    let asks = (0..100)
        .take_while(|&n| rules::ask_again("/api/finance/stock", n))
        .count();
    assert_eq!(asks, 6);
    assert!(rules::ask_again("/api/finance/market", 1000));
}
