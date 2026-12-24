// The frame of the page: its header with the way back and the `...` menu, the body in the middle, and the chat of a
// task's agent or the history at the right, in the place of the conversation. In a narrow window that fills the page.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{self, Layout};
use super::{BuildPage, Shown, Side, plan};
use crate::chat::build::plain_name;
use crate::protocol::{BuildAct, BuildPlan, BuildState, BuildView, PlanAct};
use crate::shell::frames;
use crate::theme::kit::Tip;
use crate::theme::menu::{self, Entry};
use crate::theme::{Colors, Theme, kit, tokens};
use crate::time::now_ms;

// How wide the result gets.
const COLUMN: Pixels = px(860.);
// The most tasks at once the menu offers.
const MOST: u32 = 5;
const HEADER: Pixels = px(52.);

impl Render for BuildPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("build page", cx);
        self.times = self.times_now();
        let c = Theme::of(cx).c;
        let covered = self.layout() == Layout::Alone;
        let wide = rules::talk_width(f32::from(self.room));
        if self.plan_state.wipes() {
            cx.defer_in(window, |p, window, cx| p.wipe_field(window, cx));
        }
        if self.question_moved(cx) {
            cx.defer_in(window, |p, window, cx| p.follow_question(window, cx));
        }
        let side = self.side.map(|side| self.side_panel(side, wide, &c, cx));
        let middle = (side.is_none() || wide.is_some()).then(|| self.middle(covered, &c, cx));
        if self.pictures.wanted() {
            cx.defer_in(window, |p, window, cx| p.read_pictures(window, cx));
        }
        let refused = self.refused.clone().map(|why| {
            let close = kit::icon_button("build-page-refused-close", "close", &c)
                .tip("Close")
                .on_click(cx.listener(|p, _, _, cx| {
                    p.refused = None;
                    cx.notify();
                }));
            kit::note(why, c.err, vec![close], &c)
        });
        div()
            .relative()
            .flex()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .line_height(px(20.))
            .children(middle)
            .children(side)
            .children(refused)
            .children(self.stops.then(|| Self::stop_dialog(cx)))
            .children(self.agent_state.over.map(|n| Self::start_over_dialog(n, cx)))
    }
}

impl BuildPage {
    fn middle(&self, covered: bool, c: &Colors, cx: &Context<Self>) -> Div {
        let shown = self.shown();
        let failed = self.plan_failed.as_ref().or(self.view_failed.as_ref()).map(|why| {
            let retry =
                kit::button("build-page-retry", "Retry", c).on_click(cx.listener(|p, _, _, cx| p.read_again(cx)));
            kit::failed(why.clone(), Some(retry), c)
        });
        let body = match &shown {
            Some(Shown::Plan(plan)) => vec![self.plan_body(plan, c, cx)],
            Some(Shown::Build(view)) => self.build(view, c, cx),
            None if failed.is_some() => Vec::new(),
            None => vec![kit::loading("build-page-loading", 4).into_any_element()],
        };
        // What an agent asks shows over the box of the conversation, or here while that is covered.
        let asks = if covered && self.side.is_none() {
            self.asks(cx)
        } else {
            Vec::new()
        };
        // Its title stands on the page.
        let titled = match shown {
            Some(Shown::Plan(_)) => !self.enlarged(),
            Some(Shown::Build(view)) => !self.on_result(view),
            None => false,
        };
        let above = match shown {
            Some(Shown::Plan(plan)) => Self::above_build(plan, c),
            _ => None,
        };
        let column = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .w_full()
            .max_w(self.column())
            .mx_auto()
            .px(tokens::SPACE_24)
            .pt(if titled { px(40.) } else { tokens::SPACE_16 })
            // Room for the note at the foot.
            .pb(px(72.))
            .children(failed)
            .children(asks)
            .children(self.switch(c, cx))
            .children(body);
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .children(above)
            .child(self.header(shown.as_ref(), c, cx))
            .child(
                div()
                    .id("build-page")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.scroll)
                    .child(column),
            )
    }

    fn switch(&self, c: &Colors, cx: &Context<Self>) -> Option<AnyElement> {
        let entries = self.entries();
        (!entries.is_empty()).then(|| self.switch_body(&entries, c, cx))
    }

    // How wide the middle gets.
    pub(super) fn column(&self) -> Pixels {
        match self.shown() {
            Some(Shown::Plan(_)) => self.plan_column(),
            Some(Shown::Build(view)) if self.on_result(view) => COLUMN,
            _ => plan::COLUMN,
        }
    }

    fn build(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Vec<AnyElement> {
        if let Some(page) = self.task_on().and_then(|n| self.built_task(view, n, c, cx)) {
            return vec![page];
        }
        if let Some(part) = self.feature_on(view) {
            return vec![self.feature_body(view, part, c, cx)];
        }
        let Some(result) = &view.result else {
            return vec![self.features_body(view, c, cx)];
        };
        let asks = self.question_panel(view, true, c, cx);
        let asks = asks.map(IntoElement::into_any_element);
        asks.into_iter()
            .chain([self.result_body(view, result, c, cx)])
            .collect()
    }

    fn asks(&self, cx: &App) -> Vec<Div> {
        let cards = self.host.upgrade().map(|h| h.read(cx).cards()).unwrap_or_default();
        cards.into_iter().map(|card| div().flex_none().child(card)).collect()
    }

    fn side_panel(&self, side: Side, wide: Option<f32>, c: &Colors, cx: &Context<Self>) -> Div {
        let (title, body) = match side {
            Side::Task(n) => (self.side_title(n), self.agent_chat(n, &self.log, c, cx)),
            Side::History => (
                "What the engine did".into(),
                self.history_body(self.history.as_ref(), c, cx),
            ),
        };
        let name = "build-side-close";
        let title = kit::cut(title)
            .flex_1()
            .min_w_0()
            .font_weight(FontWeight::MEDIUM)
            .text_color(c.fg_strong);
        let close = |button: Stateful<Div>| {
            button
                .debug_selector(move || name.into())
                .on_click(cx.listener(|p, _, _, cx| p.close_side(cx)))
        };
        let bar = bar(c).gap(tokens::SPACE_8);
        let bar = match side {
            _ if wide.is_none() => bar
                .child(close(kit::icon_button(name, "arrow-left", c).tip("Back")))
                .child(title),
            // The page beside it has the name of the task.
            Side::Task(_) => {
                let back = kit::action(name, "Main chat", "chevron-left", c);
                bar.child(close(back).ml(-tokens::SPACE_8).text_color(c.fg_muted))
            }
            Side::History => bar
                .child(title)
                .child(close(kit::icon_button(name, "close", c).tip("Close"))),
        };
        // The body scrolls and may keep a foot, such as the field of a message, so it gets the height as it is.
        // What the conversation it covers asks stands over it.
        let asks = self.asks(cx);
        let panel = div()
            .flex()
            .flex_col()
            .h_full()
            .min_w_0()
            .child(bar)
            .children(asks.into_iter().map(|a| a.p(tokens::SPACE_8)))
            .child(div().flex().flex_col().flex_1().min_h_0().child(body));
        match wide {
            Some(w) => panel.flex_none().w(px(w)).border_l_1().border_color(c.border),
            None => panel.flex_1(),
        }
    }

    fn side_title(&self, n: u32) -> SharedString {
        let view = self.view.as_ref();
        let step = || view?.steps.iter().find(|s| s.n == n).map(|s| s.name.clone());
        let name = self.task_of(n).map(|t| plain_name(&t.text).to_owned()).or_else(step);
        name.unwrap_or_else(|| format!("Task {n}")).into()
    }

    // The words under the title: what the build does, and how far it is. A plan has none.
    pub(super) fn stand(&self) -> (&'static str, String) {
        match self.shown() {
            Some(Shown::Plan(_)) => ("Plan", String::new()),
            Some(Shown::Build(view)) => rules::stand(&view.sum, now_ms()),
            None => ("", String::new()),
        }
    }

    fn build_title(&self, view: &BuildView, c: &Colors) -> Div {
        let (word, tally) = self.stand();
        let tone = HighlightStyle {
            color: Some(if view.sum.needs_you { c.needs } else { c.fg_muted }),
            ..Default::default()
        };
        let stand = StyledText::new(format!("{word} {tally}")).with_highlights([(0..word.len(), tone)]);
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .child(
                kit::cut(view.sum.title.clone())
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong),
            )
            .child(
                div()
                    .truncate()
                    .text_size(tokens::TEXT_SMALL)
                    .line_height(px(18.))
                    .text_color(c.fg_muted)
                    .child(stand),
            )
    }

    fn header(&self, shown: Option<&Shown<'_>>, c: &Colors, cx: &Context<Self>) -> Div {
        let head = match shown {
            Some(Shown::Plan(plan)) => self.plan_crumbs(plan, c, cx),
            Some(Shown::Build(view)) if self.on_result(view) => self.build_title(view, c),
            Some(Shown::Build(view)) => self.build_crumbs(view, c, cx),
            None => div().flex_1(),
        };
        let narrow = rules::talk_width(f32::from(self.room)).is_none();
        let chat = narrow.then(|| {
            kit::action("build-page-chat", "Chat", "comment", c)
                .debug_selector(|| "build-page-chat".into())
                .on_click(cx.listener(|p, _, _, cx| p.to_chat(cx)))
        });
        let act = match shown {
            Some(Shown::Plan(plan)) => Some(self.build_all(plan, c, cx)),
            Some(Shown::Build(view)) => self.build_button(view, c, cx),
            None => None,
        };
        let menu = shown.map(|s| menu::more("build-page-more", self.entries_of(s, cx)));
        bar(c)
            .px(tokens::SPACE_24)
            .gap(tokens::SPACE_8)
            .child(head)
            .children(chat)
            .children(act)
            .children(menu)
    }

    // Approves the plan on show, with its drawings, and starts the build.
    fn build_all(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let (id, icon) = ("build-page-build-all", "play");
        let button = if plan.approved || plan.started {
            kit::primary_off(id, "Approved", "check", c)
        } else if let Some(why) = &plan.waits {
            kit::primary_off(id, "Build all", icon, c).tip(why.clone())
        } else if self.busy {
            kit::primary_off(id, "Build all", icon, c)
        } else {
            let rev = plan.rev.clone();
            kit::primary(id, "Build all", icon, c).on_click(cx.listener(move |p, _, _, cx| {
                p.plan_act(PlanAct::Approve { rev: rev.clone() }, cx, |_, _, _| {});
            }))
        };
        button.debug_selector(|| "build-page-build-all".into())
    }

    // Pause or Resume on the page of a feature, and Review changes once the build has ended.
    fn build_button(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Option<Stateful<Div>> {
        if !rules::over(view.sum.state) {
            let part = self.feature_on(view).filter(|_| self.task_on().is_none())?;
            return self.hold_button(view, part, c, cx);
        }
        let changed = view.tasks.iter().any(|t| !t.commits.is_empty());
        let base = view.base.clone().filter(|_| changed)?;
        // Beside Chat the whole label would cut the state under the title.
        let narrow = rules::talk_width(f32::from(self.room)).is_none();
        let label = if narrow { "Review" } else { "Review changes" };
        let review = kit::primary("build-page-review", label, "source-control", c)
            .tip("Review changes")
            .debug_selector(|| "build-page-review".into())
            .on_click(cx.listener(move |p, _, _, cx| {
                let base = base.clone();
                p.store.update(cx, |s, cx| s.show_range(base, "HEAD".into(), cx));
            }));
        Some(review)
    }

    // In a narrow window: the chat of the open task's agent, else the conversation.
    fn to_chat(&mut self, cx: &mut Context<Self>) {
        match self.task_on().and_then(|n| self.agent_of(n)) {
            Some(agent) => self.open_chat(agent, cx),
            None => self.uncover(cx),
        }
    }

    // Sends it and keeps nothing: the build is read again after it.
    pub(super) fn tell(&mut self, act: BuildAct, cx: &mut Context<Self>) {
        self.act(act, cx, |_, _, _| {});
    }

    fn entries_of(&self, shown: &Shown<'_>, cx: &Context<Self>) -> Vec<Entry> {
        let me = cx.weak_entity();
        let on = |f: fn(&mut Self, u32, &mut Context<Self>), n: u32| {
            let me = me.clone();
            move |_: &mut Window, cx: &mut App| {
                let _ = me.update(cx, |p, cx| f(p, n, cx));
            }
        };
        let spec = Entry::new("Full spec", "file", on(|p, _, cx| p.open_spec(cx), 0));
        let Shown::Build(view) = shown else { return vec![spec] };
        let state = view.sum.state;
        let history = Entry::new("History", "history", on(|p, _, cx| p.open_history(cx), 0));
        let mut all = vec![spec, history];
        if let Some(n) = self.task_on() {
            // That of its fix, while there is one.
            let at = self.agent_of(n).unwrap_or(n);
            let chat = self.agent_of(n).filter(|_| self.side != Some(Side::Task(at)));
            let (over, aside) = self.task_acts(at);
            let chat = chat.map(|at| {
                Entry::new(
                    "Chat of this task",
                    "comment-discussion",
                    on(|p, n, cx| p.open_chat(n, cx), at),
                )
            });
            let over = over.then(|| {
                let ask = on(
                    |p, n, cx| {
                        p.agent_state.over = Some(n);
                        cx.notify();
                    },
                    at,
                );
                Entry::new("Start this task over", "refresh", ask)
            });
            let aside = aside.then(|| {
                let set = on(|p, task, cx| p.tell(BuildAct::SetAside { task }, cx), at);
                Entry::new("Set this task aside", "circle-slash", set)
            });
            let own = chat.into_iter().chain(over).chain(aside).enumerate();
            all.extend(own.map(|(i, e)| if i == 0 { e.apart() } else { e }));
        }
        if rules::over(state) {
            return all;
        }
        all.extend((1..=MOST.max(view.helpers)).map(|n| {
            let label = if n == 1 {
                "One task at once".into()
            } else {
                format!("{n} tasks at once")
            };
            let set = on(|p, helpers, cx| p.tell(BuildAct::Set { helpers }, cx), n);
            let entry = Entry::toggle(label, n == view.helpers, set);
            if n == 1 { entry.apart() } else { entry }
        }));
        if state == BuildState::Running {
            let pause = on(
                |p, _, cx| {
                    let feature = None;
                    p.tell(BuildAct::Pause { now: false, feature }, cx);
                },
                0,
            );
            all.push(Entry::new("Pause after this task", "debug-pause", pause).apart());
        }
        if matches!(state, BuildState::Pausing | BuildState::Paused) {
            let resume = on(|p, _, cx| p.tell(BuildAct::Resume { feature: None }, cx), 0);
            all.push(Entry::new("Resume", "play", resume).apart());
        }
        let stop = on(
            |p, _, cx| {
                p.stops = true;
                cx.notify();
            },
            0,
        );
        all.push(Entry::new("Stop", "debug-stop", stop).danger());
        all
    }

    fn open_spec(&self, cx: &mut Context<Self>) {
        let (spec, cwd) = match self.shown() {
            Some(Shown::Plan(plan)) => {
                let cwd = self.store.read(cx).chats.session.cwd.clone();
                (plan.spec.clone(), cwd.unwrap_or_default())
            }
            Some(Shown::Build(view)) => (view.spec.clone(), self.cwd(cx)),
            None => return,
        };
        // An absolute path stays as it is.
        let path = std::path::Path::new(&cwd).join(spec);
        let path = path.to_string_lossy().into_owned();
        self.store.update(cx, |s, cx| s.show_file(path, cx));
    }

    fn stop_dialog(cx: &Context<Self>) -> impl IntoElement + use<> {
        kit::dialog(
            "build-page-stop",
            "Stop this build?",
            "Its agents stop now, and the tasks that are not done stay open. What is merged stays.",
            "Stop",
            cx.listener(|p, _, _, cx| {
                p.stops = false;
                p.tell(BuildAct::Stop, cx);
                cx.notify();
            }),
            cx.listener(|p, _, _, cx| {
                p.stops = false;
                cx.notify();
            }),
        )
        .deletes()
    }
}

fn bar(c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(HEADER)
        .px(tokens::SPACE_16)
        .border_b_1()
        .border_color(c.border)
}
