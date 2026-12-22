// Portfolio: the total and its value line, then Accounts, Holdings (allocation, holdings, returns), Transactions and
// Dividends and fees as sub pages. Hidden, only Accounts shows, without values.
use gpui_kit::component::Selectable;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{Account, FinanceData};
use super::market::{
    INDEX_SYMBOLS, Line, drawdown, gain_bars, portfolio_line, realised_gain, rebased, sector_shares, tax_estimate,
};
use super::page;
use super::rules::{
    HOLDING_SORTS, SERIES_RANGES, Share, TXN_TYPES, dividends_and_fees, filter_txns, holding_rows, staleness, summary,
    sync_error_hint, trade_gap, value_series,
};
use super::view::{
    Row, card_group, error_line, link, nb, nok, note, qty, section, share, signed_nok, stat, stat_tile, stats,
    value_row,
};
use crate::hub::now_ms;
use crate::hub::wiki::index::small;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const PAGES: [(&str, &str); 4] = [
    ("accounts", "Accounts"),
    ("holdings", "Holdings"),
    ("transactions", "Transactions"),
    ("dividends", "Dividends and fees"),
];

fn today() -> String {
    crate::hub::time::local(now_ms()).date().to_string()
}

fn pct1(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{}%", nb(n, 0, 1)))
}

fn ranges() -> Vec<(&'static str, &'static str)> {
    SERIES_RANGES.iter().map(|r| (*r, *r)).collect()
}

fn share_rows(id: &str, rows: &[Share], c: &Colors) -> Vec<Stateful<Div>> {
    rows.iter()
        .map(|s| {
            value_row(
                SharedString::from(format!("{id}-{}", s.key)),
                Row {
                    label: s.label.clone(),
                    meta: String::new(),
                    value: nok(Some(s.value_nok)),
                    change: Some(share(Some(s.share))),
                    tone: None,
                },
                None,
                c,
            )
        })
        .collect()
}

impl Finance {
    fn nav_row(&self, page: &'static str, label: &str, hint: String, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let (icon, tone) = match page {
            "accounts" => ("account", c.accent),
            "holdings" => ("layers", c.ok),
            "transactions" => ("arrow-swap", c.agent),
            _ => ("credit-card", c.modified),
        };
        kit::row(SharedString::from(format!("fn-page-{page}")), &c)
            .child(kit::tile(icon, tone))
            .child(kit::lines(label.to_string(), Some(hint), &c))
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
            .on_click(cx.listener(move |f, _, _, cx| f.open_page(Some(page), cx)))
            .into_any_element()
    }

    fn overview_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let s = summary(d);
        let pts = value_series(&d.snapshots, self.range, &today());
        let change = (pts.len() > 1).then(|| pts[pts.len() - 1].value_nok - pts[0].value_nok);
        let sub = [
            change.map(|ch| format!("{} in {}", signed_nok(Some(ch)), self.range)),
            Some(s.note.clone()),
        ]
        .into_iter()
        .flatten()
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
        let picker = self.seg(
            "fn-range",
            &ranges(),
            self.range,
            |f, v, cx| {
                f.range = v;
                cx.notify();
            },
            cx,
        );
        let first = pts.first().map(|p| p.value_nok);
        let last = pts.last().map(|p| p.value_nok);
        let change_text = match (first, last) {
            (Some(b), Some(v)) if pts.len() > 1 && b != 0.0 => {
                let tenths = ((v - b) * 1000.0 / b.abs()).round();
                let m = page::marks(&c);
                Some(if tenths == 0.0 {
                    ("0.0%".to_string(), c.fg_muted)
                } else {
                    (
                        format!("{}{:.1}%", if tenths > 0.0 { "+" } else { "-" }, tenths.abs() / 10.0),
                        if tenths > 0.0 { m.gain } else { m.loss },
                    )
                })
            }
            _ => None,
        };
        let series = vec![page::Series {
            label: String::new(),
            color: page::marks(&c).one,
            points: pts.iter().map(|p| (p.day.clone(), p.value_nok)).collect(),
        }];
        kit::card(&c)
            .gap(tokens::SPACE_12)
            .p(tokens::SPACE_16)
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_start()
                    .justify_between()
                    .gap(tokens::SPACE_8)
                    .child(
                        stat_tile(
                            "Total",
                            nok(Some(s.total_nok)),
                            c.fg_strong,
                            change_text,
                            Some(sub).filter(|t| !t.is_empty()),
                            &c,
                        )
                        .flex_none(),
                    )
                    .child(picker),
            )
            .child(page::line_chart(series, None, |n| nok(Some(n)), page::long_day, &c))
    }

    fn account_row(&self, a: &Account, s: Option<&Share>, mine: bool, c: &Colors) -> Div {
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
                value: if mine {
                    s.map_or("No holdings".into(), |s| nok(Some(s.value_nok)))
                } else {
                    String::new()
                },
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
            error_line(
                format!("Sync failed {}: {}{hint}", super::view::when(e.at), e.message),
                c,
            )
        });
        div()
            .child(row)
            .when(st.stale, |d| d.child(note("Not updated for over 3 days", c)))
            .children(failed)
    }

    fn holdings_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let rows = holding_rows(d, self.holding_sort);
        let many = d.accounts.len() > 1;
        let sort = self.holding_sort;
        let picker = self.seg(
            "fn-hsort",
            &HOLDING_SORTS,
            sort,
            |f, v, cx| {
                f.holding_sort = v;
                cx.notify();
            },
            cx,
        );
        let list = rows.iter().map(|r| {
            let meta = [
                (!r.name.is_empty()).then(|| r.symbol.clone()).filter(|s| !s.is_empty()),
                Some(if many {
                    r.account_id.clone()
                } else {
                    format!("{} held", qty(r.quantity))
                }),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");
            let change = if sort == "weight" {
                share(r.weight)
            } else {
                match r.gain_nok {
                    None => "-".into(),
                    Some(g) => format!(
                        "{}{}",
                        signed_nok(Some(g)),
                        r.gain_pct.map_or(String::new(), |p| format!(
                            " {}{}%",
                            if p > 0.0 { "+" } else { "" },
                            p.round()
                        ))
                    ),
                }
            };
            let symbol = r.symbol.clone();
            value_row(
                SharedString::from(format!("fn-holding-{}-{}", r.account_id, r.symbol)),
                Row {
                    label: if r.name.is_empty() {
                        r.symbol.clone()
                    } else {
                        r.name.clone()
                    },
                    meta,
                    value: match r.value_nok {
                        Some(v) => nok(Some(v)),
                        None => format!("{} {}", qty(r.value_local), r.currency),
                    },
                    change: Some(change),
                    tone: if sort == "weight" { None } else { r.gain_nok },
                },
                None,
                &c,
            )
            .when(!symbol.is_empty(), |el| {
                link(el, &c).on_click(cx.listener(move |f, _, window, cx| f.open(symbol.clone(), window, cx)))
            })
        });
        let list: Vec<Stateful<Div>> = list.collect();
        card_group([section(
            format!("Holdings {}", rows.len()),
            Some(picker.into_any_element()),
            &c,
        )])
        .when(rows.is_empty(), |d| d.child(note("No holdings", &c)))
        .children(list)
        .into_any_element()
    }

    fn allocation_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let s = summary(d);
        let sectors = self
            .market
            .data
            .as_ref()
            .map(|m| sector_shares(d, m))
            .unwrap_or_default();
        let mut out = super::view::Group::default();
        for (label, rows) in [
            (
                "Accounts",
                if s.by_account.len() > 1 {
                    s.by_account.clone()
                } else {
                    vec![]
                },
            ),
            ("Currencies", s.by_currency.clone()),
            ("Sectors", sectors),
        ] {
            if rows.is_empty() {
                continue;
            }
            out = out
                .section(section(label, None, &c))
                .children(share_rows(&format!("fn-alloc-{label}"), &rows, &c));
        }
        out.into_any_element()
    }

    fn returns_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let today = today();
        let rows = holding_rows(d, "value");
        let values = value_series(&d.snapshots, self.range, &today);
        let dd = drawdown(&values);
        let realised = realised_gain(&d.txns);
        let gap = rows.iter().find_map(|r| trade_gap(d, &r.symbol));
        let gains: Vec<Option<f64>> = rows.iter().map(|r| r.gain_nok).collect();
        let tax = tax_estimate(&gains);
        let unrealised = tax.gains_nok + tax.losses_nok;
        let line = portfolio_line(&d.snapshots, &values, self.range, &today);
        let closes = |s: &str| {
            self.market
                .data
                .as_ref()
                .and_then(|m| m.closes.get(s).cloned())
                .unwrap_or_default()
        };
        let mut series = vec![Line {
            key: "Portfolio".into(),
            points: line.points.clone(),
        }];
        series.extend(INDEX_SYMBOLS.iter().map(|s| Line {
            key: (*s).into(),
            points: closes(s),
        }));
        let lines = rebased(&series, self.range, &today);
        let vs: Vec<String> = lines
            .iter()
            .filter_map(|l| {
                l.points.last().map(|p| {
                    format!(
                        "{} {}{}",
                        l.key,
                        if p.close > 100.0 { "+" } else { "" },
                        pct1(Some(p.close - 100.0))
                    )
                })
            })
            .collect();
        let source = if line.source == "twr" {
            "Time-weighted return, deposits excluded"
        } else {
            "NOK value, deposits count as gains"
        };
        let colors = [c.accent, c.ok, c.warn];
        let chart = lines
            .iter()
            .zip(colors)
            .filter(|(l, _)| l.points.len() > 1)
            .map(|(l, color)| page::Series {
                label: l.key.clone(),
                color,
                points: l.points.iter().map(|p| (p.day.clone(), p.close)).collect(),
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
            &ranges(),
            self.range,
            |f, v, cx| {
                f.range = v;
                cx.notify();
            },
            cx,
        );
        card_group([
            section("Returns", Some(picker.into_any_element()), &c),
            note(format!("{source} · rebased to 100 · {}", vs.join(" · ")), &c),
            div().p(tokens::SPACE_16).child(page::line_chart(
                chart,
                Some(100.0),
                |n| nb(n, 0, 1),
                page::long_day,
                &c,
            )),
        ])
        .when(!missing.is_empty(), |d| {
            d.child(note(format!("No price history for {} yet", missing.join(" and ")), &c))
        })
        .child(stats([
            stat("From peak", pct1(dd.current_pct), dd.current_pct, None, &c),
            stat(
                &format!("Largest drop, {}", self.range),
                pct1(dd.max_pct),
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
        .children(bars)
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
        let shown: Vec<Stateful<Div>> = rows
            .iter()
            .take(self.txn_limit)
            .map(|t| {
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
                            Some(format!("{} · {}", t.date, t.kind)),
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
                    &c,
                )
            })
            .collect();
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
        .children(shown)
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
                        i.last_date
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
                el.section(section(format!("Dividends per holding {}", inst.len()), None, &c))
            })
            .children(inst)
            .into_any_element()
    }

    pub(super) fn portfolio_el(&self, _: &mut Window, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(raw) = &self.data.data else {
            return match &self.data.error {
                Some(e) => self.failed(format!("Could not load finance: {e}"), cx),
                None => note("Loading…", &c),
            };
        };
        let d = self.named(raw);
        if d.accounts.is_empty() {
            return note(
                "No finance data yet. The daily IB sync fills this page, or upload an activity statement in the phone app",
                &c,
            );
        }
        let mine = self.mine();
        let open = self.page.filter(|p| mine || *p == "accounts");
        if let Some(page) = open {
            let title = PAGES.iter().find(|(p, _)| *p == page).map_or("", |p| p.1);
            let back = div().flex().child(
                kit::action("fn-page-back", "Portfolio", "chevron-left", &c)
                    .ml(px(-8.))
                    .on_click(cx.listener(|f, _, _, cx| f.open_page(None, cx))),
            );
            let head = div()
                .px(tokens::SPACE_4)
                .text_size(tokens::TEXT_HEADLINE)
                .font_weight(FontWeight::SEMIBOLD)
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
                    "accounts" => super::view::Group::default()
                        .children(
                            d.accounts
                                .iter()
                                .map(|a| self.account_row(a, s.by_account.iter().find(|x| x.key == a.id), mine, &c)),
                        )
                        .into_any_element(),
                    "holdings" => div()
                        .flex()
                        .flex_col()
                        .gap(px(28.))
                        .child(self.allocation_el(&d, cx))
                        .child(self.holdings_el(&d, cx))
                        .child(self.returns_el(&d, cx))
                        .into_any_element(),
                    "transactions" => self.transactions_el(&d, cx),
                    _ => self.dividends_el(&d, cx),
                });
        }
        let failed = d.accounts.iter().filter(|a| a.last_error.is_some()).count();
        let n = d.accounts.len();
        let accounts_hint = [
            Some(if n == 1 {
                "1 account".to_string()
            } else {
                format!("{n} accounts")
            }),
            (failed > 0).then(|| format!("{failed} sync failed")),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
        let years = dividends_and_fees(&d).years.len();
        let mut out = div().flex().flex_col().gap(tokens::SPACE_16);
        out = if mine {
            out.child(self.overview_el(&d, cx))
        } else {
            out.child(kit::list(
                vec![self.hidden_row("fn-hidden", "Portfolio hidden", cx).into_any_element()],
                kit::ROW_PAD,
                &c,
            ))
        };
        let mut navs = vec![self.nav_row("accounts", "Accounts", accounts_hint, cx)];
        if mine {
            navs.extend([
                self.nav_row(
                    "holdings",
                    "Holdings",
                    format!("{} holdings", holding_rows(&d, "value").len()),
                    cx,
                ),
                self.nav_row(
                    "transactions",
                    "Transactions",
                    format!("{} transactions", d.txns.len()),
                    cx,
                ),
            ]);
            if years > 0 {
                let hint = if years == 1 {
                    "1 year".to_string()
                } else {
                    format!("{years} years")
                };
                navs.push(self.nav_row("dividends", "Dividends and fees", hint, cx));
            }
        }
        out.child(kit::list(navs, kit::LEAD_INSET, &c))
    }
}
