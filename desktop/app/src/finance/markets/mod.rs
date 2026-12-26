// Markets: a line per region with its best and worst index today, which opens its indexes, then Macro, the biggest
// companies (treemap or table), movers and US sectors. All tables have the same columns. Each section names its own sync
// time only when it is over an hour from the page's.
mod detail;
pub(super) mod find;
mod watchlist;
pub mod world;

use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::finance::Finance;
use crate::finance::data::{WorldRow, WorldSection};
use crate::finance::rules::older_day;
use crate::finance::table::{self, Column, Sort, number, table};
use crate::finance::view::{link, nb, pct1, price, tone, when};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{day_text, now_ms, parse};
use world::{
    best_and_worst, change_of, has_data, heat_step, markets_as_of, movers, no_data_text, own_as_of, sector_rows,
    treemap, watch_mover_rows, world_failure,
};

const GAP: f64 = 2.0;

// The columns of every table here: the name, one number of its own and the four changes. A narrow window has two of them.
const fn columns(name: Column, second: Column, sorts: bool) -> [Column; 6] {
    const W: Pixels = px(72.);
    [
        name,
        second,
        Column::new("Today", if sorts { "day" } else { "" }, W),
        Column::new("1M", if sorts { "m1" } else { "" }, W).wide_only(),
        Column::new("YTD", if sorts { "ytd" } else { "" }, W),
        Column::new("1Y", if sorts { "y1" } else { "" }, W).wide_only(),
    ]
}

const LAST: Column = Column::new("Last", "", px(96.));
const REGIONS: [Column; 3] = [
    Column::first("Region", ""),
    Column::new("Best today", "", px(144.)),
    Column::new("Worst today", "", px(144.)),
];
const MACRO: [Column; 6] = columns(Column::first("Name", ""), LAST, false);
const INDEXES: [Column; 6] = columns(Column::first("Index", ""), LAST, false);
const COMPANIES: [Column; 6] = columns(
    Column::first("Company", "name"),
    Column::new("Market cap", "cap", px(96.)),
    true,
);
const GAINERS: [Column; 6] = columns(Column::first("Top gainers", ""), LAST, false);
const LOSERS: [Column; 6] = columns(Column::first("Top losers", ""), LAST, false);
const SECTORS: [Column; 6] = columns(Column::first("Sector", ""), LAST, true);
// The order the server gives, for a table without headings that sort.
const AS_GIVEN: Sort = Sort::up("");
const TICKS: [(f32, &str); 5] = [(1.0, "-2%"), (2.0, "-1%"), (3.5, "0"), (5.0, "+1%"), (6.0, "+2%")];

fn last_text(r: &WorldRow) -> String {
    match r.last {
        Some(l) if r.kind == "rate" => format!("{}%", nb(l, 2, 2)),
        l => price(l),
    }
}

fn cap_text(n: Option<f64>) -> Option<String> {
    match n {
        None => None,
        Some(n) if n >= 1e12 => Some(format!("${}T", nb(n / 1e12, 0, 2))),
        Some(n) => Some(format!("${}B", nb((n / 1e9).round(), 0, 0))),
    }
}

// The newest price of some rows.
fn newest<'a>(rows: impl IntoIterator<Item = &'a WorldRow>) -> Option<i64> {
    rows.into_iter().filter_map(price_at).max()
}

// When a row's price is from. Without a quote it is a stored close, with a day only.
fn price_at(r: &WorldRow) -> Option<i64> {
    let close = || parse(&format!("{}T12:00:00", r.day.as_ref()?));
    r.at.or_else(close)
}

// The day of a price older than the newest of its table.
fn own_day(r: &WorldRow, newest: Option<i64>) -> Option<String> {
    let now = now_ms();
    r.changes.day?;
    older_day(price_at(r), newest.unwrap_or(now), now)
}

fn heading_day(newest: Option<i64>) -> Option<String> {
    let now = now_ms();
    older_day(newest, now, now)
}

// A share's price with its currency.
fn share_price(r: &WorldRow) -> String {
    format!("{} {}", price(r.last), r.currency)
}

fn change(n: Option<f64>, c: &Colors) -> AnyElement {
    number(n.map_or("-".into(), pct1), tone(n, c), None, c)
}

// The heat scale: -3 to 3, losses red, gains teal.
fn heat(step: i32, c: &Colors) -> Hsla {
    match step {
        -3 => c.heat_loss3,
        -2 => c.heat_loss2,
        -1 => c.heat_loss1,
        1 => c.heat_gain1,
        2 => c.heat_gain2,
        3 => c.heat_gain3,
        _ => c.heat0,
    }
}

fn no_data(rows: &[&WorldRow], c: &Colors) -> Option<Div> {
    (!rows.is_empty()).then(|| {
        let list: Vec<String> = rows
            .iter()
            .map(|r| {
                let why = no_data_text(&r.status, r.reason.as_deref());
                format!("{} ({})", r.name, why.trim_end_matches('.'))
            })
            .collect();
        kit::note_line(format!("No data: {}", list.join(", ")), c)
    })
}

fn legend(c: &Colors) -> Div {
    let steps = (-3..=3).map(|s| div().w(px(40.)).h(px(8.)).bg(heat(s, c)));
    let ticks = TICKS.iter().map(|(at, text)| {
        div()
            .absolute()
            .left(px(at * 40.0 - 20.0))
            .w(px(40.))
            .flex()
            .justify_center()
            .child(*text)
    });
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_4)
        .child(
            div()
                .flex()
                .w(px(280.))
                .rounded(px(4.))
                .overflow_hidden()
                .children(steps),
        )
        .child(
            div()
                .relative()
                .w(px(280.))
                .h(px(14.))
                .text_size(tokens::TEXT_META)
                .text_color(c.fg_muted)
                .children(ticks),
        )
}

fn text_w(s: &str) -> f64 {
    s.chars().count() as f64 * 7.0 + 8.0
}

impl Finance {
    // A section's label, which folds it when `folds` says so.
    fn head(
        &self,
        id: &'static str,
        label: &str,
        as_of: Option<i64>,
        at: Option<i64>,
        folds: bool,
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        let meta = match as_of {
            None => Some("not synced yet".to_string()),
            Some(t) if own_as_of(Some(t), at) => Some(format!("as of {}", when(t))),
            _ => None,
        };
        let open = folds.then(|| self.fold(id));
        let meta = meta.map(|m| div().child(m).into_any_element());
        let head = crate::finance::view::head_row(SharedString::from(format!("fn-head-{id}")), label, meta, open, &c)
            .when(folds, |d| d.on_click(cx.listener(move |f, _, _, cx| f.toggle(id, cx))));
        div().flex().flex_col().gap(tokens::SPACE_8).child(head)
    }

    fn opener(&self, el: impl Into<kit::Stop>, key: &str, cx: &mut Context<Self>) -> kit::Stop {
        let key = key.to_string();
        el.into()
            .cursor_pointer()
            .on_click(cx.listener(move |f, _, window, cx| f.open(key.clone(), window, cx)))
    }

    // A row of any table here: the name over `under`, the table's own number, then the changes.
    fn world_row(
        &self,
        r: &WorldRow,
        under: Option<String>,
        second: AnyElement,
        newest: Option<i64>,
        cx: &mut Context<Self>,
    ) -> table::Row {
        let c = Theme::of(cx).c;
        let name = if r.name.is_empty() { &r.symbol } else { &r.name };
        let frame = div().id(SharedString::from(format!("fn-world-{}", r.key)));
        let ch = &r.changes;
        table::Row {
            frame: self.opener(link(frame, &c, cx), &r.key, cx),
            cells: vec![
                kit::lines(name.clone(), under, &c).into_any_element(),
                second,
                number(
                    ch.day.map_or("-".into(), pct1),
                    tone(ch.day, &c),
                    own_day(r, newest),
                    &c,
                ),
                change(ch.m1, &c),
                change(ch.ytd, &c),
                change(ch.y1, &c),
            ],
        }
    }

    // The rows with a number in the server's order, and the others named under them.
    fn plain_table(
        &self,
        id: &'static str,
        columns: &'static [Column],
        rows: &[WorldRow],
        cx: &mut Context<Self>,
    ) -> table::Table {
        let c = Theme::of(cx).c;
        let (known, missing): (Vec<&WorldRow>, Vec<&WorldRow>) = rows.iter().partition(|r| has_data(r));
        let rows: Vec<WorldRow> = known.into_iter().cloned().collect();
        let (n, at) = (rows.len(), newest(&rows));
        let draw = move |f: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let (r, c) = (&rows[i], Theme::of(cx).c);
            // One without data of its own says whose number it shows.
            f.world_row(r, r.via.clone(), number(last_text(r), c.fg_strong, None, &c), at, cx)
        };
        table(id, columns, AS_GIVEN, |_, _, _| {}, n, cx.processor(draw))
            .day(heading_day(at))
            .foot(no_data(&missing, &c))
    }

    fn macro_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        self.head("macro", "Macro", s.as_of, at, false, cx)
            .child(self.plain_table("fn-macro", &MACRO, &s.rows, cx))
    }

    // A line per region, and under them the indexes of the one that is open.
    fn regions_el(&self, regions: &[WorldSection], at: Option<i64>, cx: &mut Context<Self>) -> Option<Div> {
        let shown: Vec<WorldSection> = regions.iter().filter(|r| !r.rows.is_empty()).cloned().collect();
        let n = shown.len();
        if n == 0 {
            return None;
        }
        let open = shown.iter().find(|r| r.name == self.region()).map(|r| {
            self.head("region", &r.name, r.as_of, at, false, cx)
                .child(self.plain_table("fn-indexes", &INDEXES, &r.rows, cx))
        });
        let best = newest(shown.iter().flat_map(|r| &r.rows));
        let draw = cx.processor(move |f, i: usize, _, cx| f.region_row(&shown[i], best, cx));
        let list = table("fn-regions", &REGIONS, AS_GIVEN, |_, _, _| {}, n, draw).day(heading_day(best));
        Some(
            self.head("indexes", "Indexes", at, at, false, cx)
                .child(list)
                .children(open.map(|el| el.pt(tokens::SPACE_8))),
        )
    }

    fn region_row(&self, s: &WorldSection, newest: Option<i64>, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let icon = if s.name == self.region() {
            "chevron-down"
        } else {
            "chevron-right"
        };
        let name = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(kit::icon(icon, px(12.), c.fg_muted))
            .child(div().text_color(c.fg_strong).child(s.name.clone()));
        let day = |r: Option<&WorldRow>| match r {
            Some(r) => {
                let n = r.changes.day;
                let under = match own_day(r, newest) {
                    Some(day) => format!("{} · {day}", r.name),
                    None => r.name.clone(),
                };
                number(n.map_or("-".into(), pct1), tone(n, &c), Some(under), &c)
            }
            None => change(None, &c),
        };
        let (best, worst) = best_and_worst(&s.rows);
        let region = s.name.clone();
        let frame = link(div().id(SharedString::from(format!("fn-region-{region}"))), &c, cx)
            .on_click(cx.listener(move |f, _, _, cx| f.toggle_region(region.clone(), cx)));
        table::Row {
            frame,
            cells: vec![name.into_any_element(), day(best), day(worst)],
        }
    }

    fn treemap_el(&self, sized: &[&WorldRow], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let cell = self.heat_w.clone();
        let width = match cell.get() {
            w if w > 0.0 => w as f64,
            _ => 800.0,
        };
        let height = (width * 0.55).clamp(260.0, 440.0).round();
        let tiles: Vec<(String, f64)> = sized.iter().map(|r| (r.key.clone(), r.cap.unwrap_or(0.0))).collect();
        let ink = c.heat_text;
        let mut els = vec![];
        for t in treemap(&tiles, width + GAP, height + GAP) {
            let Some(r) = sized.iter().find(|r| r.key == t.key) else {
                continue;
            };
            let (w, h) = ((t.w - GAP).max(0.0), (t.h - GAP).max(0.0));
            let p = r.changes.day.map_or("-".into(), pct1);
            let full = w >= 56.0 && h >= 36.0 && w >= text_w(&r.symbol) && w >= text_w(&p);
            let sym = full || (w >= 32.0 && h >= 20.0 && w >= text_w(&r.symbol));
            let step = heat_step(r.changes.day);
            let bg = heat(step, &c);
            let lit = bg.blend(ink.opacity(0.08));
            let el = div()
                .id(SharedString::from(format!("fn-heat-{}", r.key)))
                .absolute()
                .left(px(t.x as f32))
                .top(px(t.y as f32))
                .w(px(w as f32))
                .h(px(h as f32))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(1.))
                .overflow_hidden()
                .bg(bg)
                .hover(move |d| d.bg(lit))
                .text_size(tokens::TEXT_META)
                .text_color(ink)
                .when(sym, |d| {
                    d.child(
                        div()
                            .font_weight(FontWeight::MEDIUM)
                            .whitespace_nowrap()
                            .child(r.symbol.clone()),
                    )
                })
                .when(full, |d| d.child(div().whitespace_nowrap().child(p)));
            els.push(self.opener(el, &r.key, cx));
        }
        let me = cx.entity().downgrade();
        let probe = canvas(
            move |b, _, cx| {
                let w = f32::from(b.size.width);
                if (w - cell.get()).abs() > 0.5 {
                    cell.set(w);
                    cx.defer(move |cx| {
                        let _ = me.update(cx, |_, cx| cx.notify());
                    });
                }
            },
            |_, _, _, _| {},
        )
        .absolute()
        .size_full();
        div()
            .relative()
            .w_full()
            .h(px(height as f32))
            .rounded(px(8.))
            .overflow_hidden()
            .bg(c.card)
            .child(probe)
            .children(els)
    }

    fn view_pick(&self, id: &'static str, label: &'static str, on: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        kit::seg_item(id, label, on, &c).on_click(cx.listener(move |f, _, _, cx| {
            if !on {
                f.toggle("table", cx);
            }
        }))
    }

    fn companies_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let out = self.head("companies", "Biggest companies", s.as_of, at, true, cx);
        if !self.fold("companies") {
            return out;
        }
        let table = self.fold("table");
        let views = div().flex().child(kit::segmented(
            [
                self.view_pick("fn-heatmap", "Heatmap", !table, cx),
                self.view_pick("fn-table", "Table", table, cx),
            ],
            &c,
        ));
        let out = out.child(views);
        if table {
            return out.child(self.companies_table(s, cx));
        }
        let sized: Vec<&WorldRow> = s.rows.iter().filter(|r| r.status == "ok" && r.cap.is_some()).collect();
        let not_sized = s.rows.len() - sized.len();
        let size_note = format!(
            "Size: shares outstanding as of {}{}",
            day_text(&s.shares_as_of, now_ms()),
            if not_sized > 0 {
                format!(" · {not_sized} not sized")
            } else {
                String::new()
            }
        );
        let map = if sized.is_empty() {
            div()
                .py(tokens::SPACE_8)
                .text_color(c.fg_muted)
                .child("No market caps yet")
        } else {
            self.treemap_el(&sized, cx)
        };
        out.child(
            kit::card(&c)
                .gap(tokens::SPACE_8)
                .p(tokens::SPACE_12)
                .child(legend(&c))
                .child(map)
                .child(kit::meta(size_note, c.fg_muted).max_w_full()),
        )
    }

    fn companies_table(&self, s: &WorldSection, cx: &mut Context<Self>) -> table::Table {
        let c = Theme::of(cx).c;
        let sort = self.company_sort;
        let (mut known, missing): (Vec<&WorldRow>, Vec<&WorldRow>) = s.rows.iter().partition(|r| has_data(r));
        known.sort_by(|a, b| match sort.by {
            "name" => sort.words(&a.name, &b.name),
            "cap" => sort.numbers(a.cap, b.cap),
            by => sort.numbers(change_of(a, by), change_of(b, by)),
        });
        let n = known.len();
        let at = newest(known.iter().copied());
        let shown = if self.all_companies { n } else { n.min(kit::FOLD) };
        let rows: Vec<WorldRow> = known.into_iter().take(shown).cloned().collect();
        let more = (shown < n).then(|| {
            kit::show_all("fn-all-companies", n, &c)
                .pl(kit::ROW_PAD)
                .on_click(cx.listener(|f, _, _, cx| {
                    f.all_companies = true;
                    cx.notify();
                }))
        });
        let none = no_data(&missing, &c);
        let foot = (more.is_some() || none.is_some()).then(|| div().flex().flex_col().children(more).children(none));
        table(
            "fn-companies",
            &COMPANIES,
            sort,
            cx.processor(|f, sort: Sort, _, cx| {
                f.company_sort = sort;
                cx.notify();
            }),
            shown,
            cx.processor(move |f, i: usize, _, cx| f.company_row(&rows[i], at, cx)),
        )
        .day(heading_day(at))
        .foot(foot)
    }

    fn company_row(&self, r: &WorldRow, newest: Option<i64>, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let cap = cap_text(r.cap).unwrap_or_else(|| "-".into());
        let cap = number(cap, c.fg_strong, Some(share_price(r)), &c);
        self.world_row(r, Some(r.symbol.clone()), cap, newest, cx)
    }

    fn movers_table(
        &self,
        id: &'static str,
        columns: &'static [Column],
        rows: Vec<WorldRow>,
        cx: &mut Context<Self>,
    ) -> table::Table {
        let c = Theme::of(cx).c;
        let none = rows.is_empty().then(|| kit::note_line("None", &c));
        let at = newest(&rows);
        table(
            id,
            columns,
            AS_GIVEN,
            |_, _, _| {},
            rows.len(),
            cx.processor(move |f, i: usize, _, cx| {
                let (r, c) = (&rows[i], Theme::of(cx).c);
                let last = number(price(r.last), c.fg_strong, Some(r.currency.clone()), &c);
                f.world_row(r, Some(r.symbol.clone()), last, at, cx)
            }),
        )
        .day(heading_day(at))
        .foot(none)
    }

    fn movers_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let watch = self.market.data.as_ref().map(watch_mover_rows).unwrap_or_default();
        let (up, down) = movers(&s.rows, 5, &watch);
        let out = self.head("movers", "Movers", s.as_of, at, true, cx);
        if !self.fold("movers") {
            return out;
        }
        let gain = self.movers_table("fn-gainers", &GAINERS, up, cx);
        let lose = self.movers_table("fn-losers", &LOSERS, down, cx);
        out.child(gain).child(lose)
    }

    fn sectors_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Option<Div> {
        let view = self.world.data.as_ref()?;
        if s.rows.is_empty() {
            return None;
        }
        let sort = self.sector_sort;
        let mut rows = sector_rows(view, sort.by);
        rows.sort_by(|a, b| sort.numbers(a.1, b.1));
        let out = self.head("sectors", "US sectors", s.as_of, at, true, cx);
        if !self.fold("sectors") {
            return Some(out);
        }
        let at = newest(rows.iter().map(|r| &r.0));
        let list = table(
            "fn-sectors",
            &SECTORS,
            sort,
            cx.processor(|f, sort: Sort, _, cx| {
                f.sector_sort = sort;
                cx.notify();
            }),
            rows.len(),
            cx.processor(move |f, i: usize, _, cx| {
                let (r, c) = (&rows[i].0, Theme::of(cx).c);
                f.world_row(r, None, number(last_text(r), c.fg_strong, None, &c), at, cx)
            }),
        )
        .day(heading_day(at));
        Some(out.child(list))
    }

    pub(super) fn markets_el(&self, cx: &mut Context<Self>) -> Div {
        let Some(w) = self.world.data.clone() else {
            return match &self.world.error {
                Some(e) => self.failed(format!("Could not load markets: {e}"), cx),
                None => kit::loading("fn-markets-loading", 8),
            };
        };
        let c = Theme::of(cx).c;
        let at = markets_as_of(&w);
        let failure = world_failure(&w, now_ms());
        // The line about a failed sync has the time.
        let as_of = at
            .filter(|_| failure.is_none())
            .map(|t| kit::note_line(format!("As of {}", when(t)), &c));
        let sections = div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .children(failure.map(|f| self.sync_failed_el(f, cx)))
            .children(self.regions_el(&w.regions, at, cx))
            .child(self.macro_el(&w.macro_, at, cx))
            .child(self.companies_el(&w.companies, at, cx))
            .child(self.movers_el(&w.companies, at, cx))
            .children(self.sectors_el(&w.sectors, at, cx));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .child(sections)
            .children(as_of)
    }
}
