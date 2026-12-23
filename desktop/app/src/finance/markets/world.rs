// The Markets view logic of shared/finance/world.ts over the server's world view.
use crate::finance::data::{Changes, MarketData, WorldRow, WorldView};
use crate::finance::market::{fix2, signed};
use crate::finance::rules::{SyncFailure, sync_failure};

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

// The regions whose sync failed, in one sentence, with the time of the oldest of their prices.
pub fn world_failure(w: &WorldView, now: i64) -> Option<SyncFailure> {
    let failed: Vec<_> = w.regions.iter().filter(|r| r.error.is_some()).collect();
    let all = [&w.macro_, &w.companies, &w.sectors];
    let error = failed.iter().copied().chain(all).find_map(|s| s.error.as_ref())?;
    let at = if failed.is_empty() {
        markets_as_of(w)
    } else {
        failed.iter().filter_map(|r| r.as_of).min()
    };
    let names: Vec<&str> = failed
        .iter()
        .map(|r| r.name.as_str())
        .filter(|n| *n != "Other")
        .collect();
    let who = if names.is_empty() || failed.len() == w.regions.len() {
        "The markets".to_string()
    } else {
        names.join(", ")
    };
    Some(sync_failure(&who, error, at.unwrap_or(0), now))
}

// The indexes that rose and fell most today. One index alone is the worst when it fell, else the best.
pub fn best_and_worst(rows: &[WorldRow]) -> (Option<&WorldRow>, Option<&WorldRow>) {
    let mut known: Vec<(f64, &WorldRow)> = rows
        .iter()
        .filter(|r| has_data(r) && !r.stale)
        .filter_map(|r| Some((r.changes.day?, r)))
        .collect();
    known.sort_by(|a, b| b.0.total_cmp(&a.0));
    match known.as_slice() {
        [] => (None, None),
        [(day, one)] if *day < 0.0 => (None, Some(*one)),
        [(_, one)] => (Some(*one), None),
        [first, .., last] => (Some(first.1), Some(last.1)),
    }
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
    let mut lines: Vec<String> = crate::finance::rules::MARKETS_ASK
        .iter()
        .map(|s| s.to_string())
        .collect();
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

#[derive(Debug, Clone, serde::Serialize)]
pub struct Rect {
    pub key: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

fn worst(row: &[f64], side: f64) -> f64 {
    let s: f64 = row.iter().sum();
    let max = row.iter().cloned().fold(f64::MIN, f64::max);
    let min = row.iter().cloned().fold(f64::MAX, f64::min);
    (side * side * max / (s * s)).max(s * s / (side * side * min))
}

fn r2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

// Squarified treemap of the tiles with a positive value, biggest first.
pub fn treemap(tiles: &[(String, f64)], width: f64, height: f64) -> Vec<Rect> {
    let mut items: Vec<&(String, f64)> = tiles.iter().filter(|t| t.1 > 0.0).collect();
    items.sort_by(|a, b| b.1.total_cmp(&a.1));
    let total: f64 = items.iter().map(|t| t.1).sum();
    if total == 0.0 || width <= 0.0 || height <= 0.0 {
        return vec![];
    }
    let areas: Vec<f64> = items.iter().map(|t| t.1 * width * height / total).collect();
    let (mut x, mut y, mut w, mut h, mut i) = (0.0, 0.0, width, height, 0);
    let mut out = vec![];
    while i < items.len() {
        let side = w.min(h);
        let mut row = vec![areas[i]];
        let mut j = i + 1;
        while j < items.len() {
            let mut next = row.clone();
            next.push(areas[j]);
            if worst(&next, side) > worst(&row, side) {
                break;
            }
            row = next;
            j += 1;
        }
        let thick = row.iter().sum::<f64>() / side;
        let mut at = if w >= h { y } else { x };
        for (k, area) in row.iter().enumerate() {
            let len = area / thick;
            let key = items[i + k].0.clone();
            out.push(if w >= h {
                Rect {
                    key,
                    x: r2(x),
                    y: r2(at),
                    w: r2(thick),
                    h: r2(len),
                }
            } else {
                Rect {
                    key,
                    x: r2(at),
                    y: r2(y),
                    w: r2(len),
                    h: r2(thick),
                }
            });
            at += len;
        }
        if w >= h {
            x += thick;
            w -= thick;
        } else {
            y += thick;
            h -= thick;
        }
        i = j;
    }
    out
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

// A row's change over the period of a heading.
pub fn change_of(r: &WorldRow, range: &str) -> Option<f64> {
    match range {
        "m1" => r.changes.m1,
        "ytd" => r.changes.ytd,
        "y1" => r.changes.y1,
        _ => r.changes.day,
    }
}

// Sector ETFs with data, by their change over the range, unknown last.
pub fn sector_rows(view: &WorldView, range: &str) -> Vec<(WorldRow, Option<f64>)> {
    let mut rows: Vec<(WorldRow, Option<f64>)> = view
        .sectors
        .rows
        .iter()
        .filter(|r| r.status == "ok")
        .map(|r| (r.clone(), change_of(r, range)))
        .collect();
    rows.sort_by(|a, b| match (a.1, b.1) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, _) => std::cmp::Ordering::Greater,
        (_, None) => std::cmp::Ordering::Less,
        (Some(x), Some(y)) => y.total_cmp(&x),
    });
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::finance::data::WorldSection;

    fn index(name: &str, day: Option<f64>) -> WorldRow {
        WorldRow {
            name: name.into(),
            status: "ok".into(),
            last: Some(100.0),
            changes: Changes {
                day,
                ..Default::default()
            },
            ..Default::default()
        }
    }

    #[test]
    fn a_region_says_its_best_and_worst_index_of_today() {
        let names = |rows: &[WorldRow]| {
            let (best, worst) = best_and_worst(rows);
            [best, worst].map(|r| r.map(|r| r.name.clone()))
        };
        let mut rows = vec![
            index("A", Some(-1.0)),
            index("B", None),
            index("C", Some(0.4)),
            index("D", Some(9.0)),
        ];
        // From an earlier day.
        rows[3].stale = true;
        assert_eq!(names(&rows), [Some("C".into()), Some("A".into())]);
        assert_eq!(names(&rows[..2]), [None, Some("A".into())]);
        assert_eq!(names(&rows[1..3]), [Some("C".into()), None]);
        assert_eq!(names(&rows[1..2]), [None, None]);
    }

    #[test]
    fn a_failed_region_is_named_with_the_time_of_its_prices() {
        let now = crate::time::parse("2026-12-22T12:00:00").unwrap();
        let at = crate::time::parse("2026-12-21T22:41:00");
        let region = |name: &str, error: Option<&str>| WorldSection {
            name: name.into(),
            as_of: at,
            error: error.map(Into::into),
            ..Default::default()
        };
        let mut w = WorldView {
            regions: vec![region("US", None), region("Asia", Some("Timed out"))],
            ..Default::default()
        };
        let text = |w: &WorldView| world_failure(w, now).map(|f| f.text);
        assert_eq!(text(&w).as_deref(), Some("Asia did not sync. Prices from 21 Dec 22:41"));
        w.regions[0].error = Some("Timed out".into());
        assert_eq!(
            text(&w).as_deref(),
            Some("The markets did not sync. Prices from 21 Dec 22:41")
        );
        w.regions.iter_mut().for_each(|r| r.error = None);
        assert_eq!(text(&w), None);
    }
}
