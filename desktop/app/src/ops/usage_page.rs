// The Usage page: per Claude account or Codex, the limit meters, the last 7 days' peaks and tokens per day.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use jiff::tz::TimeZone;
use serde_json::{Value, json};

use super::data::{UsageAccount, UsageReport};
use super::usage::{self, TOKEN_KINDS};
use super::{frame, header, row, tag};
use crate::finance::view::{error_line, group, line_chart, note, section};
use crate::hub::now_ms;
use crate::hub::wiki::index::small;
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
        let accounts = &self.report.as_ref()?.accounts;
        if accounts.len() < 2 {
            return None;
        }
        let current = self.account().map(|a| a.account.clone()).unwrap_or_default();
        let buttons = accounts.iter().map(|a| {
            let id = a.account.clone();
            let b = Button::new(SharedString::from(format!("usage-pick-{id}")))
                .label(a.name.clone())
                .xsmall();
            if id == current { b.primary() } else { b.ghost() }.on_click(cx.listener(move |p, _, _, cx| {
                p.pick = id.clone();
                p.tokens_open = false;
                cx.notify();
            }))
        });
        Some(
            div()
                .flex()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_12)
                .children(buttons),
        )
    }

    fn limits_el(a: &UsageAccount, c: &Colors) -> Div {
        let rows = usage::limit_rows(a.latest.as_ref(), now_ms());
        if rows.is_empty() {
            return note("No limits sampled yet", c);
        }
        group(rows.into_iter().map(|r| {
            let fill = if r.pct >= 90.0 {
                c.err
            } else if r.pct >= 70.0 {
                c.warn
            } else {
                c.accent
            };
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_8)
                .py(tokens::SPACE_6)
                .child(
                    div()
                        .flex()
                        .gap(tokens::SPACE_8)
                        .child(div().flex_1().text_color(c.fg_strong).child(r.label))
                        .child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(r.text))
                        .child(div().text_color(c.fg_strong).child(format!("{}%", r.pct))),
                )
                .child(
                    div().h(px(6.)).w_full().rounded(px(3.)).bg(c.border).child(
                        div()
                            .h_full()
                            .rounded(px(3.))
                            .bg(fill)
                            .w(relative((r.pct / 100.0).clamp(0.0, 1.0) as f32)),
                    ),
                )
        }))
    }

    fn week_el(a: &UsageAccount, c: &Colors) -> Option<Div> {
        let (five, week) = usage::day_peaks(&a.series, now_ms(), &TimeZone::system());
        if five.is_empty() && week.is_empty() {
            return None;
        }
        let chart = |label: &str, points: Vec<(String, f64)>, color: Hsla| {
            let last = points
                .last()
                .map(|p| format!("{}%", usage::jround(p.1)))
                .unwrap_or_default();
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .py(tokens::SPACE_4)
                .child(div().w(px(72.)).text_color(c.fg).child(label.to_string()))
                .child(line_chart(
                    points.into_iter().map(|p| p.1).collect(),
                    color,
                    px(320.),
                    px(40.),
                    vec![],
                ))
                .child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(last))
        };
        Some(group([
            section("Last 7 days", None, c),
            chart("5-hour", five, c.accent),
            chart("Weekly", week, c.agent),
        ]))
    }

    fn tokens_el(a: &UsageAccount, c: &Colors) -> Div {
        let totals = usage::token_totals(&a.days);
        let kinds = TOKEN_KINDS.iter().zip(totals).map(|((_, label), (_, v))| {
            row(
                SharedString::from(format!("usage-kind-{label}")),
                label.to_string(),
                String::new(),
                vec![tag(usage::tokens(v), c.fg)],
                c,
            )
        });
        let bars = usage::day_bars(&a.days);
        let max = bars.iter().map(|b| b.total).fold(0.0, f64::max);
        let lines = bars.into_iter().rev().map(|b| {
            let day = b
                .day
                .parse::<jiff::civil::Date>()
                .map(|d| d.strftime("%-d %b").to_string())
                .unwrap_or(b.day);
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .h(px(22.))
                .child(
                    div()
                        .w(px(56.))
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(day),
                )
                .child(div().flex_1().h(px(8.)).child(
                    div().h_full().rounded(px(2.)).bg(c.accent).w(relative(if max > 0.0 {
                        (b.total / max) as f32
                    } else {
                        0.0
                    })),
                ))
                .child(
                    div()
                        .w(px(56.))
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg)
                        .child(usage::tokens(b.total)),
                )
        });
        div()
            .child(group(kinds))
            .child(group([section(format!("Tokens per day, last {} days", a.days.len()), None, c)]).children(lines))
    }
}

impl Render for UsagePage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let a = self.account().cloned();
        let back = (self.tokens_open && a.is_some()).then(|| {
            small("usage-back", "←")
                .on_click(cx.listener(|p, _, _, cx| {
                    p.tokens_open = false;
                    cx.notify();
                }))
                .into_any_element()
        });
        let refresh = small("usage-refresh", if self.busy { "Loading…" } else { "Refresh" })
            .on_click(cx.listener(|p, _, _, cx| p.load(cx)))
            .into_any_element();
        let title = match (&a, self.tokens_open) {
            (Some(_), true) => "Tokens per day".to_string(),
            (Some(a), false) if self.report.as_ref().is_some_and(|r| r.accounts.len() == 1) => {
                format!("Usage · {}", a.name)
            }
            _ => "Usage".into(),
        };
        let head = header(back, title, vec![refresh], &c);
        let body = match (&a, &self.error, &self.report) {
            (_, Some(e), _) => div().child(error_line(format!("Usage could not be loaded: {e}"), &c)),
            (_, None, None) => note("Loading usage…", &c),
            (None, None, Some(_)) => note("No Claude accounts or Codex are signed in", &c),
            (Some(a), None, Some(_)) if self.tokens_open => Self::tokens_el(a, &c),
            (Some(a), None, Some(_)) => div()
                .children(self.picker(cx))
                .child(Self::limits_el(a, &c))
                .children(Self::week_el(a, &c))
                .child(group([row(
                    "usage-tokens",
                    "Tokens per day".into(),
                    String::new(),
                    vec![tag("›", c.fg_muted)],
                    &c,
                )
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .on_click(cx.listener(|p, _, _, cx| {
                    p.tokens_open = true;
                    cx.notify();
                }))])),
        };
        div()
            .id("usage-page")
            .track_focus(&self.focus)
            .size_full()
            .child(frame("usage-scroll", head, None, body, &c))
    }
}
