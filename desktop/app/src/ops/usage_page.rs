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
use crate::shell::history::{PageScroll, Spot};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

pub struct UsagePage {
    api: Api,
    pub focus: FocusHandle,
    pub report: Option<UsageReport>,
    pub error: Option<String>,
    pub busy: bool,
    pub pick: String,
    pub tokens_open: bool,
    scroll: PageScroll,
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
            scroll: PageScroll::default(),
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

    fn part(&self) -> &'static str {
        if self.tokens_open { "tokens" } else { "" }
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        let top = self.scroll.at(self.part());
        if self.tokens_open {
            Spot::new(&["tokens"], top)
        } else {
            Spot::new(&[], top)
        }
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        self.tokens_open = spot.parts() == ["tokens"];
        self.scroll.put(self.part(), spot.top);
        cx.notify();
        true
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
                    p.tokens_open = false;
                    cx.notify();
                }))
            })
            .collect();
        Some(div().flex().child(kit::segmented(items, &c)))
    }

    // Each limit as a card row: the label and the percent, a meter, then the reset time.
    fn limits_el(a: &UsageAccount, c: &Colors) -> Div {
        let rows = usage::limit_rows(a.latest.as_ref(), now_ms());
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
                    .when(!r.text.is_empty(), |d| {
                        d.child(div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(r.text))
                    })
                    .into_any_element()
            })
            .collect();
        kit::list(rows, kit::ROW_PAD, c)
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
        Some(kit::group(
            kit::section("Last 7 days", c),
            kit::card(c).p(tokens::SPACE_16).child(page::line_chart(
                series,
                Some(0.0),
                |n| format!("{}%", usage::jround(n)),
                page::long_day,
                c,
            )),
        ))
    }

    fn tokens_el(&self, a: &UsageAccount, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let totals = usage::token_totals(&a.days);
        let kinds = TOKEN_KINDS
            .iter()
            .zip(totals)
            .map(|((_, label), (_, v))| {
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .h(px(40.))
                    .px(kit::ROW_PAD)
                    .child(div().flex_1().text_color(c.fg_strong).child(label.to_string()))
                    .child(div().text_color(c.fg_muted).child(usage::tokens(v)))
                    .into_any_element()
            })
            .collect();
        let bars = usage::day_bars(&a.days);
        let max = bars.iter().map(|b| b.total).fold(0.0, f64::max);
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
                .gap(tokens::SPACE_12)
                .h(px(20.))
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(div().w(px(56.)).flex_none().child(day))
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
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(kit::group(
                kit::section("Totals", &c),
                kit::list(kinds, kit::ROW_PAD, &c),
            ))
            .child(kit::group(
                kit::section(format!("Last {} days", a.days.len()), &c),
                kit::card(&c).p(tokens::SPACE_16).gap(tokens::SPACE_4).children(lines),
            ))
    }
}

impl Render for UsagePage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let a = self.account().cloned();
        let many = self.report.as_ref().is_some_and(|r| r.accounts.len() > 1);
        let sub = match &a {
            Some(a) if self.tokens_open => Some(format!("Tokens per day, {}", a.name)),
            Some(_) if many => Some("Plan limits and token use per account".to_string()),
            Some(a) => Some(a.name.clone()),
            None => None,
        };
        let mut head = kit::title_bar(if self.tokens_open { "Tokens" } else { "Usage" }, sub, &c);
        let mut col = kit::body();
        let failed = self.error.clone().map(|e| {
            let retry = kit::button("usage-retry", "Retry", &c).on_click(cx.listener(|p, _, _, cx| p.load(cx)));
            let what = if self.report.is_some() { "refresh" } else { "load" };
            kit::failed(format!("Could not {what} usage: {e}"), Some(retry), &c)
        });
        match (&a, &self.error, &self.report) {
            (_, Some(_), None) => col = col.children(failed),
            (_, None, None) => col = col.child(kit::empty("Loading usage…", &c)),
            (None, _, Some(_)) => col = col.child(kit::empty("No accounts are signed in", &c)),
            (Some(a), _, Some(_)) => {
                if self.tokens_open {
                    let back = kit::action("usage-back", "Usage", "arrow-left", &c)
                        .ml(px(-8.))
                        .on_click(cx.listener(|p, _, _, cx| {
                            p.tokens_open = false;
                            cx.notify();
                        }));
                    head = div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_8)
                        .child(div().flex().child(back))
                        .child(head.children(self.picker(cx)));
                    col = col.children(failed).child(self.tokens_el(a, cx));
                } else {
                    head = head.children(self.picker(cx));
                    col = col.children(failed);
                    let tokens_row = kit::row("usage-tokens", &c)
                        .child(kit::tile("graph", c.accent))
                        .child(kit::lines(
                            "Tokens per day",
                            Some(format!("Last {} days by kind", a.days.len())),
                            &c,
                        ))
                        .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                        .on_click(cx.listener(|p, _, _, cx| {
                            p.tokens_open = true;
                            cx.notify();
                        }));
                    col = col
                        .child(kit::group(kit::section("Limits", &c), Self::limits_el(a, &c)))
                        .children(Self::week_el(a, &c))
                        .child(kit::list(vec![tokens_row.into_any_element()], kit::LEAD_INSET, &c));
                }
            }
        }
        let id = if self.tokens_open {
            "usage-tokens-page"
        } else {
            "usage-page-list"
        };
        div()
            .id("usage-page")
            .track_focus(&self.focus)
            .size_full()
            .child(kit::held(
                head,
                kit::page(id, col).track_scroll(self.scroll.show(self.part(), self.report.is_some())),
            ))
    }
}
