// Transactions, behind Portfolio, with their search and filters.
use gpui_kit::component::Selectable;
use gpui_kit::component::input::Input;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{FinanceData, Txn};
use super::rules::{TXN_TYPES, filter_txns};
use super::view::{Row, card_group, nb, nok, note, qty, value_row};
use crate::hub::now_ms;
use crate::hub::time::day_text;
use crate::hub::wiki::index::small;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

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
    pub(super) fn transactions_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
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
}
