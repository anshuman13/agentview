// The Home page over the hub copy: the one thing that needs you now with its buttons, and the next few rows of today under
// it. All of today, its tasks without a time and what waits for a full account are pages of their own, and the
// morning brief stands in place of it all until you start the day.
mod after;
mod ask_first;
mod brief;
mod day;
mod first;
mod kept;
mod list;
mod old_top;
mod plan;
mod plan_page;
mod rules;
mod same;
mod send;
#[cfg(test)]
mod tests;
mod today;
mod told;
mod top;
mod trouble;

pub use day::late_for;
pub(crate) use first::sentence;
pub(crate) use list::{lined, part, row};
pub use rules::has_time;
pub use send::{can_reply, draft_of};
pub use today::due_at;

use std::collections::HashSet;
use std::path::Path;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Map, json};

use super::Hub;
use super::rows::key;
use super::setup::Setup;
use super::tasks::actions::{self, Deed};
use super::undo::{Back, Change};
use crate::held::Field;
use crate::needs::Needs;
use crate::page_text::{self, PageText};
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::store::Store;
use crate::theme::rest::Rest;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{clock, local, now_ms};
use kept::Kept;
use plan_page::Planning;
use same::Batch;
use send::Sending;
use today::{Today, today};
use trouble::Trouble;

actions!(home, [TickTask, StepOut]);

pub const CONTEXT: &str = "Home";
// How the trail knows that Tasks opened the page.
const FROM_TASKS: &str = "tasks";

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("d", TickTask, Some("Home && !Input")),
        KeyBinding::new("escape", StepOut, Some(CONTEXT)),
    ]);
}

// Asks the shell to show another page.
pub struct Go(pub Page);

// A task was ticked here: the shell shows its Undo.
pub struct Ticked(pub Deed);

// Something else was done here, and how the shell's Undo takes it back while it can.
pub struct Said {
    pub text: String,
    pub back: Option<Back>,
}

// Opens one meeting on the Meetings page, by its row key.
pub struct OpenMeeting(pub String);

// Opens the tasks that wait for your answer.
pub struct GoThrough;

// Opens one task's sheet on the Tasks page.
pub struct OpenTask(pub Row);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum View {
    Now,
    Today,
    // The tasks of today without a time.
    Any,
    Waits,
    // One reply for several people.
    Same,
    // What you told Mordin, and one of them.
    Told,
    Rule,
    // The plan for today or tomorrow, and a task that is too long for it.
    Plan,
    PlanNext,
    Long,
    LongNext,
}

impl View {
    const ALL: [Self; 11] = [
        Self::Now,
        Self::Today,
        Self::Any,
        Self::Waits,
        Self::Same,
        Self::Told,
        Self::Rule,
        Self::Plan,
        Self::PlanNext,
        Self::Long,
        Self::LongNext,
    ];

    fn name(self) -> &'static str {
        match self {
            Self::Now => "now",
            Self::Today => "today",
            Self::Any => "any",
            Self::Waits => "waits",
            Self::Same => "same",
            Self::Told => "told",
            Self::Rule => "rule",
            Self::Plan => "plan",
            Self::PlanNext => "plan-tomorrow",
            Self::Long => "long",
            Self::LongNext => "long-tomorrow",
        }
    }

    // The page it was opened from.
    fn out(self) -> Self {
        match self {
            Self::Rule => Self::Told,
            Self::Any | Self::Plan | Self::PlanNext => Self::Today,
            Self::Long => Self::Plan,
            Self::LongNext => Self::PlanNext,
            _ => Self::Now,
        }
    }

    // All of today and the pages behind it.
    fn of_today(self) -> bool {
        self == Self::Today || self.out() == Self::Today || self.plans().is_some()
    }
}

pub struct Home {
    pub focus: FocusHandle,
    hub: Entity<Hub>,
    needs: Entity<Needs>,
    setup: Entity<Setup>,
    store: Entity<Store>,
    kept: Kept,
    view: View,
    // All of today was opened from Tasks, and leads back there.
    pub from_tasks: bool,
    trouble: Trouble,
    // The name of Mordin's Mac was read since the app started.
    named: bool,
    // The reply that is written here, under the key of its ask.
    reply: Field<TextareaState>,
    writing: Option<Row>,
    sending: Option<Sending>,
    // Asks whose reply is out and that the hub did not close yet.
    sent: Vec<String>,
    // Replies that go to several people at once.
    batches: Vec<Batch>,
    // The key of what the page shows, for a page about one thing, and who was left out there.
    open: String,
    left: HashSet<String>,
    // The actions of a finished meeting that were chosen, once Choose was clicked.
    picked: Option<HashSet<String>>,
    // How many of the tasks without a time show.
    any: usize,
    rest: Rest,
    // The card that was clicked in the brief, on top until it is handled.
    chosen: Option<String>,
    planning: Planning,
    scroll: ScrollHandle,
    _subs: [Subscription; 4],
    _tick: Entity<Every>,
}

impl EventEmitter<Go> for Home {}
impl EventEmitter<Ticked> for Home {}
impl EventEmitter<Said> for Home {}
impl EventEmitter<OpenMeeting> for Home {}
impl EventEmitter<OpenTask> for Home {}
impl EventEmitter<GoThrough> for Home {}

impl Home {
    pub fn new(
        (hub, store): (Entity<Hub>, Entity<Store>),
        (needs, setup): (Entity<Needs>, Entity<Setup>),
        dir: &Path,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let tick = wake::every(Duration::from_secs(60), Scope::Page(Page::Home), cx, |h, cx| {
            h.look(cx);
            cx.notify();
        });
        let reply = cx.new(|cx| TextareaState::new(window, cx).auto_grow(2, 8).placeholder("Your reply"));
        Self {
            focus: cx.focus_handle(),
            _subs: [
                cx.observe(&hub, |h, _, cx| {
                    h.look(cx);
                    h.see_asked(cx);
                    cx.notify();
                }),
                cx.observe(&needs, |h, _, cx| {
                    h.say_leaving(cx);
                    cx.notify();
                }),
                cx.observe(&setup, |h, _, cx| {
                    h.look(cx);
                    cx.notify();
                }),
                cx.subscribe(&reply, |h, _, ev: &InputEvent, cx| {
                    if matches!(ev, InputEvent::Blur) {
                        h.reply.stash(cx);
                    }
                }),
            ],
            hub,
            needs,
            setup,
            store,
            kept: Kept::open(dir),
            view: View::Now,
            from_tasks: false,
            trouble: Trouble::default(),
            named: false,
            reply: Field::new(reply),
            writing: None,
            sending: None,
            sent: Vec::new(),
            batches: Vec::new(),
            open: String::new(),
            left: HashSet::new(),
            picked: None,
            any: list::ANY,
            rest: Rest::default(),
            chosen: None,
            planning: Planning::default(),
            scroll: ScrollHandle::new(),
            _tick: tick,
        }
    }

    fn now(&self, cx: &App) -> Today {
        let hub = self.hub.read(cx);
        today(hub.rows("items"), hub.rows("meetings"), hub.rows("briefs"), now_ms())
    }

    fn edit(&mut self, row: &Row, patch: serde_json::Value, cx: &mut Context<Self>) {
        let Ok(patch) = serde_json::from_value::<Map<_, _>>(patch) else {
            return;
        };
        let row = row.clone();
        self.hub.update(cx, |h, cx| h.update(row, patch, cx));
    }

    // Writes what an action does and hands its Undo to the shell.
    fn act(&mut self, deed: Deed, cx: &mut Context<Self>) {
        self.hub.update(cx, |hub, cx| hub.apply(&deed.changes, cx));
        cx.emit(Ticked(deed));
        cx.notify();
    }

    fn tick(&mut self, r: &Row, cx: &mut Context<Self>) {
        let deed = actions::done(r, self.hub.read(cx).rows("items"), now_ms());
        self.act(deed, cx);
    }

    // Takes what has the keys `ours` away until `at`. `rows`, the asks or the task it is about, are put off on every
    // device, the rest only here. `by` is when the answer is needed.
    fn put_off(
        &mut self,
        ours: &[String],
        name: &str,
        rows: &[Row],
        (at, by): (i64, Option<i64>),
        cx: &mut Context<Self>,
    ) {
        let now = now_ms();
        let day = if local(at).date() == local(now).date() {
            ""
        } else {
            "tomorrow "
        };
        let by = by.filter(|by| *by > at && local(*by).date() == local(now).date());
        let before = by.map_or_else(String::new, |by| format!(", before {}", first::hour_word(by)));
        let comes = if ours.len() > 1 { "come" } else { "comes" };
        let said = format!("{name} {comes} back {day}at {}{before}", clock(at));
        if !rows.is_empty() {
            let off = |r| Change::new("items", r, json!({ "snoozed_until": at }));
            let changes = rows.iter().map(off).collect();
            return self.act(Deed { said, changes }, cx);
        }
        self.kept.away.extend(ours.iter().map(|k| (k.clone(), at)));
        self.kept.save(now);
        let (home, ours) = (cx.weak_entity(), ours.to_vec());
        let back = move |cx: &mut App| {
            let _ = home.update(cx, |h, cx| {
                h.kept.away.retain(|k, _| !ours.contains(k));
                h.kept.save(now_ms());
                cx.notify();
            });
        };
        cx.emit(Said {
            text: said,
            back: Some(std::rc::Rc::new(back)),
        });
        cx.notify();
    }

    fn show(&mut self, view: View, window: &mut Window, cx: &mut Context<Self>) {
        if view == View::Any {
            self.any = list::ANY;
        }
        self.view = view;
        self.from_tasks &= view.of_today();
        self.say_leaving(cx);
        Top::default().put(&self.scroll);
        self.focus.focus(window, cx);
        cx.notify();
    }

    // All of today, asked for on Tasks.
    pub fn show_today(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.from_tasks = true;
        self.show(View::Today, window, cx);
    }

    // Another page took the window: a page that Tasks opened does not wait here.
    pub fn left(&mut self, cx: &mut Context<Self>) {
        if std::mem::take(&mut self.from_tasks) {
            self.view = View::Now;
            cx.notify();
        }
    }

    // One of the pages this one was opened from.
    fn step_to(&mut self, view: View, window: &mut Window, cx: &mut Context<Self>) {
        if view == View::Now && self.from_tasks {
            cx.emit(Go(Page::Tasks));
        } else {
            self.show(view, window, cx);
        }
    }

    // Home was asked for while one of its pages is open.
    pub fn to_top(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.show(View::Now, window, cx);
    }

    fn step_out(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.writing.is_some() {
            self.stop_writing(window, cx);
        } else if self.view == View::Now {
            cx.propagate();
        } else {
            self.step_to(self.view.out(), window, cx);
        }
    }

    // The page and where it is scrolled to, for Back and Forward.
    pub fn place(&self) -> Spot {
        let item: &[&str] = match self.view {
            View::Now => &[],
            View::Long | View::LongNext if self.from_tasks => &[self.view.name(), &self.open, FROM_TASKS],
            View::Same | View::Rule | View::Long | View::LongNext => &[self.view.name(), &self.open],
            view if self.from_tasks => &[view.name(), FROM_TASKS],
            view => &[view.name()],
        };
        Spot::new(item, Top::of(&self.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        let named = |v: &View| spot.parts().first().is_some_and(|name| v.name() == *name);
        self.view = View::ALL.into_iter().find(named).unwrap_or(View::Now);
        let parts = spot.parts();
        self.from_tasks = parts.last() == Some(&FROM_TASKS) && self.view.of_today();
        if let Some(open) = parts.get(1).filter(|open| **open != FROM_TASKS) {
            self.open = (*open).to_owned();
        }
        self.say_leaving(cx);
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let t = self.now(cx);
        let calls = self.needs.read(cx).calls().unwrap_or_default().iter();
        let late = |r: &&Row| crate::hub::tasks::pages::late(r, now_ms()).is_some();
        let (late, tasks): (Vec<&Row>, Vec<&Row>) = t.tasks.values().partition(late);
        PageText::new("Home")
            .list("Chats that need you", calls.map(|c| format!("{}: {}", c.title, c.text)))
            .list("Late", late.into_iter().map(page_text::row))
            .list("Tasks of today", tasks.into_iter().map(page_text::row))
            .list("Meetings of today", t.all.iter().map(page_text::row))
            .fact(
                "Morning brief",
                t.briefs.iter().map(|b| text(b, "text")).collect::<Vec<_>>().join("\n"),
            )
    }

    pub fn bridge_state(&self, cx: &App) -> serde_json::Value {
        let t = self.now(cx);
        let order = self.order(&t, cx);
        let rows = t.day.rows(order.iter().flatten().next().map(String::as_str));
        json!({
            "view": self.view.name(),
            "needs": order,
            "rows": rows.iter().map(|e| &e.key).collect::<Vec<_>>(),
            "open": self.open,
            "batches": self.batches_state(),
            "sending": self.sending.is_some(),
            "writing": self.writing.as_ref().map(|r| text(r, "id")),
            "brief": Self::brief_lines(&t).iter().map(|l| &l.key).collect::<Vec<_>>(),
            "started": self.kept.started,
            "plan": self.plan_state(&t, cx),
            "unsaved": self.planning.failed.iter().map(|c| key(&c.row)).collect::<Vec<_>>(),
        })
    }

    // Where you are, and the pages it was opened from.
    fn crumbs(&self, name: String, c: &Colors, cx: &Context<Self>) -> Div {
        let mut over = Vec::new();
        let mut at = self.view;
        while at != View::Now {
            at = at.out();
            over.push(at);
        }
        let backs = over.into_iter().rev().map(|v| {
            let label = match v {
                View::Now if self.from_tasks => "Tasks",
                View::Now => "Home",
                View::Today => "All of today",
                View::Told => told::TITLE,
                View::Plan => plan::On::Today.title(),
                View::PlanNext => plan::On::Tomorrow.title(),
                _ => "",
            };
            kit::crumb_button(("home-crumb", v as usize), label, c)
                .debug_selector(|| format!("home-crumb-{}", v.name()))
                .on_click(cx.listener(move |h, _, window, cx| h.step_to(v, window, cx)))
        });
        kit::crumbs(backs, name, c)
    }
}

impl Render for Home {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let now = now_ms();
        let t = self.now(cx);
        // The limit ended while its page was open.
        if self.view == View::Waits && self.hub.read(cx).full(now).is_none() {
            self.view = View::Now;
        }
        let mut end = None;
        let (name, body) = match self.view {
            View::Now => (
                local(now).strftime("%A %-d %B").to_string(),
                self.now_page(&t, now, window, cx),
            ),
            View::Today => {
                let t = self.with_unsaved(now, cx).unwrap_or(t);
                end = self.plan_button(&t, &c, cx);
                ("All of today".into(), self.today_page(&t, now, cx))
            }
            View::Any => ("Any time today".into(), self.any_page(&t, now, cx)),
            View::Waits => self.waits_page(now, &c, cx),
            View::Same => {
                let (name, button, body) = self.same_page(now, &c, cx);
                end = button;
                (name, body)
            }
            View::Told => (told::TITLE.into(), self.told_page(&c, cx)),
            View::Rule => self.rule_page(&c, cx),
            view => {
                let on = view.plans().unwrap_or(plan::On::Today);
                let (name, button, body) = self.plan_page(&t, on, now, cx);
                end = button;
                (name, body)
            }
        };
        let head = kit::bar(&c)
            .gap(tokens::SPACE_8)
            .child(self.crumbs(name, &c, cx))
            .children(end);
        let page = kit::page(("home", self.view as usize), body).track_scroll(&self.scroll);
        let page = div()
            .flex()
            .flex_col()
            .size_full()
            .child(head)
            .child(div().flex_1().min_h_0().child(page));
        keys::over(div().id("home-page"), CONTEXT, Some(&self.scroll))
            .track_focus(&self.focus)
            .on_action(cx.listener(|h, _: &StepOut, window, cx| h.step_out(window, cx)))
            .size_full()
            .child(page)
    }
}
