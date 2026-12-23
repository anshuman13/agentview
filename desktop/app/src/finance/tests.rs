use std::collections::BTreeMap;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use super::data::{
    Bar, FinanceData, Gauge, Holding, MarketData, OptionSide, OptionSnap, Quote, Snapshot, Txn, WorthDay,
};
use super::market::{self, AskInput, KeyNumbers, Line};
use super::markets::world;
use super::personal::rules as personal_rules;
use super::rules::{self, HoldingRow, SeriesPoint, TxnFilter};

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
    for sort in ["value", "gain", "weight"] {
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
    for c in cases(&m["watchRows"]) {
        // The other orders are the phone's; here the table sorts, by numbers this case checks.
        if c["sort"] == "symbol" {
            let data: MarketData = de(&c["market"]);
            check(name(c), market::watch_rows(&data), &c["expected"]);
        }
    }
}

#[test]
fn trades_stand_on_the_days_of_the_line() {
    let bar = |day: &str| Bar {
        day: day.into(),
        close: 100.0,
    };
    let trade = |day: &str, kind: &str, quantity, price| market::TradeMarker {
        day: day.into(),
        kind: kind.into(),
        quantity,
        price,
        account_id: "U1".into(),
    };
    let bars = [bar("2026-12-04"), bar("2026-12-11"), bar("2026-12-18")];
    let trades = [
        trade("2026-12-01", "buy", 1.0, 90.0),
        trade("2026-12-08", "buy", 10.0, 100.0),
        trade("2026-12-11", "buy", 30.0, 120.0),
        trade("2026-12-11", "sell", 5.0, 125.0),
        trade("2026-12-21", "sell", 2.0, 130.0),
        trade("2026-12-28", "buy", 3.0, 140.0),
    ];
    let got = market::trades_on(&bars, &trades);
    let got: Vec<_> = got
        .iter()
        .map(|t| (t.day.as_str(), t.buy, t.quantity, t.price))
        .collect();
    // The two buys of one week are one, at their average price.
    let want = [
        ("2026-12-11", true, 40.0, 115.0),
        ("2026-12-11", false, 5.0, 125.0),
        ("2026-12-18", false, 2.0, 130.0),
    ];
    assert_eq!(got, want);
    assert!(market::trades_on(&[], &trades).is_empty());
}

#[test]
fn the_distance_from_the_high_and_the_place_in_the_year() {
    assert_eq!(market::distance(Some(180.0), Some(200.0)), Some(-10.0));
    assert_eq!(market::distance(Some(180.0), Some(0.0)), None);
    assert_eq!(market::distance(None, Some(200.0)), None);
    assert_eq!(market::range_part(100.0, 200.0, 125.0), Some(0.25));
    // A price newer than the year's numbers.
    assert_eq!(market::range_part(100.0, 200.0, 210.0), Some(1.0));
    assert_eq!(market::range_part(100.0, 100.0, 100.0), None);
}

#[test]
fn the_average_cost_is_over_all_accounts() {
    let held = |account: &str, symbol: &str, currency: &str, quantity, cost_local| Holding {
        account_id: account.into(),
        symbol: symbol.into(),
        currency: currency.into(),
        quantity,
        cost_local,
        day: "2026-12-22".into(),
        ..Default::default()
    };
    let data = FinanceData {
        holdings: vec![
            held("A", "ONE", "NOK", 10.0, 1000.0),
            held("B", "ONE", "NOK", 30.0, 5000.0),
            held("A", "TWO", "USD", 10.0, 1000.0),
            held("B", "TWO", "EUR", 10.0, 1000.0),
            held("A", "FREE", "NOK", 10.0, 0.0),
        ],
        ..Default::default()
    };
    assert_eq!(market::average_cost(&data, "ONE"), Some(150.0));
    assert_eq!(market::average_cost(&data, "TWO"), None);
    assert_eq!(market::average_cost(&data, "FREE"), None);
    assert_eq!(market::average_cost(&data, "NONE"), None);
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

#[test]
fn a_period_starts_on_its_day() {
    let from = |period| market::period_from(period, "2026-12-22");
    let day = |d: &str| Some(d.to_string());
    assert_eq!(from("1M"), day("2026-11-22"));
    assert_eq!(from("3M"), day("2026-09-22"));
    assert_eq!(from("6M"), day("2026-06-23"));
    assert_eq!(from("YTD"), day("2025-12-31"));
    assert_eq!(from("1Y"), day("2025-12-22"));
    assert_eq!(from("5Y"), day("2021-12-22"));
    assert_eq!(from("10Y"), day("2016-12-22"));
    assert_eq!(from("All"), None);
}

#[test]
fn a_period_starts_with_the_last_value_before_it() {
    let bar = |day: &str, close| Bar { day: day.into(), close };
    let bars = [
        bar("2026-12-18", 10.0),
        bar("2026-12-21", 12.0),
        bar("2026-12-22", 11.0),
    ];
    let days = |from| -> Vec<(String, f64)> {
        let cut = market::cut(&bars, from);
        cut.into_iter().map(|b| (b.day, b.close)).collect()
    };
    let end = [("2026-12-21".to_string(), 12.0), ("2026-12-22".to_string(), 11.0)];
    assert_eq!(days(Some("2026-12-20"))[0], ("2026-12-20".to_string(), 10.0));
    assert_eq!(days(Some("2026-12-20"))[1..], end);
    assert_eq!(days(Some("2026-12-21")), end);
    // Longer than the values: all of them, from their own first day.
    assert_eq!(days(Some("2026-01-01")).len(), 3);
    assert_eq!(days(None).len(), 3);
    assert!(days(Some("2026-12-23")).is_empty());
}

#[test]
fn the_return_of_a_period_leaves_a_deposit_out() {
    let snap = |day: &str, value_nok, twr| Snapshot {
        account_id: "U1".into(),
        day: day.into(),
        value_nok,
        twr,
    };
    let days = |twr: bool| {
        let t = |n| twr.then_some(n);
        [
            snap("2026-10-01", 100.0, t(0.0)),
            snap("2026-11-20", 110.0, t(0.1)),
            snap("2026-12-22", 160.0, t(0.21)),
        ]
    };
    let gain = |snapshots: &[Snapshot]| {
        let p = market::Period::new(snapshots, "1M", "2026-12-22");
        assert_eq!(p.values[0].day, "2026-11-22");
        let (first, last) = (p.line.points[0].close, p.line.points[1].close);
        (p.is_twr(), ((last / first - 1.0) * 100.0).round())
    };
    assert_eq!(gain(&days(true)), (true, 10.0));
    assert_eq!(gain(&days(false)), (false, 45.0));
}

#[test]
fn a_price_of_an_earlier_day_names_it() {
    let at = |s: &str| crate::time::parse(s).unwrap();
    let now = at("2026-12-22T09:30:00");
    let of = |s: &str, than: i64| rules::older_day(Some(at(s)), than, now);
    // Under a heading that is about now.
    assert_eq!(of("2026-12-22T00:01:00", now), None);
    assert_eq!(of("2026-12-21T23:59:00", now).as_deref(), Some("21 Dec"));
    assert_eq!(of("2025-12-22T12:00:00", now).as_deref(), Some("22 Dec 2025"));
    // Under a heading that names Friday already.
    let friday = at("2026-12-18T22:00:00");
    assert_eq!(of("2026-12-18T17:30:00", friday), None);
    assert_eq!(of("2026-12-17T22:00:00", friday).as_deref(), Some("17 Dec"));
    assert_eq!(rules::older_day(None, now, now), None);
    assert_eq!(rules::older_day(Some(0), now, now), None);
}

#[test]
fn today_counts_only_holdings_with_a_price() {
    let held = |symbol: &str, currency: &str, quantity, value_local, value_nok| Holding {
        symbol: symbol.into(),
        currency: currency.into(),
        quantity,
        value_local,
        value_nok,
        day: "2026-12-22".into(),
        ..Default::default()
    };
    let quote = |day_abs, at| Quote {
        day_abs,
        at,
        ..Default::default()
    };
    let data = FinanceData {
        holdings: vec![
            held("ONE", "USD", 10.0, 1000.0, Some(11_000.0)),
            held("TWO", "NOK", 100.0, 5000.0, Some(5000.0)),
            held("THREE", "EUR", 5.0, 900.0, Some(10_800.0)),
            held("FOUR", "SEK", 5.0, 900.0, None),
        ],
        ..Default::default()
    };
    let quotes = BTreeMap::from([
        ("ONE".to_string(), quote(Some(2.0), 7)),
        ("TWO".to_string(), quote(Some(-0.5), 9)),
        ("THREE".to_string(), quote(None, 11)),
        ("FOUR".to_string(), quote(Some(1.0), 11)),
    ]);
    let t = market::today_change(&data, &quotes).unwrap();
    // 10 x 2 USD at 11 NOK, and 100 x -0,5 NOK.
    assert!((t.change_nok - 170.0).abs() < 1e-9);
    assert!((t.pct.unwrap() - 170.0 / 15_830.0 * 100.0).abs() < 1e-9);
    assert_eq!((t.known, t.held, t.at), (2, 4, 9));
    assert_eq!(market::today_change(&data, &BTreeMap::new()), None);
}

#[test]
fn realised_this_year_uses_the_cost_of_earlier_buys() {
    let trade = |date: &str, kind: &str, quantity, amount| Txn {
        date: date.into(),
        kind: kind.into(),
        symbol: "ONE".into(),
        currency: "NOK".into(),
        quantity,
        amount,
        amount_nok: Some(amount),
        ..Default::default()
    };
    let txns = [
        trade("2025-03-01", "buy", 10.0, -1000.0),
        trade("2025-06-01", "sell", -5.0, 800.0),
        trade("2026-06-01", "sell", -2.0, 260.0),
    ];
    assert_eq!(market::realised_in(&txns, "2025"), Some(300.0));
    assert_eq!(market::realised_in(&txns, "2026"), Some(60.0));
    assert_eq!(market::realised_in(&txns, "2024"), None);
    // A sell whose buy is not there has no known gain.
    assert_eq!(market::realised_in(&txns[2..], "2026"), None);
}

fn paid(account: &str, date: &str, kind: &str, amount_nok: Option<f64>) -> Txn {
    Txn {
        account_id: account.into(),
        date: date.into(),
        kind: kind.into(),
        amount_nok,
        ..Default::default()
    }
}

#[test]
fn a_change_is_split_into_deposits_and_gain() {
    let mut data = FinanceData {
        txns: vec![
            paid("U1", "2026-10-01", "buy", Some(-900.0)),
            paid("U1", "2026-11-01", "deposit", Some(7000.0)),
            paid("U1", "2026-12-10", "deposit", Some(20_000.0)),
            paid("U1", "2026-12-11", "buy", Some(-19_900.0)),
        ],
        ..Default::default()
    };
    let sum = |d: &FinanceData| personal_rules::paid_in(d, "2026-11-22", "2026-12-22");
    let text = |paid, change| personal_rules::paid_text(paid, change).replace('\u{a0}', " ");
    assert_eq!(sum(&data), Some(20_000.0));
    assert_eq!(text(20_000.0, 24_300.0), "20 000 deposited, 4 300 gain");
    assert_eq!(text(20_000.0, 15_000.0), "20 000 deposited, 5 000 loss");
    // Rounded, the two still add up to the 24 301 of the row.
    assert_eq!(text(20_000.4, 24_300.5), "20 000 deposited, 4 301 gain");

    // Another account, whose withdrawal is larger.
    data.txns.push(paid("ASK", "2026-11-20", "buy", None));
    data.txns.push(paid("ASK", "2026-12-14", "sell", Some(24_900.0)));
    data.txns.push(paid("ASK", "2026-12-15", "withdrawal", Some(-25_000.0)));
    assert_eq!(sum(&data), Some(-5000.0));
    assert_eq!(text(-5000.0, -4000.0), "5 000 withdrawn, 1 000 gain");
    assert_eq!(text(-5000.0, -6000.0), "5 000 withdrawn, 1 000 loss");

    // As much in as out.
    data.txns.push(paid("ASK", "2026-12-16", "deposit", Some(5000.0)));
    data.txns.push(paid("ASK", "2026-12-17", "buy", Some(-5000.0)));
    assert_eq!(sum(&data), None);
}

#[test]
fn a_split_that_may_be_wrong_is_left_out() {
    let good = FinanceData {
        txns: vec![
            paid("U1", "2026-11-22", "dividend", None),
            paid("U1", "2026-12-10", "deposit", Some(20_000.0)),
            paid("U1", "2026-12-11", "buy", Some(-20_000.0)),
        ],
        ..Default::default()
    };
    let sum = |d: &FinanceData| personal_rules::paid_in(d, "2026-11-22", "2026-12-22");
    let with = |t: Txn| {
        let mut d = good.clone();
        d.txns.push(t);
        sum(&d)
    };
    assert_eq!(sum(&good), Some(20_000.0));
    assert_eq!(with(paid("U1", "2026-12-12", "deposit", None)), None);
    // Before the period it does not count.
    assert_eq!(with(paid("U1", "2026-11-01", "deposit", None)), Some(20_000.0));
    // On the first day, whose value may have it or not.
    assert_eq!(with(paid("U1", "2026-11-22", "deposit", Some(100.0))), None);
    assert_eq!(with(paid("U1", "2026-11-22", "buy", Some(-100.0))), None);
    assert_eq!(with(paid("U1", "2026-12-12", "buy", None)), None);
    // Paid in and not invested yet.
    assert_eq!(with(paid("U1", "2026-12-12", "deposit", Some(5000.0))), None);
    // Bought for more than was paid in.
    assert_eq!(with(paid("U1", "2026-12-12", "buy", Some(-5000.0))), None);
    // Another account's transactions begin after the period does.
    assert_eq!(with(paid("ASK", "2026-11-23", "dividend", None)), None);
    assert_eq!(personal_rules::paid_in(&good, "2026-11-21", "2026-12-22"), None);
    // An account that is held, without any transaction.
    let mut held = good.clone();
    held.holdings.push(Holding {
        account_id: "ASK".into(),
        ..Default::default()
    });
    assert_eq!(sum(&held), None);
}

#[test]
fn a_change_counts_from_the_day_its_first_value_is_from() {
    let day = |day: &str| WorthDay {
        day: day.into(),
        ..Default::default()
    };
    let days = [day("2026-12-10"), day("2026-12-18"), day("2026-12-22")];
    let start = |from| personal_rules::start_day(&days, from);
    assert_eq!(start(Some("2026-12-15")), Some("2026-12-10"));
    assert_eq!(start(Some("2026-12-18")), Some("2026-12-18"));
    assert_eq!(start(Some("2026-12-01")), Some("2026-12-10"));
    assert_eq!(start(None), Some("2026-12-10"));
    assert_eq!(personal_rules::start_day(&[], None), None);
}

#[test]
fn my_finances() {
    let p = fixture("personal");
    for c in cases(&p["mortgageSplit"]) {
        check(
            name(c),
            personal_rules::mortgage_split(&de(&c["mortgage"])),
            &c["expected"],
        );
    }
    for c in cases(&p["cashSummary"]) {
        check(name(c), personal_rules::cash_summary(&de(&c["data"])), &c["expected"]);
    }
    for c in cases(&p["incomeTotals"]) {
        let got = personal_rules::income_totals(&de(&c["data"]));
        check(name(c), &got, &c["expected"]["years"]);
        // A statement with a payslip for only some of its months has no net for the year.
        let mut partial = got.iter().filter(|y| !y.from_payslips && y.months < 12);
        assert!(partial.all(|y| y.known_net().is_none()), "{}", name(c));
    }
}

#[test]
fn a_stock_and_an_index_count_from_the_first_day_both_have() {
    let bar = |day: &str, close| Bar { day: day.into(), close };
    let stock = [
        bar("2026-12-14", 50.0),
        bar("2026-12-16", 80.0),
        bar("2026-12-18", 100.0),
        bar("2026-12-21", 90.0),
        bar("2026-12-22", 120.0),
    ];
    let lines = |index: &[Bar]| -> Option<Vec<Vec<(String, f64)>>> {
        let lines = market::against(&stock, "SPY", index, "2026-12-22")?;
        let points = |l: Line| l.points.into_iter().map(|b| (b.day, b.close)).collect();
        Some(lines.into_iter().map(points).collect())
    };
    let day = |d: &str, close| (d.to_string(), close);
    // The index starts on a day the stock has no close, and has none on the last day.
    let got = lines(&[bar("2026-12-17", 400.0), bar("2026-12-21", 420.0)]).unwrap();
    assert_eq!(got[0].first(), Some(&day("2026-12-17", 100.0)));
    assert_eq!(got[1].first(), Some(&day("2026-12-17", 100.0)));
    assert_eq!(got[0].last(), Some(&day("2026-12-22", 150.0)));
    assert_eq!(got[1].last(), Some(&day("2026-12-21", 105.0)));
    // The change in the head is over the same days as the line.
    let shown = market::cut(&stock, Some("2026-12-17"));
    assert_eq!(shown.last().unwrap().close / shown[0].close, 1.5);
    // An index that is older than the stock counts from the stock's first day.
    let got = lines(&[bar("2026-12-11", 200.0), bar("2026-12-22", 210.0)]).unwrap();
    assert_eq!(got[1], [day("2026-12-14", 100.0), day("2026-12-22", 105.0)]);
    assert_eq!(got[0].last(), Some(&day("2026-12-22", 240.0)));
    assert!(lines(&[]).is_none());
    assert!(lines(&[bar("2026-12-22", 210.0)]).is_none());
}
