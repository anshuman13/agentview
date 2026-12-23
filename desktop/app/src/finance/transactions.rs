// Transactions, behind Portfolio: the search with its filter button, then a card of rows for every day.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{FinanceData, Txn};
use super::edit::empty_with;
use super::rules::{EXCHANGE, TXN_TYPES, is_exchange, no_trades, shown_txns};
use super::table::{ROW_H, number};
use super::view::{nb, qty, section, signed_nok};
use crate::hub::menu::{self, Entry};
use crate::hub::now_ms;
use crate::hub::time;
use crate::theme::in_view::{blocks_in_view, list_height, list_in_view};
use crate::theme::{Theme, kit, tokens};

const KIND_W: Pixels = px(76.);
// The height of a day's heading, which `kit::section` has.
const HEAD_H: Pixels = px(24.);
// The page is this one list, so it shows more of it than a group does.
const FIRST: usize = 25;

// "Buy" for "buy".
fn word(kind: &str) -> String {
    let mut c = kind.chars();
    c.next()
        .map_or_else(String::new, |f| f.to_uppercase().chain(c).collect())
}

// "Fri 20 Nov" for 2026-11-20.
fn heading(day: &str) -> String {
    time::parse(&format!("{day}T00:00:00")).map_or_else(|| day.to_string(), |t| time::week_day(t, now_ms()))
}

// Rows in the order of their days as one list per day, up to the day that reaches `least` rows. No day is cut.
fn by_day(rows: &[&Txn], least: usize) -> Vec<Vec<Txn>> {
    let mut n = 0;
    rows.chunk_by(|a, b| a.date == b.date)
        .take_while(|day| {
            let more = n < least;
            n += day.len();
            more
        })
        .map(|day| day.iter().map(|t| (*t).clone()).collect())
        .collect()
}

// What stands under the name: the symbol, what was traded at which price, the fee and the account.
fn details(t: &Txn, account: Option<String>) -> String {
    let money = |n: f64| format!("{} {}", nb(n, 0, 2), t.currency);
    let traded = (t.quantity != 0.0).then(|| {
        let n = qty(t.quantity.abs());
        if t.price > 0.0 {
            format!("{n} at {}", money(t.price))
        } else {
            format!("{n} units")
        }
    });
    [
        (!t.name.is_empty() && !t.symbol.is_empty()).then(|| t.symbol.clone()),
        traded,
        (t.fee > 0.0).then(|| format!("fee {}", money(t.fee))),
        account,
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join(" · ")
}

impl Finance {
    pub(super) fn transactions_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let older = no_trades(&d.txns, now_ms()).map(|text| {
            let add = kit::primary("fn-statement-add", "Add statement", "add", &c)
                .on_click(cx.listener(|f, _, _, cx| f.add_statement(cx)));
            empty_with(text, add, &c)
        });
        if d.txns.is_empty() {
            return div().children(older).into_any_element();
        }
        let rows = shown_txns(&d.txns, &self.txn);
        // What was searched for is shown in full.
        let least = if self.all_rows || self.txn.is_set() {
            rows.len()
        } else {
            FIRST
        };
        let days = by_day(&rows, least);
        let shown: usize = days.iter().map(Vec::len).sum();
        let more = (shown < rows.len()).then(|| self.all_row(rows.len(), cx).rounded(tokens::R_CONTROL));
        let none = (rows.is_empty() && self.txn.is_set()).then(|| kit::empty("No transactions match", &c));
        let days: Vec<Rc<Vec<Txn>>> = days.into_iter().map(Rc::new).collect();
        let heights = days
            .iter()
            .map(|day| HEAD_H + tokens::SPACE_8 + list_height(day.len(), ROW_H));
        let list = blocks_in_view(
            heights.collect::<Vec<_>>(),
            tokens::SPACE_16,
            cx.processor(move |_, i: usize, _, cx| {
                let day = days[i].clone();
                let head = section(heading(&day[0].date), None, &c).h(HEAD_H);
                let n = day.len();
                let draw = cx.processor(move |f: &mut Self, i: usize, _, cx| f.txn_row(&day[i], cx));
                kit::group(head, list_in_view(n, ROW_H, kit::ROW_PAD, None, &c, draw)).into_any_element()
            }),
        );
        let find = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(kit::search(&self.txn_text, &c))
            .child(self.txn_filter(d, cx));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .children(older)
            .children((!rows.is_empty() || self.txn.is_set()).then_some(find))
            .children(none)
            .child(list)
            .children(more)
            .into_any_element()
    }

    // One type and one account at a time; the one that is on turns off again.
    fn txn_filter(&self, d: &FinanceData, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let me = cx.entity();
        let mut entries: Vec<Entry> = vec![];
        for kind in TXN_TYPES.into_iter().chain([EXCHANGE]) {
            let on = self.txn.kind == kind;
            let has = |t: &Txn| {
                if is_exchange(t) {
                    kind == EXCHANGE
                } else {
                    t.kind == kind
                }
            };
            if !on && !d.txns.iter().any(has) {
                continue;
            }
            let me = me.clone();
            entries.push(Entry::toggle(word(kind), on, move |_, cx| {
                let next = if on { "" } else { kind };
                me.update(cx, |f, cx| f.set_txn(|t| t.kind = next.into(), cx));
            }));
        }
        for a in d.accounts.iter().filter(|_| d.accounts.len() > 1) {
            let on = self.txn.account == a.id;
            let (me, next) = (me.clone(), if on { String::new() } else { a.id.clone() });
            entries.push(Entry::toggle(a.name.clone(), on, move |_, cx| {
                me.update(cx, |f, cx| f.set_txn(|t| t.account = next.clone(), cx));
            }));
        }
        menu::filter("fn-txn-filter", entries)
    }

    fn txn_row(&self, t: &Txn, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let accounts = self.data.data.as_ref().map_or(&[][..], |d| d.accounts.as_slice());
        let account = accounts.iter().find(|a| accounts.len() > 1 && a.id == t.account_id);
        let name = [&t.name, &t.symbol].into_iter().find(|s| !s.is_empty());
        let local = format!(
            "{}{} {}",
            if t.amount > 0.0 { "+" } else { "" },
            nb(t.amount, 0, 2),
            t.currency
        );
        let amount = match t.amount_nok {
            Some(_) if t.currency != "NOK" => number(signed_nok(t.amount_nok), c.fg_strong, Some(local), &c),
            Some(_) => number(signed_nok(t.amount_nok), c.fg_strong, None, &c),
            None => number(local, c.fg_strong, None, &c),
        };
        let kind = if is_exchange(t) { EXCHANGE } else { t.kind.as_str() };
        let row = div()
            .id(SharedString::from(format!("fn-txn-{}", t.key)))
            .flex()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(ROW_H)
            .px(kit::ROW_PAD)
            .child(div().flex_none().w(KIND_W).text_color(c.fg_muted).child(word(kind)))
            .child(kit::lines(
                name.cloned().unwrap_or_else(|| "-".into()),
                Some(details(t, account.map(|a| a.name.clone()))),
                &c,
            ))
            .child(div().flex_none().child(amount));
        self.to_stock(row, &t.symbol, cx).into_any_element()
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::super::rules::{TxnFilter, last_trade, last_txn};
    use super::*;

    fn txn(date: &str, key: &str) -> Txn {
        Txn {
            date: date.into(),
            key: key.into(),
            ..Default::default()
        }
    }

    #[test]
    fn a_day_is_never_cut() {
        let all = [
            txn("2026-12-21", "a"),
            txn("2026-12-21", "b"),
            txn("2026-12-18", "c"),
            txn("2026-12-18", "d"),
            txn("2026-11-02", "e"),
        ];
        let rows: Vec<&Txn> = all.iter().collect();
        let keys = |least| -> Vec<String> {
            let days = by_day(&rows, least);
            days.iter()
                .map(|day| day.iter().map(|t| t.key.as_str()).collect())
                .collect()
        };
        assert_eq!(keys(1), ["ab"]);
        assert_eq!(keys(2), ["ab"]);
        assert_eq!(keys(3), ["ab", "cd"]);
        assert_eq!(keys(5), ["ab", "cd", "e"]);
        assert!(keys(0).is_empty());
    }

    #[test]
    fn an_exchange_is_no_transaction_of_yours() {
        let of = |date: &str, kind: &str, symbol: &str| Txn {
            kind: kind.into(),
            symbol: symbol.into(),
            ..txn(date, date)
        };
        let mut all = vec![
            of("2025-11-28", "other", "USD.NOK"),
            of("2026-11-14", "dividend", "EXC"),
            of("2026-12-15", "other", "EUR.NOK"),
            // A symbol with a dot, and a row of another kind without one.
            of("2026-10-02", "other", "NOVO.B"),
        ];
        let now = time::parse("2026-12-22T12:00:00").unwrap();
        let shown = |kind: &str| -> Vec<String> {
            let f = TxnFilter {
                kind: kind.into(),
                ..Default::default()
            };
            shown_txns(&all, &f).iter().map(|t| t.date.clone()).collect()
        };
        assert_eq!(shown(""), ["2026-11-14", "2026-10-02"]);
        assert_eq!(shown("other"), ["2026-10-02"]);
        assert_eq!(shown(EXCHANGE), ["2026-12-15", "2025-11-28"]);
        assert_eq!(last_txn(&all), Some("2026-11-14"));
        assert_eq!(last_txn(&all[..1]), None);
        assert_eq!(
            no_trades(&all, now).as_deref(),
            Some("No buys or sells since 28 Nov 2025. Older ones come from an IB statement")
        );
        assert_eq!(
            no_trades(&[], now).as_deref(),
            Some("No buys or sells yet. Older ones come from an IB statement")
        );
        all.push(of("2026-12-01", "sell", "EXC"));
        assert_eq!(no_trades(&all, now), None);
        // A dividend after it is no trade, and of one day the first on the page counts.
        all.push(of("2026-12-02", "dividend", "EXC"));
        all.push(Txn {
            key: "0".into(),
            ..of("2026-12-01", "buy", "ABC")
        });
        assert_eq!(last_trade(&all).map(|t| t.symbol.as_str()), Some("ABC"));
        assert_eq!(last_trade(&all[..4]), None);
    }

    #[test]
    fn a_row_says_what_was_traded() {
        let mut t = txn("2026-11-20", "a");
        (t.name, t.symbol, t.currency) = ("Example Corp".into(), "EXC".into(), "USD".into());
        (t.quantity, t.price, t.fee) = (-10.0, 230.5, 1.0);
        assert_eq!(details(&t, None), "EXC · 10 at 230,5 USD · fee 1 USD");
        (t.quantity, t.fee) = (0.0, 0.0);
        assert_eq!(details(&t, Some("Savings".into())), "EXC · Savings");
        assert_eq!(word("dividend"), "Dividend");
        assert_eq!(heading("no day"), "no day");
    }
}
