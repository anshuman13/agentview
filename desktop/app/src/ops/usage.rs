// The Usage page's numbers, run against shared/fixtures/usage.json.
use jiff::Timestamp;
use jiff::tz::TimeZone;

use super::data::{UsageAccount, UsageDay, UsageLatest, UsagePoint, UsageWindow};

const HOUR: i64 = 3_600_000;
pub const FIVE_HOURS: i64 = 5 * HOUR;
const WEEK: i64 = 7 * 24 * HOUR;
pub const TOKEN_KINDS: [(&str, &str); 4] = [
    ("input", "Input"),
    ("output", "Output"),
    ("cacheWrite", "Cache write"),
    ("cacheRead", "Cache read"),
];

// JS Math.round.
pub fn jround(n: f64) -> f64 {
    (n + 0.5).floor()
}

#[derive(Debug, Clone, PartialEq)]
pub struct LimitRow {
    pub label: String,
    pub pct: f64,
    pub text: String,
    // When it is used up at the pace so far, if that is before the reset.
    pub full: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DayBar {
    pub day: String,
    pub label: String,
    pub total: f64,
    pub parts: Vec<f64>,
}

fn model_label(name: &str) -> &str {
    match name {
        "seven_day_opus" => "Opus",
        "seven_day_sonnet" => "Sonnet",
        "seven_day_oauth_apps" => "OAuth apps",
        n => n,
    }
}

pub fn time_left(resets_at: Option<i64>, now: i64) -> String {
    let Some(at) = resets_at else { return String::new() };
    let m = jround((at - now) as f64 / 60_000.0).max(0.0) as i64;
    let (d, h, min) = (m / 1440, (m % 1440) / 60, m % 60);
    if d > 0 {
        format!("{d}d {h}h")
    } else if h > 0 {
        format!("{h}h {min}m")
    } else {
        format!("{min}m")
    }
}

pub fn reset_text(resets_at: Option<i64>, now: i64) -> String {
    let left = time_left(resets_at, now);
    if left.is_empty() {
        left
    } else {
        format!("resets in {left}")
    }
}

// When a window of the length `window` is used up if the use goes on as since it began. None when it lasts until the
// reset, is used up already, or began too short ago to tell.
pub fn full_at(pct: f64, resets_at: Option<i64>, window: i64, now: i64) -> Option<i64> {
    let reset = resets_at?;
    let from = reset - window;
    let passed = now - from;
    if passed < window / 10 || pct <= 0.0 || pct >= 100.0 {
        return None;
    }
    let full = from + (passed as f64 * 100.0 / pct) as i64;
    (full > now && full < reset).then_some(full)
}

fn window_row(label: &str, w: &UsageWindow, window: i64, now: i64) -> LimitRow {
    LimitRow {
        label: label.into(),
        pct: jround(w.pct),
        text: reset_text(w.resets_at, now),
        full: full_at(w.pct, w.resets_at, window, now),
    }
}

fn num(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

pub fn limit_rows(latest: Option<&UsageLatest>, now: i64) -> Vec<LimitRow> {
    let Some(l) = latest else { return vec![] };
    let mut rows = vec![];
    if let Some(w) = &l.five_hour {
        rows.push(window_row("5-hour", w, FIVE_HOURS, now));
    }
    if let Some(w) = &l.week {
        rows.push(window_row("Weekly", w, WEEK, now));
    }
    for m in &l.models {
        rows.push(window_row(model_label(&m.name), m, WEEK, now));
    }
    if let Some(x) = &l.extra {
        let text = match (x.enabled, x.used, x.limit) {
            (false, _, _) => "off".to_string(),
            (true, Some(u), Some(lim)) => {
                let cur = x.currency.as_deref().map(|c| format!(" {c}")).unwrap_or_default();
                format!("{} of {}{cur}", num(u), num(lim))
            }
            _ => String::new(),
        };
        rows.push(LimitRow {
            label: "Extra usage".into(),
            pct: jround(x.pct.unwrap_or(0.0)),
            text,
            full: None,
        });
    }
    rows
}

pub type Peak = (String, f64);

// The highest 5-hour and weekly percent per day of the last week, in `tz` days.
pub fn day_peaks(series: &[UsagePoint], now: i64, tz: &TimeZone) -> (Vec<Peak>, Vec<Peak>) {
    let line = |pick: fn(&UsagePoint) -> Option<f64>| {
        let mut peak: Vec<Peak> = vec![];
        for p in series {
            let Some(v) = pick(p) else { continue };
            if p.at < now - WEEK {
                continue;
            }
            let day = Timestamp::from_millisecond(p.at)
                .unwrap_or(Timestamp::UNIX_EPOCH)
                .to_zoned(tz.clone())
                .date()
                .to_string();
            match peak.iter_mut().find(|(d, _)| *d == day) {
                Some((_, m)) => *m = m.max(v),
                None => peak.push((day, v)),
            }
        }
        peak.sort_by(|a, b| a.0.cmp(&b.0));
        peak
    };
    (line(|p| p.five_hour), line(|p| p.week))
}

pub fn kind_value(d: &UsageDay, kind: &str) -> f64 {
    match kind {
        "input" => d.input,
        "output" => d.output,
        "cacheWrite" => d.cache_write,
        _ => d.cache_read,
    }
}

fn day_total(d: &UsageDay) -> f64 {
    TOKEN_KINDS.iter().map(|(k, _)| kind_value(d, k)).sum()
}

pub fn day_bars(days: &[UsageDay]) -> Vec<DayBar> {
    let max = days.iter().map(day_total).fold(0.0, f64::max);
    days.iter()
        .map(|d| DayBar {
            day: d.day.clone(),
            label: d
                .day
                .get(8..)
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(0)
                .to_string(),
            total: day_total(d),
            parts: TOKEN_KINDS
                .iter()
                .map(|(k, _)| {
                    if max > 0.0 {
                        jround(kind_value(d, k) / max * 10000.0) / 10000.0
                    } else {
                        0.0
                    }
                })
                .collect(),
        })
        .collect()
}

pub fn token_totals(days: &[UsageDay]) -> Vec<(&'static str, f64)> {
    TOKEN_KINDS
        .iter()
        .map(|(k, _)| (*k, days.iter().map(|d| kind_value(d, k)).sum()))
        .collect()
}

pub fn tokens(n: f64) -> String {
    let short = |v: f64, unit: &str| format!("{}{unit}", num(jround(v * 10.0) / 10.0));
    if n >= 1e9 {
        short(n / 1e9, "B")
    } else if n >= 1e6 {
        short(n / 1e6, "M")
    } else if n >= 1e3 {
        short(n / 1e3, "k")
    } else {
        num(n)
    }
}

pub fn account_of<'a>(accounts: &'a [UsageAccount], pick: &str) -> Option<&'a UsageAccount> {
    accounts.iter().find(|a| a.account == pick).or(accounts.first())
}
