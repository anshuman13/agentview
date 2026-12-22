// Markets: macro grid, indexes per region, the biggest companies (treemap or table), movers and US sectors. Each
// section names its own sync time only when it is over an hour from the page's.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{WorldRow, WorldSection};
use super::returns::Zero;
use super::rules::sync_error_hint;
use super::table::{self, Column, Sort, number, table};
use super::view::{error_line, link, nb, note, pct, price, tone, when};
use super::world::{
    SECTOR_RANGES, has_data, heat_step, markets_as_of, movers, no_data_text, own_as_of, sector_rows, treemap,
    watch_mover_rows,
};
use crate::hub::now_ms;
use crate::hub::time::day_text;
use crate::theme::chart::spark;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const GAP: f64 = 2.0;
const INDEXES: [Column; 5] = [
    Column::first("Index", ""),
    Column::new("3 months", "", px(64.)).wide_only(),
    Column::new("YTD", "", px(80.)).wide_only(),
    Column::new("Last", "", px(96.)),
    Column::new("Day", "", px(72.)),
];
const COMPANIES: [Column; 5] = [
    Column::first("Company", "name"),
    Column::new("Market cap", "cap", px(88.)),
    Column::new("YTD", "ytd", px(80.)).wide_only(),
    Column::new("Last", "", px(88.)),
    Column::new("Day", "day", px(72.)),
];
const GAINERS: [Column; 3] = [
    Column::first("Top gainers", ""),
    Column::new("Last", "", px(80.)),
    Column::new("Day", "", px(72.)),
];
const LOSERS: [Column; 3] = [
    Column::first("Top losers", ""),
    Column::new("Last", "", px(80.)),
    Column::new("Day", "", px(72.)),
];
// The least width of a macro number; the second of a line goes under the first in a narrow window.
const MACRO_W: Pixels = px(280.);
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

// A share's price with its currency under it.
fn share_price(r: &WorldRow, c: &Colors) -> AnyElement {
    let last = r.last.map_or("-".into(), |l| nb(l, 2, 2));
    number(last, c.fg_strong, Some(r.currency.clone()), c)
}

fn change(n: Option<f64>, c: &Colors) -> AnyElement {
    number(pct(n), tone(n, c), None, c)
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
            .map(|r| format!("{} ({})", r.name, no_data_text(&r.status, r.reason.as_deref())))
            .collect();
        note(format!("No data: {}", list.join(", ")), c).px(tokens::SPACE_8)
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
    fn head(&self, id: &'static str, label: &str, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let meta = match s.as_of {
            None => Some("not synced yet".to_string()),
            Some(t) if own_as_of(Some(t), at) => Some(format!("as of {}", when(t))),
            _ => None,
        };
        let open = (id != "macro" && id != "indexes").then(|| self.fold(id));
        let meta = meta.map(|m| div().child(m).into_any_element());
        let head = super::view::head_row(SharedString::from(format!("fn-head-{id}")), label, meta, open, &c)
            .when(open.is_some(), |d| {
                d.on_click(cx.listener(move |f, _, _, cx| f.toggle(id, cx)))
            });
        let err = s.error.as_ref().map(|e| {
            let hint = sync_error_hint(e);
            let hint = if hint.is_empty() {
                String::new()
            } else {
                format!(". {hint}")
            };
            error_line(format!("Last sync failed: {e}{hint}"), &c)
        });
        div().flex().flex_col().gap(tokens::SPACE_8).child(head).children(err)
    }

    fn opener(&self, el: Stateful<Div>, key: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let key = key.to_string();
        el.cursor_pointer()
            .on_click(cx.listener(move |f, _, window, cx| f.open(key.clone(), window, cx)))
    }

    fn macro_cell(&self, r: &WorldRow, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let el = div()
            .id(SharedString::from(format!("fn-macro-{}", r.key)))
            .flex()
            .flex_1()
            .min_w(MACRO_W)
            .items_center()
            .gap(tokens::SPACE_8)
            .h(px(36.))
            .px(tokens::SPACE_8)
            .rounded(px(8.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .text_color(c.fg)
                    .child(r.name.clone()),
            )
            .child(
                div()
                    .flex_none()
                    .w(px(84.))
                    .text_right()
                    .whitespace_nowrap()
                    .text_color(c.fg_strong)
                    .child(last_text(r)),
            )
            .child(
                div()
                    .flex_none()
                    .w(px(68.))
                    .text_right()
                    .whitespace_nowrap()
                    .text_color(tone(r.changes.day, &c))
                    .child(pct(r.changes.day)),
            );
        self.opener(link(el, &c, cx), &r.key, cx)
    }

    fn macro_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let rows: Vec<&WorldRow> = s.rows.iter().filter(|r| has_data(r)).collect();
        let mut lines = vec![];
        for pair in rows.chunks(2) {
            let mut line = div().flex().flex_wrap().gap_x(tokens::SPACE_16);
            for r in pair {
                line = line.child(self.macro_cell(r, cx));
            }
            if pair.len() == 1 {
                line = line.child(div().flex_1().min_w(MACRO_W));
            }
            lines.push(line);
        }
        let missing: Vec<&WorldRow> = s.rows.iter().filter(|r| !has_data(r)).collect();
        self.head("macro", "Macro", s, at, cx).child(
            kit::card(&c)
                .p(tokens::SPACE_6)
                .children(lines)
                .children(no_data(&missing, &c)),
        )
    }

    fn indexes_el(&self, regions: &[WorldSection], at: Option<i64>, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let shown: Vec<&WorldSection> = regions.iter().filter(|r| !r.rows.is_empty()).collect();
        let region = shown
            .iter()
            .find(|r| r.name == self.region())
            .or(shown.first())
            .copied()?;
        let tabs: Vec<_> = shown
            .iter()
            .map(|r| {
                let name = r.name.clone();
                kit::seg_item(
                    SharedString::from(format!("fn-region-{name}")),
                    name.clone(),
                    r.name == region.name,
                    &c,
                )
                .on_click(cx.listener(move |f, _, _, cx| f.set_region(name.clone(), cx)))
            })
            .collect();
        let (known, missing): (Vec<&WorldRow>, Vec<&WorldRow>) = region.rows.iter().partition(|r| has_data(r));
        let rows: Vec<WorldRow> = known.into_iter().cloned().collect();
        let list = table(
            "fn-indexes",
            &INDEXES,
            AS_GIVEN,
            |_, _, _| {},
            rows.len(),
            cx.processor(move |f, i: usize, _, cx| f.index_row(&rows[i], cx)),
        )
        .foot(no_data(&missing, &c));
        Some(
            self.head("indexes", "Indexes", region, at, cx)
                .child(div().flex().child(kit::segmented(tabs, &c).flex_wrap().max_w_full()))
                .child(list),
        )
    }

    fn index_row(&self, r: &WorldRow, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let frame = div().id(SharedString::from(format!("fn-index-{}", r.key)));
        table::Row {
            frame: self.opener(link(frame, &c, cx), &r.key, cx),
            cells: vec![
                // An index without data of its own says whose number it shows.
                kit::lines(r.name.clone(), r.via.clone(), &c).into_any_element(),
                spark(&r.spark.closes, r.spark.up, &c),
                change(r.changes.ytd, &c),
                number(last_text(r), c.fg_strong, None, &c),
                change(r.changes.day, &c),
            ],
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
            let p = pct(r.changes.day);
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
        let out = self.head("companies", "Biggest companies", s, at, cx);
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
            "ytd" => sort.numbers(a.changes.ytd, b.changes.ytd),
            "day" => sort.numbers(a.changes.day, b.changes.day),
            _ => sort.numbers(a.cap, b.cap),
        });
        let n = known.len();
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
            cx.processor(move |f, i: usize, _, cx| f.company_row(&rows[i], cx)),
        )
        .foot(foot)
    }

    fn company_row(&self, r: &WorldRow, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let frame = div().id(SharedString::from(format!("fn-co-{}", r.key)));
        let cap = cap_text(r.cap).unwrap_or_else(|| "-".into());
        table::Row {
            frame: self.opener(link(frame, &c, cx), &r.key, cx),
            cells: vec![
                kit::lines(r.name.clone(), Some(r.symbol.clone()), &c).into_any_element(),
                number(cap, c.fg_strong, None, &c),
                change(r.changes.ytd, &c),
                share_price(r, &c),
                change(r.changes.day, &c),
            ],
        }
    }

    fn mover_col(
        &self,
        id: &'static str,
        columns: &'static [Column],
        rows: Vec<WorldRow>,
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        let none = rows.is_empty().then(|| note("None", &c));
        let list = table(
            id,
            columns,
            AS_GIVEN,
            |_, _, _| {},
            rows.len(),
            cx.processor(move |f, i: usize, _, cx| f.mover_row(&rows[i], cx)),
        );
        div().flex_1().min_w(px(280.)).child(list.foot(none))
    }

    fn mover_row(&self, r: &WorldRow, cx: &mut Context<Self>) -> table::Row {
        let c = Theme::of(cx).c;
        let frame = div().id(SharedString::from(format!("fn-mover-{}", r.key)));
        table::Row {
            frame: self.opener(link(frame, &c, cx), &r.key, cx),
            cells: vec![
                kit::lines(r.symbol.clone(), Some(r.name.clone()), &c).into_any_element(),
                share_price(r, &c),
                change(r.changes.day, &c),
            ],
        }
    }

    fn movers_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let watch = self.market.data.as_ref().map(watch_mover_rows).unwrap_or_default();
        let (up, down) = movers(&s.rows, 5, &watch);
        let out = self.head("movers", "Movers", s, at, cx);
        if !self.fold("movers") {
            return out;
        }
        let gain = self.mover_col("fn-gainers", &GAINERS, up, cx);
        let lose = self.mover_col("fn-losers", &LOSERS, down, cx);
        out.child(div().flex().flex_wrap().gap(tokens::SPACE_12).child(gain).child(lose))
    }

    fn sectors_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let view = self.world.data.as_ref()?;
        if s.rows.is_empty() {
            return None;
        }
        let rows = sector_rows(view, self.sector_range);
        let out = self.head("sectors", "US sectors", s, at, cx);
        if !self.fold("sectors") {
            return Some(out);
        }
        let zero = Zero::of(rows.iter().filter_map(|(_, v)| *v));
        let ranges = self.seg(
            "fn-sector",
            &SECTOR_RANGES,
            self.sector_range,
            |f, v, cx| {
                f.sector_range = v;
                cx.notify();
            },
            cx,
        );
        let mut bars = vec![];
        for (r, v) in rows {
            let el = div()
                .id(SharedString::from(format!("fn-sector-{}", r.key)))
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .h(px(22.))
                .text_size(tokens::TEXT_SMALL)
                .child(
                    div()
                        .w(px(96.))
                        .flex_none()
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .text_color(c.fg)
                        .child(r.name.clone()),
                )
                .child(zero.bar(v.unwrap_or(0.0), &c))
                .child(
                    div()
                        .flex_none()
                        .w(px(68.))
                        .text_right()
                        .whitespace_nowrap()
                        .text_color(tone(v, &c))
                        .child(pct(v)),
                );
            bars.push(self.opener(el, &r.key, cx));
        }
        Some(
            out.child(ranges)
                .child(kit::card(&c).px(tokens::SPACE_16).py(tokens::SPACE_12).children(bars)),
        )
    }

    pub(super) fn markets_el(&self, cx: &mut Context<Self>) -> Div {
        let Some(w) = self.world.data.clone() else {
            return match &self.world.error {
                Some(e) => self.failed(format!("Could not load markets: {e}"), cx),
                None => kit::loading("fn-markets-loading", 8),
            };
        };
        let at = markets_as_of(&w);
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(self.macro_el(&w.macro_, at, cx))
            .children(self.indexes_el(&w.regions, at, cx))
            .child(self.companies_el(&w.companies, at, cx))
            .child(self.movers_el(&w.companies, at, cx))
            .children(self.sectors_el(&w.sectors, at, cx))
    }
}
