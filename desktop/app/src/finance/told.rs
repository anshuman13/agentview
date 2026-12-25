// What a chat reads of Finance: the tab, the open stock or the account, the period and the numbers that show. Amounts
// you have hidden stay out.
use super::Finance;
use super::data::{Bar, InstrumentPage, StockPage, WorldSection};
use super::market::{key_numbers, period_from, watch_rows};
use super::personal::overview::PAGES as MY_PAGES;
use super::portfolio::PAGES;
use super::rules::{VIEWS, finance_text, holding_rows, shown_txns};
use super::view::{period_words, today};
use crate::page_text::{PageText, fields};
use crate::time::now_ms;

fn named(list: &[(&'static str, &'static str)], id: &str) -> &'static str {
    list.iter().find(|p| p.0 == id).map_or("", |p| p.1)
}

// How the price went over the period that shows.
fn moved(bars: &[Bar], range: &str) -> String {
    let from = period_from(range, &today());
    let shown: Vec<&Bar> = bars
        .iter()
        .filter(|b| from.as_deref().is_none_or(|from| b.day.as_str() >= from))
        .collect();
    let (Some(first), Some(last)) = (shown.first(), shown.last()) else {
        return String::new();
    };
    let closes = || shown.iter().map(|b| b.close);
    let pct = (first.close != 0.).then(|| (last.close - first.close) / first.close * 100.);
    format!(
        "{}, from {} on {} to {} on {}{}, low {}, high {}",
        period_words(range, Some(&first.day)),
        first.close,
        first.day,
        last.close,
        last.day,
        pct.map_or(String::new(), |p| format!(" ({p:+.1}%)")),
        closes().fold(f64::INFINITY, f64::min),
        closes().fold(f64::NEG_INFINITY, f64::max),
    )
}

fn section(page: PageText, label: &str, s: &WorldSection) -> PageText {
    let rows = s.rows.iter().filter(|r| r.status == "ok");
    page.list(
        label,
        rows.map(|r| {
            let last = r.last.map_or(String::new(), |l| l.to_string());
            format!(
                "{} (key {}): {last} {}, change in %: {}",
                r.name,
                r.key,
                r.currency,
                fields(&r.changes)
            )
        }),
    )
}

impl Finance {
    pub fn page_text(&self) -> PageText {
        let page = PageText::new("Finance");
        if let Some(key) = &self.detail {
            let page = page.on(key).fact("Open stock or instrument", key);
            return match (&self.stock.data, &self.instrument.data) {
                (Some(s), _) if self.is_watched(key) => self.stock_text(page, s),
                (_, Some(i)) => self.instrument_text(page, i),
                _ => page.line("Its numbers are not here yet."),
            };
        }
        let behind = self.page.map_or("", |p| match self.view {
            "overview" => named(&MY_PAGES, p),
            _ => named(&PAGES, p),
        });
        let page = page.on(named(&VIEWS, self.view)).on(behind);
        match self.view {
            "overview" | "portfolio" if !self.mine() => page.line("The amounts are hidden on this Mac."),
            "overview" => self.overview_text(page),
            "portfolio" => self.portfolio_text(page),
            "watchlist" => {
                let rows = self.market.data.as_ref().map(watch_rows).unwrap_or_default();
                let rows = rows.into_iter().map(|mut r| {
                    // It says what you hold.
                    r.source.clear();
                    fields(&r)
                });
                page.list("Watchlist", rows)
            }
            _ => {
                let Some(w) = &self.world.data else { return page };
                let page = section(page, "Macro", &w.macro_);
                let page = w.regions.iter().fold(page, |page, r| section(page, &r.name, r));
                section(
                    section(page, "Biggest companies", &w.companies),
                    "US sectors",
                    &w.sectors,
                )
            }
        }
    }

    fn stock_text(&self, page: PageText, s: &StockPage) -> PageText {
        let symbol = s.entry.symbol.as_str();
        let mine = self.data.data.as_ref().filter(|_| self.mine());
        let held = mine.map(|d| holding_rows(d, "value")).unwrap_or_default();
        page.fact("Name", &s.entry.name)
            .fact("Currency", &s.entry.currency)
            .fact("Period", moved(&s.bars, self.stock_range))
            .fact(
                "Numbers",
                fields(&key_numbers(symbol, s.quote.as_ref(), &held, s.options.as_ref())),
            )
            .fact("Earnings", s.earnings.as_ref().map(fields).unwrap_or_default())
            .fact("Options", s.options.as_ref().map(fields).unwrap_or_default())
    }

    fn instrument_text(&self, page: PageText, i: &InstrumentPage) -> PageText {
        let page = match &i.row {
            Some(r) => page
                .fact("Name", &r.name)
                .fact("Currency", &r.currency)
                .fact("Last", r.last.map_or(String::new(), |l| l.to_string()))
                .fact("Change in %", fields(&r.changes)),
            None => page.fact("Quote", i.quote.as_ref().map(fields).unwrap_or_default()),
        };
        page.fact("Period", moved(&i.bars, self.stock_range))
    }

    fn portfolio_text(&self, page: PageText) -> PageText {
        let Some(d) = self.data.data.as_ref().map(|d| self.named(d)) else {
            return page;
        };
        let page = page.fact("Period", self.range);
        if self.page == Some("transactions") {
            return page.list("Transactions", shown_txns(&d.txns, &self.txn).into_iter().map(fields));
        }
        let account = d.accounts.iter().find(|a| a.id == self.account);
        page.fact("Shows the account", account.map_or("All accounts", |a| &a.name))
            .line(finance_text(&d, now_ms()))
    }

    fn overview_text(&self, page: PageText) -> PageText {
        let Some(p) = &self.personal.data else { return page };
        let d = &p.data;
        let home = || fields(&d.mortgage);
        let pension = || fields(&d.pension);
        match self.page {
            Some("home") => page.fact("Home and loan", home()),
            Some("cash") => page.list("Cash", d.cash.iter().map(fields)),
            Some("income") => page
                .list("Payslips", d.payslips.iter().map(fields))
                .list("Years", d.annual.iter().map(fields)),
            Some("budget") => page
                .fact(
                    "Income a month",
                    d.budget.income.map_or(String::new(), |i| i.to_string()),
                )
                .list("Budget", d.budget.lines.iter().map(fields)),
            Some("pension") => page.fact("Pension", pension()),
            _ => page
                .fact("Period", self.worth_range)
                .fact("Investments", p.investments.map_or(String::new(), |i| i.to_string()))
                .fact(
                    "Net worth, last saved day",
                    d.snapshots.last().map(fields).unwrap_or_default(),
                )
                .fact("Home and loan", home())
                .list("Cash", d.cash.iter().map(fields))
                .fact("Pension", pension()),
        }
    }
}
