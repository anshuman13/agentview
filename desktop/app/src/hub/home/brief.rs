// On All of today: the morning brief as it stands now, and the plan for the free time.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::text;

use super::Home;
use super::rules::{TASK_SECTIONS, label, morning_lines, task_rows};
use super::today::{Today, brief_now};
use crate::hub::tasks::parts::task_title;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{at_time, clock};

const TIME_W: Pixels = px(44.);

fn time_col(t: String, c: &Colors) -> Div {
    div()
        .flex_none()
        .w(TIME_W)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(t)
}

impl Home {
    pub(super) fn plan_card(&self, t: &Today, cx: &mut Context<Self>) -> Option<Div> {
        let plan = self.plan.as_ref()?;
        let c = Theme::of(cx).c;
        let all: Vec<String> = plan.iter().map(|p| p.0.clone()).collect();
        let rows: Vec<AnyElement> = plan
            .iter()
            .enumerate()
            .map(|(i, (k, span))| {
                let title = t.tasks.get(k).map(task_title).unwrap_or_default();
                let one = vec![k.clone()];
                let slot = one.clone();
                kit::stop(kit::still_row(("slot", i)), &c, cx)
                    // Enter presses Accept.
                    .on_click(cx.listener(move |h, ev, _, cx| {
                        if matches!(ev, ClickEvent::Keyboard(_)) {
                            h.accept(slot.clone(), cx);
                        }
                    }))
                    .child(time_col(clock(span.0), &c))
                    .child(kit::lines(
                        title,
                        Some(format!("{} - {}", clock(span.0), clock(span.1))),
                        &c,
                    ))
                    .child(
                        Button::new(("accept", i))
                            .label("Accept")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(move |h, _, _, cx| h.accept(one.clone(), cx))),
                    )
                    .into_any_element()
            })
            .collect();
        let head = kit::section("Plan your day", &c)
            .child(
                Button::new("accept-all")
                    .label("Accept all")
                    .primary()
                    .xsmall()
                    .on_click(cx.listener(move |h, _, _, cx| h.accept(all.clone(), cx))),
            )
            .child(
                Button::new("plan-close")
                    .label("Close")
                    .ghost()
                    .xsmall()
                    .on_click(cx.listener(|h, _, _, cx| {
                        h.plan = None;
                        cx.notify();
                    })),
            );
        Some(kit::group(head, kit::list(rows, px(70.), &c)))
    }

    pub(super) fn morning_card(&self, t: &Today, now: i64, cx: &mut Context<Self>) -> Option<Div> {
        let reading = if self.reading { &t.briefs[..] } else { &[] };
        if reading.is_empty() {
            return None;
        }
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let both = reading
            .iter()
            .map(|b| text(b, "profile"))
            .collect::<std::collections::HashSet<_>>()
            .len()
            > 1;
        let sections: Vec<Div> = reading
            .iter()
            .map(|b| {
                let (headline, rows) = brief_now(b, hub.rows("items"), hub.rows("meetings"), now);
                let profile = if text(b, "profile") == "work" {
                    "Work"
                } else {
                    "Personal"
                };
                let at = at_time(b.get("to_at"))
                    .map(|t| format!("At {}: ", clock(t)))
                    .unwrap_or_default();
                let mut lines: Vec<(String, String)> = morning_lines(&rows)
                    .into_iter()
                    .map(|(l, s)| (l.to_string(), s))
                    .collect();
                for s in TASK_SECTIONS {
                    let list = task_rows(&rows, s);
                    if !list.is_empty() {
                        let names: Vec<String> = list
                            .iter()
                            .map(|r| {
                                if r.meta.is_empty() {
                                    r.title.clone()
                                } else {
                                    format!("{} ({})", r.title, r.meta)
                                }
                            })
                            .collect();
                        lines.push((label(s).to_string(), names.join(", ")));
                    }
                }
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .text_size(tokens::TEXT_HEADLINE)
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .child(if both {
                                format!("{profile} · {headline}")
                            } else {
                                headline
                            }),
                    )
                    .when(!text(b, "text").is_empty(), |d| {
                        d.child(div().text_color(c.fg_muted).child(format!("{at}{}", text(b, "text"))))
                    })
                    .children(lines.into_iter().map(|(l, s)| {
                        div()
                            .flex()
                            .gap(tokens::SPACE_12)
                            .child(
                                div()
                                    .flex_none()
                                    .w(px(96.))
                                    .text_size(tokens::TEXT_SMALL)
                                    .text_color(c.fg_muted)
                                    .child(l),
                            )
                            .child(div().flex_1().min_w_0().child(s))
                    }))
            })
            .collect();
        let head = kit::section("Morning brief", &c).child(
            Button::new("brief-close")
                .label("Close")
                .ghost()
                .xsmall()
                .on_click(cx.listener(|h, _, _, cx| {
                    h.reading = false;
                    cx.notify();
                })),
        );
        Some(kit::group(
            head,
            kit::card(&c).p(px(16.)).gap(px(20.)).children(sections),
        ))
    }
}
