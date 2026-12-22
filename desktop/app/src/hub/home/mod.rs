// The Home page: what needs you and what runs, then the Today list (morning brief, overdue, meetings, tasks in time order), the morning brief card and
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
use super::setup::Setup;
use super::summary::Summary;
use super::tasks::actions;
use super::time::{at_time, clock, today_at, when};
use super::{Hub, now_ms};
use crate::needs::Needs;
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use rules::{TASK_SECTIONS, TodayEntry, label, morning_lines, plural, task_rows};
use today::{Today, brief_now, propose, today};

const SEEN_FILE: &str = "gpui-home.json";

// Asks the shell to show another page.
pub struct Go(pub Page);

// Opens one meeting on the Meetings page, by its row key.
pub struct OpenMeeting(pub String);

// Opens one task's sheet on the Tasks page.
pub struct OpenTask(pub Row);

pub struct Home {
    pub focus: FocusHandle,
    hub: Entity<Hub>,
    needs: Entity<Needs>,
    setup: Entity<Setup>,
    summary: Entity<Summary>,
    seen_path: PathBuf,
    // Morning briefs opened here, by profile:id; their Today row leaves for good.
    seen: Vec<String>,
    reading: Vec<Row>,
    plan: Option<Vec<(String, Span)>>,
    note: Option<String>,
    scroll: ScrollHandle,
    _subs: [Subscription; 4],
    _tick: Entity<Every>,
}

impl EventEmitter<Go> for Home {}
impl EventEmitter<OpenMeeting> for Home {}
impl EventEmitter<OpenTask> for Home {}

impl Home {
    pub fn new(
        hub: Entity<Hub>,
        (needs, setup, summary): (Entity<Needs>, Entity<Setup>, Entity<Summary>),
        dir: PathBuf,
        cx: &mut Context<Self>,
    ) -> Self {
        let seen_path = dir.join(SEEN_FILE);
        let seen = std::fs::read_to_string(&seen_path)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| serde_json::from_value(v["seen"].clone()).ok())
            .unwrap_or_default();
        let tick = wake::every(Duration::from_secs(60), Scope::Page(Page::Home), cx, |_, cx| {
            cx.notify()
        });
        Self {
            focus: cx.focus_handle(),
            _subs: [
                cx.observe(&hub, |_, _, cx| cx.notify()),
                cx.observe(&needs, |_, _, cx| cx.notify()),
                cx.observe(&setup, |_, _, cx| cx.notify()),
                cx.observe(&summary, |_, _, cx| cx.notify()),
            ],
            hub,
            needs,
            setup,
            summary,
            seen_path,
            seen,
            reading: Vec::new(),
            plan: None,
            note: None,
            scroll: ScrollHandle::new(),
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

    // Where it is scrolled to, for Back and Forward.
    pub fn place(&self) -> Spot {
        Spot::new(&[], Top::of(&self.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        spot.top.put(&self.scroll);
        cx.notify();
        true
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

fn greeting(now: i64) -> &'static str {
    match super::time::hour_minute(now).0 {
        5..=11 => "Good morning",
        12..=17 => "Good afternoon",
        _ => "Good evening",
    }
}

// The fixed-width time column that leads a meeting row.
fn time_col(t: String, c: &Colors) -> Div {
    div()
        .flex_none()
        .w(px(44.))
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(t)
}

fn link_button(id: &'static str, label: String, icon_name: &'static str, c: &Colors) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_4)
        .h(px(24.))
        .px(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.accent)
        .hover(|d| d.bg(c.list_hover))
        .child(kit::icon(icon_name, px(13.), c.accent))
        .child(label)
}

impl Home {
    // `blue` is true until a row has taken the page's one primary button.
    fn entry(
        &self,
        i: usize,
        e: &TodayEntry,
        t: &Today,
        now: i64,
        blue: &mut bool,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let el =
            match e {
                TodayEntry::Fold { keys } => kit::stop(kit::row(("fold", i), &c), &c, cx)
                    .child(kit::tile("warning", c.err))
                    .child(kit::lines(
                        format!("{} overdue", keys.len()),
                        Some("Open Tasks to go through them".into()),
                        &c,
                    ))
                    .child(kit::pill("Overdue", c.err))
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
                    let meta = soon.map_or_else(
                        || format!("{} - {}", clock(starts), clock(ends)),
                        |n| format!("Starts in {n} min"),
                    );
                    kit::stop(kit::row(("meeting", i), &c), &c, cx)
                        .child(time_col(clock(starts), &c))
                        .child(div().flex_none().w(px(3.)).h(px(30.)).rounded_full().bg(if live {
                            c.ok
                        } else {
                            c.accent
                        }))
                        .child(kit::lines(meeting_title(m), Some(meta), &c))
                        .when(live, |d| d.child(kit::pill("Live", c.ok)))
                        .when_some(link.filter(|_| !live && soon.is_some()), |d, url| {
                            let join = if std::mem::take(blue) {
                                kit::primary(("join", i), "Join", "play", &c)
                            } else {
                                kit::button(("join", i), "Join", &c)
                            };
                            d.child(join.on_click(move |_, _, cx| {
                                cx.stop_propagation();
                                cx.open_url(&url);
                            }))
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
                    let (done, open) = (r.clone(), r.clone());
                    kit::stop(kit::row(("task", i), &c), &c, cx)
                        .child(
                            div()
                                .id(("done", i))
                                .flex_none()
                                .child(kit::check(false, &c))
                                .on_click(cx.listener(move |h, _, _, cx| {
                                    cx.stop_propagation();
                                    let deed = actions::done(&done, h.hub.read(cx).rows("items"), now_ms());
                                    h.hub.update(cx, |hub, cx| hub.apply(&deed.changes, cx));
                                })),
                        )
                        .child(kit::lines(shown_title(&r), meta, &c))
                        .when(late, |d| d.child(kit::pill("Overdue", c.err)))
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenTask(open.clone()))))
                        .into_any_element()
                }
                TodayEntry::Brief | TodayEntry::More { .. } | TodayEntry::Undated { .. } => return None,
            };
        Some(el)
    }

    fn today_list(&self, t: &Today, now: i64, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let folded: Option<Vec<Row>> = t.entries.iter().find_map(|e| match e {
            TodayEntry::Fold { keys } => Some(keys.iter().filter_map(|k| t.tasks.get(k).cloned()).collect()),
            _ => None,
        });
        let head = kit::section("Today", &c)
            .children(t.done_text.clone())
            .when_some(folded, |d, rows| {
                d.child(
                    link_button(
                        "move-overdue",
                        format!("Move {} overdue to today", rows.len()),
                        "arrow-up",
                        &c,
                    )
                    .on_click(cx.listener(move |h, _, _, cx| h.move_to_today(rows.clone(), cx))),
                )
            })
            .child(
                link_button("plan-day", "Plan your day".into(), "sparkle", &c)
                    .on_click(cx.listener(|h, _, _, cx| h.start_plan(cx))),
            );
        let mut blue = self.plan.is_none();
        let rows: Vec<AnyElement> = t
            .entries
            .iter()
            .enumerate()
            .filter_map(|(i, e)| self.entry(i, e, t, now, &mut blue, cx))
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
                kit::more_link(("count", i), s, &c)
                    .on_click(cx.listener(|h, _, _, cx| h.go(Page::Tasks, cx)))
                    .into_any_element()
            })
            .collect();
        let body = if rows.is_empty() {
            kit::empty("Nothing planned for today", &c)
        } else {
            kit::list(rows, kit::LEAD_INSET, &c)
        };
        kit::group(head, body).when(!counts.is_empty(), |d| {
            d.child(div().flex().gap(tokens::SPACE_8).children(counts))
        })
    }

    fn plan_card(&self, t: &Today, cx: &mut Context<Self>) -> Option<Div> {
        let plan = self.plan.as_ref()?;
        let c = Theme::of(cx).c;
        let all: Vec<String> = plan.iter().map(|p| p.0.clone()).collect();
        let rows: Vec<AnyElement> = plan
            .iter()
            .enumerate()
            .map(|(i, (k, span))| {
                let title = t.tasks.get(k).map(shown_title).unwrap_or_default();
                let one = vec![k.clone()];
                kit::still_row(("slot", i))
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

    // The unread brief as a tinted card that opens it.
    fn brief_card(&self, t: &Today, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        if t.briefs.is_empty() || !self.reading.is_empty() {
            return None;
        }
        let c = Theme::of(cx).c;
        let briefs = t.briefs.clone();
        Some(
            div()
                .id("brief")
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .p(px(16.))
                .rounded(tokens::R_CARD)
                .border_1()
                .border_color(c.border_card)
                .cursor_pointer()
                .hover(|d| d.opacity(0.9))
                .child(kit::tile("sparkle", c.accent))
                .child(kit::lines(
                    div()
                        .text_size(tokens::TEXT_HEADLINE)
                        .font_weight(FontWeight::MEDIUM)
                        .child("Morning brief"),
                    Some(t.headline.clone()),
                    &c,
                ))
                .child(div().text_size(tokens::TEXT_SMALL).text_color(c.accent).child("Read"))
                .child(kit::icon("chevron-right", px(14.), c.accent))
                .on_click(cx.listener(move |h, _, _, cx| h.read_briefs(briefs.clone(), cx))),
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
                    h.reading.clear();
                    cx.notify();
                })),
        );
        Some(kit::group(
            head,
            kit::card(&c)
                .p(px(16.))
                .gap(px(20.))
                .border_color(c.accent.opacity(0.35))
                .children(sections),
        ))
    }
}

impl Render for Home {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let t = self.now(cx);
        let tasks = t
            .entries
            .iter()
            .filter(|e| matches!(e, TodayEntry::Task { .. } | TodayEntry::Late { .. }))
            .count();
        let meetings = t
            .entries
            .iter()
            .filter(|e| matches!(e, TodayEntry::Meeting { .. }))
            .count();
        let sub = match (tasks, meetings) {
            (0, 0) => "Nothing scheduled yet".to_string(),
            (n, 0) => format!("{} for today", plural(n, "task")),
            (0, m) => format!("{} today", plural(m, "meeting")),
            (n, m) => format!("{} and {} today", plural(n, "task"), plural(m, "meeting")),
        };
        let date = super::time::local(now).strftime("%A %-d %B").to_string().to_uppercase();
        let top = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .child(
                div()
                    .text_size(tokens::TEXT_META)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.accent)
                    .child(date),
            )
            .child(kit::title_bar(greeting(now), Some(sub), &c));
        let note = self.note.clone().map(|n| {
            let close = kit::icon_button("home-note-close", "close", &c).on_click(cx.listener(|h, _, _, cx| {
                h.note = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        let summary = self.summary.clone();
        let note = note.or_else(|| summary.update(cx, |s, cx| s.note_el(cx)));
        let slack = summary.update(cx, |s, cx| s.home_card(cx));
        let page = kit::page(
            "home",
            kit::body()
                .children(self.needs.read(cx).shows().then(|| self.needs.clone()))
                .children(self.setup.read(cx).shows().then(|| self.setup.clone()))
                .children(self.brief_card(&t, cx))
                .children(self.morning_card(now, cx))
                .children(self.plan_card(&t, cx))
                .child(self.today_list(&t, now, cx))
                .children(slack),
        );
        let page = kit::held(top, page.track_scroll(&self.scroll));
        keys::over(div().id("home-page"), "Home", Some(&self.scroll))
            .track_focus(&self.focus)
            .size_full()
            .child(kit::noted(page, note))
    }
}
