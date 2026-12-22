// A stock (price line with trade marks, key numbers, earnings, options) or another instrument (price line and key
// numbers from its world row), over the view it was opened from.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{Bar, InstrumentPage, StockPage};
use super::market::{
    AskInput, STOCK_RANGES, STRESS_NOTE, chart_closes, key_numbers, price_series, quote_session, stock_ask,
    trade_markers, vix_term,
};
use super::rules::{add_days, holding_rows, trade_gap};
use super::view::{
    Row, card_group, chart_color, error_line, line_chart, nb, nok, note, pct, price, qty, section, value_row, when,
};
use super::world::no_data_text;
use crate::hub::now_ms;
use crate::hub::wiki::AskChat;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

fn plain_pct(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{}%", nb(n, 2, 2)))
}

fn kv(label: &str, value: String, sub: Option<String>, value_tone: Option<f64>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(px(40.))
        .px(kit::ROW_PAD)
        .child(
            div()
                .flex_none()
                .w(px(200.))
                .text_color(c.fg_muted)
                .child(label.to_string()),
        )
        .child(
            div()
                .min_w_0()
                .text_color(if value_tone.is_some() {
                    super::view::tone(value_tone, c)
                } else {
                    c.fg_strong
                })
                .child(value),
        )
        .children(sub.map(|s| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(s)))
}

fn today() -> String {
    crate::hub::time::local(now_ms()).date().to_string()
}

impl Finance {
    fn top_el(&self, title: &str, name: Option<String>, ask: Option<String>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let sub = name.filter(|n| n != title);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(
                div().flex().child(
                    kit::action("fn-back", "Finance", "arrow-left", &c)
                        .ml(px(-8.))
                        .on_click(cx.listener(|f, _, window, cx| f.back(window, cx))),
                ),
            )
            .child(kit::title_bar(title.to_string(), sub, &c).children(ask.map(|text| {
                kit::button("fn-stock-ask", "Ask the agent", &c).on_click(cx.listener(move |_, _, _, cx| {
                    cx.emit(AskChat {
                        text: text.clone(),
                        profile: "personal".into(),
                        id: None,
                    });
                }))
            })))
    }

    fn price_el(
        &self,
        bars: &[Bar],
        marks: Vec<(String, bool)>,
        cur: &str,
        foot: Option<String>,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let c = Theme::of(cx).c;
        let series = price_series(bars, self.stock_range, &today());
        let ranges: Vec<(&'static str, &'static str)> = STOCK_RANGES.iter().map(|r| (*r, *r)).collect();
        let picker = self.seg(
            "fn-srange",
            &ranges,
            self.stock_range,
            |f, v, cx| {
                f.stock_range = v;
                cx.notify();
            },
            cx,
        );
        let dots: Vec<(usize, Hsla)> = marks
            .iter()
            .filter_map(|(day, buy)| {
                series
                    .points
                    .iter()
                    .position(|p| p.day >= *day)
                    .map(|i| (i, if *buy { c.ok } else { c.err }))
            })
            .collect();
        let change = series.change_abs.map(|a| {
            let sign = if a > 0.0 { "+" } else { "" };
            format!(
                "{sign}{}{cur}{}",
                nb(a, 2, 2),
                series
                    .change_pct
                    .map_or(String::new(), |p| format!(" {}", pct(Some(p))))
            )
        });
        let values: Vec<f64> = series.points.iter().map(|p| p.close).collect();
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_16)
            .children(change.map(|t| {
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(super::view::tone(series.change_abs, &c))
                    .child(t)
            }))
            .when(!marks.is_empty(), |d| {
                d.child(
                    div()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child("Dots: green buy, red sell"),
                )
            })
            .child(if values.len() > 1 {
                line_chart(values, chart_color(series.change_abs, &c), relative(1.), px(180.), dots).into_any_element()
            } else {
                div()
                    .text_color(c.fg_muted)
                    .child("No closes stored yet")
                    .into_any_element()
            })
            .children(foot.map(|f| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(f)));
        card_group([section("Price", Some(picker.into_any_element()), &c), body]).into_any_element()
    }

    fn stock_el(&self, s: &StockPage, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mine = self.mine();
        let data = self.data.data.as_ref().map(|d| self.named(d)).unwrap_or_default();
        let symbol = s.entry.symbol.clone();
        let held = if mine { holding_rows(&data, "value") } else { vec![] };
        let k = key_numbers(&symbol, s.quote.as_ref(), &held, s.options.as_ref());
        let txns = if mine { data.txns.clone() } else { vec![] };
        let ask = stock_ask(
            &AskInput {
                symbol: &symbol,
                name: &s.entry.name,
                currency: &s.entry.currency,
                hidden: !mine,
            },
            &k,
            &txns,
            s.earnings.as_ref(),
            s.options.as_ref(),
        );
        let cur = if s.entry.currency.is_empty() {
            String::new()
        } else {
            format!(" {}", s.entry.currency)
        };
        let bars = chart_closes(&s.bars, s.quote.as_ref(), &s.entry.currency);
        let marks = trade_markers(&txns, &symbol, self.stock_range, &today())
            .into_iter()
            .map(|m| (m.day, m.kind == "buy"))
            .collect();
        let gap = if mine { trade_gap(&data, &symbol) } else { None };
        let last_sub = k.at.filter(|a| *a > 0).map(|at| {
            let after = quote_session(at, &s.entry.currency) == "after hours";
            format!("{}{}", when(at), if after { ", after hours" } else { "" })
        });
        let range52 = match (k.low52, k.high52) {
            (Some(l), Some(h)) => format!("{} - {}", price(Some(l)), price(Some(h))),
            _ => "-".into(),
        };
        let from = k
            .from_high_pct
            .map(|h| format!("{} from high, {} from low", pct(Some(h)), pct(k.from_low_pct)));
        let day = format!(
            "{}{}",
            k.day_abs.map_or("-".into(), |d| format!(
                "{}{}",
                if d > 0.0 { "+" } else { "" },
                nb(d, 2, 2)
            )),
            k.day_pct.map_or(String::new(), |p| format!(" ({})", pct(Some(p))))
        );
        let vol = if k.iv_from_options {
            "Volatility, 30 days / from options"
        } else {
            "Volatility, 30 days / implied"
        };
        let position = k.position.as_ref().map(|p| {
            let gain = p.gain_nok.map(|g| {
                let pc = p.gain_pct.map_or(String::new(), |x| format!(" ({})", pct(Some(x))));
                format!("{}{}{pc}", if g > 0.0 { "+" } else { "" }, nok(Some(g)))
            });
            let parts = [
                Some(
                    p.value_nok
                        .map_or(format!("{} shares", qty(p.quantity)), |v| nok(Some(v))),
                ),
                p.value_nok.map(|_| format!("{} shares", qty(p.quantity))),
                gain,
            ];
            parts.into_iter().flatten().collect::<Vec<_>>().join(", ")
        });
        let earnings = match &s.earnings {
            Some(e) if !e.summary.is_empty() => {
                let kind = match e.kind.as_deref() {
                    Some("recap") => "Recap",
                    Some("preview") => "Preview",
                    _ => "Insight",
                };
                let head = [Some(kind.to_string()), e.at.clone()]
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>()
                    .join(" · ");
                div()
                    .child(note(head, &c))
                    .child(div().px(kit::ROW_PAD).pb(tokens::SPACE_12).child(e.summary.clone()))
            }
            Some(_) => note("IB has no earnings insights for this company", &c),
            None => note("No earnings insight", &c),
        };
        let next = s.earnings.as_ref().and_then(|e| e.next_date.clone());
        let options = s.options.as_ref().map(|o| {
            let side = |label: &str, sd: &super::data::OptionSide| {
                let f = |v: Option<f64>| v.map_or("-".into(), |v| price(Some(v)));
                kv(
                    label,
                    format!(
                        "bid {} · ask {} · IV {} · delta {} · theta {} · break-even {}",
                        f(sd.bid),
                        f(sd.ask),
                        plain_pct(sd.iv),
                        f(sd.delta),
                        f(sd.theta),
                        f(sd.break_even)
                    ),
                    None,
                    None,
                    &c,
                )
            };
            card_group([
                section("Options", None, &c),
                note(
                    format!(
                        "Expiry {}, strike {}, as of {}",
                        o.expiry,
                        price(Some(o.strike)),
                        when(o.at)
                    ),
                    &c,
                ),
                side("Call", &o.call),
                side("Put", &o.put),
            ])
        });
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(self.top_el(&symbol, Some(s.entry.name.clone()), Some(ask), cx))
            .child(self.price_el(&bars, marks, &cur, None, cx))
            .children(gap.map(|d| {
                note(
                    format!("Trades before {d} are not in the IB sync; upload an IB activity statement to add them"),
                    &c,
                )
            }))
            .child(card_group([
                section("Key numbers", None, &c),
                kv("Last", format!("{}{cur}", price(k.last)), last_sub, None, &c),
                kv("Day", day, None, k.day_abs, &c),
                kv("YTD", pct(k.ytd_pct), None, k.ytd_pct, &c),
                kv("52-week range", range52, from, None, &c),
                kv("Dividend yield", plain_pct(k.div_yield), None, None, &c),
                kv(
                    vol,
                    format!("{} / {}", plain_pct(k.hv), plain_pct(k.iv)),
                    None,
                    None,
                    &c,
                ),
            ]))
            .children(position.map(|p| {
                kit::list(
                    vec![kv("My position", p, None, None, &c).into_any_element()],
                    kit::ROW_PAD,
                    &c,
                )
            }))
            .child(
                card_group([section("Earnings", None, &c)])
                    .children(next.map(|d| kv("Next date", d, None, None, &c)))
                    .child(earnings),
            )
            .children(options)
    }

    fn instrument_el(&self, p: &InstrumentPage, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let r = p.row.as_ref();
        let title = r.map_or(p.key.clone(), |r| r.symbol.clone());
        let name = r
            .map(|r| r.name.clone())
            .or_else(|| p.opened.as_ref().and_then(|o| o["name"].as_str().map(str::to_string)));
        let top = self.top_el(&title, name, None, cx);
        if p.status != "ok" {
            let text = if p.status == "unavailable" {
                no_data_text(&p.status, p.reason.as_deref())
            } else if p.loading {
                "Loading history…"
            } else {
                "Not synced yet"
            };
            return div().flex().flex_col().gap(px(28.)).child(top).child(note(text, &c));
        }
        let rate = r.is_some_and(|r| r.kind == "rate");
        let value = |v: Option<f64>| match v {
            Some(v) if rate => format!("{}%", nb(v, 2, 2)),
            v => price(v),
        };
        let today = today();
        let last = r.and_then(|r| r.last).or_else(|| p.quote.as_ref().and_then(|q| q.last));
        let year: Vec<f64> = p
            .bars
            .iter()
            .filter(|b| b.day > add_days(&today, -365))
            .map(|b| b.close)
            .chain(last)
            .collect();
        let (lo, hi) = (
            year.iter().copied().reduce(f64::min),
            year.iter().copied().reduce(f64::max),
        );
        let tags = r
            .map(|r| {
                [r.via.clone(), r.label.clone()]
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>()
                    .join(" · ")
            })
            .unwrap_or_default();
        let ch = r.map(|r| r.changes.clone()).unwrap_or_default();
        let at = r
            .and_then(|r| r.at)
            .or_else(|| p.quote.as_ref().map(|q| q.at))
            .filter(|a| *a > 0);
        let vix = (p.key.starts_with("VIX") && !p.key.starts_with("VIX9"))
            .then_some(self.market.data.as_ref())
            .flatten()
            .map(|m| {
                let t = vix_term(&m.gauges, &m.closes);
                let rows: Vec<Stateful<Div>> = t
                    .points
                    .iter()
                    .map(|pt| {
                        value_row(
                            SharedString::from(format!("fn-vix-{}", pt.symbol)),
                            Row {
                                label: pt.label.clone(),
                                meta: pt.symbol.clone(),
                                value: price(pt.last),
                                change: pt
                                    .day_abs
                                    .map(|d| format!("{}{}", if d > 0.0 { "+" } else { "" }, nb(d, 2, 2))),
                                tone: pt.day_abs,
                            },
                            None,
                            &c,
                        )
                    })
                    .collect();
                card_group([section("VIX term structure", None, &c)])
                    .when(t.stress, |d| d.child(error_line(STRESS_NOTE, &c)))
                    .children(rows)
            });
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(top)
            .when(!tags.is_empty(), |d| d.child(note(tags, &c)))
            .children(vix)
            .child(self.price_el(
                &p.bars,
                vec![],
                "",
                p.history_from.as_ref().map(|h| format!("History from {h}")),
                cx,
            ))
            .child(card_group([
                section("Key numbers", None, &c),
                kv("Last", value(last), at.map(when), None, &c),
                kv("Day", pct(ch.day), None, ch.day, &c),
                kv("1M", pct(ch.m1), None, ch.m1, &c),
                kv("YTD", pct(ch.ytd), None, ch.ytd, &c),
                kv("1Y", pct(ch.y1), None, ch.y1, &c),
                kv("5Y", pct(ch.y5), None, ch.y5, &c),
                kv("10Y", pct(ch.y10), None, ch.y10, &c),
                kv(
                    "52-week range",
                    format!("{} - {}", value(lo), value(hi)),
                    None,
                    None,
                    &c,
                ),
            ]))
    }

    pub(super) fn detail_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let key = self.detail.clone().unwrap_or_default();
        let err = if self.is_watched(&key) {
            if let Some(s) = self.stock.data.clone() {
                return self.stock_el(&s, cx);
            }
            self.stock.error.clone()
        } else {
            match self.instrument.data.clone() {
                Some(p) => match &p.stock {
                    Some(s) => return self.stock_el(s, cx),
                    None => return self.instrument_el(&p, cx),
                },
                None => self.instrument.error.clone(),
            }
        };
        let top = self.top_el(&key, None, None, cx);
        div().flex().flex_col().gap(px(28.)).child(top).child(match err {
            Some(e) => self.failed(format!("Could not load {key}: {e}"), cx),
            None => note(format!("Loading {key}…"), &c),
        })
    }
}
