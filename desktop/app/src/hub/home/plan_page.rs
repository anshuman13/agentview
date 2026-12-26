// Plan your day, behind All of today: the tasks between the meetings, the question how long one takes, the page of one
// that is too long, and what saving them did.
use std::collections::HashMap;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::list::{column, lined, part, row};
use super::plan::{
    ASKED, DEFAULT_MIN, HOUR_MIN, Job, MINUTE, On, Plan, Slot, Span, fit_words, fits, long_row, not_saved,
};
use super::plan::{plan, short_length};
use super::rules::has_time;
use super::today::{Today, due_of, span_of, today};
use super::top::{Look, foot, press, small, words};
use super::{Home, OpenMeeting, OpenTask, Said, Ticked, View};
use crate::format::plural;
use crate::hub::plan::estimate_min;
use crate::hub::rows::{deleted, key, meeting_title};
use crate::hub::tasks::actions::{Deed, due_patch, reschedule};
use crate::hub::tasks::parts::{task_title, with_minutes};
use crate::hub::undo::Change;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{MORNING, at_hour, at_time, clock, day_end, day_start, now_ms};

const TIME_W: Pixels = px(44.);

// What was said on the page, which is over with the day, and what could not be saved.
#[derive(Default)]
pub struct Planning {
    day: i64,
    today: super::plan::Said,
    next: super::plan::Said,
    pub(super) failed: Vec<Change>,
}

impl Planning {
    fn said(&mut self, on: On) -> &mut super::plan::Said {
        let day = day_start(now_ms());
        if self.day != day {
            *self = Self { day, ..Self::default() };
        }
        match on {
            On::Today => &mut self.today,
            On::Tomorrow => &mut self.next,
        }
    }
}

// Something of the day that the plan goes around: a meeting, or a task that has its time on another day than today.
struct Around {
    span: Span,
    title: String,
    // The key of a meeting.
    meeting: Option<String>,
}

fn minutes_of(r: &Row) -> Option<i64> {
    estimate_min(text(r, "title"))
}

fn around(t: &Today, items: &[Row], day: i64) -> Vec<Around> {
    let end = day_end(day);
    let meetings = t.all.iter().map(|m| Around {
        span: span_of(m),
        title: meeting_title(m),
        meeting: Some(key(m)),
    });
    let open = |r: &&Row| !deleted(r) && text(r, "status") == "open" && !t.tasks.contains_key(&key(r));
    let tasks = items.iter().filter(open).filter_map(|r| {
        let at = due_of(r).filter(|at| has_time(Some(*at)))?;
        Some(Around {
            span: (at, at + minutes_of(r).unwrap_or(DEFAULT_MIN) * MINUTE),
            title: task_title(r),
            meeting: None,
        })
    });
    let on_day = |a: &Around| a.span.0 < end && a.span.1.max(a.span.0 + 1) > day_start(day);
    meetings.chain(tasks).filter(on_day).collect()
}

fn spans(list: &[Around]) -> Vec<Span> {
    list.iter().map(|a| a.span).collect()
}

impl View {
    pub(super) fn plans(self) -> Option<On> {
        match self {
            Self::Plan | Self::Long => Some(On::Today),
            Self::PlanNext | Self::LongNext => Some(On::Tomorrow),
            _ => None,
        }
    }
}

fn page_of(on: On) -> View {
    match on {
        On::Today => View::Plan,
        On::Tomorrow => View::PlanNext,
    }
}

impl Home {
    // The tasks of today in the order All of today has them.
    fn jobs(&self, t: &Today, on: On, now: i64) -> Vec<Job> {
        let d = &t.day;
        let all = d.late.iter().chain(&d.before).chain(&d.after).chain(&d.any);
        all.filter(|e| !e.meeting)
            .filter_map(|e| {
                let set = on == On::Today && has_time(Some(e.at)) && e.at >= day_start(now);
                let row = t.tasks.get(&e.key)?;
                // One that got an hour of it still has that while it has the time.
                let hour = set && self.kept.has_hour(&e.key, e.at);
                Some(Job {
                    key: e.key.clone(),
                    at: set.then_some(e.at),
                    min: if hour { Some(HOUR_MIN) } else { minutes_of(row) },
                })
            })
            .collect()
    }

    fn planned(&self, t: &Today, on: On, now: i64, cx: &App) -> (Plan, Vec<Around>) {
        let day = on.day(now);
        let mut around = around(t, self.hub.read(cx).rows("items"), day);
        let none = super::plan::Said::default();
        let said = match on {
            _ if self.planning.day != day_start(now) => &none,
            On::Today => &self.planning.today,
            On::Tomorrow => &self.planning.next,
        };
        let plan = plan(&self.jobs(t, on, now), said, &spans(&around), day, now);
        around.retain(|a| a.span.1.max(a.span.0) > now);
        (plan, around)
    }

    // How many of today's tasks were taken out, which go to tomorrow.
    fn gone(&self, t: &Today, on: On, now: i64) -> usize {
        let said = &self.planning;
        let out = said.today.out.iter().filter(|k| t.tasks.contains_key(*k));
        if on == On::Today && said.day == day_start(now) {
            out.count()
        } else {
            0
        }
    }

    // From All of today: whoever was taken out before is asked about again.
    fn open_plan(&mut self, on: On, window: &mut Window, cx: &mut Context<Self>) {
        self.planning.said(on).out.clear();
        self.show(page_of(on), window, cx);
    }

    fn emit_back(text: String, back: impl Fn(&mut Self) + 'static, cx: &mut Context<Self>) {
        let home = cx.weak_entity();
        let back = move |cx: &mut App| {
            let _ = home.update(cx, |h, cx| {
                back(h);
                cx.notify();
            });
        };
        cx.emit(Said {
            text,
            back: Some(std::rc::Rc::new(back)),
        });
        cx.notify();
    }

    fn has_planned(&self, r: &Row) -> bool {
        at_time(r.get("at")).is_some_and(|at| self.kept.has_planned(&key(r), at))
    }

    fn leave_out(&mut self, r: &Row, on: On, cx: &mut Context<Self>) {
        let (k, name) = (key(r), task_title(r));
        // One that is saved has its time, also when it is an hour of a long one.
        let set = on == On::Today && self.has_planned(r);
        let said = self.planning.said(on);
        // An hour of a long one goes, and it is too long again.
        if let Some(i) = said.hours.iter().position(|x| *x == k && !set) {
            said.hours.remove(i);
            let back = move |h: &mut Self| h.planning.said(on).hours.push(k.clone());
            return Self::emit_back(format!("{name} is left out"), back, cx);
        }
        said.out.push(k.clone());
        let back = move |h: &mut Self| h.planning.said(on).out.retain(|x| *x != k);
        Self::emit_back(format!("{name} is left out"), back, cx);
    }

    fn take_hour(&mut self, k: String, on: On, window: &mut Window, cx: &mut Context<Self>) {
        self.planning.said(on).hours.push(k.clone());
        let now = now_ms();
        let (plan, _) = self.planned(&self.now(cx), on, now, cx);
        let at = plan.slots.iter().find(|s| s.key == k).map(|s| s.at);
        let said = format!("1 hour is in the plan at {}", clock(at.unwrap_or(now)));
        let back = move |h: &mut Self| h.planning.said(on).hours.retain(|x| *x != k);
        Self::emit_back(said, back, cx);
        self.show(page_of(on), window, cx);
    }

    fn say_length(&mut self, r: &Row, min: i64, cx: &mut Context<Self>) {
        let title = match text(r, "title") {
            "" => task_title(r),
            title => title.to_owned(),
        };
        self.edit(r, json!({ "title": with_minutes(&title, Some(min)) }), cx);
        cx.notify();
    }

    // Saves the times that were on the page. Who is not for today goes to tomorrow, without a time.
    fn put_in(&mut self, slots: &[Slot], on: On, window: &mut Window, cx: &mut Context<Self>) {
        let now = now_ms();
        let t = self.now(cx);
        let edit = |k: &str, at: i64| {
            let r = t.tasks.get(k).filter(|r| at_time(r.get("at")) != Some(at))?;
            Some(Change::new("items", r, Value::Object(due_patch(Some(at), now))))
        };
        let out = match on {
            On::Today => std::mem::take(&mut self.planning.today.out),
            On::Tomorrow => Vec::new(),
        };
        let times = slots.iter().filter_map(|s| edit(&s.key, s.at));
        let gone = out.iter().filter_map(|k| edit(k, at_hour(now, 1, MORNING)));
        let changes: Vec<Change> = times.chain(gone).collect();
        let hours = &self.planning.said(on).hours;
        let hours: HashMap<String, i64> = slots
            .iter()
            .filter(|s| hours.contains(&s.key))
            .map(|s| (s.key.clone(), s.at))
            .collect();
        let had = |(k, r): (&String, &Row)| Some((k.clone(), at_time(r.get("at"))?));
        let had: HashMap<String, i64> = t.tasks.iter().filter_map(had).collect();
        self.kept.put_hours(&had, hours);
        if on == On::Today {
            // One that had its time before the plan does not count, as it has it after Undo too.
            let new = |s: &&Slot| changes.is_empty() || changes.iter().any(|c| key(&c.row) == s.key);
            let planned = slots.iter().filter(|s| new(s) || self.kept.has_planned(&s.key, s.at));
            let planned = planned.map(|s| (s.key.clone(), s.at)).collect();
            self.kept.put_planned(&had, planned);
        }
        self.kept.save(now);
        self.save_plan(changes, slots.len(), on, cx);
        self.show(View::Today, window, cx);
    }

    // `n` tasks have their time once all of `changes` are saved.
    fn save_plan(&mut self, changes: Vec<Change>, n: usize, on: On, cx: &mut Context<Self>) {
        self.planning.failed.clear();
        let end = day_end(now_ms());
        let is_for = move |c: &&Change| on == On::Tomorrow || at_time(c.patch.get("at")).is_some_and(|at| at < end);
        let saved = self.hub.update(cx, |h, cx| h.apply_each(changes, cx));
        cx.spawn(async move |this, cx| {
            let (done, failed) = saved.await;
            let _ = this.update(cx, |h, cx| {
                let n = n.saturating_sub(failed.iter().filter(is_for).count());
                let moved = done.iter().filter(|c| !is_for(c)).count();
                h.planning.failed = failed;
                if n + moved > 0 {
                    cx.emit(Ticked(Deed {
                        said: on.done(n, moved),
                        changes: done,
                    }));
                }
                cx.notify();
            });
        })
        .detach();
    }

    // Today as it was planned, with the times that could not be saved.
    pub(super) fn with_unsaved(&self, now: i64, cx: &App) -> Option<Today> {
        let failed = &self.planning.failed;
        if failed.is_empty() || self.planning.day != day_start(now) {
            return None;
        }
        let hub = self.hub.read(cx);
        let mut items = hub.rows("items").to_vec();
        for r in &mut items {
            let ours = failed.iter().find(|c| key(&c.row) == key(r));
            let at = ours.and_then(|c| c.patch.get("at"));
            if let Some(at) = at.filter(|at| at_time(Some(at)).is_some_and(|at| at < day_end(now))) {
                r.insert("at".into(), at.clone());
            }
        }
        let mut t = today(&items, hub.rows("meetings"), hub.rows("briefs"), now);
        t.unsaved = failed
            .iter()
            .map(|c| key(&c.row))
            .filter(|k| t.tasks.contains_key(k))
            .collect();
        Some(t)
    }

    pub(super) fn unsaved_el(&self, t: &Today, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let failed = self.planning.failed.iter().filter(|c| t.unsaved.contains(&key(&c.row)));
        let failed: Vec<Change> = failed.cloned().collect();
        let names: Vec<String> = failed.iter().map(|c| task_title(&c.row)).collect();
        (!names.is_empty()).then(|| {
            let retry = kit::button("plan-retry", "Retry", c).on_click(cx.listener(move |h, _, _, cx| {
                let end = day_end(now_ms());
                let today = |c: &&Change| at_time(c.patch.get("at")).is_some_and(|at| at < end);
                h.save_plan(failed.clone(), failed.iter().filter(today).count(), On::Today, cx);
            }));
            let words = div().flex_1().min_w(px(200.)).text_color(c.fg).child(not_saved(&names));
            div().pb(px(18.)).child(kit::notice(c).child(words).child(retry))
        })
    }

    pub(super) fn plan_button(&self, t: &Today, c: &Colors, cx: &mut Context<Self>) -> Option<AnyElement> {
        // It is there while the page loads, and the page it opens loads too.
        if t.tasks.is_empty() && !self.hub.read(cx).reading() {
            return None;
        }
        let label = if t.tasks.values().any(|r| self.has_planned(r)) {
            "Change the plan"
        } else {
            On::Today.title()
        };
        let open = |h: &mut Self, window: &mut Window, cx: &mut Context<Self>| h.open_plan(On::Today, window, cx);
        Some(press("plan-day", label, Look::Outlined, false, c, cx, open))
    }

    // The name in the bar, its button and the page.
    pub(super) fn plan_page(
        &mut self,
        t: &Today,
        on: On,
        now: i64,
        cx: &mut Context<Self>,
    ) -> (String, Option<AnyElement>, Div) {
        let c = Theme::of(cx).c;
        if t.tasks.is_empty() {
            // It was opened while the page loaded, or the last task is done.
            let line = if self.hub.read(cx).reading() {
                Some(kit::loading_lines("plan-loading", &kit::BARS))
            } else {
                self.no_tasks_el(t, now, &c, cx)
            };
            let title = kit::title(on.title(), &c).pb(tokens::SPACE_8);
            return (on.title().to_owned(), None, column().child(title).children(line));
        }
        let (plan, around) = self.planned(t, on, now, cx);
        if matches!(self.view, View::Long | View::LongNext) {
            let long = plan.long.iter().find(|l| l.0 == self.open);
            if let Some((r, min)) = long.and_then(|(k, min)| Some((t.tasks.get(k)?, *min))) {
                return (task_title(r), None, self.long_page(r, min, &plan, (t, on, now), cx));
            }
            // It has room now, or is done.
            self.view = page_of(on);
        }
        let name = on.title().to_owned();
        if let Some(why) = &plan.full {
            let next = (on == On::Today).then(|| {
                press(
                    "plan-next",
                    "Plan tomorrow instead",
                    Look::Outlined,
                    false,
                    &c,
                    cx,
                    |h, window, cx| {
                        h.open_plan(On::Tomorrow, window, cx);
                    },
                )
            });
            let rows = around.iter().enumerate().map(|(i, a)| Self::around_el(i, a, &c, cx));
            let rows: Vec<AnyElement> = rows.collect();
            let top = words(on.title(), why.clone(), &c).children(next.map(|b| foot([b])));
            return (name, None, column().child(top.pb(tokens::SPACE_16)).children(rows));
        }
        let ask = plan.asks.as_ref().and_then(|k| t.tasks.get(k));
        let ask = ask.map(|r| self.length_card(r, on, &c, cx));
        let mut rows: Vec<(i64, AnyElement)> = Vec::new();
        for (i, a) in around.iter().enumerate() {
            rows.push((a.span.0, Self::around_el(i, a, &c, cx)));
        }
        for s in &plan.slots {
            rows.extend(t.tasks.get(&s.key).map(|r| (s.at, Self::slot_el(s, r, on, &c, cx))));
        }
        rows.sort_by_key(|r| r.0);
        let long = plan.long.iter().filter_map(|(k, min)| Some((t.tasks.get(k)?, *min)));
        let long: Vec<AnyElement> = long
            .map(|(r, min)| Self::long_el(r, (min, plan.free), on, &c, cx))
            .collect();
        let head = (!long.is_empty()).then(|| part(format!("Too long for {}", on.word()), &c));
        let gone = self.gone(t, on, now);
        let go = (plan.slots.len() + gone > 0).then(|| {
            // The times on the page are the ones that are saved, also when a minute went by.
            let slots = plan.slots.clone();
            press(
                "plan-put",
                on.put(slots.len(), gone),
                Look::Filled,
                false,
                &c,
                cx,
                move |h, window, cx| {
                    h.put_in(&slots, on, window, cx);
                },
            )
        });
        let page = column()
            .child(words(on.title(), on.intro(), &c).pb(tokens::SPACE_16))
            .children(ask)
            .children(rows.into_iter().map(|r| r.1))
            .children(head)
            .children(long);
        (name, go, page)
    }

    fn length_card(&self, r: &Row, on: On, c: &Colors, cx: &mut Context<Self>) -> Div {
        let (k, name, row) = (key(r), task_title(r), r.clone());
        // The next question comes up where the last one was answered.
        let rests = self.rest.of(&k, cx);
        let ids = ["plan-15", "plan-30", "plan-60", "plan-120"];
        let lengths = ids.into_iter().zip(ASKED).map(|(id, min)| {
            let r = r.clone();
            press(id, short_length(min), Look::Outlined, rests, c, cx, move |h, _, cx| {
                h.say_length(&r, min, cx);
            })
        });
        let lengths: Vec<AnyElement> = lengths.collect();
        let title = format!("How long does “{name}” take?");
        let label = format!("Not {}", on.word());
        let not = press("plan-not", label, Look::Plain, rests, c, cx, move |h, _, cx| {
            h.leave_out(&row, on, cx);
        });
        kit::card(c)
            .mb(tokens::SPACE_16)
            .px(tokens::SPACE_16)
            .py(px(14.))
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .child(
                div()
                    .pt(tokens::SPACE_2)
                    .text_color(c.fg_muted)
                    .child("Then it can get a place in the day."),
            )
            .child(foot(lengths.into_iter().chain([not])))
    }

    fn time_el(at: i64, c: &Colors) -> Div {
        div().flex_none().w(TIME_W).text_color(c.fg_muted).child(clock(at))
    }

    fn line_el(id: String, c: &Colors, cx: &App) -> keys::Stop {
        keys::stop(row(ElementId::Name(id.into()), c), c, cx)
            .mx(px(0.))
            .mb(tokens::SPACE_4)
    }

    fn around_el(i: usize, a: &Around, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let cells = |el: keys::Stop| {
            el.text_color(c.fg_muted)
                .child(Self::time_el(a.span.0, c))
                .child(kit::cut(a.title.clone()).flex_1().min_w_0())
        };
        let Some(k) = a.meeting.clone() else {
            return cells(kit::still_row(("plan-set", i)).mb(tokens::SPACE_4).into()).into_any_element();
        };
        cells(Self::line_el(format!("plan-meeting-{k}"), c, cx))
            .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenMeeting(k.clone()))))
            .into_any_element()
    }

    fn slot_el(s: &Slot, r: &Row, on: On, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let (k, name, open, out) = (s.key.clone(), task_title(r), r.clone(), r.clone());
        let ring = c.focus;
        let cross = kit::icon_button(ElementId::Name(format!("plan-out-{k}").into()), "Close", "close", c)
            .debug_selector(|| "plan-out".into())
            .tab_index(0)
            .key_context(keys::CONTROL)
            .focus_visible(move |d| d.border_1().border_color(ring))
            .on_click(cx.listener(move |h, _, _, cx| {
                cx.stop_propagation();
                h.leave_out(&out, on, cx);
            }));
        let words = div()
            .flex()
            .flex_1()
            .min_w_0()
            .items_center()
            .gap(px(10.))
            .child(kit::cut(name).text_color(c.fg_strong))
            .children(s.min.map(|min| small(short_length(min), c.fg_muted).flex_none()));
        Self::line_el(format!("plan-slot-{}", s.key), c, cx)
            .border_1()
            .border_color(c.border_card)
            .bg(c.surf_bg)
            .child(Self::time_el(s.at, c))
            .child(words)
            .child(cross)
            .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenTask(open.clone()))))
            .into_any_element()
    }

    fn long_el(r: &Row, (min, free): (i64, i64), on: On, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let k = key(r);
        let id = |part: &str| ElementId::Name(format!("plan-{part}-{k}").into());
        let el = keys::stop(row(id("long"), c), c, cx)
            .child(Self::check(id("done"), r, c, cx))
            .child(kit::lines(task_title(r), Some(long_row(min, free)), c))
            .on_click(cx.listener(move |h, _, window, cx| {
                h.open.clone_from(&k);
                let to = if on == On::Today { View::Long } else { View::LongNext };
                h.show(to, window, cx);
            }));
        lined(el, c)
    }

    // What can be done with one that is too long.
    fn long_page(&self, r: &Row, min: i64, plan: &Plan, day: (&Today, On, i64), cx: &mut Context<Self>) -> Div {
        let (t, on, now) = day;
        let c = Theme::of(cx).c;
        let items = self.hub.read(cx).rows("items");
        let work = text(r, "profile") == "work";
        let fit = fits(min, work, on.day(now), |d| spans(&around(t, items, d)));
        let (free, label, at) = match fit {
            Some((at, gap)) => {
                let (free, label) = fit_words(at, gap, now);
                (format!("Free {free}"), Some(label), at)
            }
            None => ("No day in the next two weeks has that much free time.".into(), None, 0),
        };
        let task = r.clone();
        let go = label.map(|label| {
            press(
                "plan-move",
                label,
                Look::Outlined,
                false,
                &c,
                cx,
                move |h, window, cx| {
                    h.act(reschedule(std::slice::from_ref(&task), Some(at), now_ms()), cx);
                    h.show(page_of(on), window, cx);
                },
            )
        });
        let k = key(r);
        let hour = (plan.free >= HOUR_MIN && min > HOUR_MIN).then(|| {
            let label = format!("Do {} of it {}", plural(1, "hour"), on.word());
            press(
                "plan-hour",
                label,
                Look::Outlined,
                false,
                &c,
                cx,
                move |h, window, cx| {
                    h.take_hour(k.clone(), on, window, cx);
                },
            )
        });
        column()
            .child(words(task_title(r), on.long_words(min, plan.free), &c))
            .child(foot(go.into_iter().chain(hour)))
            .child(div().pt(tokens::SPACE_16).text_color(c.fg_muted).child(free))
    }

    // The plan on the page, for the checks of the running app.
    pub(super) fn plan_state(&self, t: &Today, cx: &App) -> Value {
        let now = now_ms();
        let Some(on) = self.view.plans() else {
            return Value::Null;
        };
        let (p, _) = self.planned(t, on, now, cx);
        json!({
            "slots": p.slots.iter().map(|s| json!([s.key, clock(s.at)])).collect::<Vec<_>>(),
            "asks": p.asks,
            "long": p.long.iter().map(|l| &l.0).collect::<Vec<_>>(),
            "full": p.full,
        })
    }
}
