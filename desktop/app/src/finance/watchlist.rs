// Watchlist: every symbol in one table with its price, today's move, the year's and how far it is from its high. A
// symbol that is not held can be removed, on hover or from the menu. The field above it finds and adds (`find.rs`).
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::find::has_words;
use super::market::{WatchRow, quotes_as_of, sparkline, watch_rows};
use super::table::{self, Column, Sort, number, table};
use super::view::{link, note, pct1, price, tone, when};
use crate::hub::menu::Entry;
use crate::theme::chart::spark;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, kit, tokens};

const COLUMNS: [Column; 6] = [
    Column::first("Name", "name"),
    Column::new("3 months", "", px(64.)).wide_only(),
    Column::new("Price", "price", px(88.)),
    Column::new("Today", "day", px(72.)),
    Column::new("YTD", "ytd", px(72.)),
    Column::new("From high", "high", px(80.)).wide_only(),
];

fn title(r: &WatchRow) -> &str {
    if r.name.is_empty() { &r.symbol } else { &r.name }
}

impl Finance {
    pub(super) fn watchlist_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let Some(m) = self.market.data.as_ref() else {
            return match &self.market.error {
                Some(e) => self
                    .failed(format!("Could not load the watchlist: {e}"), cx)
                    .into_any_element(),
                None => kit::loading("fn-watch-loading", 8).into_any_element(),
            };
        };
        let sort = self.watch_sort;
        let mut rows = watch_rows(m);
        let words = self.find.words(cx);
        rows.retain(|r| has_words(r, &words));
        let page = div().flex().flex_col().gap(tokens::SPACE_16).child(self.find_el(cx));
        if rows.is_empty() {
            let none = words
                .is_empty()
                .then(|| kit::empty("The watchlist is empty. Search for a stock to add it", &c));
            return page.children(none).into_any_element();
        }
        rows.sort_by(|a, b| match sort.by {
            "price" => sort.numbers(a.last, b.last),
            "day" => sort.numbers(a.day_pct, b.day_pct),
            "ytd" => sort.numbers(a.ytd_pct, b.ytd_pct),
            "high" => sort.numbers(a.from_high_pct, b.from_high_pct),
            _ => sort.words(title(a), title(b)),
        });
        let as_of = quotes_as_of(m).map(|q| note(format!("Quotes as of {}, {}", when(q.at), q.session), &c));
        let rows: Rc<[WatchRow]> = rows.into();
        let (n, of_menu, me) = (rows.len(), rows.clone(), cx.entity());
        let today = super::portfolio::today();
        let list = table(
            "fn-watchlist",
            &COLUMNS,
            sort,
            cx.processor(|f, sort: Sort, _, cx| {
                f.watch_sort = sort;
                cx.notify();
            }),
            n,
            cx.processor(move |f, i: usize, _, cx| f.watch_row(&rows[i], &today, cx)),
        )
        .menu(move |i| {
            let r = of_menu.get(i).filter(|r| r.source != "holding")?;
            let (me, symbol) = (me.clone(), r.symbol.clone());
            let remove = Entry::new("Remove from Watchlist", "close", move |_, cx| {
                me.update(cx, |f, cx| f.unwatch(symbol.clone(), cx));
            });
            Some((format!("fn-watch-{}", r.symbol), vec![remove]))
        });
        let list = div().flex().flex_col().gap(tokens::SPACE_4).child(list).children(as_of);
        page.child(list).into_any_element()
    }

    fn watch_row(&self, r: &WatchRow, today: &str, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let closes = self.market.data.as_ref().and_then(|m| m.closes.get(&r.symbol));
        let line = sparkline(closes.map_or(&[][..], Vec::as_slice), today);
        let line = if line.closes.len() > 1 {
            spark(&line.closes, line.up, &c)
        } else {
            div().into_any_element()
        };
        let remove = (r.source != "holding").then(|| {
            let symbol = r.symbol.clone();
            // Over the end of the name, so nothing moves and no column stays empty.
            div()
                .absolute()
                .top_0()
                .bottom_0()
                .right_0()
                .flex()
                .items_center()
                .opacity(0.)
                .group_hover(kit::ROW_GROUP, |d| d.opacity(1.))
                .bg(c.card_hover)
                .child(
                    kit::icon_button(SharedString::from(format!("fn-unwatch-{}", r.symbol)), "close", &c)
                        .tip("Remove")
                        .on_click(cx.listener(move |f, _, _, cx| {
                            cx.stop_propagation();
                            f.unwatch(symbol.clone(), cx);
                        })),
                )
        });
        let under = (title(r) != r.symbol).then(|| r.symbol.clone());
        let name = div()
            .relative()
            .flex()
            .flex_1()
            .min_w_0()
            .child(kit::lines(title(r).to_string(), under, &c))
            .children(remove);
        let change = |n: Option<f64>, color: Hsla| number(n.map_or("-".into(), pct1), color, None, &c);
        let from_high = if r.from_high_pct.is_some() { c.fg } else { c.fg_muted };
        let cells = vec![
            name.into_any_element(),
            line,
            number(price(r.last), c.fg_strong, None, &c),
            change(r.day_pct, tone(r.day_pct, &c)),
            change(r.ytd_pct, tone(r.ytd_pct, &c)),
            change(r.from_high_pct, from_high),
        ];
        let symbol = r.symbol.clone();
        let frame = div()
            .id(SharedString::from(format!("fn-watch-{}", r.symbol)))
            .group(kit::ROW_GROUP);
        let frame =
            link(frame, &c, cx).on_click(cx.listener(move |f, _, window, cx| f.open(symbol.clone(), window, cx)));
        table::Row { frame, cells }
    }
}
