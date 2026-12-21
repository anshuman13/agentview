// The Home page: the Today list (morning brief, overdue, meetings, tasks in time order), the morning brief card and
// Plan your day, over the hub copy. Rows that open a task or meeting go to its page.
mod rules;
#[cfg(test)]
mod tests;
mod today;

use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Map, json};

use super::plan::Span;
use super::rows::{key, meeting_title, shown_title};
use super::time::{at_time, clock, today_at, when};
use super::{Hub, now_ms};
use crate::sidebar::Page;
use crate::theme::{Theme, tokens};
use rules::{TASK_SECTIONS, TodayEntry, label, morning_lines, plural, task_rows};
use today::{Today, brief_now, propose, today};

const SEEN_FILE: &str = "gpui-home.json";

// Asks the shell to show another page.
pub struct Go(pub Page);

// Opens one meeting on the Meetings page, by its row key.
pub struct OpenMeeting(pub String);

pub struct Home {
    hub: Entity<Hub>,
    seen_path: PathBuf,
    // Morning briefs opened here, by profile:id; their Today row leaves for good.
    seen: Vec<String>,
    reading: Vec<Row>,
    plan: Option<Vec<(String, Span)>>,
    note: Option<String>,
    _sub: Subscription,
    _tick: Task<()>,
}

impl EventEmitter<Go> for Home {}
impl EventEmitter<OpenMeeting> for Home {}

impl Home {
    pub fn new(hub: Entity<Hub>, dir: PathBuf, cx: &mut Context<Self>) -> Self {
        let seen_path = dir.join(SEEN_FILE);
        let seen = std::fs::read_to_string(&seen_path)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| serde_json::from_value(v["seen"].clone()).ok())
            .unwrap_or_default();
        let tick = cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_secs(60)).await;
                if this.update(cx, |_, cx| cx.notify()).is_err() {
                    break;
                }
            }
        });
        Self {
            _sub: cx.observe(&hub, |_, _, cx| cx.notify()),
            hub,
            seen_path,
            seen,
            reading: Vec::new(),
            plan: None,
            note: None,
            _tick: tick,
        }
    }

    fn now(&self, cx: &App) -> Today {
        let hub = self.hub.read(cx);
        today(
            hub.rows("items"),
            hub.rows("meetings"),
            hub.rows("briefs"),
            &self.seen,
            now_ms(),
        )
    }

    fn read_briefs(&mut self, briefs: Vec<Row>, cx: &mut Context<Self>) {
        let hub = self.hub.read(cx);
        let mornings: Vec<String> = hub
            .rows("briefs")
            .iter()
            .filter(|b| text(b, "kind") == "morning")
            .map(key)
            .collect();
        self.seen.retain(|k| mornings.contains(k));
        self.seen.extend(briefs.iter().map(key));
        let body = json!({ "seen": self.seen }).to_string();
        let _ = std::fs::write(&self.seen_path, body);
        self.reading = briefs;
        cx.notify();
    }

    fn edit(&mut self, row: &Row, patch: serde_json::Value, cx: &mut Context<Self>) {
        let Ok(patch) = serde_json::from_value::<Map<_, _>>(patch) else {
            return;
        };
        let row = row.clone();
        self.hub.update(cx, |h, cx| h.update(row, patch, cx));
    }

    fn move_to_today(&mut self, rows: Vec<Row>, cx: &mut Context<Self>) {
        let now = now_ms();
        for r in &rows {
            let at = today_at(at_time(r.get("at")), now);
            self.edit(r, json!({ "at": at, "rolls": null, "rolled_from": null }), cx);
        }
        self.note = Some(if rows.len() == 1 {
            "Moved to Today".into()
        } else {
            format!("Moved {} to Today", rows.len())
        });
        cx.notify();
    }

    fn start_plan(&mut self, cx: &mut Context<Self>) {
        let t = self.now(cx);
        let plan = propose(&t.meetings_today, &t.todo, now_ms());
        if plan.is_empty() {
            self.note = Some("No estimated task fits the free time today".into());
            self.plan = None;
        } else {
            self.plan = Some(plan);
        }
        cx.notify();
    }

    fn accept(&mut self, keys: Vec<String>, cx: &mut Context<Self>) {
        let Some(plan) = self.plan.take() else {
            return;
        };
        let t = self.now(cx);
        let (take, left): (Vec<_>, Vec<_>) = plan.into_iter().partition(|p| keys.contains(&p.0));
        for (k, span) in &take {
            if let Some(r) = t.tasks.get(k) {
                self.edit(r, json!({ "at": span.0 }), cx);
            }
        }
        self.note = Some(format!("Planned {}", plural(take.len(), "task")));
        self.plan = (!left.is_empty()).then_some(left);
        cx.notify();
    }

    fn go(&mut self, page: Page, cx: &mut Context<Self>) {
        cx.emit(Go(page));
    }

    pub fn bridge_state(&self, cx: &App) -> serde_json::Value {
        let t = self.now(cx);
        json!({
            "entries": t.entries,
            "done": t.done_text,
            "briefs": t.briefs.len(),
            "headline": t.headline,
            "reading": self.reading.len(),
            "plan": self.plan.as_ref().map(|p| p.iter().map(|(k, s)| json!([k, clock(s.0), clock(s.1)])).collect::<Vec<_>>()),
            "note": self.note,
        })
    }
}

fn row(id: impl Into<ElementId>, c: &crate::theme::tokens::Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .min_h(tokens::ROW_H)
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .hover(|d| d.bg(c.list_hover))
        .cursor_pointer()
}

fn lines(title: String, meta: Option<String>, c: &crate::theme::tokens::Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .child(
            div()
                .text_color(c.fg_strong)
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .child(title),
        )
        .children(meta.map(|m| {
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .child(m)
        }))
}

fn badge(text: &'static str, tone: Hsla) -> Div {
    div()
        .flex_none()
        .px(tokens::SPACE_6)
        .rounded(tokens::R_CONTROL)
        .border_1()
        .border_color(tone)
        .text_size(tokens::TEXT_META)
        .text_color(tone)
        .child(text)
}

fn header(label: &'static str, c: &crate::theme::tokens::Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_HEADER)
        .px(tokens::SPACE_8)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .child(div().flex_1().child(label.to_uppercase()))
}

impl Home {
    fn entry(&self, i: usize, e: &TodayEntry, t: &Today, now: i64, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let el =
            match e {
                TodayEntry::Brief => {
                    let briefs = t.briefs.clone();
                    row(("brief", i), &c)
                        .child(lines(
                            "Morning brief".into(),
                            Some(t.headline.clone()).filter(|h| !h.is_empty()),
                            &c,
                        ))
                        .on_click(cx.listener(move |h, _, _, cx| h.read_briefs(briefs.clone(), cx)))
                        .into_any_element()
                }
                TodayEntry::Fold { keys } => row(("fold", i), &c)
                    .child(lines(
                        format!("{} overdue", keys.len()),
                        Some("Open Tasks to go through them".into()),
                        &c,
                    ))
                    .child(badge("Overdue", c.err))
                    .on_click(cx.listener(|h, _, _, cx| h.go(Page::Tasks, cx)))
                    .into_any_element(),
                TodayEntry::Meeting { key } => {
                    let m = t.meetings.get(key)?;
                    let starts = at_time(m.get("starts_at")).unwrap_or(0);
                    let ends = at_time(m.get("ends_at")).unwrap_or(starts);
                    let live = starts <= now && ends > now;
                    let link = Some(text(m, "calendar_url"))
                        .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
                        .map(str::to_string);
                    let left = starts - now;
                    let soon = link
                        .as_ref()
                        .and_then(|_| (left > 0 && left <= 600_000).then(|| (left + 59_999) / 60_000));
                    let meta = soon.map_or_else(|| clock(starts), |n| format!("Starts in {n} min"));
                    row(("meeting", i), &c)
                        .child(lines(meeting_title(m), Some(meta), &c))
                        .when(live, |d| d.child(badge("Live", c.ok)))
                        .when_some(link.filter(|_| !live && soon.is_some()), |d, url| {
                            d.child(Button::new(("join", i)).label("Join").primary().xsmall().on_click(
                                move |_, _, cx| {
                                    cx.stop_propagation();
                                    cx.open_url(&url);
                                },
                            ))
                        })
                        .on_click(cx.listener({
                            let k = key.clone();
                            move |_, _, _, cx| cx.emit(OpenMeeting(k.clone()))
                        }))
                        .into_any_element()
                }
                TodayEntry::Late { key } | TodayEntry::Task { key } => {
                    let r = t.tasks.get(key)?.clone();
                    let late = matches!(e, TodayEntry::Late { .. });
                    let meta = t
                        .risk
                        .get(key)
                        .cloned()
                        .or_else(|| at_time(r.get("at")).map(|a| when(a, now)));
                    let done = r.clone();
                    row(("task", i), &c)
                        .child(
                            div()
                                .id(("done", i))
                                .flex_none()
                                .size(px(14.))
                                .rounded_full()
                                .border_1()
                                .border_color(c.border_strong)
                                .hover(|d| d.border_color(c.accent))
                                .on_click(cx.listener(move |h, _, _, cx| {
                                    cx.stop_propagation();
                                    h.edit(&done, json!({ "status": "done" }), cx);
                                })),
                        )
                        .child(lines(shown_title(&r), meta, &c))
                        .when(late, |d| d.child(badge("Overdue", c.err)))
                        .on_click(cx.listener(|h, _, _, cx| h.go(Page::Tasks, cx)))
                        .into_any_element()
                }
                TodayEntry::More { .. } | TodayEntry::Undated { .. } => return None,
            };
        Some(el)
    }

    fn today_list(&self, t: &Today, now: i64, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let folded: Option<Vec<Row>> = t.entries.iter().find_map(|e| match e {
            TodayEntry::Fold { keys } => Some(keys.iter().filter_map(|k| t.tasks.get(k).cloned()).collect()),
            _ => None,
        });
        let head = header("Today", &c)
            .when_some(folded, |d, rows| {
                d.child(
                    Button::new("move-overdue")
                        .label(format!("Move {} overdue to today", rows.len()))
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(move |h, _, _, cx| h.move_to_today(rows.clone(), cx))),
                )
            })
            .children(t.done_text.clone())
            .child(
                Button::new("plan-day")
                    .label("Plan your day")
                    .ghost()
                    .xsmall()
                    .on_click(cx.listener(|h, _, _, cx| h.start_plan(cx))),
            );
        let rows: Vec<AnyElement> = t
            .entries
            .iter()
            .enumerate()
            .filter_map(|(i, e)| self.entry(i, e, t, now, cx))
            .collect();
        let counts: Vec<AnyElement> = t
            .entries
            .iter()
            .filter_map(|e| match e {
                TodayEntry::More { count } => Some(format!("{count} more in Tasks")),
                TodayEntry::Undated { count } => Some(format!("{count} without a date")),
                _ => None,
            })
            .enumerate()
            .map(|(i, s)| {
                div()
                    .id(("count", i))
                    .cursor_pointer()
                    .text_color(c.accent)
                    .child(s)
                    .on_click(cx.listener(|h, _, _, cx| h.go(Page::Tasks, cx)))
                    .into_any_element()
            })
            .collect();
        div()
            .flex()
            .flex_col()
            .child(head)
            .children(rows)
            .when(!counts.is_empty(), |d| {
                d.child(
                    div()
                        .flex()
                        .gap(tokens::SPACE_12)
                        .px(tokens::SPACE_8)
                        .pt(tokens::SPACE_4)
                        .text_size(tokens::TEXT_SMALL)
                        .children(counts),
                )
            })
            .when(t.empty(), |d| {
                d.child(
                    div()
                        .px(tokens::SPACE_8)
                        .py(tokens::SPACE_12)
                        .text_color(c.fg_muted)
                        .child("Nothing for today"),
                )
            })
    }

    fn plan_card(&self, t: &Today, cx: &mut Context<Self>) -> Option<Div> {
        let plan = self.plan.as_ref()?;
        let c = Theme::of(cx).c;
        let all: Vec<String> = plan.iter().map(|p| p.0.clone()).collect();
        let rows = plan.iter().enumerate().map(|(i, (k, span))| {
            let title = t.tasks.get(k).map(shown_title).unwrap_or_default();
            let one = vec![k.clone()];
            row(("slot", i), &c)
                .child(lines(title, Some(format!("{} - {}", clock(span.0), clock(span.1))), &c))
                .child(
                    Button::new(("accept", i))
                        .label("Accept")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(move |h, _, _, cx| h.accept(one.clone(), cx))),
                )
        });
        Some(
            div()
                .flex()
                .flex_col()
                .pt(tokens::SPACE_16)
                .child(
                    header("Plan your day", &c).child(
                        Button::new("plan-close")
                            .label("Close")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|h, _, _, cx| {
                                h.plan = None;
                                cx.notify();
                            })),
                    ),
                )
                .children(rows)
                .child(
                    div().px(tokens::SPACE_8).pt(tokens::SPACE_4).child(
                        Button::new("accept-all")
                            .label("Accept all")
                            .primary()
                            .xsmall()
                            .on_click(cx.listener(move |h, _, _, cx| h.accept(all.clone(), cx))),
                    ),
                ),
        )
    }

    fn morning_card(&self, now: i64, cx: &mut Context<Self>) -> Option<Div> {
        if self.reading.is_empty() {
            return None;
        }
        let c = Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let both = self
            .reading
            .iter()
            .map(|b| text(b, "profile"))
            .collect::<std::collections::HashSet<_>>()
            .len()
            > 1;
        let sections: Vec<Div> = self
            .reading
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
                let mut lines: Vec<String> = morning_lines(&rows)
                    .into_iter()
                    .map(|(l, s)| format!("{l}: {s}"))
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
                        lines.push(format!("{}: {}", label(s), names.join(", ")));
                    }
                }
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .child(div().text_color(c.fg_strong).child(if both {
                        format!("{profile} · {headline}")
                    } else {
                        headline
                    }))
                    .when(!text(b, "text").is_empty(), |d| {
                        d.child(div().text_color(c.fg_muted).child(format!("{at}{}", text(b, "text"))))
                    })
                    .children(lines.into_iter().map(|l| div().child(format!("• {l}"))))
            })
            .collect();
        Some(
            div()
                .flex()
                .flex_col()
                .mt(tokens::SPACE_16)
                .rounded(tokens::R_DIALOG)
                .border_1()
                .border_color(c.border)
                .bg(c.surf_panel)
                .child(
                    header("Morning brief", &c).child(
                        Button::new("brief-close")
                            .label("Close")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|h, _, _, cx| {
                                h.reading.clear();
                                cx.notify();
                            })),
                    ),
                )
                .children(sections),
        )
    }
}

impl Render for Home {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let t = self.now(cx);
        let hub = self.hub.read(cx);
        let status = if !hub.ready || !hub.message.is_empty() {
            Some(hub.message.clone())
        } else {
            None
        };
        div().id("home").size_full().overflow_y_scroll().child(
            div()
                .flex()
                .flex_col()
                .max_w(px(720.))
                .mx_auto()
                .p(tokens::SPACE_16)
                .children(status.filter(|s| !s.is_empty()).map(|s| {
                    div()
                        .px(tokens::SPACE_8)
                        .pb(tokens::SPACE_8)
                        .text_color(c.fg_muted)
                        .child(s)
                }))
                .children(self.note.clone().map(|n| {
                    div()
                        .id("home-note")
                        .px(tokens::SPACE_8)
                        .pb(tokens::SPACE_8)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(n)
                        .on_click(cx.listener(|h, _, _, cx| {
                            h.note = None;
                            cx.notify();
                        }))
                }))
                .child(self.today_list(&t, now, cx))
                .children(self.plan_card(&t, cx))
                .children(self.morning_card(now, cx)),
        )
    }
}
