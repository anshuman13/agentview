// Watchlist: the symbols with price, day change and a 3-month line, sortable, with Remove for symbols not held.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::market::{WATCH_SORTS, quotes_as_of, sparkline, watch_rows};
use super::view::{Row, error_line, group, nb, note, price, section, spark, value_row, when};
use crate::hub::now_ms;
use crate::hub::wiki::index::small;
use crate::theme::Theme;

fn sign(n: f64) -> String {
    format!("{}{}", if n > 0.0 { "+" } else { "" }, nb(n, 2, 2))
}

impl Finance {
    pub(super) fn watchlist_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(m) = self.market.data.clone() else {
            return match &self.market.error {
                Some(e) => error_line(format!("Could not load the watchlist: {e}"), &c),
                None => note("Loading…", &c),
            };
        };
        let rows = watch_rows(&m, self.watch_sort);
        let today = crate::hub::time::local(now_ms()).date().to_string();
        let mine = self.mine();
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
                let remove = (mine || !held).then(|| {
                    let s = r.symbol.clone();
                    small(
                        SharedString::from(format!("fn-unwatch-{}", r.symbol)),
                        if held { "Held" } else { "Remove" },
                    )
                    .on_click(cx.listener(move |f, _, _, cx| {
                        cx.stop_propagation();
                        if !held {
                            f.unwatch(s.clone(), cx);
                        }
                    }))
                });
                value_row(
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
                .children(remove)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .on_click(cx.listener(move |f, _, window, cx| f.open(symbol.clone(), window, cx)))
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
            .px(gpui_kit::px(8.))
        });
        group([section(format!("Watchlist {}", m.watchlist.len()), None, &c)])
            .children(quotes_as_of(&m).map(|q| note(format!("Quotes as of {}, {}", when(q.at), q.session), &c)))
            .children(sorts)
            .when(rows.is_empty(), |d| d.child(note("The watchlist is empty", &c)))
            .children(list)
    }
}
