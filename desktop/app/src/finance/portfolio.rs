// Portfolio: the total with its value line, periods and Compare, then the holdings, the allocation, and a row each for
// Returns, Transactions, Dividends and fees and Accounts, which open as sub pages. Hidden, only a Show row is left.
use std::collections::BTreeMap;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::data::{Account, Bar, FinanceData, Quote};
use super::edit::empty_with;
use super::market::{Line, PERIODS, Period, Today, cut, realised_in, rebased, today_change};
use super::rules::{
    Share, SyncFailure, YearTotals, accounts_failure, dividends_and_fees, last_trade, last_txn, older_day,
    since_purchase, staleness, summary, sync_error_hint,
};
use super::view::{
    Group, Row, error_line, link, list_row, nb, nok, note, pct1, period_words, signed_nok, tone, value_row, when,
};
use super::{Finance, page};
use crate::hub::now_ms;
use crate::hub::time::{day_start, day_text};
use crate::theme::chart::{self, Series};
use crate::theme::kit::Tip as _;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

pub(super) const PAGES: [(&str, &str); 4] = [
    ("returns", "Returns"),
    ("transactions", "Transactions"),
    ("dividends", "Dividends and fees"),
    ("accounts", "Accounts"),
];
// What Compare and Returns offer: a fund that follows the index, and the index's name.
pub(super) const INDEXES: [(&str, &str); 2] = [("SPY", "S&P 500"), ("QQQ", "Nasdaq 100")];

pub(super) fn today() -> String {
    crate::hub::time::local(now_ms()).date().to_string()
}

pub(super) fn periods() -> Vec<(&'static str, &'static str)> {
    PERIODS.iter().map(|p| (*p, *p)).collect()
}

fn series(name: &'static str, color: Hsla, points: &[Bar]) -> Series {
    Series::new(name, color, points.iter().map(|b| (b.day.clone(), b.close)))
}

// Said when the line ends before today and more than 1% from the total above it.
fn line_to(total: f64, last: Option<&Bar>, today: &str) -> Option<String> {
    let last = last.filter(|b| b.day != today && (total - b.close).abs() > b.close.abs() * 0.01)?;
    Some(format!("line to {}", day_text(&last.day, now_ms())))
}

// What the holdings gained or lost on the day of their newest price. One with an older price does not count in it.
fn last_day(d: &FinanceData, quotes: &BTreeMap<String, Quote>) -> Option<Today> {
    let day = day_start(today_change(d, quotes)?.at);
    let same = quotes.iter().filter(|(_, q)| day_start(q.at) == day);
    today_change(d, &same.map(|(s, q)| (s.clone(), q.clone())).collect())
}

// "Today +1 240 NOK  +0,4%", beside the total.
fn change_el(id: &'static str, label: String, nok: f64, pct: Option<f64>, tip: String, c: &Colors) -> Stateful<Div> {
    let pct = pct.map_or(String::new(), |p| format!("  {}", pct1(p)));
    div()
        .id(id)
        .flex()
        .gap(tokens::SPACE_8)
        .whitespace_nowrap()
        .child(div().text_color(c.fg_muted).child(label))
        .child(
            div()
                .text_color(tone(Some(nok), c))
                .child(format!("{}{pct}", signed_nok(Some(nok)))),
        )
        .tip(tip)
}

impl Finance {
    // The portfolio and an index in percent of the first day they share, 100 there; none while the index has no closes.
    fn against(&self, p: &Period, symbol: &'static str, today: &str) -> Option<Vec<Line>> {
        let from = p.values.first()?.day.as_str();
        let lines = [
            Line {
                key: "Portfolio".into(),
                points: p.line.points.clone(),
            },
            Line {
                key: symbol.into(),
                points: cut(self.closes(symbol), Some(from)),
            },
        ];
        Some(rebased(&lines, "All", today)).filter(|lines| lines.iter().all(|l| l.points.len() > 1))
    }

    // The total and its line; None while neither a value nor a line is known.
    fn overview_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let today = today();
        let s = summary(d);
        let mut p = Period::new(&d.snapshots, self.range, &today);
        let against = self.compare.and_then(|symbol| self.against(&p, symbol, &today));
        if let Some(lines) = &against {
            // The numbers above count from the day both lines start.
            p = p.since(lines[0].points.first().map(|b| b.day.as_str()));
        }
        let many = p.values.len() > 1;
        // An account without shares, or without their value in NOK, has only what the sync says it is worth.
        let valued = (!s.by_account.is_empty()).then_some(s.total_nok);
        let total = valued.or(p.values.last().map(|b| b.close))?;
        let values = series("", c.chart1, &p.values);
        let returns = series("", c.chart1, &p.line.points);
        let at = self.chart.read(cx).day();
        let read = values.read(at);
        let pointed = read.filter(|r| r.day.is_some());
        let change = read.filter(|_| many).map(|r| {
            let pct = returns.read(at).and_then(|r| r.pct);
            let text = pct.map_or(String::new(), |p| format!("{}  ", pct1(p)));
            // A deposit can lift the kroner while the return falls.
            let color = match pct {
                Some(p) if p * r.change < 0.0 => c.fg_strong,
                _ => tone(Some(r.change), &c),
            };
            (format!("{text}{}", signed_nok(Some(r.change))), color)
        });
        let words = match pointed.and_then(|r| r.day) {
            Some(day) => chart::day_text(day),
            None if !many => String::new(),
            None => {
                let period = period_words(self.range, p.values.first().map(|b| b.day.as_str()));
                match line_to(total, p.values.last(), &today) {
                    Some(end) => format!("{period}, {end}"),
                    None => period,
                }
            }
        };
        let mut tip: Vec<String> = vec![];
        if many {
            tip.push(
                if p.is_twr() {
                    "The percentage leaves deposits out, the kroner count them"
                } else {
                    "Deposits count as gain"
                }
                .into(),
            );
        }
        if !s.note.is_empty() {
            tip.push(s.note.clone());
        }
        let head = div()
            .id("fn-total")
            .child(chart::head(
                nok(Some(pointed.map_or(total, |r| r.value))),
                change,
                words,
                &c,
            ))
            .when(!tip.is_empty(), |d| d.tip(tip.join(". ")));
        let quotes = self.market.data.as_ref().map(|m| &m.quotes);
        // The total of a failed sync does not have the change of a later day in it.
        let failed = d.accounts.iter().filter(|a| a.last_error.is_some());
        let old = failed.map(|a| a.updated_at).min();
        let counts = |t: &Today| old.is_none_or(|at| day_start(at) >= day_start(t.at));
        let now = quotes.and_then(|q| last_day(d, q)).filter(counts).map(|t| {
            // Prices of another day name it.
            let now = now_ms();
            let label = older_day(Some(t.at), now, now).unwrap_or_else(|| "Today".into());
            let tip = format!(
                "{} of {} holdings have a price of that day, the newest from {}",
                t.known,
                t.held,
                when(t.at)
            );
            change_el("fn-today", label, t.change_nok, t.pct, tip, &c)
        });
        let bought = since_purchase(d).map(|b| {
            let tip = format!("{} of {} holdings have a purchase cost", b.known, b.held);
            change_el("fn-bought", "Since purchase".into(), b.gain_nok, b.pct, tip, &c)
        });
        let changes = div()
            .flex()
            .flex_col()
            .items_end()
            .gap(tokens::SPACE_2)
            .children(now)
            .children(bought);
        let plot = match &against {
            _ if !many => None,
            Some(lines) => {
                let percent = |l: &Line| -> Vec<Bar> {
                    let bar = |b: &Bar| Bar {
                        day: b.day.clone(),
                        close: b.close - 100.0,
                    };
                    l.points.iter().map(bar).collect()
                };
                let name = INDEXES.iter().find(|i| i.0 == lines[1].key).map_or("Index", |i| i.1);
                let both = vec![
                    series("Portfolio", c.chart1, &percent(&lines[0])),
                    series(name, c.chart2, &percent(&lines[1])),
                ];
                Some(chart::chart("fn-value", &self.chart, both, pct1).percent())
            }
            None => Some(chart::chart("fn-value", &self.chart, vec![values], |n| nb(n, 0, 2))),
        };
        let none = (!many).then(|| note("No earlier values for this period", &c).p_0());
        let picker = self.seg(
            "fn-range",
            &periods(),
            self.range,
            |f, v, cx| {
                f.range = v;
                cx.notify();
            },
            cx,
        );
        let ends = || {
            div()
                .flex()
                .flex_wrap()
                .items_end()
                .justify_between()
                .gap(tokens::SPACE_8)
        };
        // Without a stored day no period has a line.
        let under = (!d.snapshots.is_empty()).then(|| {
            let compare = if many {
                self.compare_el(against.as_deref(), cx)
            } else {
                None
            };
            ends().child(picker).children(compare)
        });
        Some(
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_16)
                .child(ends().child(head).child(changes))
                .children(plot)
                .children(none)
                .children(under),
        )
    }

    // The button that puts an index beside the portfolio; it carries the index's name and change once chosen.
    fn compare_el(&self, against: Option<&[Line]>, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let known: Vec<(&'static str, &'static str)> = INDEXES
            .into_iter()
            .filter(|(symbol, _)| !self.closes(symbol).is_empty())
            .collect();
        if known.is_empty() {
            return None;
        }
        let name = INDEXES.iter().find(|i| Some(i.0) == self.compare).map(|i| i.1);
        let change = against
            .and_then(|lines| lines.get(1)?.points.last())
            .map(|b| pct1(b.close - 100.0));
        let label = match (name, change) {
            (Some(name), Some(change)) => format!("{name} {change}"),
            (Some(name), None) => name.to_string(),
            (None, _) => "Compare".to_string(),
        };
        let button = kit::button("fn-compare", label, &c)
            .gap(tokens::SPACE_4)
            .child(kit::icon("chevron-down", px(12.), c.fg_muted))
            .on_click(cx.listener(|f, _, _, cx| {
                f.comparing = !f.comparing;
                cx.notify();
            }))
            .when_some(name, |b, name| {
                b.tip(format!("{name} is in USD, your portfolio in NOK"))
            });
        let menu = self.comparing.then(|| {
            let choices = std::iter::once((None, "None")).chain(known.into_iter().map(|(s, name)| (Some(s), name)));
            let items: Vec<Stateful<Div>> = choices
                .map(|(symbol, name)| {
                    let lead = if self.compare == symbol { "check" } else { "" };
                    page::menu_item(SharedString::from(format!("fn-compare-{name}")), lead, name, &c).on_click(
                        cx.listener(move |f, _, _, cx| {
                            f.comparing = false;
                            f.set_compare(symbol, cx);
                        }),
                    )
                })
                .collect();
            page::menu(
                items,
                cx.listener(|f, _: &MouseDownEvent, _, cx| {
                    f.comparing = false;
                    cx.notify();
                }),
                &c,
            )
        });
        // A gap between the button and its menu.
        let menu = menu.map(|m| div().absolute().top(px(8.)).right_0().child(m));
        Some(div().relative().flex_none().child(button).children(menu))
    }

    // The way to the sub pages, each with its one number.
    fn more_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let year = today().chars().take(4).collect::<String>();
        // One that failed is in the line at the top.
        let late = |a: &&Account| a.last_error.is_none() && staleness(a.updated_at, now_ms()).stale;
        let late = d.accounts.iter().filter(late).count();
        let accounts = (late > 0).then(|| (format!("{late} not updated for over 3 days"), c.warn));
        let paid = |y: &YearTotals| y.year == year && y.dividends_nok != 0.0;
        let dividends = dividends_and_fees(d).years.into_iter().find(paid);
        let of_year = |what: &str| format!("{what} in {year}");
        let number = |page: &str| match page {
            "returns" => {
                let gain = realised_in(&d.txns, &year)?;
                Some((of_year("realised"), signed_nok(Some(gain)), tone(Some(gain), &c)))
            }
            "transactions" => {
                if let Some(t) = last_trade(&d.txns) {
                    let done = if t.kind == "buy" { "bought" } else { "sold" };
                    let what = if t.name.is_empty() { &t.symbol } else { &t.name };
                    return Some((format!("{done} {what}"), day_text(&t.date, now_ms()), c.fg_strong));
                }
                let last = last_txn(&d.txns)?;
                Some(("latest".into(), day_text(last, now_ms()), c.fg_strong))
            }
            "dividends" => {
                let sum = dividends.as_ref()?.dividends_nok;
                Some((of_year("dividends"), nok(Some(sum)), c.fg_strong))
            }
            _ => accounts.clone().map(|(text, color)| (String::new(), text, color)),
        };
        let rows = PAGES
            .into_iter()
            .map(|(page, label)| {
                let (meta, value) = match number(page) {
                    Some((meta, text, color)) => {
                        let value = div().whitespace_nowrap().text_color(color).child(text);
                        (Some(meta).filter(|m| !m.is_empty()), Some(value.into_any_element()))
                    }
                    None => (None, None),
                };
                let open = kit::icon("chevron-right", px(14.), c.fg_muted).into_any_element();
                let row = list_row(
                    SharedString::from(format!("fn-page-{page}")),
                    None,
                    label,
                    meta.map(IntoElement::into_any_element),
                    value.into_iter().chain([open]).collect(),
                    &c,
                );
                link(row, &c, cx)
                    .on_click(cx.listener(move |f, _, _, cx| f.open_page(Some(page), cx)))
                    .into_any_element()
            })
            .collect();
        kit::list(rows, kit::ROW_PAD, &c)
    }

    // `said` is the error in the line above the accounts, which a row does not repeat.
    fn account_row(&self, a: &Account, s: Option<&Share>, held: bool, said: Option<&str>, c: &Colors) -> Div {
        let st = staleness(a.updated_at, now_ms());
        let label = if a.name == a.id {
            a.id.clone()
        } else {
            format!("{} · {}", a.name, a.id)
        };
        let row = value_row(
            SharedString::from(format!("fn-account-{}", a.id)),
            Row {
                label,
                meta: format!("{} · {}", st.text, a.source),
                value: match s {
                    Some(s) => nok(Some(s.value_nok)),
                    None if held => "No value in NOK".into(),
                    None => "No holdings".into(),
                },
                change: None,
                tone: None,
            },
            None,
            c,
        );
        let own = a.last_error.as_ref().filter(|e| said != Some(e.message.as_str()));
        let failed = own.map(|e| {
            let hint = sync_error_hint(&e.message);
            let hint = if hint.is_empty() {
                String::new()
            } else {
                format!(". {hint}")
            };
            error_line(format!("Last tried {}: {}{hint}", when(e.at), e.message), c)
        });
        div()
            .child(row)
            .when(st.stale && a.last_error.is_none(), |d| {
                d.child(note("Not updated for over 3 days", c))
            })
            .children(failed)
    }

    pub(super) fn portfolio_el(&self, _: &mut Window, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if !self.mine() {
            let hidden = self.hidden_row("fn-hidden", "Portfolio hidden", cx);
            return kit::list(vec![hidden.into_any_element()], kit::ROW_PAD, &c);
        }
        let Some(raw) = &self.data.data else {
            return match &self.data.error {
                Some(e) => self.failed(format!("Could not load finance: {e}"), cx),
                None => kit::loading("fn-loading", 6),
            };
        };
        let d = self.named(raw);
        if d.accounts.is_empty() {
            let add = kit::primary("fn-statement-add", "Add IB statement", "add", &c)
                .on_click(cx.listener(|f, _, _, cx| f.add_statement(cx)));
            return empty_with("No accounts yet. The daily IB sync adds them", add, &c);
        }
        if let Some(page) = self.page {
            let title = PAGES.iter().find(|(p, _)| *p == page).map_or("", |p| p.1);
            let back = div().flex().child(
                kit::action("fn-page-back", "Portfolio", "arrow-left", &c)
                    .ml(px(-8.))
                    .on_click(cx.listener(|f, _, _, cx| f.open_page(None, cx))),
            );
            let head = div()
                .text_size(tokens::TEXT_HEADLINE)
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(title.to_string());
            let s = summary(&d);
            return div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_12)
                .child(back)
                .child(head)
                .child(match page {
                    "accounts" => {
                        let failure = accounts_failure(&d.accounts, now_ms());
                        let said = failure.as_ref().map(|f| f.error.as_str());
                        let rows = Group::default().children(d.accounts.iter().map(|a| {
                            let held = d.holdings.iter().any(|h| h.account_id == a.id);
                            let share = s.by_account.iter().find(|x| x.key == a.id);
                            self.account_row(a, share, held, said, &c)
                        }));
                        // Here the line also says what helps.
                        let line = failure.clone().map(|f| {
                            let sep = if f.why == f.error { ": " } else { ". " };
                            let text = format!("{}{sep}{}", f.text, f.why);
                            self.sync_failed_el(SyncFailure { text, ..f }, cx)
                        });
                        div()
                            .flex()
                            .flex_col()
                            .gap(tokens::SPACE_12)
                            .children(line)
                            .child(rows)
                            .into_any_element()
                    }
                    "returns" => self.returns_el(&d, cx),
                    "transactions" => self.transactions_el(&d, cx),
                    _ => self.dividends_el(&d, cx),
                });
        }
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .children(accounts_failure(&d.accounts, now_ms()).map(|f| self.sync_failed_el(f, cx)))
            .children(self.overview_el(&d, cx))
            .child(self.holdings_el(&d, cx))
            .children(self.allocation_el(&d, cx))
            .child(self.more_el(&d, cx))
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::super::data::Holding;
    use super::{BTreeMap, Bar, FinanceData, Quote, last_day, line_to};
    use crate::hub::time::parse;

    #[test]
    fn yesterdays_change_is_not_added_to_todays() {
        let held = |symbol: &str| Holding {
            symbol: symbol.into(),
            quantity: 10.0,
            value_local: 1000.0,
            value_nok: Some(1000.0),
            day: "2026-12-22".into(),
            ..Default::default()
        };
        let quote = |day_abs, at| Quote {
            day_abs: Some(day_abs),
            at: parse(at).unwrap(),
            ..Default::default()
        };
        let data = FinanceData {
            holdings: vec![held("ONE"), held("TWO")],
            ..Default::default()
        };
        let quotes = BTreeMap::from([
            ("ONE".to_string(), quote(2.0, "2026-12-22T09:30:00")),
            ("TWO".to_string(), quote(5.0, "2026-12-21T22:00:00")),
        ]);
        let t = last_day(&data, &quotes).unwrap();
        assert_eq!((t.change_nok, t.known, t.held), (20.0, 1, 2));
    }

    #[test]
    fn a_line_that_ends_early_and_elsewhere_says_so() {
        let end = |day: &str, close| Bar { day: day.into(), close };
        let says = |b: Bar| line_to(1000.0, Some(&b), "2026-12-22").is_some();
        assert!(says(end("2026-12-19", 980.0)));
        assert!(!says(end("2026-12-19", 995.0)));
        assert!(!says(end("2026-12-22", 980.0)));
        assert_eq!(line_to(1000.0, None, "2026-12-22"), None);
    }
}
