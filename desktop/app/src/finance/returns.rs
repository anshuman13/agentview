// Returns, behind Portfolio: the return beside two indexes, what was gained and lost, and the gain per holding.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::FinanceData;
use super::market::{INDEX_SYMBOLS, Line, Period, cut, gain_bars, period_from, realised_gain, rebased, tax_estimate};
use super::portfolio::{periods, today};
use super::rules::{holding_rows, trade_gap};
use super::view::{Group, nb, nok, note, pct1, section, signed_nok, stat, stats};
use crate::theme::chart::{self, Series};
use crate::theme::{Theme, kit, tokens};

fn drop_pct(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{}%", nb(n, 0, 1)))
}

impl Finance {
    pub(super) fn returns_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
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
}
