// The holdings of the Portfolio in one table: today's move, the gain since purchase, the value and its share.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{FinanceData, Quote};
use super::market::sparkline;
use super::rules::{HoldingRow, holding_rows, older_day};
use super::table::{self, Column, Sort, number, table};
use super::view::{link, nb, pct1, price, qty, share, tone};
use crate::format::jround;
use crate::theme::chart::spark;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

const COLUMNS: [Column; 5] = [
    Column::first("Name", "name"),
    Column::new("3 months", "", px(64.)).wide_only(),
    Column::new("Today", "day", px(72.)),
    Column::new("Gain", "gain", px(104.)).wide_only(),
    Column::new("Value", "value", px(112.)),
];

pub(super) fn title(r: &HoldingRow) -> &str {
    if r.name.is_empty() { &r.symbol } else { &r.name }
}

pub(super) fn whole(n: f64) -> String {
    nb(jround(n), 0, 0)
}

pub(super) fn signed(n: f64) -> String {
    format!("{}{}", if jround(n) > 0.0 { "+" } else { "" }, whole(n))
}

impl Finance {
    fn quote(&self, symbol: &str) -> Option<&Quote> {
        self.market.data.as_ref()?.quotes.get(symbol)
    }

    fn day_pct(&self, symbol: &str) -> Option<f64> {
        self.quote(symbol)?.day_pct
    }

    pub(super) fn holdings_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let sort = self.holding_sort;
        let mut rows = holding_rows(d, "value");
        if d.accounts.iter().any(|a| a.id == self.account) {
            rows.retain(|r| r.account_id == self.account);
        }
        let none = rows
            .is_empty()
            .then(|| kit::card(&c).child(kit::note_line("No holdings", &c)));
        rows.sort_by(|a, b| match sort.by {
            "name" => sort.words(title(a), title(b)),
            "day" => sort.numbers(self.day_pct(&a.symbol), self.day_pct(&b.symbol)),
            "gain" => sort.numbers(a.gain_pct, b.gain_pct),
            _ => sort.numbers(a.value_nok, b.value_nok),
        });
        // The same stock in two accounts is two rows, and only those name their account.
        let under: Vec<String> = rows
            .iter()
            .map(|r| {
                let twin = rows.iter().filter(|o| o.symbol == r.symbol).count() > 1;
                let account = d.accounts.iter().find(|a| twin && a.id == r.account_id);
                let symbol = (!r.name.is_empty()).then(|| r.symbol.clone());
                let parts = [symbol, account.map(|a| a.name.clone())];
                parts.into_iter().flatten().collect::<Vec<_>>().join(" · ")
            })
            .collect();
        let n = rows.len();
        let shown = if self.all_holdings { n } else { n.min(kit::FOLD) };
        let more = (shown < n).then(|| {
            kit::show_all("fn-all-holdings", n, &c)
                .pl(kit::ROW_PAD)
                .on_click(cx.listener(|f, _, _, cx| {
                    f.all_holdings = true;
                    cx.notify();
                }))
        });
        let today = super::portfolio::today();
        let now = now_ms();
        let at = rows.iter().filter_map(|r| self.quote(&r.symbol)).map(|q| q.at).max();
        let newest = at.unwrap_or(now);
        let list = (n > 0).then(|| {
            table(
                "fn-holdings",
                &COLUMNS,
                sort,
                cx.processor(|f, sort: Sort, _, cx| {
                    f.holding_sort = sort;
                    cx.notify();
                }),
                shown,
                cx.processor(move |f, i: usize, _, cx| f.holding_row(&rows[i], &under[i], &today, newest, cx)),
            )
            .day(older_day(at, now, now))
            .foot(more)
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .children(self.account_filter(d, cx))
            .children(none)
            .children(list)
    }

    fn account_filter(&self, d: &FinanceData, cx: &mut Context<Self>) -> Option<Div> {
        if d.accounts.len() < 2 {
            return None;
        }
        let c = Theme::of(cx).c;
        let known = d.accounts.iter().any(|a| a.id == self.account);
        let all = (String::new(), "All accounts".to_string());
        let accounts = d.accounts.iter().map(|a| (a.id.clone(), a.name.clone()));
        let items: Vec<Stateful<Div>> = std::iter::once(all)
            .chain(accounts)
            .map(|(id, name)| {
                let on = if known { id == self.account } else { id.is_empty() };
                kit::seg_item(SharedString::from(format!("fn-account-{id}")), name, on, &c).on_click(cx.listener(
                    move |f, _, _, cx| {
                        f.account = id.clone();
                        cx.notify();
                    },
                ))
            })
            .collect();
        Some(div().flex().child(kit::segmented(items, &c).flex_wrap().max_w_full()))
    }

    fn holding_row(&self, r: &HoldingRow, under: &str, today: &str, newest: i64, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let bars = self.market.data.as_ref().and_then(|m| m.closes.get(&r.symbol));
        let line = sparkline(bars.map_or(&[][..], Vec::as_slice), today);
        let line = if line.closes.len() > 1 {
            spark(&line.closes, line.up, &c)
        } else {
            div().into_any_element()
        };
        let day = self.day_pct(&r.symbol);
        let from = self.quote(&r.symbol).filter(|_| day.is_some());
        let from = older_day(from.map(|q| q.at), newest, now_ms());
        let (value, part) = match r.value_nok {
            Some(v) => (whole(v), r.weight.map(|w| share(Some(w)))),
            None => (format!("{} {}", qty(r.value_local), r.currency), None),
        };
        // The value is in NOK, so a share quoted in another currency says its price there.
        let foreign = (r.currency != "NOK" && r.quantity != 0.0)
            .then(|| format!("Price {} {}", price(Some(r.value_local / r.quantity)), r.currency));
        let value = div()
            .id("fn-holding-value")
            .child(number(value, c.fg_strong, part, &c))
            .when_some(foreign, |d, text| d.tip(text));
        let cells = vec![
            kit::lines(title(r).to_string(), Some(under.to_string()), &c).into_any_element(),
            line,
            number(day.map_or("-".into(), pct1), tone(day, &c), from, &c),
            number(
                r.gain_pct.map_or("-".into(), pct1),
                tone(r.gain_pct, &c),
                r.gain_nok.map(signed),
                &c,
            ),
            value.into_any_element(),
        ];
        let frame = div().id(SharedString::from(format!("fn-holding-{}-{}", r.account_id, r.symbol)));
        let symbol = r.symbol.clone();
        let frame = if symbol.is_empty() {
            frame
        } else {
            link(frame, &c, cx).on_click(cx.listener(move |f, _, window, cx| f.open(symbol.clone(), window, cx)))
        };
        table::Row { frame, cells }
    }
}
