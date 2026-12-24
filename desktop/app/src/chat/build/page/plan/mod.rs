// The plan of a build: each feature with how it looks, how it behaves and its tasks. rules.rs says what stands where,
// figure.rs draws the small pictures, task.rs a task and picture.rs one picture, large.
mod figure;
mod picture;
mod rules;
mod task;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::pictures::Shot;
use super::{BuildPage, Shown};
use crate::protocol::{BuildPlan, PlanPart, PlanTask};
use crate::theme::kit::Tip;
use crate::theme::{Colors, keys, kit, tokens};
use figure::{Drawn, Fit, drawn};
use rules::{At, Behaviour, Opened};

// How wide a page of the plan gets, and one picture of it.
pub(super) const COLUMN: Pixels = px(688.);
const LARGE: Pixels = px(1100.);
// The pictures under How it looks.
const LOOK_MIN: f32 = 140.;
const LOOK_TALL: f32 = 196.;
const LOOK_GAP: f32 = 16.;
const LABEL_W: Pixels = px(184.);
const ROW: Pixels = px(52.);

pub(super) struct State {
    opened: Vec<Opened>,
    // Whose screens show where there are some of both apps.
    phone: bool,
    // The state on show in the large picture.
    state: Option<String>,
    // What should change on the drawing.
    field: Entity<InputState>,
    // The field empties with the next draw, which has the window for it.
    wipe: bool,
    _sub: Subscription,
}

impl State {
    pub fn new(window: &mut Window, cx: &mut Context<BuildPage>) -> Self {
        let field = cx.new(|cx| InputState::new(window, cx).placeholder("Change something"));
        let sub = cx.subscribe(&field, |p: &mut BuildPage, _, ev: &InputEvent, cx| {
            if matches!(ev, InputEvent::PressEnter { .. }) {
                p.send_change(cx);
            }
        });
        Self {
            opened: Vec::new(),
            phone: false,
            state: None,
            field,
            wipe: false,
            _sub: sub,
        }
    }

    // Back to its first page.
    pub fn leave(&mut self) {
        self.opened.clear();
        self.state = None;
    }

    // For another chat.
    pub fn clear(&mut self) {
        self.leave();
        self.phone = false;
        self.wipe = true;
    }

    pub fn wipes(&self) -> bool {
        self.wipe
    }
}

pub(super) fn small(text: impl Into<SharedString>, tone: Hsla) -> Div {
    div()
        .min_w_0()
        .text_size(tokens::TEXT_SMALL)
        .text_color(tone)
        .child(text.into())
}

pub(super) fn strong(text: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .min_w_0()
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(text.into())
}

// A row that opens something. Its text lines up with the page's own, and Tab reaches it.
pub(super) fn open_row(id: impl Into<ElementId>, c: &Colors) -> Stateful<Div> {
    let focus = c.focus;
    kit::row(id, c)
        // The border takes a point more.
        .mx(-kit::ROW_PAD - px(1.))
        .rounded(tokens::R_CONTROL)
        .tab_index(0)
        .key_context(keys::CONTROL)
        .border_1()
        .border_color(transparent_black())
        .focus_visible(move |d| d.border_color(focus))
}

// What stands at the end of a row that opens.
pub(super) fn tail(text: impl Into<SharedString>, tone: Hsla, c: &Colors) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_4)
        .child(small(text, tone).whitespace_nowrap())
        .child(kit::icon("chevron-right", px(12.), c.fg_muted))
}

// "Checkout", "Checkout and Login" or "Checkout, Login and Search".
pub(super) fn listed(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [one] => one.clone(),
        [first @ .., last] => format!("{} and {last}", first.join(", ")),
    }
}

fn title(text: &str, c: &Colors) -> Div {
    div()
        .text_size(px(24.))
        .line_height(px(32.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(text.to_owned())
}

// A heading with what stands at its end, over what is added to it.
pub(super) fn section(label: &'static str, end: Option<Div>, c: &Colors) -> Div {
    let head = div()
        .flex()
        .items_center()
        .min_h(tokens::H_CONTROL)
        .child(strong(label, c).flex_1())
        .children(end);
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_8)
        .pt(tokens::SPACE_16)
        .child(head)
}

// The pictures under How it looks, beside each other.
pub(super) fn looks(pictures: impl IntoIterator<Item = Stateful<Div>>) -> Div {
    div().flex().flex_wrap().gap(px(LOOK_GAP)).children(pictures)
}

impl BuildPage {
    fn at_in<'a>(&self, plan: &'a BuildPlan) -> At<'a> {
        rules::at(plan, &self.plan_state.opened)
    }

    // One picture is on show, over the whole room of the chat.
    pub(super) fn enlarged(&self) -> bool {
        matches!(self.shown(), Some(Shown::Plan(plan)) if matches!(self.at_in(plan), At::Picture(..)))
    }

    // How wide the middle gets while a plan is on show.
    pub(super) fn plan_column(&self) -> Pixels {
        if self.enlarged() { LARGE } else { COLUMN }
    }

    // Leaves out what the plan has no more.
    fn trim_opened(&mut self) {
        let n = self
            .plan_on()
            .map_or(0, |plan| rules::there(plan, &self.plan_state.opened).len());
        self.plan_state.opened.truncate(n);
    }

    fn open_in_plan(&mut self, to: Opened, cx: &mut Context<Self>) {
        self.trim_opened();
        self.plan_state.opened.push(to);
        self.moved_in_plan(cx);
    }

    pub(super) fn back_in_plan(&mut self, cx: &mut Context<Self>) {
        self.trim_opened();
        self.plan_state.opened.pop();
        self.moved_in_plan(cx);
    }

    fn moved_in_plan(&mut self, cx: &mut Context<Self>) {
        self.plan_state.state = None;
        self.scroll = ScrollHandle::new();
        cx.notify();
    }

    // The field was sent, or it is another chat's.
    pub(super) fn wipe_field(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if std::mem::take(&mut self.plan_state.wipe) {
            self.plan_state.field.update(cx, |f, cx| f.set_value("", window, cx));
        }
    }

    // What the test bridge says is open: "feature", "task" or "picture" with its name.
    pub(super) fn opened_in_plan(&self) -> Option<(&'static str, String)> {
        let Some(Shown::Plan(plan)) = self.shown() else {
            return None;
        };
        Some(match self.at_in(plan) {
            At::Features => ("features", plan.title.clone()),
            At::Feature(part) => ("feature", rules::feature_name(plan, part).to_owned()),
            At::Task(_, task) => ("task", task.name.clone()),
            At::Picture(_, screen) => ("picture", screen.name.clone()),
        })
    }

    // The way back, at the left of the header. The first page has none, because its title stands on the page.
    pub(super) fn plan_crumbs(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Div {
        let back = rules::back_to(plan, &self.plan_state.opened).map(|name| {
            kit::action("build-plan-back", name.to_owned(), "chevron-left", c)
                .debug_selector(|| "build-plan-back".into())
                .flex_shrink_1()
                .min_w_0()
                .ml(-tokens::SPACE_8)
                .text_color(c.fg_muted)
                .tip("Back")
                .on_click(cx.listener(|p, _, _, cx| p.back_in_plan(cx)))
        });
        let menus = match self.at_in(plan) {
            At::Picture(_, screen) => self.picture_menus(plan, screen, c, cx),
            _ => Vec::new(),
        };
        div()
            .flex()
            .flex_1()
            .min_w_0()
            .items_center()
            .gap(tokens::SPACE_8)
            .children(back)
            .children(menus)
    }

    // What you have to know before you press Build all, over the header that has the button.
    pub(super) fn above_build(plan: &BuildPlan, c: &Colors) -> Option<Div> {
        let open = !plan.started && !plan.approved;
        let check = plan.check.clone().filter(|_| open && plan.new_check).map(|command| {
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .child(small("New check command", c.fg_muted))
                .child(small(command, c.fg).w_full().font_family(tokens::FONT_CODE))
        });
        let why = plan.waits.clone().filter(|_| open).map(|why| small(why, c.fg_muted));
        if check.is_none() && why.is_none() {
            return None;
        }
        let strip = div()
            .debug_selector(|| "build-page-above".into())
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_24)
            .py(tokens::SPACE_12)
            .border_b_1()
            .border_color(c.border)
            .children(check)
            .children(why);
        Some(strip)
    }

    pub(super) fn plan_body(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let body = match self.at_in(plan) {
            At::Features => self.features(plan, c, cx),
            At::Feature(part) => self.feature(plan, part, c, cx),
            At::Task(_, task) => self.plan_task(plan, task, c, cx),
            At::Picture(part, screen) => self.plan_picture(plan, part, screen, c, cx),
        };
        body.into_any_element()
    }

    // The width the parts have.
    pub(super) fn body_width(&self) -> f32 {
        let room = f32::from(self.room);
        let beside = match self.layout() {
            super::Layout::Beside(w) => w,
            _ if self.side.is_some() => super::rules::talk_width(room).unwrap_or_default(),
            _ => 0.,
        };
        let page = (room - beside).min(f32::from(self.column()));
        (page - 2. * f32::from(tokens::SPACE_24)).max(200.)
    }

    pub(super) fn page_top(name: &str, text: String, c: &Colors) -> Div {
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(title(name, c))
            .children((!text.is_empty()).then(|| div().text_color(c.fg).child(text)))
    }

    // Several features, each with its own page. What was decided stands under them.
    fn features(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Div {
        const TASKS_W: Pixels = px(48.);
        let head = div()
            .flex()
            .gap(tokens::SPACE_12)
            .child(small("Name", c.fg_muted).flex_1())
            .child(small("Tasks", c.fg_muted).flex_none().w(TASKS_W).text_right());
        let rows = plan.parts.iter().map(|part| {
            let id = part.id.clone();
            open_row(format!("build-part-{id}"), c)
                .debug_selector(|| format!("build-part-{id}"))
                .child(
                    kit::cut(part.name.clone())
                        .flex_1()
                        .min_w_0()
                        .font_weight(FontWeight::MEDIUM),
                )
                .child(
                    div()
                        .flex_none()
                        .w(TASKS_W)
                        .text_right()
                        .child(part.tasks.len().to_string()),
                )
                .on_click(cx.listener(move |p, _, _, cx| p.open_in_plan(Opened::Feature(id.clone()), cx)))
        });
        let list = div().flex().flex_col().children(rows);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(Self::page_top(&plan.title, plan.goal.clone(), c))
            .child(div().flex().flex_col().gap(tokens::SPACE_4).child(head).child(list))
            .children(self.behaviour(plan, c, cx))
    }

    fn feature(&self, plan: &BuildPlan, part: &PlanPart, c: &Colors, cx: &Context<Self>) -> Div {
        let alone = plan.parts.len() == 1;
        let text = if alone {
            plan.goal.clone()
        } else {
            rules::sentence(&part.notice)
        };
        let all = drawn(plan, std::slice::from_ref(part));
        let tasks = rules::tasks_of(std::slice::from_ref(part));
        // With screens of both apps you pick whose are shown.
        let phones = all.iter().filter(|d| d.shot.phone).count();
        let app = self.look_app(all.len(), phones);
        let looks = (!all.is_empty()).then(|| {
            let shown: Vec<_> = all
                .iter()
                .filter(|d| app.is_none_or(|phone| d.shot.phone == phone))
                .collect();
            let tabs = app.map(|phone| Self::app_tabs(phone, c, cx));
            section("How it looks", tabs, c).child(self.looks_of(&shown, &tasks, c, cx))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(Self::page_top(rules::feature_name(plan, part), text, c))
            .children(looks)
            .children(if alone { self.behaviour(plan, c, cx) } else { None })
            .child(section("Tasks", None, c).child(self.task_rows(&tasks, &all, app, c, cx)))
    }

    // Those of the Mac or of the phone, where there are some of both.
    pub(super) fn app_tabs(phone: bool, c: &Colors, cx: &Context<Self>) -> Div {
        let tab = |id: &'static str, label: &'static str, to: bool| {
            kit::seg_item(id, label, phone == to, c)
                .debug_selector(move || id.into())
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.plan_state.phone = to;
                    cx.notify();
                }))
        };
        kit::segmented(
            [
                tab("build-look-mac", "Mac", false),
                tab("build-look-phone", "Phone", true),
            ],
            c,
        )
    }

    // A picture opens the first task that changes the screen.
    fn looks_of(&self, shown: &[&Drawn<'_>], tasks: &[&PlanTask], c: &Colors, cx: &Context<Self>) -> Div {
        let pictures = shown.iter().map(|d| {
            let task = tasks.iter().find(|t| t.screens.contains(&d.screen.id));
            let to = task.map_or_else(|| Opened::Picture(d.screen.id.clone()), |t| Opened::Task(t.n));
            self.figure(d, d.name(), self.look_fit(&d.shot), to, c, cx)
        });
        looks(pictures)
    }

    // As many in a line as fit, up to four.
    pub(super) fn look_fit(&self, shot: &Shot) -> Fit {
        let width = self.body_width();
        let fits = ((width + LOOK_GAP) / (LOOK_MIN + LOOK_GAP)).floor().clamp(1., 4.);
        let wide = ((width - LOOK_GAP * (fits - 1.)) / fits).floor();
        Fit::tall(shot, wide, LOOK_TALL)
    }

    // Whose screens show where there are some of both apps, None where all are of one.
    pub(super) fn look_app(&self, all: usize, phones: usize) -> Option<bool> {
        (phones > 0 && phones < all).then_some(self.plan_state.phone)
    }

    pub(super) fn behaviour(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let lines = rules::behaviours(plan);
        let open = !plan.started;
        let rows = lines
            .iter()
            .enumerate()
            .map(|(i, line)| Self::behaves(i, line, open, c, cx));
        let rows = div().flex().flex_col().gap(tokens::SPACE_4).children(rows);
        (!lines.is_empty()).then(|| section("How it behaves", None, c).child(rows))
    }

    // A decision can be changed in the chat until the build starts.
    fn behaves(i: usize, line: &Behaviour, open: bool, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let label = line
            .label
            .map(|l| div().flex_none().w(LABEL_W).text_color(c.fg_muted).child(l));
        let words = div().flex_1().min_w_0().child(line.text.clone());
        let Some(what) = line.decision.clone().filter(|_| open) else {
            let row = div().flex().py(tokens::SPACE_4).children(label).child(words);
            return row.into_any_element();
        };
        open_row(("build-decision", i), c)
            .debug_selector(move || format!("build-decision-{i}"))
            .min_h(tokens::H_CONTROL)
            .py(tokens::SPACE_4)
            .child(words)
            .tip("Change it in the chat")
            .on_click(cx.listener(move |p, _, window, cx| {
                p.talk_about(format!("Change \u{201c}{what}\u{201d}: "), window, cx);
            }))
            .into_any_element()
    }

    // Starts a message in the box of the conversation.
    fn talk_about(&mut self, start: String, window: &mut Window, cx: &mut Context<Self>) {
        self.uncover(cx);
        let _ = self.host.update(cx, |t, cx| {
            t.composer.update(cx, |b, cx| b.type_in(start, window, cx));
        });
    }

    // Each opens its own page. app: whose picture stands at the end where a task has both, as `phone` says.
    fn task_rows(
        &self,
        tasks: &[&PlanTask],
        all: &[Drawn<'_>],
        app: Option<bool>,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let rows = tasks.iter().map(|t| {
            let n = t.n;
            let own: Vec<_> = all.iter().filter(|d| t.screens.contains(&d.screen.id)).collect();
            let chosen = own.iter().find(|d| app.is_none_or(|phone| d.shot.phone == phone));
            let picture = chosen.or(own.first()).map(|d| self.mini(d, c, cx));
            let ring = div()
                .flex_none()
                .size(px(14.))
                .rounded_full()
                .border(px(1.5))
                .border_color(c.fg_muted);
            let row = open_row(("build-plan-task", n as usize), c)
                .debug_selector(move || format!("build-plan-task-{n}"))
                .mx_0()
                .px(tokens::SPACE_8)
                .h(ROW)
                .child(ring)
                .child(kit::cut(t.name.clone()).flex_1().min_w_0().text_color(c.fg_strong))
                .children(picture)
                .on_click(cx.listener(move |p, _, _, cx| p.open_in_plan(Opened::Task(n), cx)));
            div().border_b_1().border_color(c.border).child(row)
        });
        div()
            .flex()
            .flex_col()
            .border_t_1()
            .border_color(c.border)
            .children(rows)
    }
}
