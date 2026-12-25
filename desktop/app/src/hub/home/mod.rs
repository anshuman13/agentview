// The Home page over the hub copy: what needs you, what is next, the rest of today in time order with one column for the
// times and checks, the chats that finished, the Slack brief and the chats that run. Plan your day and an opened morning brief are cards between
// them. Rows that open a task or meeting go to its page.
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

use super::Hub;
use super::meetings::rules::people_of;
use super::plan::{Span, minutes_text};
use super::rows::{key, meeting_title};
use super::setup::Setup;
use super::summary::Summary;
use super::tasks::actions::{self, Deed};
use super::tasks::parts::task_title;
use super::tasks::when::due_when;
use crate::format::plural;
use crate::needs::Needs;
use crate::page_text::{self, PageText};
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{at_time, clock, day_start, local, now_ms};
use rules::{SOON, TASK_SECTIONS, TodayEntry, has_time, label, morning_lines, task_rows};
use today::{Today, all_day, brief_now, due_of, propose, span_of, today};

actions!(home, [TickTask]);

pub const CONTEXT: &str = "Home";
const SEEN_FILE: &str = "gpui-home.json";
const NO_TIME: &str = "No time left for it";
// How long the line at the foot stands.
const NOTE_FOR: Duration = Duration::from_secs(8);
const TIME_W: Pixels = px(44.);
// What stands before every title in Today: the column of the times, then that of the checks beside a time.
const LEAD_W: Pixels = px(70.);
const TODAY_INSET: Pixels = px(96.);

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("d", TickTask, Some("Home && !Input"))]);
}

// A task was ticked: its line and the changes Undo takes back, for the shell to show.
pub struct Ticked(pub Deed);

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
    // The line at the foot, and what takes it away.
    note: Option<(String, Task<()>)>,
    scroll: ScrollHandle,
    _subs: [Subscription; 4],
    _tick: Entity<Every>,
}

impl EventEmitter<Go> for Home {}
impl EventEmitter<Ticked> for Home {}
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

    fn say(&mut self, note: String, cx: &mut Context<Self>) {
        let leaves = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(NOTE_FOR).await;
            let _ = this.update(cx, |h, cx| {
                h.note = None;
                cx.notify();
            });
        });
        self.note = Some((note, leaves));
        cx.notify();
    }

    fn start_plan(&mut self, cx: &mut Context<Self>) {
        let t = self.now(cx);
        let plan = propose(&t.meetings_today, &t.todo, now_ms());
        if plan.is_empty() {
            self.say("No estimated task fits the free time today".into(), cx);
            self.plan = None;
        } else {
            self.plan = Some(plan);
            self.scroll.set_offset(point(px(0.), px(0.)));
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
        self.say(format!("Planned {}", plural(take.len(), "task")), cx);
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

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let t = self.now(cx);
        let next = t.next_meeting.iter().filter_map(|k| t.meetings.get(k));
        let next = next.chain(t.next_task.iter().filter_map(|k| t.tasks.get(k)));
        let rows = t.entries.iter().flat_map(|e| match e {
            TodayEntry::Late { key } | TodayEntry::Task { key } => vec![t.tasks.get(key)],
            TodayEntry::Meeting { key } => vec![t.meetings.get(key)],
            TodayEntry::Fold { keys } => keys.iter().map(|k| t.tasks.get(k)).collect(),
            TodayEntry::Brief | TodayEntry::More { .. } => Vec::new(),
        });
        PageText::new("Home")
            .line(&t.headline)
            .list("Next", next.map(page_text::row))
            .list("Today", rows.flatten().map(page_text::row))
            .fact(
                "Morning brief",
                self.reading
                    .iter()
                    .map(|b| text(b, "text"))
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
    }

    pub fn bridge_state(&self, cx: &App) -> serde_json::Value {
        let t = self.now(cx);
        json!({
            "next": [t.next_meeting, t.next_task],
            "entries": t.entries,
            "briefs": t.briefs.len(),
            "headline": t.headline,
            "reading": self.reading.len(),
            "plan": self.plan.as_ref().map(|p| p.iter().map(|(k, s)| json!([k, clock(s.0), clock(s.1)])).collect::<Vec<_>>()),
            "note": self.note.as_ref().map(|n| &n.0),
        })
    }
}

fn time_col(t: String, c: &Colors) -> Div {
    div()
        .flex_none()
        .w(TIME_W)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(t)
}

fn lead(first: impl IntoElement, check: Option<Stateful<Div>>) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_8)
        .w(LEAD_W)
        .child(div().flex_none().w(TIME_W).child(first))
        .children(check)
}

fn web_link(m: &Row) -> Option<String> {
    let url = text(m, "calendar_url");
    (url.starts_with("https://") || url.starts_with("http://")).then(|| url.to_string())
}

// How long a meeting is, or that it lasts all day.
fn length(span: Span) -> String {
    match (span.1 - span.0) / 60_000 {
        _ if all_day(span) => "All day".into(),
        ..=0 => String::new(),
        n @ 1..=59 => format!("{n} min"),
        n => minutes_text(n),
    }
}

impl Home {
    fn check(id: impl Into<ElementId>, r: &Row, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let r = r.clone();
        div()
            .id(id)
            .flex_none()
            .child(kit::check(false, c))
            .on_click(cx.listener(move |h, _, _, cx| {
                cx.stop_propagation();
                h.tick(&r, cx);
            }))
    }

    fn tick(&mut self, r: &Row, cx: &mut Context<Self>) {
        let deed = actions::done(r, self.hub.read(cx).rows("items"), now_ms());
        self.hub.update(cx, |hub, cx| hub.apply(&deed.changes, cx));
        cx.emit(Ticked(deed));
    }

    // A task's row: Enter or a click opens it, and `d` ticks it while it has the keys.
    fn task_row(id: impl Into<ElementId>, r: &Row, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let (ticked, open) = (r.clone(), r.clone());
        kit::stop(kit::row(id, c), c, cx)
            .on_action(cx.listener(move |h, _: &TickTask, _, cx| h.tick(&ticked, cx)))
            .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenTask(open.clone()))))
    }

    // Setup and syncs that fail, asks from Slack, then the chats that wait or failed.
    fn needs_you(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let mut rows = self.setup.update(cx, |s, cx| s.row_els(cx));
        rows.extend(self.summary.update(cx, |s, cx| s.asks_row(cx)));
        let (calls, more) = self.needs.update(cx, |n, cx| n.call_rows(cx));
        rows.extend(calls);
        if rows.is_empty() {
            return None;
        }
        let head = kit::section("Needs you", &c);
        Some(kit::group(head, kit::list(rows, kit::LEAD_INSET, &c)).children(more))
    }

    fn next_meeting(&self, m: &Row, now: i64, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let (starts, ends) = span_of(m);
        let live = starts <= now;
        let at = if live {
            format!("Live until {}", clock(ends))
        } else if starts - now <= SOON {
            format!("Starts in {} min", (starts - now + 59_999) / 60_000)
        } else if ends <= starts {
            clock(starts)
        } else {
            format!("{}-{}", clock(starts), clock(ends))
        };
        let people = Some(people_of(m).len()).filter(|n| *n > 0);
        let people = people.map(|n| {
            if n == 1 {
                "1 person".to_string()
            } else {
                format!("{n} people")
            }
        });
        let meta = [at].into_iter().chain(people).collect::<Vec<_>>().join(" · ");
        let join = web_link(m).map(|url| {
            // The plan's Accept all is the filled button while the plan is open.
            let join = if self.plan.is_none() {
                kit::primary("next-join", "Join", "play", &c)
            } else {
                kit::action("next-join", "Join", "play", &c)
            };
            join.on_click(move |_, _, cx| {
                cx.stop_propagation();
                cx.open_url(&url);
            })
        });
        let tone = if live { c.ok } else { c.fg_muted };
        let k = key(m);
        kit::stop(kit::row("next-meeting", &c), &c, cx)
            .child(
                div()
                    .flex()
                    .flex_none()
                    .w(px(18.))
                    .justify_center()
                    .child(kit::icon("calendar", px(16.), tone)),
            )
            .child(kit::lines(meeting_title(m), Some(meta), &c))
            .children(join)
            .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenMeeting(k.clone()))))
            .into_any_element()
    }

    fn next_task(r: &Row, t: &Today, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let risk = t.risk.contains(&key(r)).then(|| NO_TIME.to_string());
        Self::task_row("next-task", r, &c, cx)
            .child(Self::check("next-done", r, &c, cx))
            .child(kit::lines(task_title(r), risk, &c))
            .children(due_of(r).map(|at| kit::end(clock(at), c.fg_muted)))
            .into_any_element()
    }

    fn next(&self, t: &Today, now: i64, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let meeting = t.next_meeting.as_ref().and_then(|k| t.meetings.get(k));
        let task = t.next_task.as_ref().and_then(|k| t.tasks.get(k));
        let mut rows = Vec::new();
        rows.extend(meeting.map(|m| self.next_meeting(m, now, cx)));
        rows.extend(task.map(|r| Self::next_task(r, t, cx)));
        (!rows.is_empty()).then(|| kit::group(kit::section("Next", &c), kit::list(rows, kit::LEAD_INSET, &c)))
    }

    fn entry(i: usize, e: &TodayEntry, t: &Today, now: i64, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let opens = || kit::icon("chevron-right", px(14.), c.fg_muted);
        let el = match e {
            TodayEntry::Brief => {
                let briefs = t.briefs.clone();
                kit::stop(kit::row("brief", &c), &c, cx)
                    .child(lead(kit::icon("sparkle", px(16.), c.fg_muted), None))
                    .child(kit::lines("Morning brief", Some(t.headline.clone()), &c))
                    .child(opens())
                    .on_click(cx.listener(move |h, _, _, cx| h.read_briefs(briefs.clone(), cx)))
            }
            TodayEntry::Fold { keys } => kit::stop(kit::row(("fold", i), &c), &c, cx)
                .child(lead(kit::icon("warning", px(16.), c.err), None))
                .child(kit::lines(format!("{} overdue", keys.len()), None, &c))
                .child(opens())
                .on_click(cx.listener(|h, _, _, cx| h.go(Page::Tasks, cx))),
            TodayEntry::Meeting { key } => {
                let m = t.meetings.get(key)?;
                let span = span_of(m);
                let start = if all_day(span) { String::new() } else { clock(span.0) };
                let live = span.0 <= now && !all_day(span);
                let k = key.clone();
                kit::stop(kit::row(("meeting", i), &c), &c, cx)
                    .child(lead(time_col(start, &c), None))
                    .child(kit::lines(meeting_title(m), None, &c))
                    .child(if live {
                        kit::pill("Live", c.ok)
                    } else {
                        kit::end(length(span), c.fg_muted)
                    })
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenMeeting(k.clone()))))
            }
            TodayEntry::Late { key } | TodayEntry::Task { key } => {
                let r = t.tasks.get(key)?;
                let due = due_of(r);
                let late = due.filter(|_| matches!(e, TodayEntry::Late { .. }));
                let late = late.map(|at| due_when(if has_time(due) { at } else { day_start(at) }, now));
                let time = due.filter(|_| late.is_none() && has_time(due)).map(clock);
                let check = Self::check(("done", i), r, &c, cx);
                let risk = t.risk.contains(key).then(|| NO_TIME.to_string());
                Self::task_row(("task", i), r, &c, cx)
                    .child(match time {
                        Some(time) => lead(time_col(time, &c), Some(check)),
                        None => lead(check, None),
                    })
                    .child(kit::lines(task_title(r), risk, &c))
                    .children(late.map(|s| kit::end(s, c.err)))
            }
            TodayEntry::More { .. } => return None,
        };
        Some(el.into_any_element())
    }

    // The rest of the day; None when nothing is left of it.
    fn today_list(t: &Today, now: i64, cx: &mut Context<Self>) -> Option<Div> {
        if t.entries.is_empty() {
            return None;
        }
        let c = Theme::of(cx).c;
        let rows: Vec<AnyElement> = t
            .entries
            .iter()
            .enumerate()
            .filter_map(|(i, e)| Self::entry(i, e, t, now, cx))
            .collect();
        let more = t.entries.iter().find_map(|e| match e {
            TodayEntry::More { count } => Some(
                div().flex().child(
                    kit::stop(kit::more_link("more", format!("{count} more in Tasks"), &c), &c, cx)
                        .on_click(cx.listener(|h, _, _, cx| h.go(Page::Tasks, cx))),
                ),
            ),
            _ => None,
        });
        let list = (!rows.is_empty()).then(|| kit::list(rows, TODAY_INSET, &c));
        Some(
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_8)
                .child(kit::section("Today", &c))
                .children(list)
                .children(more),
        )
    }

    fn plan_card(&self, t: &Today, cx: &mut Context<Self>) -> Option<Div> {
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

    fn morning_card(&self, now: i64, cx: &mut Context<Self>) -> Option<Div> {
        // One left open overnight is yesterday's.
        let today = day_start(now);
        let reading: Vec<&Row> = self
            .reading
            .iter()
            .filter(|b| at_time(b.get("from_at")).is_none_or(|t| t >= today))
            .collect();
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
                    h.reading.clear();
                    cx.notify();
                })),
        );
        Some(kit::group(
            head,
            kit::card(&c).p(px(16.)).gap(px(20.)).children(sections),
        ))
    }
}

impl Render for Home {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let t = self.now(cx);
        let date = local(now).strftime("%A %-d %B").to_string();
        let plan = (!t.todo.is_empty()).then(|| {
            kit::button("plan-day", "Plan your day", &c).on_click(cx.listener(|h, _, _, cx| h.start_plan(cx)))
        });
        let top = kit::title_bar(date, None, &c).children(plan);
        let note = self.note.as_ref().map(|n| n.0.clone()).map(|n| {
            let close = kit::icon_button("home-note-close", "close", &c).on_click(cx.listener(|h, _, _, cx| {
                h.note = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        let parts = [
            self.next(&t, now, cx),
            self.morning_card(now, cx),
            Self::today_list(&t, now, cx),
        ];
        let day: Vec<Div> = parts.into_iter().flatten().collect();
        let summary = self.summary.update(cx, |s, cx| s.home_card(cx));
        // Not before the hub copy was read.
        let read = self.hub.read(cx).stamp().0 > 0;
        let empty = (day.is_empty() && summary.is_none() && read).then(|| {
            let text = "Meetings from your calendar and tasks due today show here";
            self.hub
                .read(cx)
                .empty_state("calendar", "Nothing planned for today", text, &c)
        });
        let page = kit::page(
            "home",
            kit::body()
                .children(self.plan_card(&t, cx))
                .children(self.needs_you(cx))
                .children(day)
                .children(empty)
                .children(self.needs.update(cx, |n, cx| n.finished_group(cx)))
                .children(summary)
                .children(self.needs.update(cx, |n, cx| n.running_group(cx))),
        );
        let page = kit::held(top, page.track_scroll(&self.scroll));
        keys::over(div().id("home-page"), CONTEXT, Some(&self.scroll))
            .track_focus(&self.focus)
            .size_full()
            .child(kit::noted(page, note))
    }
}
