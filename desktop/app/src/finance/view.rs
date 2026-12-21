// The pieces every Finance view draws with: Norwegian number text, value rows, stat tiles, segmented choices and line
// charts, and the page frame with the view switch and the actions.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::page;
use super::rules::{VIEWS, jround};
use super::{CONTEXT, Finance};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

// A number as nb-NO prints it: a no-break space between thousands and a decimal comma.
pub fn nb(n: f64, min: usize, max: usize) -> String {
    let fixed = format!("{:.*}", max, n.abs());
    let (int, frac) = fixed.split_once('.').unwrap_or((&fixed, ""));
    let mut frac = frac.trim_end_matches('0').to_string();
    while frac.len() < min {
        frac.push('0');
    }
    let mut out = String::new();
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out.push('\u{a0}');
        }
        out.push(ch);
    }
    let zero = int.chars().all(|c| c == '0') && frac.chars().all(|c| c == '0');
    let sign = if n < 0.0 && !zero { "−" } else { "" };
    if frac.is_empty() {
        format!("{sign}{out}")
    } else {
        format!("{sign}{out},{frac}")
    }
}

pub fn nok(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{} NOK", nb(jround(n), 0, 0)))
}

pub fn signed_nok(n: Option<f64>) -> String {
    match n {
        Some(n) if n > 0.0 => format!("+{}", nok(Some(n))),
        n => nok(n),
    }
}

pub fn pct(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| {
        format!("{}{}%", if n > 0.0 { "+" } else { "" }, nb(n, 2, 2))
    })
}

pub fn share(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| format!("{}%", jround(n * 100.0)))
}

// Prices under 10 get four decimals, as web's Markets.
pub fn price(n: Option<f64>) -> String {
    n.map_or("-".into(), |n| {
        let d = if n.abs() < 10.0 { 4 } else { 2 };
        nb(n, d, d)
    })
}

pub fn qty(n: f64) -> String {
    nb(n, 0, 4)
}

pub fn tone(n: Option<f64>, c: &Colors) -> Hsla {
    match n {
        Some(n) if n > 0.0 => page::marks(c).gain,
        Some(n) if n < 0.0 => page::marks(c).loss,
        _ => c.fg_muted,
    }
}

pub fn when(at: i64) -> String {
    crate::hub::time::local(at).strftime("%b %-d at %I:%M %p").to_string()
}

pub fn section(label: impl Into<String>, meta: Option<AnyElement>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_TREE)
        .child(
            div()
                .flex_1()
                .text_size(tokens::TEXT_META)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(c.fg)
                .child(label.into().to_uppercase()),
        )
        .children(meta.map(|m| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(m)))
}

pub fn note(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .py(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(s.into())
}

pub fn error_line(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .py(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.err)
        .child(s.into())
}

pub struct Row {
    pub label: String,
    pub meta: String,
    pub value: String,
    pub change: Option<String>,
    pub tone: Option<f64>,
}

// The value, its change at a fixed width and an optional chart, as web's ValueRow trailing.
pub fn trail(
    chart: Option<AnyElement>,
    value: Option<String>,
    change: Option<String>,
    tone_of: Option<f64>,
    c: &Colors,
) -> Vec<AnyElement> {
    let mut out: Vec<AnyElement> = chart.into_iter().collect();
    out.extend(value.map(|v| div().text_color(c.fg).whitespace_nowrap().child(v).into_any_element()));
    out.extend(change.map(|ch| {
        div()
            .flex()
            .justify_end()
            .min_w(px(72.))
            .whitespace_nowrap()
            .text_color(tone(tone_of, c))
            .child(ch)
            .into_any_element()
    }));
    out
}

// A 28px list row as web's ValueRow: the label with its muted meta inline, then the chart, value and change.
pub fn value_row(id: impl Into<ElementId>, r: Row, chart: Option<AnyElement>, c: &Colors) -> Stateful<Div> {
    let meta = (!r.meta.is_empty()).then(|| div().child(r.meta).into_any_element());
    page::list_row(
        id,
        None,
        r.label,
        meta,
        trail(chart, Some(r.value), r.change, r.tone, c),
        c,
    )
}

// Web's StatTile: the muted label, the 16px value, then a coloured change and a muted note.
pub fn stat_tile(
    label: &str,
    value: String,
    value_color: Hsla,
    change: Option<(String, Hsla)>,
    sub: Option<String>,
    c: &Colors,
) -> Div {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w(px(140.))
        .gap(px(2.))
        .child(
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(label.to_string()),
        )
        .child(
            div()
                .text_size(tokens::TEXT_TITLE)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(value_color)
                .child(value),
        )
        .when(change.is_some() || sub.is_some(), |d| {
            d.child(
                div()
                    .flex()
                    .gap(tokens::SPACE_6)
                    .children(change.map(|(t, col)| div().text_color(col).child(t)))
                    .children(sub.map(|s| div().text_color(c.fg_muted).child(s))),
            )
        })
}

pub fn stat(label: &str, value: String, value_tone: Option<f64>, sub: Option<String>, c: &Colors) -> Div {
    let color = if value_tone.is_some() {
        tone(value_tone, c)
    } else {
        c.fg_strong
    };
    stat_tile(label, value, color, None, sub, c)
}

pub fn stats(tiles: impl IntoIterator<Item = Div>) -> Div {
    div()
        .flex()
        .flex_wrap()
        .gap(tokens::SPACE_24)
        .py(tokens::SPACE_8)
        .children(tiles)
}

// A line over `values`, scaled to its own range; `marks` are dots at value indexes.
pub fn line_chart(values: Vec<f64>, color: Hsla, w: Pixels, h: Pixels, marks: Vec<(usize, Hsla)>) -> AnyElement {
    canvas(
        |_, _, _| {},
        move |b, _, window, _| {
            if values.len() < 2 {
                return;
            }
            let (lo, hi) = values
                .iter()
                .fold((f64::MAX, f64::MIN), |(lo, hi), v| (lo.min(*v), hi.max(*v)));
            let span = if hi > lo { hi - lo } else { 1.0 };
            let (bw, bh) = (
                f64::from(f32::from(b.size.width)),
                f64::from(f32::from(b.size.height)) - 4.0,
            );
            let at = |i: usize, v: f64| {
                let x = bw * i as f64 / (values.len() - 1) as f64;
                let y = 2.0 + bh - (v - lo) / span * bh;
                point(b.origin.x + px(x as f32), b.origin.y + px(y as f32))
            };
            let mut p = PathBuilder::stroke(px(1.5));
            p.move_to(at(0, values[0]));
            for (i, v) in values.iter().enumerate().skip(1) {
                p.line_to(at(i, *v));
            }
            if let Ok(path) = p.build() {
                window.paint_path(path, color);
            }
            let r = px(3.);
            for (i, tone) in &marks {
                if let Some(v) = values.get(*i) {
                    let c = at(*i, *v);
                    let dot = Bounds::new(point(c.x - r, c.y - r), size(r * 2., r * 2.));
                    window.paint_quad(fill(dot, *tone).corner_radii(r));
                }
            }
        },
    )
    .flex_none()
    .w(w)
    .h(h)
    .into_any_element()
}

pub fn spark(closes: &[f64], _up: Option<bool>, c: &Colors) -> AnyElement {
    line_chart(closes.to_vec(), c.fg_muted, px(64.), px(16.), vec![])
}

pub fn chart_color(change: Option<f64>, c: &Colors) -> Hsla {
    match change.map(super::rules::line_tone) {
        Some("ok") => c.ok,
        Some("err") => c.err,
        _ => c.accent,
    }
}

pub fn group(children: impl IntoIterator<Item = impl IntoElement>) -> Div {
    div().flex().flex_col().mt(tokens::SPACE_12).children(children)
}

impl Finance {
    // The row shown in place of hidden figures, with its Show button.
    pub fn hidden_row(&self, id: &'static str, label: &'static str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let show = page::button(SharedString::from(format!("{id}-show")), "Show", None, false, &c)
            .on_click(cx.listener(|f, _, _, cx| f.set_mine(true, cx)));
        page::list_row(id, Some("eye-closed"), label, None, vec![show.into_any_element()], &c)
    }

    // Choices as web's SegmentedControl.
    pub fn seg(
        &self,
        id: &str,
        options: &[(&'static str, &'static str)],
        picked: &str,
        pick: fn(&mut Finance, &'static str, &mut Context<Finance>),
        cx: &mut Context<Self>,
    ) -> Div {
        let c = Theme::of(cx).c;
        let items = options.iter().map(|(v, label)| {
            let v = *v;
            page::seg_item(SharedString::from(format!("{id}-{v}")), *label, v == picked, &c)
                .on_click(cx.listener(move |f, _, _, cx| pick(f, v, cx)))
        });
        div().flex().child(page::seg_track(items, &c))
    }

    fn actions_el(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let mine = self.mine();
        let syncing =
            self.data.data.as_ref().is_some_and(|d| d.syncing) || self.world.data.as_ref().is_some_and(|w| w.syncing);
        let as_of = (self.view == "markets" && self.detail.is_none())
            .then(|| self.world.data.as_ref().and_then(super::world::markets_as_of))
            .flatten();
        let eye = if mine { "eye-closed" } else { "eye" };
        let close = |f: &mut Finance| f.menu = false;
        let menu = self.menu.then(|| {
            page::menu(
                [
                    page::menu_item("fn-ask", "sparkle", "Ask Claude", &c).on_click(cx.listener(move |f, _, _, cx| {
                        close(f);
                        f.ask(cx)
                    })),
                    page::menu_item("fn-sync", "sync", if syncing { "Syncing…" } else { "Sync now" }, &c).on_click(
                        cx.listener(move |f, _, _, cx| {
                            close(f);
                            f.sync(cx)
                        }),
                    ),
                    page::menu_item(
                        "fn-mine-item",
                        eye,
                        if mine { "Hide portfolio" } else { "Show portfolio" },
                        &c,
                    )
                    .on_click(cx.listener(move |f, _, _, cx| {
                        close(f);
                        f.set_mine(!mine, cx)
                    })),
                ],
                &c,
            )
        });
        let mut out: Vec<AnyElement> = as_of
            .map(|t| page::meta(format!("as of {}", when(t)), &c).into_any_element())
            .into_iter()
            .collect();
        out.push(
            page::icon_button("fn-mine", eye, &c)
                .on_click(cx.listener(move |f, _, _, cx| f.set_mine(!mine, cx)))
                .into_any_element(),
        );
        out.push(
            div()
                .relative()
                .child(
                    page::icon_button("fn-more", "kebab-horizontal", &c).on_click(cx.listener(|f, _, _, cx| {
                        f.menu = !f.menu;
                        cx.notify();
                    })),
                )
                .children(menu)
                .into_any_element(),
        );
        out
    }

    fn body_el(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        if self.detail.is_some() {
            return self.detail_el(cx).into_any_element();
        }
        match self.view {
            "portfolio" => self.portfolio_el(window, cx).into_any_element(),
            "watchlist" => self.watchlist_el(cx).into_any_element(),
            "personal" => self.personal_el(cx).into_any_element(),
            _ => self.markets_el(cx).into_any_element(),
        }
    }
}

impl Render for Finance {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let views = self.seg("fn-view", &VIEWS, self.view, |f, v, cx| f.set_view(v, cx), cx);
        let actions = self.actions_el(cx);
        let body = self.body_el(window, cx);
        let note = self.note.clone().map(|n| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(note(n, &c))
                .child(
                    page::icon_button("fn-note-close", "close", &c).on_click(cx.listener(|f, _, _, cx| {
                        f.note = None;
                        cx.notify();
                    })),
                )
                .into_any_element()
        });
        let detail = self.detail.is_some();
        let mut kids: Vec<AnyElement> = vec![];
        if !detail {
            kids.push(views.into_any_element());
        }
        kids.extend(note);
        kids.push(body);
        div()
            .id("finance")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .flex()
            .flex_col()
            .size_full()
            .child(page::header(None, "Finance", actions, &c))
            .child(page::body("finance-scroll", kids))
    }
}
