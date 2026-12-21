// The Usage page: per Claude account or Codex, the limit meters, the last 7 days' peaks and tokens per day.
use gpui_kit::prelude::*;
use gpui_kit::*;
use jiff::tz::TimeZone;
use serde_json::{Value, json};

use super::data::{UsageAccount, UsageReport};
use super::usage::{self, TOKEN_KINDS};
use crate::finance::page;
use crate::hub::now_ms;
use crate::net::Api;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

pub struct UsagePage {
    api: Api,
    pub focus: FocusHandle,
    pub report: Option<UsageReport>,
    pub error: Option<String>,
    pub busy: bool,
    pub pick: String,
    pub tokens_open: bool,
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
                page::seg_item(
                    SharedString::from(format!("usage-pick-{id}")),
                    a.name.clone(),
                    id == current,
                    &c,
                )
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.pick = id.clone();
                    p.tokens_open = false;
                    cx.notify();
                }))
            })
            .collect();
        Some(div().flex().child(page::seg_track(items, &c)))
    }

    // Web's Meter: the label and the percent on one line, a 4px track, then the reset time.
    fn limits_el(a: &UsageAccount, c: &Colors) -> Div {
        let rows = usage::limit_rows(a.latest.as_ref(), now_ms());
        if rows.is_empty() {
            return page::empty_line("No limits sampled yet", c);
        }
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .px(page::INSET)
            .children(rows.into_iter().map(|r| {
                let fill = if r.pct >= 90.0 {
                    c.err
                } else if r.pct >= 70.0 {
                    c.warn
                } else {
                    c.accent_fill
                };
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_4)
                    .child(
                        div()
                            .flex()
                            .gap(tokens::SPACE_8)
                            .child(div().flex_1().text_color(c.fg).child(r.label))
                            .child(div().text_color(c.fg_muted).child(format!("{}%", r.pct))),
                    )
                    .child(
                        div().h(px(4.)).w_full().rounded_full().bg(c.list_hover).child(
                            div()
                                .h_full()
                                .rounded_full()
                                .bg(fill)
                                .w(relative((r.pct / 100.0).clamp(0.0, 1.0) as f32)),
                        ),
                    )
                    .when(!r.text.is_empty(), |d| d.child(page::meta(r.text, c)))
            }))
    }

    fn week_el(a: &UsageAccount, c: &Colors) -> Option<Div> {
        let (five, week) = usage::day_peaks(&a.series, now_ms(), &TimeZone::system());
        if five.is_empty() && week.is_empty() {
            return None;
        }
        let m = page::marks(c);
        let series = vec![
            page::Series {
                label: "5-hour".into(),
                color: m.one,
                points: five,
            },
            page::Series {
                label: "Weekly".into(),
                color: m.six,
                points: week,
            },
        ]
        .into_iter()
        .filter(|s| !s.points.is_empty())
        .collect();
        Some(
            page::section(page::section_head("usage-week", "Last 7 days", None, None, None, c)).child(
                page::line_chart(series, Some(0.0), |n| format!("{}%", usage::jround(n)), long_day, c),
            ),
        )
    }

    fn tokens_el(&self, a: &UsageAccount, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let totals = usage::token_totals(&a.days);
        let kinds = TOKEN_KINDS.iter().zip(totals).map(|((_, label), (_, v))| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .h(tokens::H_NAV)
                .px(page::INSET)
                .child(div().flex_1().text_color(c.fg_muted).child(label.to_string()))
                .child(div().text_color(c.fg).child(usage::tokens(v)))
        });
        let bars = usage::day_bars(&a.days);
        let max = bars.iter().map(|b| b.total).fold(0.0, f64::max);
        let grid = page::marks(&c).grid;
        let lines = bars.into_iter().rev().map(|b| {
            let day = b
                .day
                .parse::<jiff::civil::Date>()
                .map(|d| d.strftime("%-d %b").to_string())
                .unwrap_or(b.day);
            let share = if max > 0.0 { (b.total / max) as f32 } else { 0.0 };
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .h(px(18.))
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg)
                .child(div().w(px(96.)).flex_none().child(day))
                .child(
                    div()
                        .flex()
                        .flex_1()
                        .items_center()
                        .h(px(16.))
                        .child(div().w(px(1.)).h_full().bg(grid))
                        .child(
                            div()
                                .h(px(12.))
                                .rounded_r(tokens::R_CONTROL)
                                .bg(c.accent_fill)
                                .w(relative(share)),
                        ),
                )
                .child(div().flex_none().child(usage::tokens(b.total)))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .pt(tokens::SPACE_8)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(c.fg)
                    .child(
                        page::icon_button("usage-back", "arrow-left", &c).on_click(cx.listener(|p, _, _, cx| {
                            p.tokens_open = false;
                            cx.notify();
                        })),
                    )
                    .child(format!("Tokens per day, last {} days", a.days.len())),
            )
            .child(div().flex().flex_col().children(kinds))
            .child(div().flex().flex_col().gap(tokens::SPACE_2).children(lines))
    }
}

fn long_day(day: &str) -> String {
    day.parse::<jiff::civil::Date>()
        .map(|d| d.strftime("%b %-d, %Y").to_string())
        .unwrap_or_else(|_| day.to_string())
}

impl Render for UsagePage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let a = self.account().cloned();
        let head = page::header(None, "Usage", vec![], &c);
        let body = match (&a, &self.error, &self.report) {
            (_, Some(e), _) => page::empty_line(format!("Usage could not be loaded: {e}"), &c),
            (_, None, None) => page::empty_line("Loading usage…", &c),
            (None, None, Some(_)) => page::empty_line("No Claude accounts or Codex are signed in", &c),
            (Some(a), None, Some(_)) => {
                let single = self.report.as_ref().is_some_and(|r| r.accounts.len() == 1);
                let inner = if self.tokens_open {
                    self.tokens_el(a, cx)
                } else {
                    div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_16)
                        .pt(tokens::SPACE_8)
                        .child(Self::limits_el(a, &c))
                        .children(Self::week_el(a, &c))
                        .child(
                            page::nav_row("usage-tokens", "Tokens per day", false, &c)
                                .child(page::chevron(&c))
                                .on_click(cx.listener(|p, _, _, cx| {
                                    p.tokens_open = true;
                                    cx.notify();
                                })),
                        )
                };
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_16)
                    .children(self.picker(cx))
                    .when(single, |d| {
                        d.child(page::section_head("usage-name", &a.name, None, None, None, &c))
                    })
                    .child(inner)
            }
        };
        div()
            .id("usage-page")
            .track_focus(&self.focus)
            .flex()
            .flex_col()
            .size_full()
            .child(head)
            .child(
                div()
                    .id("usage-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .child(div().max_w(px(1152.)).px(page::INSET).pb(tokens::SPACE_24).child(body)),
            )
    }
}
