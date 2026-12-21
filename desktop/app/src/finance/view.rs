// The pieces every Finance view draws with: Norwegian number text, value rows, stat tiles, segmented choices and line
// charts, and the page frame with the view switch and the actions.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{VIEWS, jround};
use super::{CONTEXT, Finance};
use crate::hub::meetings::list::muted;
use crate::hub::wiki::index::small;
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
        Some(n) if n > 0.0 => c.ok,
        Some(n) if n < 0.0 => c.err,
        _ => c.fg_muted,
    }
}

pub fn when(at: i64) -> String {
    crate::hub::time::local(at).strftime("%-d %b %H:%M").to_string()
}

pub fn section(label: impl Into<String>, meta: Option<AnyElement>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_HEADER)
        .px(tokens::SPACE_8)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .child(div().flex_1().child(label.into().to_uppercase()))
        .children(meta)
}

pub fn note(s: impl Into<SharedString>, c: &Colors) -> Div {
    muted(s, c)
}

pub fn error_line(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(tokens::SPACE_8)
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

// A label with muted meta on the left, the value and its coloured change on the right.
pub fn value_row(id: impl Into<ElementId>, r: Row, chart: Option<AnyElement>, c: &Colors) -> Stateful<Div> {
    let ellipsis = |d: Div| d.overflow_hidden().text_ellipsis().whitespace_nowrap();
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(tokens::ROW_H)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(ellipsis(div()).text_color(c.fg_strong).child(r.label))
                .when(!r.meta.is_empty(), |d| {
                    d.child(
                        ellipsis(div())
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(r.meta),
                    )
                }),
        )
        .children(chart)
        .child(
            div()
                .flex()
                .flex_col()
                .items_end()
                .flex_none()
                .child(div().text_color(c.fg).child(r.value))
                .children(r.change.map(|ch| {
                    div()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(tone(r.tone, c))
                        .child(ch)
                })),
        )
}

pub fn stat(label: &str, value: String, value_tone: Option<f64>, sub: Option<String>, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .min_w(px(140.))
        .p(tokens::SPACE_8)
        .rounded(tokens::R_DIALOG)
        .border_1()
        .border_color(c.border)
        .child(
            div()
                .text_size(tokens::TEXT_META)
                .text_color(c.fg_muted)
                .child(label.to_string()),
        )
        .child(
            div()
                .text_size(tokens::TEXT_TITLE)
                .text_color(if value_tone.is_some() {
                    tone(value_tone, c)
                } else {
                    c.fg_strong
                })
                .child(value),
        )
        .children(sub.map(|s| div().text_size(tokens::TEXT_META).text_color(c.fg_muted).child(s)))
}

pub fn stats(tiles: impl IntoIterator<Item = Div>) -> Div {
    div()
        .flex()
        .flex_wrap()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_8)
        .pb(tokens::SPACE_8)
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

pub fn spark(closes: &[f64], up: Option<bool>, c: &Colors) -> AnyElement {
    let color = match up {
        Some(true) => c.ok,
        Some(false) => c.err,
        None => c.fg_muted,
    };
    line_chart(closes.to_vec(), color, px(72.), px(24.), vec![])
}

pub fn chart_color(change: Option<f64>, c: &Colors) -> Hsla {
    match change.map(super::rules::line_tone) {
        Some("ok") => c.ok,
        Some("err") => c.err,
        _ => c.accent,
    }
}

pub fn group(children: impl IntoIterator<Item = impl IntoElement>) -> Div {
    div().flex().flex_col().pb(tokens::SPACE_12).children(children)
}

impl Finance {
    // Choices as a row of buttons, the picked one filled.
    pub fn seg(
        &self,
        id: &str,
        options: &[(&'static str, &'static str)],
        picked: &str,
        pick: fn(&mut Finance, &'static str, &mut Context<Finance>),
        cx: &mut Context<Self>,
    ) -> Div {
        let buttons = options.iter().map(|(v, label)| {
            let v = *v;
            let b = Button::new(SharedString::from(format!("{id}-{v}")))
                .label(*label)
                .xsmall();
            if v == picked { b.primary() } else { b.ghost() }.on_click(cx.listener(move |f, _, _, cx| pick(f, v, cx)))
        });
        div().flex().flex_wrap().gap(tokens::SPACE_4).children(buttons)
    }

    fn actions_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mine = self.mine();
        let syncing =
            self.data.data.as_ref().is_some_and(|d| d.syncing) || self.world.data.as_ref().is_some_and(|w| w.syncing);
        let as_of = (self.view == "markets" && self.detail.is_none())
            .then(|| self.world.data.as_ref().and_then(super::world::markets_as_of))
            .flatten();
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .children(as_of.map(|t| {
                div()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(format!("as of {}", when(t)))
            }))
            .child(small("fn-ask", "Ask Claude").on_click(cx.listener(|f, _, _, cx| f.ask(cx))))
            .child(
                small("fn-sync", if syncing { "Syncing…" } else { "Sync now" })
                    .on_click(cx.listener(|f, _, _, cx| f.sync(cx))),
            )
            .child(
                small("fn-mine", if mine { "Hide portfolio" } else { "Show portfolio" })
                    .on_click(cx.listener(move |f, _, _, cx| f.set_mine(!mine, cx))),
            )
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
                .child(muted(n, &c))
                .child(small("fn-note-close", "×").on_click(cx.listener(|f, _, _, cx| {
                    f.note = None;
                    cx.notify();
                })))
        });
        div()
            .id("finance")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .flex()
            .size_full()
            .justify_center()
            .child(
                div()
                    .flex()
                    .flex_col()
                    .w_full()
                    .max_w(px(900.))
                    .h_full()
                    .pt(tokens::SPACE_16)
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(tokens::SPACE_8)
                            .px(tokens::SPACE_8)
                            .pb(tokens::SPACE_8)
                            .child(div().flex_1().child(views))
                            .child(actions),
                    )
                    .children(note)
                    .child(
                        div()
                            .id("finance-scroll")
                            .flex_1()
                            .min_h_0()
                            .overflow_y_scroll()
                            .pb(tokens::SPACE_24)
                            .child(body),
                    ),
            )
    }
}
