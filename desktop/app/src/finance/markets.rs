// Markets: macro strip, indexes per region, the biggest companies (heat grid or table), movers and US sectors. Each
// section names its own sync time only when it is over an hour from the page's.
use gpui_kit::component::Selectable;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{WorldRow, WorldSection};
use super::rules::sync_error_hint;
use super::view::{Row, error_line, group, nb, note, pct, price, section, spark, tone, value_row, when};
use super::world::{
    SECTOR_RANGES, has_data, heat_step, markets_as_of, movers, no_data_text, own_as_of, sector_rows, watch_mover_rows,
};
use crate::hub::wiki::index::small;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

fn last_text(r: &WorldRow) -> String {
    match r.last {
        Some(l) if r.kind == "rate" => format!("{}%", nb(l, 2, 2)),
        l => price(l),
    }
}

fn cap_text(n: Option<f64>) -> String {
    match n {
        None => "-".into(),
        Some(n) if n >= 1e12 => format!("${}T", nb(n / 1e12, 0, 2)),
        Some(n) => format!("${}B", nb((n / 1e9).round(), 0, 0)),
    }
}

fn tags(r: &WorldRow) -> String {
    let stale = (r.stale && r.day.is_some()).then(|| format!("quote from {}", r.day.clone().unwrap_or_default()));
    [r.via.clone(), r.label.clone(), stale]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ")
}

fn head(label: &str, s: &WorldSection, at: Option<i64>, count: Option<usize>, c: &Colors) -> Div {
    let meta = match s.as_of {
        None => Some("not synced yet".to_string()),
        Some(t) if own_as_of(Some(t), at) => Some(format!("as of {}", when(t))),
        _ => None,
    };
    let label = match count {
        Some(n) => format!("{label} {n}"),
        None => label.to_string(),
    };
    let meta = meta.map(|m| div().text_color(c.fg_muted).child(m).into_any_element());
    let err = s.error.as_ref().map(|e| {
        let hint = sync_error_hint(e);
        let hint = if hint.is_empty() {
            String::new()
        } else {
            format!(". {hint}")
        };
        error_line(format!("Last sync failed: {e}{hint}"), c)
    });
    div().child(section(label, meta, c)).children(err)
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

impl Finance {
    fn world_row(&self, id: String, r: &WorldRow, meta: String, chart: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let key = r.key.clone();
        let chart = chart.then(|| spark(&r.spark.closes, r.spark.up, &c));
        value_row(
            SharedString::from(id),
            Row {
                label: r.name.clone(),
                meta,
                value: last_text(r),
                change: Some(pct(r.changes.day)),
                tone: r.changes.day,
            },
            chart,
            &c,
        )
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
        .on_click(cx.listener(move |f, _, window, cx| f.open(key.clone(), window, cx)))
    }

    fn macro_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let cells: Vec<Stateful<Div>> = s
            .rows
            .iter()
            .filter(|r| has_data(r))
            .map(|r| {
                let key = r.key.clone();
                div()
                    .id(SharedString::from(format!("fn-macro-{}", r.key)))
                    .flex()
                    .flex_col()
                    .min_w(px(120.))
                    .p(tokens::SPACE_6)
                    .rounded(tokens::R_CONTROL)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .child(
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(r.name.clone()),
                    )
                    .child(div().text_color(c.fg_strong).child(last_text(r)))
                    .child(
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(tone(r.changes.day, &c))
                            .child(pct(r.changes.day)),
                    )
                    .on_click(cx.listener(move |f, _, window, cx| f.open(key.clone(), window, cx)))
            })
            .collect();
        let missing: Vec<&WorldRow> = s.rows.iter().filter(|r| !has_data(r)).collect();
        group([
            head("Macro", s, at, None, &c),
            div()
                .flex()
                .flex_wrap()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_4)
                .children(cells),
        ])
        .children(no_data(&missing, &c))
    }

    fn indexes_el(&self, regions: &[WorldSection], at: Option<i64>, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let shown: Vec<&WorldSection> = regions.iter().filter(|r| !r.rows.is_empty()).collect();
        let region = shown
            .iter()
            .find(|r| r.name == self.region())
            .or(shown.first())
            .copied()?;
        let tabs = shown.iter().map(|r| {
            let name = r.name.clone();
            let b = small(SharedString::from(format!("fn-region-{name}")), name.clone());
            let b = if r.name == region.name { b.selected(true) } else { b };
            b.on_click(cx.listener(move |f, _, _, cx| f.set_region(name.clone(), cx)))
        });
        let tabs: Vec<_> = tabs.collect();
        let rows: Vec<Stateful<Div>> = region
            .rows
            .iter()
            .filter(|r| has_data(r))
            .map(|r| {
                let meta = format!(
                    "YTD {} · 1M {} · 1Y {}",
                    pct(r.changes.ytd),
                    pct(r.changes.m1),
                    pct(r.changes.y1)
                );
                let t = tags(r);
                let meta = if t.is_empty() { meta } else { format!("{meta} · {t}") };
                self.world_row(format!("fn-index-{}", r.key), r, meta, true, cx)
            })
            .collect();
        let missing: Vec<&WorldRow> = region.rows.iter().filter(|r| !has_data(r)).collect();
        Some(
            group([
                head("Indexes", region, at, None, &c),
                div()
                    .flex()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_4)
                    .children(tabs),
            ])
            .children(rows)
            .children(no_data(&missing, &c)),
        )
    }

    fn fold_meta(&self, which: &'static str, cx: &mut Context<Self>) -> AnyElement {
        let open = self.fold(which);
        small(
            SharedString::from(format!("fn-fold-{which}")),
            if open { "Hide" } else { "Show" },
        )
        .on_click(cx.listener(move |f, _, _, cx| f.toggle(which, cx)))
        .into_any_element()
    }

    fn companies_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut rows: Vec<&WorldRow> = s.rows.iter().collect();
        rows.sort_by(|a, b| b.cap.unwrap_or(-1.0).total_cmp(&a.cap.unwrap_or(-1.0)));
        let open = self.fold("companies");
        let mut out = group([head("Biggest companies", s, at, Some(rows.len()), &c)]).child(
            div()
                .flex()
                .justify_end()
                .px(tokens::SPACE_8)
                .child(self.fold_meta("companies", cx)),
        );
        if !open {
            return out;
        }
        let table = self.fold("table");
        let pick = div()
            .flex()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_4)
            .child(
                small("fn-heatmap", "Heatmap")
                    .selected(!table)
                    .on_click(cx.listener(move |f, _, _, cx| {
                        if table {
                            f.toggle("table", cx);
                        }
                    })),
            )
            .child(
                small("fn-table", "Table")
                    .selected(table)
                    .on_click(cx.listener(move |f, _, _, cx| {
                        if !table {
                            f.toggle("table", cx);
                        }
                    })),
            );
        out = out.child(pick);
        if table {
            let list: Vec<Stateful<Div>> = rows
                .iter()
                .filter(|r| has_data(r))
                .map(|r| {
                    let meta = format!("{} · YTD {}", cap_text(r.cap), pct(r.changes.ytd));
                    self.world_row(format!("fn-co-{}", r.key), r, meta, false, cx)
                })
                .collect();
            let missing: Vec<&WorldRow> = rows.iter().copied().filter(|r| !has_data(r)).collect();
            return out.children(list).children(no_data(&missing, &c));
        }
        let sized: Vec<&WorldRow> = rows
            .iter()
            .copied()
            .filter(|r| r.status == "ok" && r.cap.is_some())
            .collect();
        let tiles = sized.iter().map(|r| {
            let step = heat_step(r.changes.day);
            let base = if step < 0 { c.err } else { c.ok };
            let bg = if step == 0 {
                c.surf_panel
            } else {
                base.opacity(0.25 + 0.25 * step.unsigned_abs() as f32)
            };
            let key = r.key.clone();
            div()
                .id(SharedString::from(format!("fn-heat-{}", r.key)))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .w(px(96.))
                .h(px(52.))
                .rounded(tokens::R_CONTROL)
                .bg(bg)
                .cursor_pointer()
                .child(div().text_color(c.fg_strong).child(r.symbol.clone()))
                .child(div().text_size(tokens::TEXT_SMALL).child(pct(r.changes.day)))
                .on_click(cx.listener(move |f, _, window, cx| f.open(key.clone(), window, cx)))
        });
        let not_sized = rows.len() - sized.len();
        let size_note = format!(
            "Ordered by market cap, shares outstanding as of {}{}",
            s.shares_as_of,
            if not_sized > 0 {
                format!(" · {not_sized} not sized")
            } else {
                String::new()
            }
        );
        out.child(
            div()
                .flex()
                .flex_wrap()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_8)
                .children(tiles),
        )
        .child(note(size_note, &c))
    }

    fn movers_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let watch = self.market.data.as_ref().map(watch_mover_rows).unwrap_or_default();
        let (up, down) = movers(&s.rows, 5, &watch);
        let mut out = group([head("Movers", s, at, Some(up.len() + down.len()), &c)]).child(
            div()
                .flex()
                .justify_end()
                .px(tokens::SPACE_8)
                .child(self.fold_meta("movers", cx)),
        );
        if !self.fold("movers") {
            return out;
        }
        for (label, rows) in [("Top gainers", up), ("Top losers", down)] {
            out = out.child(note(label, &c));
            if rows.is_empty() {
                out = out.child(note("None", &c));
            }
            for r in &rows {
                let el = self.world_row(format!("fn-mover-{}", r.key), r, r.name.clone(), false, cx);
                out = out.child(el);
            }
        }
        out
    }

    fn sectors_el(&self, s: &WorldSection, at: Option<i64>, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let view = self.world.data.as_ref()?;
        let rows = sector_rows(view, self.sector_range);
        if s.rows.is_empty() {
            return None;
        }
        let max = rows
            .iter()
            .filter_map(|(_, v)| v.map(f64::abs))
            .fold(0.0, f64::max)
            .max(0.01);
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
        let bars = rows.into_iter().map(|(r, v)| {
            let w = (v.unwrap_or(0.0).abs() / max * 160.0) as f32;
            let key = r.key.clone();
            div()
                .id(SharedString::from(format!("fn-sector-{}", r.key)))
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .h(tokens::H_NAV)
                .px(tokens::SPACE_8)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .child(
                    div()
                        .w(px(200.))
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .child(r.name.clone()),
                )
                .child(div().w(px(w)).h(px(10.)).rounded(px(2.)).bg(tone(v, &c)))
                .child(
                    div()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(tone(v, &c))
                        .child(pct(v)),
                )
                .on_click(cx.listener(move |f, _, window, cx| f.open(key.clone(), window, cx)))
        });
        Some(
            group([
                head("US sectors", s, at, None, &c),
                div().px(tokens::SPACE_8).pb(tokens::SPACE_4).child(ranges),
            ])
            .children(bars),
        )
    }

    pub(super) fn markets_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(w) = self.world.data.clone() else {
            return match &self.world.error {
                Some(e) => error_line(format!("Could not load markets: {e}"), &c),
                None => note("Loading markets…", &c),
            };
        };
        let at = markets_as_of(&w);
        div()
            .flex()
            .flex_col()
            .child(self.macro_el(&w.macro_, at, cx))
            .children(self.indexes_el(&w.regions, at, cx))
            .child(self.companies_el(&w.companies, at, cx))
            .child(self.movers_el(&w.companies, at, cx))
            .children(self.sectors_el(&w.sectors, at, cx))
    }
}
