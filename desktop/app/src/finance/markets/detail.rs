// A stock (its price with your trades on the line, your position, key numbers, earnings, options) or another instrument
// (its price and key numbers from its world row), over the view it was opened from. A number that is not known is left
// out with its label.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::world::no_data_text;
use crate::finance::Finance;
use crate::finance::data::{Bar, Earnings, InstrumentPage, OptionSnap, StockPage};
use crate::finance::market::{
    AskInput, STOCK_PERIODS, STRESS_NOTE, Trade, TradeMarker, against, average_cost, chart_closes, cut, distance,
    key_numbers, period_from, quote_session, range_part, stock_ask, trade_markers, trades_on, vix_term,
};
use crate::finance::portfolio::{PAGES, compare_chart, percent_lines};
use crate::finance::rules::{VIEWS, add_days, holding_rows, trade_gap};
use crate::finance::table::{self, Column, Sort, number, table};
use crate::finance::view::{
    Group, Row, card_group, chart_color, head_row, nb, nok, pct1, period_words, price, qty, section, share, signed_nok,
    today, tone, value_row, when,
};
use crate::hub::wiki::AskChat;
use crate::theme::Colors;
use crate::theme::chart::{self, Series};
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, kit, tokens};
use crate::time::{day, day_text, local, now_ms};

// The funds Compare offers and the indexes they follow, which have no Compare themselves.
const NOT_COMPARED: [&str; 4] = ["SPY", "QQQ", "SPX", "NDX"];

const OPTIONS: [Column; 3] = [
    Column::first("", ""),
    Column::new("Call", "", px(96.)),
    Column::new("Put", "", px(96.)),
];

// What the price line and the numbers above it are drawn from.
struct Price<'a> {
    symbol: &'a str,
    currency: &'a str,
    bars: &'a [Bar],
    trades: &'a [TradeMarker],
    last: Option<f64>,
    // When `last` is from, and whether that was after the close.
    at: Option<i64>,
    late: bool,
    day_abs: Option<f64>,
    day_pct: Option<f64>,
    // " USD" after a price; a rate has a percent sign instead.
    unit: String,
    rate: bool,
}

impl Price<'_> {
    fn text(&self, n: f64) -> String {
        if self.rate {
            format!("{}%", nb(n, 2, 2))
        } else {
            format!("{}{}", price(Some(n)), self.unit)
        }
    }

    // "+1,2%  +3,40", with as many decimals as the price has.
    fn change(&self, pct: Option<f64>, abs: Option<f64>) -> Option<String> {
        let small = !self.rate && self.last.is_some_and(|l| l.abs() < 10.0);
        let places = if small { 4 } else { 2 };
        let abs = abs.map(|n| format!("{}{}", if n > 0.0 { "+" } else { "" }, nb(n, places, places)));
        let parts: Vec<String> = [pct.map(pct1), abs].into_iter().flatten().collect();
        (!parts.is_empty()).then(|| parts.join("  "))
    }
}

fn trade_text(t: &Trade) -> String {
    let did = if t.buy { "Bought" } else { "Sold" };
    format!("{did} {} at {}", qty(t.quantity), price(Some(t.price)))
}

// The day's change, named by its day when the price is not from today.
fn day_el(p: &Price, today: &str, c: &Colors) -> Option<Stateful<Div>> {
    let from =
        p.at.map(|at| format!("Price from {}{}", when(at), if p.late { ", after hours" } else { "" }));
    let el = div().id("fn-day").flex().gap(tokens::SPACE_8).whitespace_nowrap();
    let Some(change) = p.change(p.day_pct, p.day_abs) else {
        return Some(el.text_color(c.fg_muted).child(from?));
    };
    let label = match p.at {
        Some(at) if local(at).date().to_string() == today => "Today".to_string(),
        Some(at) => day(at, now_ms()),
        None => "Day".to_string(),
    };
    let el = el
        .child(div().text_color(c.fg_muted).child(label))
        .child(div().text_color(tone(p.day_pct.or(p.day_abs), c)).child(change));
    Some(match from {
        Some(from) => el.tip(from),
        None => el,
    })
}

struct Fact {
    label: &'static str,
    value: String,
    tone: Option<f64>,
}

fn fact(label: &'static str, value: Option<String>) -> Option<Fact> {
    let value = value?;
    Some(Fact {
        label,
        value,
        tone: None,
    })
}

fn change_fact(label: &'static str, pct: Option<f64>) -> Option<Fact> {
    Some(Fact {
        tone: pct,
        ..fact(label, pct.map(pct1))?
    })
}

// The known ones of `facts` in two columns, each with its label at the left and its value at the right. One alone has
// the whole row.
fn facts(facts: impl IntoIterator<Item = Option<Fact>>, c: &Colors) -> Vec<Div> {
    let known: Vec<Fact> = facts.into_iter().flatten().collect();
    let half = |f: Option<&Fact>| {
        let half = div()
            .flex()
            .flex_1()
            .min_w_0()
            .items_center()
            .justify_between()
            .gap(tokens::SPACE_8);
        let Some(f) = f else { return half };
        let color = if f.tone.is_some() { tone(f.tone, c) } else { c.fg_strong };
        half.child(div().text_color(c.fg_muted).child(f.label)).child(
            div()
                .flex_none()
                .whitespace_nowrap()
                .text_color(color)
                .child(f.value.clone()),
        )
    };
    known
        .chunks(2)
        .map(|two| {
            div()
                .flex()
                .gap(tokens::SPACE_40)
                .min_h(tokens::ROW_H)
                .px(kit::ROW_PAD)
                .child(half(two.first()))
                .when(known.len() > 1, |d| d.child(half(two.get(1))))
        })
        .collect()
}

// The low and the high of a year as a bar, with a marker where the price is now.
fn year_el(p: &Price, low: Option<f64>, high: Option<f64>, c: &Colors) -> Option<Stateful<Div>> {
    let (low, high) = (low?, high?);
    let marker = p.last.and_then(|last| range_part(low, high, last)).map(|part| {
        div()
            .absolute()
            .left(relative(part))
            .ml(-tokens::SPACE_4)
            .top(-tokens::SPACE_2)
            .size(tokens::SPACE_8)
            .rounded_full()
            .bg(c.fg)
    });
    let from = |end: f64, name: &str| distance(p.last, Some(end)).map(|n| format!("{} from the {name}", pct1(n)));
    let tip: Vec<String> = [from(high, "high"), from(low, "low")].into_iter().flatten().collect();
    let end = |n: f64| {
        div()
            .flex_none()
            .whitespace_nowrap()
            .text_color(c.fg_strong)
            .child(p.text(n))
    };
    let el = div()
        .id("fn-year")
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .min_h(tokens::ROW_H)
        .px(kit::ROW_PAD)
        .child(div().flex_none().text_color(c.fg_muted).child("52-week range"))
        .child(end(low))
        .child(
            div()
                .relative()
                .flex_1()
                .min_w_0()
                .h(px(4.))
                .rounded_full()
                .bg(c.chart_grid)
                .children(marker),
        )
        .child(end(high));
    Some(if tip.is_empty() { el } else { el.tip(tip.join(", ")) })
}

fn key_group(year: Option<Stateful<Div>>, rows: Vec<Div>, c: &Colors) -> Option<Group> {
    let any = year.is_some() || !rows.is_empty();
    any.then(|| {
        card_group([section("Key numbers", None, c)])
            .children(year)
            .children(rows)
    })
}

fn earnings_el(e: &Earnings, today: &str, c: &Colors) -> Option<Group> {
    let next = e.next_date.as_deref().filter(|d| *d >= today);
    let next = facts([fact("Next report", next.map(|d| day_text(d, now_ms())))], c);
    let summary = (!e.summary.is_empty()).then(|| {
        let kind = match e.kind.as_deref() {
            Some("recap") => "Recap",
            Some("preview") => "Preview",
            _ => "Insight",
        };
        let of = e.at.as_ref().map(|d| day_text(d, now_ms()));
        let head: Vec<String> = [Some(kind.to_string()), of].into_iter().flatten().collect();
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .px(kit::ROW_PAD)
            .py(tokens::SPACE_12)
            .child(
                div()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(head.join(" · ")),
            )
            .child(e.summary.clone())
    });
    let any = !next.is_empty() || summary.is_some();
    any.then(|| {
        card_group([section("Earnings", None, c)])
            .children(next)
            .children(summary)
    })
}

// A call and a put side by side, a row for each number at least one of them has.
fn options_table(o: &OptionSnap) -> table::Table {
    let two = |n: f64| nb(n, 2, 2);
    let three = |n: f64| nb(n, 2, 3);
    let percent = |n: f64| format!("{}%", nb(n, 2, 2));
    let row = |label: &'static str, call: Option<f64>, put: Option<f64>, text: &dyn Fn(f64) -> String| {
        let known = call.is_some() || put.is_some();
        known.then(|| (label, [call, put].map(|n| n.map(text).unwrap_or_default())))
    };
    let (call, put) = (&o.call, &o.put);
    let rows: Vec<(&'static str, [String; 2])> = [
        row("Bid", call.bid, put.bid, &two),
        row("Ask", call.ask, put.ask, &two),
        row("Break-even", call.break_even, put.break_even, &two),
        row("Implied volatility", call.iv, put.iv, &percent),
        row("Delta", call.delta, put.delta, &three),
        row("Theta", call.theta, put.theta, &three),
    ]
    .into_iter()
    .flatten()
    .collect();
    table(
        "fn-options",
        &OPTIONS,
        Sort::down(""),
        |_, _, _| {},
        rows.len(),
        move |i, _, cx| {
            let c = Theme::of(cx).c;
            let (label, sides) = &rows[i];
            let label = div().text_color(c.fg_muted).child(*label).into_any_element();
            let sides = sides.iter().map(|text| number(text.clone(), c.fg_strong, None, &c));
            table::Row {
                frame: div().id(("fn-option", i)).into(),
                cells: std::iter::once(label).chain(sides).collect(),
            }
        },
    )
}

impl Finance {
    fn top_el(&self, title: &str, sub: Option<String>, ask: Option<String>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let sub = sub.filter(|s| s != title);
        // Back goes to the page or tab the stock was opened from.
        let from = match self.page {
            Some(page) => PAGES.iter().find(|(id, _)| *id == page),
            None => VIEWS.iter().find(|(id, _)| *id == self.view),
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(
                div().flex().child(
                    kit::action("fn-back", from.map_or("Finance", |(_, name)| *name), "arrow-left", &c)
                        .ml(-tokens::SPACE_8)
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

    fn price_el(&self, p: &Price, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let today = today();
        let mut points = cut(p.bars, period_from(self.stock_range, &today).as_deref());
        let compares = self.mine() && !p.rate && !NOT_COMPARED.contains(&p.symbol);
        let index = self.stock_compare.filter(|_| compares);
        let against = index.and_then(|i| against(&points, i, self.closes(i), &today));
        if let Some(lines) = &against {
            // The change above counts from the day both lines start.
            points = cut(&points, lines[0].points.first().map(|b| b.day.as_str()));
        }
        let both = against
            .as_ref()
            .map(|lines| percent_lines(p.symbol.to_string(), lines, &c));
        let trades = trades_on(&points, p.trades);
        let many = points.len() > 1;
        let change = many.then(|| points[points.len() - 1].close - points[0].close);
        let line = Series::new(
            "",
            chart_color(change, &c),
            points.iter().map(|b| (b.day.clone(), b.close)),
        );
        let read = line.read(self.chart.read(cx).day());
        let pointed = read.and_then(|r| r.day);
        let value = match pointed {
            Some(_) => read.map(|r| r.value),
            None => p.last.or(read.map(|r| r.value)),
        };
        let words = match pointed {
            Some(day) => {
                let on = add_days("1970-01-01", day);
                let done = trades.iter().filter(|t| t.day == on).map(trade_text);
                std::iter::once(chart::day_text(day))
                    .chain(done)
                    .collect::<Vec<_>>()
                    .join(" · ")
            }
            None if many => period_words(self.stock_range, points.first().map(|b| b.day.as_str())),
            None => String::new(),
        };
        let head = value.map(|v| {
            let change = read.filter(|_| many).and_then(|r| {
                // As the line has it, which is rounded.
                let drawn = both.as_ref().and_then(|b| b[0].read(pointed));
                let pct = drawn.map_or(r.pct, |d| Some(d.value));
                Some((p.change(pct, Some(r.change))?, tone(Some(r.change), &c)))
            });
            chart::head(p.text(v), change, words, &c)
        });
        // Beside a day of the past it would read as that day's.
        let now = if pointed.is_none() { day_el(p, &today, &c) } else { None };
        let long = matches!(self.stock_range, "5Y" | "10Y") && !p.rate;
        let on_log = self.on_log(p.symbol);
        let plot = match both {
            Some(both) => compare_chart("fn-price", &self.chart, both),
            None => chart::chart("fn-price", &self.chart, vec![line], |n| {
                nb(n, 0, if n.abs() < 10.0 { 4 } else { 2 })
            })
            .log(long && on_log),
        }
        .marks(trades.iter().map(|t| (t.day.clone(), t.buy)));
        let periods: Vec<(&'static str, &'static str)> = STOCK_PERIODS.iter().map(|p| (*p, *p)).collect();
        let picker = self.seg(
            "fn-srange",
            &periods,
            self.stock_range,
            |f, v, cx| {
                f.stock_range = v;
                cx.notify();
            },
            cx,
        );
        let log = (long && against.is_none()).then(|| {
            let symbol = p.symbol.to_string();
            kit::chip("fn-log", "Log", on_log, &c)
                .tip("Equal heights are equal percentages")
                .on_click(cx.listener(move |f, _, _, cx| f.toggle_log(&symbol, cx)))
        });
        let compare = if many && compares {
            let other = !matches!(p.currency, "" | "USD");
            let other = other.then(|| format!("{} in {}", p.symbol, p.currency));
            self.compare_el(against.as_deref(), other, cx)
        } else {
            None
        };
        let right = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .children(log)
            .children(compare);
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
            .child(ends().children(head).children(now))
            .children(many.then_some(plot))
            .children((!many).then(|| kit::hint_line("No price history for this period", &c).p_0()))
            .child(ends().items_center().child(picker).child(right))
    }

    // Asks IB for the options of a watched stock, which can take 2 minutes; the page may be left.
    fn refresh_options(&mut self, symbol: String, cx: &mut Context<Self>) {
        if self.reading.contains(&symbol) {
            return;
        }
        self.reading.push(symbol.clone());
        cx.notify();
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let of = symbol.clone();
            let got = cx
                .background_spawn(async move { api.finance_options::<OptionSnap>(&of) })
                .await;
            let _ = this.update(cx, |f, cx| {
                f.reading.retain(|s| *s != symbol);
                match got {
                    Ok(Some(o)) => {
                        let other = f.instrument.data.as_mut().and_then(|i| i.stock.as_mut());
                        let pages = [f.stock.data.as_mut(), other];
                        for s in pages.into_iter().flatten().filter(|s| s.entry.symbol == symbol) {
                            s.options = Some(o.clone());
                        }
                    }
                    Ok(None) => f.say(format!("IB has no options for {symbol}"), cx),
                    Err(e) => f.say(format!("Could not read the options of {symbol}: {e}"), cx),
                }
                cx.notify();
            });
        })
        .detach();
    }

    // The last options read from IB, and Refresh options; none for a stock that is not watched and has none.
    fn options_el(&self, s: &StockPage, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let symbol = s.entry.symbol.clone();
        let watched = self.is_watched(&symbol);
        let o = s.options.as_ref();
        if o.is_none() && !watched {
            return None;
        }
        let open = self.fold("options");
        let of = o.map(|o| {
            let of = format!("{}, strike {}", day_text(&o.expiry, now_ms()), price(Some(o.strike)));
            div().child(of).into_any_element()
        });
        let head = head_row("fn-options-head", "Options", of, Some(open), &c)
            .on_click(cx.listener(|f, _, _, cx| f.toggle("options", cx)));
        let body = open.then(|| {
            let at = o.map_or("No options read yet".into(), |o| format!("As of {}", when(o.at)));
            let refresh = watched.then(|| {
                if self.reading.contains(&symbol) {
                    return kit::hint_line("Reading from IB, this can take 2 minutes", &c);
                }
                let button = kit::action("fn-options-refresh", "Refresh options", "refresh", &c)
                    .on_click(cx.listener(move |f, _, _, cx| f.refresh_options(symbol.clone(), cx)));
                div().child(button)
            });
            let foot = div()
                .flex()
                .items_center()
                .justify_between()
                .child(kit::hint_line(at, &c))
                .children(refresh);
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .children(o.map(options_table))
                .child(foot)
        });
        Some(div().flex().flex_col().gap(tokens::SPACE_4).child(head).children(body))
    }

    fn stock_el(&self, s: &StockPage, cx: &mut Context<Self>) -> (Div, Div) {
        let c = Theme::of(cx).c;
        let today = today();
        let mine = self.mine();
        let data = self.data.data.as_ref().map(|d| self.named(d)).unwrap_or_default();
        let symbol = s.entry.symbol.as_str();
        let held = if mine { holding_rows(&data, "value") } else { vec![] };
        let k = key_numbers(symbol, s.quote.as_ref(), &held, s.options.as_ref());
        let txns = if mine { data.txns.as_slice() } else { &[] };
        let ask = stock_ask(
            &AskInput {
                symbol,
                name: &s.entry.name,
                currency: &s.entry.currency,
                hidden: !mine,
            },
            &k,
            txns,
            s.earnings.as_ref(),
            s.options.as_ref(),
        );
        let unit = |currency: &str| {
            if currency.is_empty() {
                String::new()
            } else {
                format!(" {currency}")
            }
        };
        let at = k.at.filter(|a| *a > 0);
        let p = Price {
            symbol,
            currency: &s.entry.currency,
            bars: &chart_closes(&s.bars, s.quote.as_ref(), &s.entry.currency),
            trades: &trade_markers(txns, symbol, "10Y", &today),
            last: k.last,
            at,
            late: at.is_some_and(|at| quote_session(at, &s.entry.currency) == "after hours"),
            day_abs: k.day_abs,
            day_pct: k.day_pct,
            unit: unit(&s.entry.currency),
            rate: false,
        };
        let position = k.position.as_ref().filter(|p| p.quantity != 0.0).map(|own| {
            let rows = || held.iter().filter(move |h| h.symbol == symbol);
            let part: f64 = rows().filter_map(|h| h.weight).sum();
            let paid_in = rows().next().map_or(String::new(), |h| unit(&h.currency));
            let gain = own.gain_nok.map(|g| {
                let parts = [own.gain_pct.map(pct1), Some(signed_nok(Some(g)))];
                parts.into_iter().flatten().collect::<Vec<_>>().join("  ")
            });
            let gain = fact("Gain", gain).map(|f| Fact {
                tone: own.gain_nok,
                ..f
            });
            let cost = average_cost(&data, symbol).map(|a| format!("{}{paid_in}", price(Some(a))));
            card_group([section("My position", None, &c)]).children(facts(
                [
                    fact("Value", own.value_nok.map(|v| nok(Some(v)))),
                    gain,
                    fact("Quantity", Some(qty(own.quantity))),
                    fact("Average cost", cost),
                    fact("Share of portfolio", (part > 0.0).then(|| share(Some(part)))),
                ],
                &c,
            ))
        });
        let gap = if mine { trade_gap(&data, symbol) } else { None };
        let gap = gap.map(|d| {
            let text = format!(
                "Trades before {} are not in the IB sync; an IB activity statement adds them",
                day_text(&d, now_ms())
            );
            let add = kit::button("fn-gap-add", "Add IB statement", &c)
                .on_click(cx.listener(|f, _, _, cx| f.add_statement(cx)));
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .child(kit::hint_line(text, &c).flex_1().min_w_0())
                .child(add)
        });
        let percent = |n: Option<f64>| n.map(|n| format!("{}%", nb(n, 2, 2)));
        let implied = if k.iv_from_options {
            "Volatility from options"
        } else {
            "Implied volatility"
        };
        let numbers = facts(
            [
                fact("Dividend yield", percent(k.div_yield)),
                fact("Volatility, 30 days", percent(k.hv)),
                fact(implied, percent(k.iv)),
            ],
            &c,
        );
        let name = if s.entry.name.is_empty() { symbol } else { &s.entry.name };
        let top = self.top_el(name, Some(symbol.to_string()), Some(ask), cx);
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(self.price_el(&p, cx))
            .children(position)
            .children(gap)
            .children(key_group(year_el(&p, k.low52, k.high52, &c), numbers, &c))
            .children(s.earnings.as_ref().and_then(|e| earnings_el(e, &today, &c)))
            .children(self.options_el(s, cx));
        (top, body)
    }

    fn instrument_el(&self, p: &InstrumentPage, cx: &mut Context<Self>) -> (Div, Div) {
        let c = Theme::of(cx).c;
        let r = p.row.as_ref();
        let opened = p.opened.as_ref().and_then(|o| o["name"].as_str().map(str::to_string));
        let name = r
            .map(|r| r.name.clone())
            .or(opened)
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| p.key.clone());
        let symbol = r.map_or(p.key.clone(), |r| r.symbol.clone());
        let (via, label) = r.map_or((None, None), |r| (r.via.clone(), r.label.clone()));
        let sub: Vec<String> = [Some(symbol).filter(|s| *s != name), via, label]
            .into_iter()
            .flatten()
            .collect();
        let top = self.top_el(&name, Some(sub.join(" · ")), None, cx);
        if p.status != "ok" {
            let body = if p.status == "unavailable" {
                kit::hint_line(no_data_text(&p.status, p.reason.as_deref()), &c)
            } else if p.loading {
                kit::loading("fn-history-loading", 6)
            } else {
                kit::hint_line("Not synced yet", &c)
            };
            return (top, body);
        }
        let today = today();
        let last = r.and_then(|r| r.last).or_else(|| p.quote.as_ref().and_then(|q| q.last));
        let year = || {
            let from = add_days(&today, -365);
            let closes = p.bars.iter().filter(move |b| b.day > from).map(|b| b.close);
            closes.chain(last)
        };
        let (low, high) = (year().reduce(f64::min), year().reduce(f64::max));
        let ch = r.map(|r| r.changes.clone()).unwrap_or_default();
        let price_of = Price {
            symbol: r.map_or(p.key.as_str(), |r| r.symbol.as_str()),
            currency: r.map_or("", |r| r.currency.as_str()),
            bars: &p.bars,
            trades: &[],
            last,
            at: r
                .and_then(|r| r.at)
                .or_else(|| p.quote.as_ref().map(|q| q.at))
                .filter(|a| *a > 0),
            late: false,
            day_abs: r.and_then(|r| r.day_abs),
            day_pct: ch.day,
            unit: String::new(),
            rate: r.is_some_and(|r| r.kind == "rate"),
        };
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
                    .when(t.stress, |d| d.child(kit::error_line(STRESS_NOTE, &c)))
                    .children(rows)
            });
        let changes = facts(
            [
                change_fact("1M", ch.m1),
                change_fact("YTD", ch.ytd),
                change_fact("1Y", ch.y1),
                change_fact("5Y", ch.y5),
                change_fact("10Y", ch.y10),
            ],
            &c,
        );
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(self.price_el(&price_of, cx))
            .children(vix)
            .children(key_group(year_el(&price_of, low, high, &c), changes, &c));
        (top, body)
    }

    // The name and the symbol of what is still loading, from the list it was opened from.
    fn known(&self, key: &str) -> Option<(String, String)> {
        let watched = self.market.data.as_ref().and_then(|m| {
            let w = m.watchlist.iter().find(|w| w.symbol == key)?;
            Some((w.name.clone(), w.symbol.clone()))
        });
        let world = || {
            let w = self.world.data.as_ref()?;
            let sections = w.regions.iter().chain([&w.macro_, &w.companies, &w.sectors]);
            let r = sections.flat_map(|s| &s.rows).find(|r| r.key == key)?;
            Some((r.name.clone(), r.symbol.clone()))
        };
        watched.or_else(world).filter(|(name, _)| !name.is_empty())
    }

    // The held header with Back and the name, and what scrolls under it.
    pub(crate) fn detail_el(&self, cx: &mut Context<Self>) -> (Div, Div) {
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
        let (name, symbol) = self.known(&key).unwrap_or_else(|| (key.clone(), key.clone()));
        let top = self.top_el(&name, Some(symbol), None, cx);
        let body = match err {
            Some(e) => self.failed(format!("Could not load {key}: {e}"), cx),
            None => kit::loading("fn-detail-loading", 6),
        };
        (top, body)
    }
}
