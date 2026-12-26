// The morning brief, which Home shows until you start the day, the cards that only the brief has, and the plan for the
// free time on All of today.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::Value;

use super::first::{Kind, Need, OFFLINE};
use super::list::lined;
use super::rules::{CHATS, Line, last_read, left, lines, nothing_waits, together};
use super::today::{Today, span_of};
use super::top::{Look, fault_words, foot, is_fault, plain, press, small, words};
use super::trouble::CALENDAR;
use super::{Home, OpenTask, View};
use crate::hub::rows::meeting_title;
use crate::hub::tasks::actions::{Deed, due_patch};
use crate::hub::tasks::parts::task_title;
use crate::hub::undo::Change;
use crate::needs::Call;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{at_hour, at_time, clock, day_start, now_ms};

const HELLO: &str = "Good morning";
const NOON: i8 = 12;
const NOTICE_W: Pixels = px(220.);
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

    // The things of today's brief, until each is handled.
    pub(super) fn brief_lines(t: &Today) -> Vec<Line> {
        lines(t.briefs.iter().map(|b| text(b, "rows")))
    }

    // The brief as Home shows it until you start the day. None when the day has begun or there is no brief.
    pub(super) fn brief_page(&self, t: &Today, order: &[String], now: i64, cx: &mut Context<Self>) -> Option<Div> {
        let offline = order.first().is_some_and(|k| k == OFFLINE);
        if t.briefs.is_empty() || offline || self.kept.started == day_start(now) {
            return None;
        }
        let all = Self::brief_lines(t);
        if all.is_empty() {
            // An older hub gives no lines, though it has things to say.
            let quiet = t.briefs.iter().all(|b| matches!(text(b, "rows"), "" | "[]"));
            let shows = quiet && order.is_empty() && !t.day.is_empty() && now < at_hour(now, 0, NOON);
            return shows.then(|| Self::quiet_page(t, now, cx));
        }
        let waits = self.brief_chats(&all, now, cx);
        let ids: Vec<(String, String)> = waits.iter().map(|x| (x.chat.clone(), x.title.clone())).collect();
        let left = left(&all, |k| order.iter().any(|o| o == k), &ids);
        if left.is_empty() {
            return None;
        }
        let c = Theme::of(cx).c;
        let rows = left.iter().enumerate().map(|(i, l)| {
            // One chat that is left has its own card.
            let card = match &waits[..] {
                [one] if l.key == CHATS => format!("chat:{}", one.row),
                _ => l.key.clone(),
            };
            let row = keys::stop(kit::row(("home-brief", i), &c), &c, cx)
                .debug_selector(|| format!("home-brief-{i}"))
                .mx(-kit::ROW_PAD)
                .rounded(tokens::R_ROW)
                .child(two_lines(l, &c))
                .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                .on_click(cx.listener(move |h, _, window, cx| h.start(Some(card.clone()), window, cx)));
            lined(row, &c)
        });
        let rows: Vec<AnyElement> = rows.collect();
        let start = press("home-start", "Start", Look::Filled, false, &c, cx, |h, window, cx| {
            h.start(None, window, cx);
        });
        let page = div()
            .flex()
            .flex_col()
            .child(hello(&c))
            .children(self.not_read(now, &c, cx))
            .children(rows)
            .child(foot([start]));
        Some(page)
    }

    // While Home is read: the day is not started and has a brief, or it is morning and nothing was ever read here.
    pub(super) fn greets(&self, t: &Today, now: i64, cx: &App) -> bool {
        let hub = self.hub.read(cx);
        let blank = hub.synced_at.is_none() && hub.rows("items").is_empty() && hub.rows("briefs").is_empty();
        let brief = !Self::brief_lines(t).is_empty();
        self.kept.started != day_start(now) && (brief || (blank && now < at_hour(now, 0, NOON)))
    }

    fn quiet_page(t: &Today, now: i64, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let meetings = t.all.iter().map(|m| (meeting_title(m), span_of(m).0));
        let all = press(
            "home-all",
            "All of today",
            Look::Outlined,
            false,
            &c,
            cx,
            |h, window, cx| {
                h.start(None, window, cx);
                h.show(View::Today, window, cx);
            },
        );
        words(HELLO, nothing_waits(meetings, now), &c)
            .pt(tokens::SPACE_4)
            .child(foot([all]))
    }

    // The day begins, with the card `first` on top when one was clicked.
    fn start(&mut self, first: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let now = now_ms();
        self.kept.started = day_start(now);
        self.kept.save(now);
        self.chosen = first;
        self.show(View::Now, window, cx);
    }

    // What could not be read, so it may be missing from the brief, with the button that mends it.
    fn not_read(&self, now: i64, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let r = self.setup.read(cx).rows().iter().find(|r| is_fault(r))?.clone();
        let calendar = r.id.strip_prefix(CALENDAR).zip(self.checked(&r, cx));
        let (head, line) = match calendar {
            Some((profile, at)) => (
                last_read(profile, at, now),
                "A meeting made since then is missing here.".to_owned(),
            ),
            None => fault_words(&r, None),
        };
        let act = self.setup.update(cx, |s, cx| s.act_quiet(&r, c, cx));
        let notice = div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_12)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_ROW)
            .bg(c.field)
            .child(kit::icon("error", px(16.), c.err))
            .child(div().flex_1().min_w(NOTICE_W).text_color(c.fg_strong).child(head))
            .child(act);
        let line = (!line.is_empty()).then(|| small(line, c.fg_muted).pt(tokens::SPACE_6));
        Some(div().pb(tokens::SPACE_12).child(notice).children(line))
    }

    // The chats of the brief that still wait and were not put off.
    pub(super) fn brief_chats(&self, lines: &[Line], now: i64, cx: &App) -> Vec<Call> {
        let Some(line) = lines.iter().find(|l| l.key == CHATS) else {
            return Vec::new();
        };
        let calls = self.needs.read(cx).calls().unwrap_or_default();
        let away = |x: &Call| self.kept.away.get(&chat_key(x)).is_some_and(|t| *t > now);
        let one = |id: &String| calls.iter().find(|x| x.chat == *id && !away(x)).cloned();
        line.chats.iter().filter_map(one).collect()
    }

    // Gives what the brief names its place there. A task that is only due today is a card because the brief has it, and
    // several chats are one card.
    pub(super) fn by_brief(&self, needs: &mut Vec<Need>, t: &Today, now: i64, cx: &App) {
        let all = Self::brief_lines(t);
        let waits = self.brief_chats(&all, now, cx);
        for l in &all {
            if l.key == CHATS {
                if waits.len() > 1 {
                    let ours: Vec<String> = waits.iter().map(chat_key).collect();
                    needs.retain(|n| !ours.contains(&n.key));
                    needs.push(plain(CHATS.into(), Kind::Chat, 0));
                }
                let key = match &waits[..] {
                    [one] => chat_key(one),
                    _ => l.key.clone(),
                };
                place(needs, &key, l.n);
                continue;
            }
            let due = l.key.strip_prefix("task:").and_then(|k| t.tasks.get(k));
            // One that has its time is planned.
            let open = due.filter(|r| l.slot.is_none_or(|s| at_time(r.get("at")) != Some(s.0)));
            if open.is_some() && !needs.iter().any(|n| n.key == l.key) {
                needs.push(plain(l.key.clone(), Kind::Due, 0));
            }
            place(needs, &l.key, l.n);
        }
    }

    // A task of the brief that is due today.
    pub(super) fn due_top(&self, r: &Row, l: &Line, now: i64, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let title = task_title(r);
        let later = self.later("home-later", Vec::new(), title.clone(), vec![r.clone()], None, cx);
        let slot = l.slot.filter(|s| s.0 > now);
        let look = if slot.is_some() { Look::Plain } else { Look::Filled };
        let row = r.clone();
        let open = press("home-task", "Open", look, rests, c, cx, move |_, _, cx| {
            cx.emit(OpenTask(row.clone()));
        });
        let keep = slot.map(|(from, to)| {
            let (row, name) = (r.clone(), title.clone());
            let label = format!("Keep {} for it", clock(from));
            press("home-keep", label, Look::Filled, rests, c, cx, move |h, _, cx| {
                let patch = Value::Object(due_patch(Some(from), now_ms()));
                let deed = Deed {
                    said: format!("{} to {} is kept for {name}", clock(from), clock(to)),
                    changes: vec![Change::new("items", &row, patch)],
                };
                h.act(deed, cx);
            })
        });
        words(title, l.why.clone(), c).child(foot(later.into_iter().chain([open]).chain(keep)))
    }

    // Several chats of the brief at once.
    pub(super) fn chats_top(&self, waits: &[Call], now: i64, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let titles: Vec<&str> = waits.iter().map(|x| x.title.as_str()).collect();
        let at: Vec<i64> = waits.iter().map(|x| x.at).collect();
        let (head, line) = together(&titles, waits.iter().all(|x| x.question), &at, now);
        let ours = waits.iter().map(chat_key).collect();
        let later = self.later("home-later", ours, "The chats".into(), Vec::new(), None, cx);
        let first = waits.first().map(|x| x.row.clone()).unwrap_or_default();
        let open = press(
            "home-chat",
            "Open the first",
            Look::Filled,
            rests,
            c,
            cx,
            move |h, _, cx| {
                h.needs.update(cx, |n, cx| n.open(&first, cx));
            },
        );
        words(head, line, c).child(foot(later.into_iter().chain([open])))
    }
}

pub(super) fn hello(c: &Colors) -> Div {
    kit::title(HELLO, c).pt(tokens::SPACE_4).pb(tokens::SPACE_8)
}

fn chat_key(x: &Call) -> String {
    format!("chat:{}", x.row)
}

fn place(needs: &mut [Need], key: &str, n: usize) {
    if let Some(need) = needs.iter_mut().find(|x| x.key == key) {
        need.brief = Some(n);
    }
}

// A thing and why it matters today, in full.
fn two_lines(l: &Line, c: &Colors) -> Div {
    let why = (!l.why.is_empty()).then(|| small(l.why.clone(), c.fg_muted));
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .py(tokens::SPACE_4)
        .child(div().text_color(c.fg_strong).child(l.title.clone()))
        .children(why)
}
