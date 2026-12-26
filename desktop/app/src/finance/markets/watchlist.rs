// Watchlist: every symbol in one table with its price, today's move, the year's and how far it is from its high. A
// symbol that is not held can be removed, on hover or from the menu. The field above it finds and adds (`find.rs`).
use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::find::has_words;
use crate::finance::Finance;
use crate::finance::market::{WatchRow, market_failure, quotes_as_of, sparkline, watch_rows};
use crate::finance::rules::older_day;
use crate::finance::table::{self, Column, Sort, number, table};
use crate::finance::view::{link, pct1, price, tone, when};
use crate::theme::chart::spark;
use crate::theme::kit::Tip as _;
use crate::theme::menu::Entry;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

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

fn is_held(r: &WatchRow) -> bool {
    r.source == "holding"
}

// Words of a legal form or a share class. One listing of a company has them and another writes them its own way.
const FORMS: [&str; 17] = [
    "inc",
    "corp",
    "corporation",
    "co",
    "company",
    "ltd",
    "limited",
    "plc",
    "nv",
    "asa",
    "sa",
    "ag",
    "se",
    "ab",
    "adr",
    "cl",
    "class",
];

// What two listings of one company have in common: "novo nordisk" for "NOVO NORDISK A/S-B".
fn company(name: &str) -> String {
    let name = name.to_lowercase();
    let words = name.split(|c: char| !c.is_alphanumeric());
    let own = words.filter(|w| w.chars().count() > 1 && !FORMS.contains(w));
    own.collect::<Vec<_>>().join(" ")
}

// Whether each row has another with the name of its company, such as a stock on two exchanges.
fn twins(rows: &[WatchRow]) -> Vec<bool> {
    let names: Vec<String> = rows.iter().map(|r| company(&r.name)).collect();
    let mut count: HashMap<&str, usize> = HashMap::new();
    for name in names.iter().filter(|n| !n.is_empty()) {
        *count.entry(name).or_default() += 1;
    }
    names
        .iter()
        .map(|n| count.get(n.as_str()).is_some_and(|n| *n > 1))
        .collect()
}

impl Finance {
    pub(crate) fn watchlist_el(&self, cx: &mut Context<Self>) -> AnyElement {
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
        // What is held is yours, so it hides with the amounts.
        let mine = self.mine();
        let some_held = mine && rows.iter().any(is_held) && !rows.iter().all(is_held);
        let held_only = some_held && self.held_only;
        let filter = some_held.then(|| {
            self.seg(
                "fn-held",
                &[("all", "All"), ("held", "Held")],
                if held_only { "held" } else { "all" },
                |f, v, cx| {
                    f.held_only = v == "held";
                    cx.notify();
                },
                cx,
            )
        });
        // Counted over the whole list, since a filter may hide the other one.
        let twin: Vec<String> = rows
            .iter()
            .zip(twins(&rows))
            .filter(|(_, twin)| *twin)
            .map(|(r, _)| r.symbol.clone())
            .collect();
        rows.retain(|r| has_words(r, &words) && (!held_only || is_held(r)));
        let failure = market_failure(m, now_ms());
        let failed = failure.is_some();
        let page = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .children(failure.map(|f| self.sync_failed_el(f, cx)))
            .child(self.find_el(filter, cx));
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
        // The symbol, its exchange where the company is on the list twice, and whether you hold it.
        let under: Vec<String> = rows
            .iter()
            .map(|r| {
                let entry = m.watchlist.iter().find(|w| w.symbol == r.symbol);
                let exchange = entry.map(|w| w.exchange.clone()).filter(|_| twin.contains(&r.symbol));
                let parts = [
                    (title(r) != r.symbol).then(|| r.symbol.clone()),
                    exchange.filter(|e| !e.is_empty()),
                    (mine && is_held(r)).then(|| "Held".to_string()),
                ];
                parts.into_iter().flatten().collect::<Vec<_>>().join(" · ")
            })
            .collect();
        // The line about a failed sync has the time.
        let (now, quotes) = (now_ms(), quotes_as_of(m));
        let at = quotes.as_ref().map(|q| q.at);
        let newest = at.unwrap_or(now);
        let as_of = quotes
            .filter(|_| !failed)
            .map(|q| kit::note_line(format!("Quotes as of {}, {}", when(q.at), q.session), &c));
        let rows: Rc<[WatchRow]> = rows.into();
        let (n, of_menu, me) = (rows.len(), rows.clone(), cx.entity());
        let today = crate::finance::view::today();
        let list = table(
            "fn-watchlist",
            &COLUMNS,
            sort,
            cx.processor(|f, sort: Sort, _, cx| {
                f.watch_sort = sort;
                cx.notify();
            }),
            n,
            cx.processor(move |f, i: usize, _, cx| f.watch_row(&rows[i], &under[i], &today, newest, cx)),
        )
        .day(older_day(at, now, now))
        .menu(move |i| {
            let r = of_menu.get(i).filter(|r| !is_held(r))?;
            let (me, symbol) = (me.clone(), r.symbol.clone());
            let remove = Entry::new("Remove from Watchlist", "close", move |_, cx| {
                me.update(cx, |f, cx| f.unwatch(symbol.clone(), cx));
            });
            Some((format!("fn-watch-{}", r.symbol), vec![remove]))
        });
        let list = div().flex().flex_col().gap(tokens::SPACE_4).child(list).children(as_of);
        page.child(list).into_any_element()
    }

    fn watch_row(&self, r: &WatchRow, under: &str, today: &str, newest: i64, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let market = self.market.data.as_ref();
        let closes = market.and_then(|m| m.closes.get(&r.symbol));
        let at = market.and_then(|m| m.quotes.get(&r.symbol)).map(|q| q.at);
        let from = older_day(at.filter(|_| r.day_pct.is_some()), newest, now_ms());
        let line = sparkline(closes.map_or(&[][..], Vec::as_slice), today);
        let line = if line.closes.len() > 1 {
            spark(&line.closes, line.up, &c)
        } else {
            div().into_any_element()
        };
        let remove = (!is_held(r)).then(|| {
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
                    kit::icon_button(
                        SharedString::from(format!("fn-unwatch-{}", r.symbol)),
                        "Remove",
                        "close",
                        &c,
                    )
                    .tip("Remove")
                    .on_click(cx.listener(move |f, _, _, cx| {
                        cx.stop_propagation();
                        f.unwatch(symbol.clone(), cx);
                    })),
                )
        });
        let name = div()
            .relative()
            .flex()
            .flex_1()
            .min_w_0()
            .child(kit::lines(title(r).to_string(), Some(under.to_string()), &c))
            .children(remove);
        let change = |n: Option<f64>, color: Hsla| number(n.map_or("-".into(), pct1), color, None, &c);
        let from_high = if r.from_high_pct.is_some() { c.fg } else { c.fg_muted };
        let cells = vec![
            name.into_any_element(),
            line,
            number(price(r.last), c.fg_strong, None, &c),
            number(r.day_pct.map_or("-".into(), pct1), tone(r.day_pct, &c), from, &c),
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

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    #[test]
    fn listings_of_one_company_are_twins() {
        let row = |name: &str| WatchRow {
            symbol: String::new(),
            name: name.into(),
            source: "user".into(),
            last: None,
            day_abs: None,
            day_pct: None,
            ytd_pct: None,
            from_high_pct: None,
        };
        let of = |names: &[&str]| twins(&names.iter().map(|n| row(n)).collect::<Vec<_>>());
        assert_eq!(of(&["EXAMPLE CORP", "Example Corp", "Other Inc"]), [true, true, false]);
        assert_eq!(of(&["Sample Works A/S", "SAMPLE WORKS A/S-B"]), [true, true]);
        assert_eq!(of(&["Example Energy", "Example Bank"]), [false, false]);
        // Without a name there is nothing to compare.
        assert_eq!(of(&["", "", "Inc", "Corp"]), [false; 4]);
    }
}
