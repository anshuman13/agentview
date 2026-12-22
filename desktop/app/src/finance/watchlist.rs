// Watchlist: the symbols with price, day change and a 3-month line, sortable, with Remove for symbols not held.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::market::{WATCH_SORTS, quotes_as_of, sparkline, watch_rows};
use super::view::{Row, card_group, link, nb, note, price, spark, value_row, when};
use crate::hub::now_ms;
use crate::theme::{Theme, kit};

fn sign(n: f64) -> String {
    format!("{}{}", if n > 0.0 { "+" } else { "" }, nb(n, 2, 2))
}

impl Finance {
    pub(super) fn watchlist_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let Some(m) = self.market.data.clone() else {
            return match &self.market.error {
                Some(e) => self
                    .failed(format!("Could not load the watchlist: {e}"), cx)
                    .into_any_element(),
                None => crate::theme::kit::empty("Loading…", &c).into_any_element(),
            };
        };
        let rows = watch_rows(&m, self.watch_sort);
        let today = crate::hub::time::local(now_ms()).date().to_string();
        let list: Vec<Stateful<Div>> = rows
            .iter()
            .map(|r| {
                let sp = sparkline(m.closes.get(&r.symbol).map_or(&[][..], Vec::as_slice), &today);
                let change = match r.day_abs {
                    None => "-".into(),
                    Some(d) => format!(
                        "{}{}",
                        sign(d),
                        r.day_pct.map_or(String::new(), |p| format!(" {}%", sign(p)))
                    ),
                };
                let symbol = r.symbol.clone();
                let held = r.source == "holding";
                let remove = (!held).then(|| {
                    let s = r.symbol.clone();
                    kit::icon_button(SharedString::from(format!("fn-unwatch-{}", r.symbol)), "close", &c)
                        .opacity(0.)
                        .group_hover("fn-watch", |d| d.opacity(1.))
                        .on_click(cx.listener(move |f, _, _, cx| {
                            cx.stop_propagation();
                            f.unwatch(s.clone(), cx);
                        }))
                });
                let el = value_row(
                    SharedString::from(format!("fn-watch-{}", r.symbol)),
                    Row {
                        label: r.symbol.clone(),
                        meta: if r.name != r.symbol {
                            r.name.clone()
                        } else {
                            String::new()
                        },
                        value: price(r.last),
                        change: Some(change),
                        tone: r.day_abs,
                    },
                    Some(spark(&sp.closes, sp.up, &c)),
                    &c,
                )
                .group("fn-watch")
                .child(remove.unwrap_or_else(|| div().id("fn-held").size(px(28.))));
                link(el, &c).on_click(cx.listener(move |f, _, window, cx| f.open(symbol.clone(), window, cx)))
            })
            .collect();
        let sorts = (rows.len() > 1).then(|| {
            self.seg(
                "fn-wsort",
                &WATCH_SORTS,
                self.watch_sort,
                |f, v, cx| {
                    f.watch_sort = v;
                    cx.notify();
                },
                cx,
            )
        });
        let head = super::view::head_row(
            "fn-watch-head",
            "Watchlist",
            Some(m.watchlist.len().to_string()),
            sorts.map(IntoElement::into_any_element),
            None,
            &c,
        );
        card_group([head])
            .children(quotes_as_of(&m).map(|q| note(format!("Quotes as of {}, {}", when(q.at), q.session), &c)))
            .when(rows.is_empty(), |d| d.child(note("The watchlist is empty", &c)))
            .children(list)
            .into_any_element()
    }
}
