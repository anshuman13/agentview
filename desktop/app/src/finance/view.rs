// The pieces every Finance view draws with: Norwegian number text, value rows, stat tiles, segmented choices and line
// charts, and the page frame with the view switch and the actions.
use crate::theme::kit::Tip as _;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::page;
use super::rules::{VIEWS, jround};
use super::{CONTEXT, Finance};
use crate::theme::in_view::card_rows;
use crate::theme::kit;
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

// A section label in sentence case, with muted meta or a control at its end.
pub fn section(label: impl Into<String>, meta: Option<AnyElement>, c: &Colors) -> Div {
    kit::section(label.into(), c).children(meta.map(|m| div().font_weight(FontWeight::NORMAL).child(m)))
}

pub fn note(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(kit::ROW_PAD)
        .py(tokens::SPACE_8)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(s.into())
}

pub fn error_line(s: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .px(kit::ROW_PAD)
        .py(tokens::SPACE_8)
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
    out.extend(value.map(|v| {
        div()
            .font_weight(FontWeight::MEDIUM)
            .text_color(c.fg_strong)
            .whitespace_nowrap()
            .child(v)
            .into_any_element()
    }));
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

// A card row as web's ValueRow: the label with its muted meta inline, then the chart, value and change.
pub fn value_row(id: impl Into<ElementId>, r: Row, chart: Option<AnyElement>, c: &Colors) -> Stateful<Div> {
    let meta = (!r.meta.is_empty()).then(|| div().child(r.meta).into_any_element());
    list_row(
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
                .text_size(px(20.))
                .line_height(px(26.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(value_color)
                .child(value),
        )
        .when(change.is_some() || sub.is_some(), |d| {
            d.child(
                div()
                    .flex()
                    .gap(tokens::SPACE_6)
                    .children(change.map(|(t, col)| div().text_color(col).child(t)))
                    .children(sub.map(|s| div().min_w_0().text_color(c.fg_muted).child(s))),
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
        .px(tokens::SPACE_16)
        .py(tokens::SPACE_12)
        .children(tiles)
}

// A line over `values`, scaled to its own range; `marks` are dots at value indexes.
pub fn line_chart(
    values: Vec<f64>,
    color: Hsla,
    w: impl Into<Length> + Clone,
    h: Pixels,
    marks: Vec<(usize, Hsla)>,
) -> AnyElement {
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

const VALUE_ROW_H: Pixels = px(40.);

// A section: its first item is the label row, everything after it sits in a card with hairline separators.
// `section` starts another label and card.
#[derive(IntoElement, Default)]
pub struct Group {
    blocks: Vec<(Option<AnyElement>, Vec<AnyElement>)>,
}

pub fn card_group(children: impl IntoIterator<Item = impl IntoElement>) -> Group {
    let mut items = children.into_iter().map(IntoElement::into_any_element);
    Group {
        blocks: vec![(items.next(), items.collect())],
    }
}

impl Group {
    pub fn section(mut self, head: impl IntoElement) -> Self {
        self.blocks.push((Some(head.into_any_element()), vec![]));
        self
    }

    pub fn child(mut self, e: impl IntoElement) -> Self {
        if self.blocks.is_empty() {
            self.blocks.push((None, vec![]));
        }
        if let Some(b) = self.blocks.last_mut() {
            b.1.push(e.into_any_element());
        }
        self
    }

    pub fn children(self, es: impl IntoIterator<Item = impl IntoElement>) -> Self {
        es.into_iter().fold(self, Group::child)
    }

    // `n` value rows, built only while in view.
    pub fn rows(
        self,
        n: usize,
        c: &Colors,
        draw: impl Fn(usize, &mut Window, &mut App) -> AnyElement + 'static,
    ) -> Self {
        if n == 0 {
            return self;
        }
        let first = self.blocks.last().is_none_or(|b| b.1.is_empty());
        self.child(card_rows(n, VALUE_ROW_H, kit::ROW_PAD, first, c, draw))
    }
}

impl RenderOnce for Group {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = Theme::of(cx).c;
        div()
            .flex()
            .flex_col()
            .gap(px(20.))
            .children(self.blocks.into_iter().map(|(head, body)| {
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_8)
                    .children(head)
                    .when(!body.is_empty(), |d| d.child(kit::list(body, kit::ROW_PAD, &c)))
            }))
    }
}

// Makes a row clickable; one without this shows no pointer and no hover.
pub fn link(el: Stateful<Div>, c: &Colors) -> Stateful<Div> {
    let hover = c.card_hover;
    el.cursor_pointer().hover(move |d| d.bg(hover))
}

// A card row as web's ListRow: an optional muted icon, the label with its muted description on the same line, then
// the trailing pieces.
pub fn list_row(
    id: impl Into<ElementId>,
    lead: Option<&str>,
    label: impl Into<SharedString>,
    desc: Option<AnyElement>,
    trail: Vec<AnyElement>,
    c: &Colors,
) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(VALUE_ROW_H)
        .px(kit::ROW_PAD)
        .py(tokens::SPACE_4)
        .children(lead.map(|n| kit::icon(n, px(16.), c.fg_muted)))
        .child(
            div()
                .flex()
                .flex_1()
                .min_w_0()
                .items_baseline()
                .gap(tokens::SPACE_6)
                .overflow_hidden()
                .whitespace_nowrap()
                .child(div().flex_none().text_color(c.fg_strong).child(label.into()))
                .children(desc.map(|d| {
                    div()
                        .flex()
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(d)
                })),
        )
        .when(!trail.is_empty(), |d| {
            d.child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .text_color(c.fg_muted)
                    .children(trail),
            )
        })
}

// A section label that may fold: a chevron when it does, the label, a count, then muted meta at the end.
pub fn head_row(
    id: impl Into<ElementId>,
    label: &str,
    count: Option<String>,
    meta: Option<AnyElement>,
    open: Option<bool>,
    c: &Colors,
) -> Stateful<Div> {
    let strong = c.fg_strong;
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_6)
        .min_h(px(24.))
        .px(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .when(open.is_some(), |d| {
            d.cursor_pointer().hover(move |d| d.text_color(strong))
        })
        .children(open.map(|o| kit::icon(if o { "chevron-down" } else { "chevron-right" }, px(12.), c.fg_muted)))
        .child(div().font_weight(FontWeight::MEDIUM).child(label.to_string()))
        .children(count.map(|n| kit::pill(n, c.fg_muted)))
        .child(div().flex_1())
        .children(meta.map(|m| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .whitespace_nowrap()
                .child(m)
        }))
}

impl Finance {
    // The row shown in place of hidden figures, with its Show button.
    pub fn hidden_row(&self, id: &'static str, label: &'static str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let show = kit::button(SharedString::from(format!("{id}-show")), "Show", &c)
            .on_click(cx.listener(|f, _, _, cx| f.set_mine(true, cx)));
        list_row(id, Some("eye-closed"), label, None, vec![show.into_any_element()], &c)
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
            kit::seg_item(SharedString::from(format!("{id}-{v}")), *label, v == picked, &c)
                .on_click(cx.listener(move |f, _, _, cx| pick(f, v, cx)))
        });
        // Many choices in a narrow window take a second line.
        div()
            .flex()
            .max_w_full()
            .child(kit::segmented(items, &c).flex_wrap().max_w_full())
    }

    fn actions_el(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let mine = self.mine();
        let syncing =
            self.data.data.as_ref().is_some_and(|d| d.syncing) || self.world.data.as_ref().is_some_and(|w| w.syncing);
        let eye = if mine { "eye-closed" } else { "eye" };
        let close = |f: &mut Finance| f.menu = false;
        let menu = self.menu.then(|| {
            page::menu(
                [
                    page::menu_item("fn-ask", "sparkle", "Ask the agent", &c).on_click(cx.listener(
                        move |f, _, _, cx| {
                            close(f);
                            f.ask(cx)
                        },
                    )),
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
                cx.listener(|f, _: &MouseDownEvent, _, cx| {
                    f.menu = false;
                    cx.notify();
                }),
                &c,
            )
        });
        let mut out: Vec<AnyElement> = vec![];
        out.push(
            kit::icon_button("fn-mine", eye, &c)
                .tip(if mine { "Hide portfolio" } else { "Show portfolio" })
                .on_click(cx.listener(move |f, _, _, cx| f.set_mine(!mine, cx)))
                .into_any_element(),
        );
        out.push(
            div()
                .relative()
                .child(
                    kit::icon_button("fn-more", "ellipsis", &c)
                        .tip("More")
                        .on_click(cx.listener(|f, _, _, cx| {
                            f.menu = !f.menu;
                            cx.notify();
                        })),
                )
                .children(menu)
                .into_any_element(),
        );
        out
    }

    // A load that failed: the error and Retry.
    pub(super) fn failed(&self, e: String, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let retry = kit::button("fn-retry", "Retry", &c).on_click(cx.listener(|f, _, _, cx| f.load(cx)));
        kit::failed(e, Some(retry), &c)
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
        let detail = self.detail.is_some();
        let views = self.seg("fn-view", &VIEWS, self.view, |f, v, cx| f.set_view(v, cx), cx);
        let actions = self.actions_el(cx);
        let body = self.body_el(window, cx);
        let note = self.note.clone().map(|n| {
            let close = kit::icon_button("fn-note-close", "close", &c).on_click(cx.listener(|f, _, _, cx| {
                f.note = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        let stale = self.stale().map(|e| self.failed(e, cx));
        let as_of = (self.view == "markets")
            .then(|| self.world.data.as_ref().and_then(super::world::markets_as_of))
            .flatten()
            .map(|t| format!("As of {}", when(t)))
            .or_else(|| Some("Markets, investments and your own finances".to_string()));
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(kit::title_bar("Finance", as_of, &c).children(actions))
            .child(views);
        div()
            .id("finance")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .size_full()
            .child(if detail {
                kit::page("finance-detail", kit::column().children(stale).child(body))
                    .track_scroll(self.detail_scroll.show(
                        self.detail.as_deref().unwrap_or_default(),
                        self.stock.data.is_some() || self.instrument.data.is_some(),
                    ))
                    .into_any_element()
            } else {
                let page = kit::page("finance-scroll", kit::body().children(stale).child(body));
                kit::held(head, page.track_scroll(&self.scroll)).into_any_element()
            })
            .children(note)
    }
}
