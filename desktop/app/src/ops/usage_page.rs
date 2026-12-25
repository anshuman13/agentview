// The Usage page: per Claude account or Codex, the limit meters with the pace of each, the last 7 days' peaks, and the
// tokens per day, which open in place.
use gpui_kit::prelude::*;
use gpui_kit::*;
use jiff::tz::TimeZone;
use serde_json::{Value, json};

use super::data::{UsageAccount, UsageReport};
use super::usage::{self, TOKEN_KINDS};
use crate::finance::view::nb;
use crate::format::plural;
use crate::net::Api;
use crate::page_text::PageText;
use crate::shell::history::{Spot, Top};
use crate::theme::chart::{self, Series};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{clock, day_start, day_text, now_ms, week_day};

// "At this pace full at 18:40", or "on Thu 24 Dec" when that is another day.
fn pace_text(full: i64, now: i64) -> String {
    if day_start(full) == day_start(now) {
        format!("At this pace full at {}", clock(full))
    } else {
        format!("At this pace full on {}", week_day(full, now))
    }
}

pub struct UsagePage {
    api: Api,
    pub focus: FocusHandle,
    pub report: Option<UsageReport>,
    pub error: Option<String>,
    pub busy: bool,
    pub pick: String,
    pub tokens_open: bool,
    // All the days of the open tokens, not only the last ones.
    all_days: bool,
    scroll: ScrollHandle,
    // The day the 7 days' chart points at.
    chart: Entity<chart::Cursor>,
}

impl UsagePage {
    pub fn new(api: Api, cx: &mut Context<Self>) -> Self {
        Self {
            api,
            focus: cx.focus_handle(),
            report: None,
            error: None,
            busy: false,
            pick: String::new(),
            tokens_open: false,
            all_days: false,
            scroll: ScrollHandle::new(),
            chart: chart::cursor(cx),
        }
    }

    pub fn load(&mut self, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        cx.notify();
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.usage() }).await;
            let _ = this.update(cx, |p, cx| {
                p.busy = false;
                match got {
                    Ok(r) => {
                        p.report = Some(r);
                        p.error = None;
                    }
                    Err(e) => p.error = Some(e),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn account(&self) -> Option<&UsageAccount> {
        usage::account_of(&self.report.as_ref()?.accounts, &self.pick)
    }

    // Where it is scrolled to, for Back and Forward.
    pub fn place(&self) -> Spot {
        Spot::new(&[], Top::of(&self.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self) -> PageText {
        let page = PageText::new("Usage");
        let Some(a) = self.account() else { return page };
        let limits = usage::limit_rows(a.latest.as_ref(), now_ms());
        page.on(&a.name)
            .list("Limits", limits.iter().map(|r| format!("{}: {}", r.label, r.text)))
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "accounts": self.report.as_ref().map(|r| r.accounts.iter().map(|a| &a.account).collect::<Vec<_>>()),
            "account": self.account().map(|a| &a.account),
            "limits": self.account().map(|a| usage::limit_rows(a.latest.as_ref(), now_ms()).into_iter().map(|r| r.label).collect::<Vec<_>>()),
            "tokens": self.tokens_open,
            "busy": self.busy,
            "error": self.error,
        })
    }

    fn picker(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let accounts = &self.report.as_ref()?.accounts;
        if accounts.len() < 2 {
            return None;
        }
        let current = self.account().map(|a| a.account.clone()).unwrap_or_default();
        let items: Vec<_> = accounts
            .iter()
            .map(|a| {
                let id = a.account.clone();
                kit::seg_item(
                    SharedString::from(format!("usage-pick-{id}")),
                    a.name.clone(),
                    id == current,
                    &c,
                )
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.pick = id.clone();
                    (p.tokens_open, p.all_days) = (false, false);
                    cx.notify();
                }))
            })
            .collect();
        Some(div().flex().child(kit::segmented(items, &c)))
    }

    // Each limit as a card row: the label and the percent, a meter, then the pace when it is too fast and the reset.
    fn limits_el(a: &UsageAccount, c: &Colors) -> Div {
        let now = now_ms();
        let rows = usage::limit_rows(a.latest.as_ref(), now);
        if rows.is_empty() {
            return kit::empty("No limits sampled yet", c);
        }
        let rows = rows
            .into_iter()
            .map(|r| {
                let fill = if r.pct >= 90.0 {
                    c.err
                } else if r.pct >= 70.0 {
                    c.warn
                } else {
                    c.primary
                };
                let pace = r.full.map(|at| pace_text(at, now));
                let text: Vec<String> = pace.into_iter().chain([r.text]).filter(|t| !t.is_empty()).collect();
                let text = text.join(" · ");
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_6)
                    .px(kit::ROW_PAD)
                    .py(tokens::SPACE_12)
                    .child(
                        div()
                            .flex()
                            .items_baseline()
                            .gap(tokens::SPACE_8)
                            .child(div().flex_1().text_color(c.fg_strong).child(r.label))
                            .child(
                                div()
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(c.fg_strong)
                                    .child(format!("{}%", r.pct)),
                            ),
                    )
                    .child(
                        div().h(px(6.)).w_full().rounded_full().bg(c.border).child(
                            div()
                                .h_full()
                                .rounded_full()
                                .bg(fill)
                                .w(relative((r.pct / 100.0).clamp(0.0, 1.0) as f32)),
                        ),
                    )
                    .when(!text.is_empty(), |d| {
                        d.child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(text))
                    })
                    .into_any_element()
            })
            .collect();
        kit::list(rows, kit::ROW_PAD, c)
    }

    fn week_el(&self, a: &UsageAccount, c: &Colors) -> Option<Div> {
        let (five, week) = usage::day_peaks(&a.series, now_ms(), &TimeZone::system());
        if five.is_empty() && week.is_empty() {
            return None;
        }
        // The limits above say what is used now, these the highest of a day.
        let series = [("Highest 5-hour", c.chart1, five), ("Highest weekly", c.chart6, week)]
            .into_iter()
            .filter(|(_, _, points)| !points.is_empty())
            // An overrun limit is full, not outside the chart.
            .map(|(name, color, points)| Series::new(name, color, points.into_iter().map(|(d, v)| (d, v.min(100.0)))))
            .collect();
        Some(kit::group(
            kit::section("Last 7 days", c),
            chart::chart("usage-week", &self.chart, series, |n| format!("{}%", nb(n, 0, 0))).within(0.0, 100.0),
        ))
    }

    // The tokens as one row; open, the days and the sum per kind stand under it.
    fn tokens_el(&self, a: &UsageAccount, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let open = self.tokens_open;
        let total: f64 = usage::token_totals(&a.days).iter().map(|(_, v)| v).sum();
        let sub = format!("{} in the last {}", usage::tokens(total), plural(a.days.len(), "day"));
        let head = kit::stop(kit::row("usage-tokens", &c), &c, cx)
            .child(kit::lines("Tokens per day", Some(sub), &c))
            .child(kit::icon(
                if open { "chevron-down" } else { "chevron-right" },
                px(14.),
                c.fg_muted,
            ))
            .on_click(cx.listener(|p, _, _, cx| {
                p.tokens_open = !p.tokens_open;
                p.all_days = false;
                cx.notify();
            }));
        let head = kit::round_ends(head, true, !open);
        kit::card(&c)
            .child(head)
            .children(open.then(|| self.days_el(a, &c, cx)))
            .children(open.then(|| Self::kinds_el(a, &c)))
    }

    // A bar per day, the newest first.
    fn days_el(&self, a: &UsageAccount, c: &Colors, cx: &mut Context<Self>) -> Div {
        let now = now_ms();
        let bars = usage::day_bars(&a.days);
        let n = bars.len();
        let shown = if self.all_days { n } else { n.min(kit::FOLD) };
        let max = bars.iter().map(|b| b.total).fold(0.0, f64::max);
        let lines = bars.into_iter().rev().take(shown).map(|b| {
            let share = if max > 0.0 { (b.total / max) as f32 } else { 0.0 };
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .h(px(20.))
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(div().w(px(56.)).flex_none().child(day_text(&b.day, now)))
                .child(
                    div().flex().flex_1().items_center().h(px(12.)).child(
                        div()
                            .h(px(10.))
                            .when(share > 0.0, |d| d.min_w(px(4.)))
                            .rounded_full()
                            .bg(c.primary)
                            .w(relative(share)),
                    ),
                )
                .child(
                    div()
                        .flex_none()
                        .w(px(64.))
                        .text_right()
                        .text_color(c.fg)
                        .child(usage::tokens(b.total)),
                )
        });
        let more = (shown < n).then(|| {
            kit::show_all("usage-all-days", n, c)
                .pl(kit::ROW_PAD)
                .on_click(cx.listener(|p, _, _, cx| {
                    p.all_days = true;
                    cx.notify();
                }))
        });
        div()
            .flex()
            .flex_col()
            .border_t_1()
            .border_color(c.border)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_4)
                    .px(kit::ROW_PAD)
                    .py(tokens::SPACE_12)
                    .children(lines),
            )
            .children(more)
    }

    // The sum of all days per kind of token.
    fn kinds_el(a: &UsageAccount, c: &Colors) -> Div {
        let totals = usage::token_totals(&a.days);
        let kinds = TOKEN_KINDS.iter().zip(totals).map(|((_, label), (_, v))| {
            div()
                .flex()
                .items_center()
                .h(px(28.))
                .child(div().flex_1().text_color(c.fg).child(*label))
                .child(div().text_color(c.fg_muted).child(usage::tokens(v)))
        });
        div()
            .flex()
            .flex_col()
            .px(kit::ROW_PAD)
            .py(tokens::SPACE_8)
            .border_t_1()
            .border_color(c.border)
            .text_size(tokens::TEXT_SMALL)
            .children(kinds)
    }
}

impl Render for UsagePage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let a = self.account().cloned();
        let many = self.report.as_ref().is_some_and(|r| r.accounts.len() > 1);
        // With more than one the picker says whose it is.
        let sub = a.as_ref().filter(|_| !many).map(|a| a.name.clone());
        let head = kit::title_bar("Usage", sub, &c).children(self.picker(cx));
        let failed = self.error.clone().map(|e| {
            let retry = kit::button("usage-retry", "Retry", &c).on_click(cx.listener(|p, _, _, cx| p.load(cx)));
            let what = if self.report.is_some() { "refresh" } else { "load" };
            kit::failed(format!("Could not {what} usage: {e}"), Some(retry), &c)
        });
        let waits = self.report.is_none() && failed.is_none();
        let col = kit::body()
            .children(failed)
            .when(waits, |d| d.child(kit::loading("usage-loading", 4)));
        let col = match &a {
            Some(a) => col
                .child(kit::group(kit::section("Limits", &c), Self::limits_el(a, &c)))
                .children(self.week_el(a, &c))
                .when(!a.days.is_empty(), |d| d.child(self.tokens_el(a, cx))),
            None if self.report.is_some() => col.child(kit::empty("No accounts are signed in", &c)),
            None => col,
        };
        let page = kit::page("usage-scroll", col).track_scroll(&self.scroll);
        keys::over(div().id("usage-page"), "Usage", Some(&self.scroll))
            .track_focus(&self.focus)
            .size_full()
            .child(kit::held(head, page))
    }
}
