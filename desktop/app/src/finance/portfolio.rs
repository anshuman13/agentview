// Portfolio: the total with its value line, periods and Compare, then the holdings, the allocation, and a row each for
// Returns, Transactions, Dividends and fees and Accounts, which open as sub pages. Hidden, only a Show row is left.
use gpui_kit::component::Selectable;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::data::{Account, Bar, FinanceData, Txn};
use super::market::{
    INDEX_SYMBOLS, Line, PERIODS, Period, Today, cut, gain_bars, period_from, realised_gain, realised_in, rebased,
    tax_estimate, today_change,
};
use super::rules::{
    Share, TXN_TYPES, dividends_and_fees, filter_txns, holding_rows, staleness, summary, sync_error_hint, trade_gap,
};
use super::view::{
    Group, Row, card_group, error_line, link, list_row, nb, nok, note, pct1, period_words, qty, section, signed_nok,
    stat, stats, tone, value_row, when,
};
use super::{Finance, page};
use crate::hub::now_ms;
use crate::hub::time::day_text;
use crate::hub::wiki::index::small;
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
// What Compare offers: a fund that follows the index, and the index's name.
const INDEXES: [(&str, &str); 2] = [("SPY", "S&P 500"), ("QQQ", "Nasdaq 100")];

pub(super) fn today() -> String {
    crate::hub::time::local(now_ms()).date().to_string()
}

fn drop_pct(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{}%", nb(n, 0, 1)))
}

fn periods() -> Vec<(&'static str, &'static str)> {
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

fn today_el(t: &Today, c: &Colors) -> Stateful<Div> {
    let pct = t.pct.map_or(String::new(), |p| format!("  {}", pct1(p)));
    div()
        .id("fn-today")
        .flex()
        .gap(tokens::SPACE_8)
        .whitespace_nowrap()
        .child(div().text_color(c.fg_muted).child("Today"))
        .child(
            div()
                .text_color(tone(Some(t.change_nok), c))
                .child(format!("{}{pct}", signed_nok(Some(t.change_nok)))),
        )
        .tip(format!(
            "{} of {} holdings have a price, the newest from {}",
            t.known,
            t.held,
            when(t.at)
        ))
}

fn txn_row(t: &Txn, many: bool, c: &Colors) -> AnyElement {
    let money = |n: f64| format!("{} {}", nb(n, 0, 2), t.currency);
    value_row(
        SharedString::from(format!("fn-txn-{}", t.key)),
        Row {
            label: [&t.name, &t.symbol]
                .into_iter()
                .find(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| "-".into()),
            meta: [
                Some(format!("{} · {}", day_text(&t.date, now_ms()), t.kind)),
                (t.quantity != 0.0).then(|| format!("{} units", qty(t.quantity))),
                (t.fee > 0.0).then(|| format!("fee {}", money(t.fee))),
                many.then(|| t.account_id.clone()),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · "),
            value: money(t.amount),
            change: (t.currency != "NOK")
                .then(|| nok(t.amount_nok))
                .filter(|_| t.amount_nok.is_some()),
            tone: t.amount_nok,
        },
        None,
        c,
    )
    .into_any_element()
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

    fn overview_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> Div {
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
        let values = series("", c.chart1, &p.values);
        let returns = series("", c.chart1, &p.line.points);
        let day = self.chart.read(cx).day();
        let read = values.read(day);
        let pointed = read.filter(|r| r.day.is_some());
        let change = read.filter(|_| many).map(|r| {
            let pct = returns.read(day).and_then(|r| r.pct);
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
            None => {
                let period = period_words(self.range, p.values.first().map(|b| b.day.as_str()));
                match line_to(s.total_nok, p.values.last(), &today) {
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
                nok(Some(pointed.map_or(s.total_nok, |r| r.value))),
                change,
                words,
                &c,
            ))
            .when(!tip.is_empty(), |d| d.tip(tip.join(". ")));
        let now = self
            .market
            .data
            .as_ref()
            .and_then(|m| today_change(d, &m.quotes))
            .map(|t| today_el(&t, &c));
        let plot = match &against {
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
                chart::chart("fn-value", &self.chart, both, pct1).percent()
            }
            None => chart::chart("fn-value", &self.chart, vec![values], |n| nb(n, 0, 2)),
        };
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
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(ends().child(head).children(now))
            .child(plot)
            .child(ends().child(picker).children(self.compare_el(against.as_deref(), cx)))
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
        let failed = d.accounts.iter().filter(|a| a.last_error.is_some()).count();
        let late = |a: &&Account| staleness(a.updated_at, now_ms()).stale;
        let late = d.accounts.iter().filter(late).count();
        let accounts = if failed > 0 {
            Some((format!("{failed} sync failed"), c.err))
        } else {
            (late > 0).then(|| (format!("{late} not updated for over 3 days"), c.warn))
        };
        let dividends = dividends_and_fees(d).years.into_iter().find(|y| y.year == year);
        let of_year = |what: &str| format!("{what} in {year}");
        let number = |page: &str| match page {
            "returns" => {
                let gain = realised_in(&d.txns, &year)?;
                Some((of_year("realised"), signed_nok(Some(gain)), tone(Some(gain), &c)))
            }
            "transactions" => {
                let last = d.txns.iter().map(|t| &t.date).max()?;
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

    fn account_row(&self, a: &Account, s: Option<&Share>, c: &Colors) -> Div {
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
                value: s.map_or("No holdings".into(), |s| nok(Some(s.value_nok))),
                change: None,
                tone: None,
            },
            None,
            c,
        );
        let failed = a.last_error.as_ref().map(|e| {
            let hint = sync_error_hint(&e.message);
            let hint = if hint.is_empty() {
                String::new()
            } else {
                format!(". {hint}")
            };
            error_line(format!("Sync failed {}: {}{hint}", when(e.at), e.message), c)
        });
        div()
            .child(row)
            .when(st.stale, |d| d.child(note("Not updated for over 3 days", c)))
            .children(failed)
    }

    fn returns_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let today = today();
        let rows = holding_rows(d, "value");
        let p = Period::new(&d.snapshots, self.range, &today);
        let dd = p.drawdown();
        let realised = realised_gain(&d.txns);
        let gap = rows.iter().find_map(|r| trade_gap(d, &r.symbol));
        let gains: Vec<Option<f64>> = rows.iter().map(|r| r.gain_nok).collect();
        let tax = tax_estimate(&gains);
        let unrealised = tax.gains_nok + tax.losses_nok;
        let first = p.values.first().map(|b| b.day.clone());
        let from = first.or_else(|| period_from(self.range, &today));
        let mut series = vec![Line {
            key: "Portfolio".into(),
            points: p.line.points.clone(),
        }];
        series.extend(INDEX_SYMBOLS.iter().map(|s| Line {
            key: (*s).into(),
            points: cut(self.closes(s), from.as_deref()),
        }));
        let lines = rebased(&series, "All", &today);
        let source = if p.is_twr() {
            "Time-weighted return, deposits excluded"
        } else {
            "NOK value, deposits count as gains"
        };
        let colors = [c.chart1, c.chart2, c.chart3];
        let series = lines
            .iter()
            .zip(colors)
            .filter(|(l, _)| l.points.len() > 1)
            .map(|(l, color)| {
                let points = l.points.iter().map(|p| (p.day.clone(), p.close - 100.0));
                Series::new(l.key.clone(), color, points)
            })
            .collect();
        let realised_note = match (&gap, realised.skipped) {
            (Some(day), _) => format!("Trades before {day} are not in the IB sync; upload an IB activity statement"),
            (None, n) if n > 0 => format!("{n} sells without cost skipped"),
            _ => "Sells against average cost".into(),
        };
        let dd_days = dd
            .peak_day
            .as_ref()
            .zip(dd.trough_day.as_ref())
            .map(|(p, t)| format!("{p} to {t}"));
        let max = gain_bars(d)
            .iter()
            .map(|g| g.gain_nok.abs())
            .fold(0.0, f64::max)
            .max(1.0);
        let bars = gain_bars(d).into_iter().map(|g| {
            let w = (g.gain_nok.abs() / max * 200.0) as f32;
            let tone = if g.gain_nok < 0.0 { c.err } else { c.ok };
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .h(tokens::H_NAV)
                .px(tokens::SPACE_8)
                .child(
                    div()
                        .w(px(120.))
                        .overflow_hidden()
                        .text_ellipsis()
                        .child(if g.symbol.is_empty() {
                            g.name.clone()
                        } else {
                            g.symbol.clone()
                        }),
                )
                .child(div().w(px(w)).h(px(10.)).rounded(px(2.)).bg(tone))
                .child(
                    div()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(tone)
                        .child(signed_nok(Some(g.gain_nok))),
                )
        });
        let missing: Vec<&str> = INDEX_SYMBOLS
            .iter()
            .enumerate()
            .filter(|(i, _)| lines.get(i + 1).is_none_or(|l| l.points.is_empty()))
            .map(|(_, s)| *s)
            .collect();
        let picker = self.seg(
            "fn-rrange",
            &periods(),
            self.range,
            |f, v, cx| {
                f.range = v;
                cx.notify();
            },
            cx,
        );
        let lines = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(note(source, &c).p_0())
            .child(chart::chart("fn-returns", &self.chart, series, pct1).percent())
            .when(!missing.is_empty(), |d| {
                d.child(note(format!("No price history for {} yet", missing.join(" and ")), &c).p_0())
            });
        let numbers = Group::default()
            .child(stats([
                stat("From peak", drop_pct(dd.current_pct), dd.current_pct, None, &c),
                stat(
                    &format!("Largest drop, {}", self.range),
                    drop_pct(dd.max_pct),
                    dd.max_pct,
                    dd_days,
                    &c,
                ),
                stat(
                    "Realised",
                    signed_nok(Some(realised.total_nok)),
                    Some(realised.total_nok),
                    Some(realised_note),
                    &c,
                ),
                stat(
                    "Unrealised",
                    signed_nok(Some(unrealised)),
                    Some(unrealised),
                    Some("Current holdings".into()),
                    &c,
                ),
                stat("Tax estimate", nok(Some(tax.tax_nok)), None, Some(tax.note.clone()), &c),
            ]))
            .section(section("Gain per holding", None, &c))
            .children(bars);
        kit::group(section("With SPY and QQQ", Some(picker.into_any_element()), &c), lines)
            .child(numbers)
            .into_any_element()
    }

    fn transactions_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let rows = filter_txns(&d.txns, &self.txn);
        let many = d.accounts.len() > 1;
        let types: Vec<(&'static str, &'static str)> = std::iter::once(("", "All types"))
            .chain(TXN_TYPES.iter().map(|t| (*t, *t)))
            .collect();
        let kind = self.seg(
            "fn-ttype",
            &types,
            &self.txn.kind,
            |f, v, cx| f.set_txn(|t| t.kind = v.into(), cx),
            cx,
        );
        let accounts = many.then(|| {
            let mut b = vec![
                small("fn-tacct-all", "All accounts")
                    .selected(self.txn.account.is_empty())
                    .on_click(cx.listener(|f, _, _, cx| f.set_txn(|t| t.account.clear(), cx))),
            ];
            for a in &d.accounts {
                let id = a.id.clone();
                b.push(
                    small(SharedString::from(format!("fn-tacct-{id}")), a.id.clone())
                        .selected(self.txn.account == a.id)
                        .on_click(cx.listener(move |f, _, _, cx| f.set_txn(|t| t.account = id.clone(), cx))),
                );
            }
            div().flex().flex_wrap().gap(tokens::SPACE_4).children(b)
        });
        let filtered = self.txn.is_set();
        let shown: Vec<Txn> = rows.iter().take(self.txn_limit).map(|t| (*t).clone()).collect();
        let left = rows.len().saturating_sub(self.txn_limit);
        card_group([div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(div().w(px(260.)).child(Input::new(&self.txn_text)))
            .children(accounts)
            .child(kind)
            .when(filtered, |el| {
                el.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_8)
                        .child(note(format!("{} of {}", rows.len(), d.txns.len()), &c))
                        .child(
                            small("fn-tclear", "Clear")
                                .on_click(cx.listener(|f, _, window, cx| f.clear_txn(window, cx))),
                        ),
                )
            })])
        .when(rows.is_empty(), |el| {
            el.child(note(
                if d.txns.is_empty() {
                    "No transactions"
                } else {
                    "No transactions match"
                },
                &c,
            ))
        })
        .rows(shown.len(), &c, move |i, _, _| txn_row(&shown[i], many, &c))
        .when(left > 0, |el| {
            el.child(
                div().px(tokens::SPACE_8).child(
                    small("fn-tmore", format!("Show {} more of {left}", left.min(100)))
                        .on_click(cx.listener(|f, _, _, cx| f.more_txns(cx))),
                ),
            )
        })
        .into_any_element()
    }

    fn dividends_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let df = dividends_and_fees(d);
        let years = df.years.iter().map(|y| {
            value_row(
                SharedString::from(format!("fn-year-{}", y.year)),
                Row {
                    label: y.year.clone(),
                    meta: format!(
                        "Tax {} · Fees {} · Interest {}",
                        nok(Some(y.tax_nok)),
                        nok(Some(y.fees_nok)),
                        nok(Some(y.interest_nok))
                    ),
                    value: nok(Some(y.dividends_nok)),
                    change: None,
                    tone: None,
                },
                None,
                &c,
            )
        });
        let inst = df.by_instrument.iter().map(|i| {
            value_row(
                SharedString::from(format!("fn-div-{}{}", i.symbol, i.name)),
                Row {
                    label: if i.name.is_empty() {
                        i.symbol.clone()
                    } else {
                        i.name.clone()
                    },
                    meta: format!(
                        "{} {} · last {}",
                        i.count,
                        if i.count == 1 { "payment" } else { "payments" },
                        day_text(&i.last_date, now_ms())
                    ),
                    value: nok(Some(i.dividends_nok)),
                    change: None,
                    tone: None,
                },
                None,
                &c,
            )
        });
        let years: Vec<Stateful<Div>> = years.collect();
        let inst: Vec<Stateful<Div>> = inst.collect();
        card_group([section("Dividends and fees", None, &c)])
            .when(!df.note.is_empty(), |el| el.child(note(df.note.clone(), &c)))
            .when(df.years.is_empty(), |el| el.child(note("No dividends or fees", &c)))
            .children(years)
            .when(!inst.is_empty(), |el| {
                el.section(section("Dividends per holding", None, &c))
            })
            .children(inst)
            .into_any_element()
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
            return note(
                "No finance data yet. The daily IB sync fills this page, or upload an activity statement in the phone app",
                &c,
            );
        }
        if let Some(page) = self.page {
            let title = PAGES.iter().find(|(p, _)| *p == page).map_or("", |p| p.1);
            let back = div().flex().child(
                kit::action("fn-page-back", "Portfolio", "arrow-left", &c)
                    .ml(px(-8.))
                    .on_click(cx.listener(|f, _, _, cx| f.open_page(None, cx))),
            );
            let head = div()
                .px(tokens::SPACE_4)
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
                    "accounts" => Group::default()
                        .children(
                            d.accounts
                                .iter()
                                .map(|a| self.account_row(a, s.by_account.iter().find(|x| x.key == a.id), &c)),
                        )
                        .into_any_element(),
                    "returns" => self.returns_el(&d, cx),
                    "transactions" => self.transactions_el(&d, cx),
                    _ => self.dividends_el(&d, cx),
                });
        }
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(self.overview_el(&d, cx))
            .child(self.holdings_el(&d, cx))
            .children(self.allocation_el(&d, cx))
            .child(self.more_el(&d, cx))
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::{Bar, line_to};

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
