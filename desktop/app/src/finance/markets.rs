// Markets: macro grid, indexes per region, the biggest companies (treemap or table), movers and US sectors. Each
// section names its own sync time only when it is over an hour from the page's.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{WorldRow, WorldSection};
use super::page;
use super::rules::sync_error_hint;
use super::view::{error_line, link, nb, note, pct, price, spark, tone, trail, when};
use super::world::{
    SECTOR_RANGES, has_data, heat_step, markets_as_of, movers, no_data_text, own_as_of, sector_rows, treemap,
    watch_mover_rows,
};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const GAP: f64 = 2.0;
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

fn money(r: &WorldRow) -> String {
    format!("{} {}", r.last.map_or("-".into(), |l| nb(l, 2, 2)), r.currency)
}

// The heat scale colours from tokens.css: -3 to 3, losses red, gains teal.
fn heat(step: i32, c: &Colors) -> Hsla {
    let dark = c.surf_bg.l < 0.5;
    let (d, l) = match step {
        -3 => (0xba573e, 0xda6042),
        -2 => (0xa14731, 0xe77b60),
        -1 => (0x883724, 0xf5967e),
        1 => (0x005d54, 0x47c3b5),
        2 => (0x007067, 0x00aea0),
        3 => (0x04857a, 0x00897b),
        _ => (0x333333, 0xdedede),
    };
    rgb(if dark { d } else { l }).into()
}

// "YTD +1,23%" with the number in its gain or loss colour.
fn ytd(n: Option<f64>, c: &Colors) -> AnyElement {
    div()
        .flex()
        .gap(px(3.))
        .child("YTD")
        .child(div().text_color(tone(n, c)).child(pct(n)))
        .into_any_element()
}

fn no_data(rows: &[&WorldRow], c: &Colors) -> Option<Div> {
    (!rows.is_empty()).then(|| {
        let list: Vec<String> = rows
            .iter()
            .map(|r| format!("{} ({})", r.name, no_data_text(&r.status, r.reason.as_deref())))
            .collect();
        note(format!("No data: {}", list.join(", ")), c)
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
    fn head(
        &self,
        id: &'static str,
        label: &str,
        s: &WorldSection,
        at: Option<i64>,
        count: Option<usize>,
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        let meta = match s.as_of {
            None => Some("not synced yet".to_string()),
            Some(t) if own_as_of(Some(t), at) => Some(format!("as of {}", when(t))),
            _ => None,
        };
        let open = (id != "macro" && id != "indexes").then(|| self.fold(id));
        let meta = meta.map(|m| div().child(m).into_any_element());
        let head = super::view::head_row(
            SharedString::from(format!("fn-head-{id}")),
            label,
            count.map(|n| n.to_string()),
            meta,
            open,
            &c,
        )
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
        let hover = c.card_hover;
        let el = div()
            .id(SharedString::from(format!("fn-macro-{}", r.key)))
            .flex()
            .flex_1()
            .min_w_0()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(px(36.))
            .px(tokens::SPACE_8)
            .rounded(px(8.))
            .hover(move |d| d.bg(hover))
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
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(c.fg_strong)
                    .child(last_text(r)),
            )
            .child(
                div()
                    .flex()
                    .justify_end()
                    .min_w(px(56.))
                    .text_color(tone(r.changes.day, &c))
                    .child(pct(r.changes.day)),
            );
        self.opener(el, &r.key, cx)
    }

    fn macro_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let rows: Vec<&WorldRow> = s.rows.iter().filter(|r| has_data(r)).collect();
        let mut lines = vec![];
        for pair in rows.chunks(2) {
            let mut line = div().flex().gap(tokens::SPACE_16);
            for r in pair {
                line = line.child(self.macro_cell(r, cx));
            }
            if pair.len() == 1 {
                line = line.child(div().flex_1());
            }
            lines.push(line);
        }
        let missing: Vec<&WorldRow> = s.rows.iter().filter(|r| !has_data(r)).collect();
        self.head("macro", "Macro", s, at, None, cx).child(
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
        let mut rows = vec![];
        for r in region.rows.iter().filter(|r| has_data(r)) {
            let chart = spark(&r.spark.closes, r.spark.up, &c);
            let el = super::view::list_row(
                SharedString::from(format!("fn-index-{}", r.key)),
                None,
                r.name.clone(),
                Some(ytd(r.changes.ytd, &c)),
                trail(
                    Some(chart),
                    Some(last_text(r)),
                    Some(pct(r.changes.day)),
                    r.changes.day,
                    &c,
                ),
                &c,
            );
            rows.push(self.opener(link(el, &c), &r.key, cx).into_any_element());
        }
        let missing: Vec<&WorldRow> = region.rows.iter().filter(|r| !has_data(r)).collect();
        rows.extend(no_data(&missing, &c).map(IntoElement::into_any_element));
        Some(
            self.head("indexes", "Indexes", region, at, None, cx)
                .child(div().flex().child(kit::segmented(tabs, &c)))
                .child(kit::list(rows, kit::ROW_PAD, &c)),
        )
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
        let ink: Hsla = rgb(0xffffff).into();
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
            // White is not readable on the light theme's grey.
            let text = if step == 0 { c.fg_strong } else { ink };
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
                .text_color(text)
                .when(sym, |d| {
                    d.child(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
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
        let mut rows: Vec<&WorldRow> = s.rows.iter().collect();
        rows.sort_by(|a, b| b.cap.unwrap_or(-1.0).total_cmp(&a.cap.unwrap_or(-1.0)));
        let out = self.head("companies", "Biggest companies", s, at, Some(rows.len()), cx);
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
            let mut list = vec![];
            for r in rows.iter().filter(|r| has_data(r)) {
                let meta = div()
                    .flex()
                    .gap(px(3.))
                    .children(cap_text(r.cap).map(|t| format!("{t} ·")))
                    .child(ytd(r.changes.ytd, &c))
                    .into_any_element();
                let el = super::view::list_row(
                    SharedString::from(format!("fn-co-{}", r.key)),
                    None,
                    r.name.clone(),
                    Some(meta),
                    trail(None, Some(money(r)), Some(pct(r.changes.day)), r.changes.day, &c),
                    &c,
                );
                list.push(self.opener(link(el, &c), &r.key, cx).into_any_element());
            }
            let missing: Vec<&WorldRow> = rows.iter().copied().filter(|r| !has_data(r)).collect();
            list.extend(no_data(&missing, &c).map(IntoElement::into_any_element));
            return out.child(kit::list(list, kit::ROW_PAD, &c));
        }
        let sized: Vec<&WorldRow> = rows
            .iter()
            .copied()
            .filter(|r| r.status == "ok" && r.cap.is_some())
            .collect();
        let not_sized = rows.len() - sized.len();
        let size_note = format!(
            "Size: shares outstanding as of {}{}",
            page::long_day(&s.shares_as_of),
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

    fn mover_col(&self, label: &str, rows: Vec<WorldRow>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut list = vec![];
        for r in &rows {
            let el = super::view::list_row(
                SharedString::from(format!("fn-mover-{}", r.key)),
                None,
                r.symbol.clone(),
                Some(div().child(r.name.clone()).into_any_element()),
                trail(None, Some(money(r)), Some(pct(r.changes.day)), r.changes.day, &c),
                &c,
            );
            list.push(self.opener(link(el, &c), &r.key, cx).into_any_element());
        }
        if list.is_empty() {
            list.push(note("None", &c).into_any_element());
        }
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w(px(280.))
            .gap(tokens::SPACE_6)
            .child(
                div()
                    .px(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(label.to_string()),
            )
            .child(kit::list(list, kit::ROW_PAD, &c))
    }

    fn movers_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let watch = self.market.data.as_ref().map(watch_mover_rows).unwrap_or_default();
        let (up, down) = movers(&s.rows, 5, &watch);
        let out = self.head("movers", "Movers", s, at, Some(up.len() + down.len()), cx);
        if !self.fold("movers") {
            return out;
        }
        let gain = self.mover_col("Top gainers", up, cx);
        let lose = self.mover_col("Top losers", down, cx);
        out.child(div().flex().flex_wrap().gap(tokens::SPACE_12).child(gain).child(lose))
    }

    fn sectors_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let view = self.world.data.as_ref()?;
        if s.rows.is_empty() {
            return None;
        }
        let rows = sector_rows(view, self.sector_range);
        let out = self.head("sectors", "US sectors", s, at, Some(rows.len()), cx);
        if !self.fold("sectors") {
            return Some(out);
        }
        let max = rows
            .iter()
            .filter_map(|(_, v)| v.map(f64::abs))
            .fold(0.0, f64::max)
            .max(0.01);
        let neg = rows.iter().any(|(_, v)| v.is_some_and(|v| v < 0.0));
        let pos = rows.iter().any(|(_, v)| v.is_some_and(|v| v > 0.0));
        let (zero, scale) = match (neg, pos) {
            (true, true) => (0.5, 0.5),
            (true, false) => (1.0, 1.0),
            _ => (0.0, 1.0),
        };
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
        let grid = page::marks(&c).grid;
        let mut bars = vec![];
        for (r, v) in rows {
            let n = v.unwrap_or(0.0);
            let share = (n.abs() / max * scale) as f32;
            let color = tone(v, &c);
            let bar = div()
                .absolute()
                .top(px(3.))
                .h(px(12.))
                .w(relative(share))
                .bg(color)
                .when(n >= 0.0, |d| d.left(relative(zero)).rounded_r(px(4.)))
                .when(n < 0.0, |d| d.right(relative(1.0 - zero)).rounded_l(px(4.)));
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
                .child(
                    div()
                        .relative()
                        .flex_1()
                        .h(px(18.))
                        .child(
                            div()
                                .absolute()
                                .top_0()
                                .bottom_0()
                                .left(relative(zero))
                                .w(px(1.))
                                .bg(grid),
                        )
                        .child(bar),
                )
                .child(
                    div()
                        .flex()
                        .justify_end()
                        .min_w(px(48.))
                        .text_color(color)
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
        let c = Theme::of(cx).c;
        let Some(w) = self.world.data.clone() else {
            return match &self.world.error {
                Some(e) => self.failed(format!("Could not load markets: {e}"), cx),
                None => kit::empty("Loading markets…", &c),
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
