// The Markets view logic of shared/finance/world.ts and web's financeLogic.ts over the server's world view.
use super::data::{Changes, MarketData, WorldRow, WorldView};
use super::market::{fix2, signed};

const HOUR: i64 = 3_600_000;

// The page header shows the newest section time; a section names its own only when it is over an hour from that one.
pub fn newest_as_of(times: &[Option<i64>]) -> Option<i64> {
    times.iter().flatten().copied().max()
}

pub fn own_as_of(as_of: Option<i64>, at: Option<i64>) -> bool {
    matches!((as_of, at), (Some(a), Some(b)) if (b - a).abs() > HOUR)
}

pub fn markets_as_of(w: &WorldView) -> Option<i64> {
    let mut times = vec![w.macro_.as_of, w.companies.as_of, w.sectors.as_of];
    times.extend(w.regions.iter().map(|r| r.as_of));
    newest_as_of(&times)
}

pub fn has_data(r: &WorldRow) -> bool {
    r.status == "ok" && r.last.is_some()
}

// The plain sentence a row without numbers shows; older stored reasons map to the same sentence.
pub fn no_data_text(status: &str, reason: Option<&str>) -> &'static str {
    let r = reason.unwrap_or("").to_lowercase();
    if status != "unavailable" {
        "Not synced yet"
    } else if r.contains("no contract") {
        "IB has no contract for this."
    } else if r.contains("no prices") {
        "IB sends no prices, the market data subscription may be missing."
    } else {
        "No data from IB."
    }
}

// The markets prompt with the priced rows of each section, web's marketsAsk.
pub fn markets_ask(view: Option<&WorldView>) -> String {
    let mut lines: Vec<String> = super::rules::MARKETS_ASK.iter().map(|s| s.to_string()).collect();
    if let Some(v) = view {
        let mut sections = vec![("Macro".to_string(), &v.macro_)];
        sections.extend(v.regions.iter().map(|r| (format!("Indexes {}", r.name), r)));
        sections.push(("Biggest companies".into(), &v.companies));
        sections.push(("US sectors".into(), &v.sectors));
        for (title, s) in sections {
            let rows: Vec<String> = s
                .rows
                .iter()
                .filter(|r| r.status == "ok")
                .filter_map(|r| {
                    let last = r.last?;
                    let day = r.changes.day.map_or(String::new(), |d| format!(", day {}%", signed(d)));
                    let ytd = r.changes.ytd.map_or(String::new(), |y| format!(", YTD {}%", signed(y)));
                    Some(format!("- {}: {}{day}{ytd}", r.name, fix2(last)))
                })
                .collect();
            if !rows.is_empty() {
                lines.push(String::new());
                lines.push(format!("{title}:"));
                lines.extend(rows);
            }
        }
    }
    lines.join("\n")
}

// -1..-3 for falls, 1..3 for rises, by how far the day moved.
pub fn heat_step(day_pct: Option<f64>) -> i32 {
    let Some(p) = day_pct else { return 0 };
    let a = p.abs();
    let step = if a < 0.25 {
        0
    } else if a < 1.0 {
        1
    } else if a < 2.0 {
        2
    } else {
        3
    };
    if p < 0.0 { -step } else { step }
}

// The `n` biggest rises and falls among the companies and the watchlist's shares, each once.
pub fn movers(companies: &[WorldRow], n: usize, watchlist: &[WorldRow]) -> (Vec<WorldRow>, Vec<WorldRow>) {
    let mut seen = std::collections::HashSet::new();
    let rows: Vec<&WorldRow> = companies
        .iter()
        .chain(watchlist)
        .filter(|r| {
            r.kind == "stock" && r.status == "ok" && !r.stale && r.changes.day.is_some() && seen.insert(r.key.clone())
        })
        .collect();
    let by = |sign: f64| {
        let mut out: Vec<WorldRow> = rows
            .iter()
            .filter(|r| sign * r.changes.day.unwrap_or(0.0) > 0.0)
            .map(|r| (*r).clone())
            .collect();
        out.sort_by(|a, b| (sign * b.changes.day.unwrap_or(0.0)).total_cmp(&(sign * a.changes.day.unwrap_or(0.0))));
        out.truncate(n);
        out
    };
    (by(1.0), by(-1.0))
}

// The watchlist's shares as world rows for Movers.
pub fn watch_mover_rows(market: &MarketData) -> Vec<WorldRow> {
    market
        .watchlist
        .iter()
        .filter(|e| e.sec_type == "STK")
        .map(|e| {
            let q = market.quotes.get(&e.symbol);
            let day = q.and_then(|q| q.day_pct);
            WorldRow {
                key: e.symbol.clone(),
                name: e.name.clone(),
                symbol: e.symbol.clone(),
                kind: "stock".into(),
                currency: e.currency.clone(),
                status: if day.is_some() { "ok" } else { "pending" }.into(),
                last: q.and_then(|q| q.last),
                day_abs: q.and_then(|q| q.day_abs),
                changes: Changes {
                    day,
                    ytd: q.and_then(|q| q.ytd_pct),
                    ..Default::default()
                },
                at: q.map(|q| q.at),
                ..Default::default()
            }
        })
        .collect()
}

pub const SECTOR_RANGES: [(&str, &str); 3] = [("day", "Day"), ("m1", "1M"), ("ytd", "YTD")];

// Sector ETFs with data, by their change over the range, unknown last.
pub fn sector_rows(view: &WorldView, range: &str) -> Vec<(WorldRow, Option<f64>)> {
    let mut rows: Vec<(WorldRow, Option<f64>)> = view
        .sectors
        .rows
        .iter()
        .filter(|r| r.status == "ok")
        .map(|r| {
            let v = match range {
                "m1" => r.changes.m1,
                "ytd" => r.changes.ytd,
                _ => r.changes.day,
            };
            (r.clone(), v)
        })
        .collect();
    rows.sort_by(|a, b| match (a.1, b.1) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, _) => std::cmp::Ordering::Greater,
        (_, None) => std::cmp::Ordering::Less,
        (Some(x), Some(y)) => y.total_cmp(&x),
    });
    rows
}
