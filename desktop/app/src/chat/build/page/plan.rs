// The plan: how it works in steps, what you get as pictures, the choices you can change, and what stays as it is.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use super::frame::COLUMN;
use super::pictures::{Labelled, plan_after, plan_now};
use super::rules::{self, Layout};
use crate::format::plural;
use crate::protocol::{BuildPlan, PlanAct, PlanChoice, PlanPart, PlanStep};
use crate::theme::kit::Tip;
use crate::theme::{Colors, keys, kit, tokens};

// The steps stand in one line while each of them has this much room.
const STEP_MIN: f32 = 130.;
// The small pictures beside a part.
const THUMB: Size<Pixels> = size(px(128.), px(80.));
const THUMB_PHONE: Size<Pixels> = size(px(60.), px(128.));

// What this body keeps for itself: its fields and folds.
pub(super) struct State {}

impl State {
    pub fn new(_: &mut Window, _: &mut Context<BuildPage>) -> Self {
        Self {}
    }

    // For another chat.
    pub fn clear(&mut self) {}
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

impl BuildPage {
    pub(super) fn plan_body(&self, plan: &BuildPlan, c: &Colors, cx: &Context<Self>) -> AnyElement {
        // A choice that is not in the plan yet says so itself.
        let asked = plan.choices.iter().any(|q| q.asked.is_some());
        let waits = plan.waits.clone().filter(|_| !asked && !plan.approved);
        let parts = plan.parts.iter().enumerate().map(|(i, part)| {
            div()
                .flex()
                .flex_col()
                .when(i > 0, |d| d.border_t_1().border_color(c.border).pt(tokens::SPACE_4))
                .child(self.part_row(plan, part, c, cx))
        });
        let parts = div().flex().flex_col().gap(tokens::SPACE_4).children(parts);
        let choices = plan.choices.iter().enumerate().map(|(i, q)| {
            self.choice(plan, q, c, cx)
                .when(i > 0, |d| d.border_t_1().border_color(c.border))
        });
        let choices = div().flex().flex_col().children(choices);
        let label = if plan.started {
            "Choices"
        } else {
            "Choices I made, change any"
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .children(waits.map(|why| small(format!("Build all waits: {why}"), c.needs)))
            .child(if plan.story.is_empty() {
                small(plan.goal.clone(), c.fg_muted)
            } else {
                self.story(&plan.story, c)
            })
            .child(kit::group(kit::section("What you get", c), parts))
            .children((!plan.choices.is_empty()).then(|| kit::group(kit::section(label, c), choices)))
            .children(Self::good_to_know(plan, c))
            .into_any_element()
    }

    // The width the parts have.
    pub(super) fn body_width(&self) -> f32 {
        let room = f32::from(self.room);
        let beside = match self.layout() {
            Layout::Beside(w) => w,
            _ if self.side.is_some() => rules::talk_width(room).unwrap_or_default(),
            _ => 0.,
        };
        let page = (room - beside).min(f32::from(COLUMN));
        (page - 2. * f32::from(tokens::SPACE_24)).max(200.)
    }

    // In one line with arrows, or two beside each other in a narrow page.
    fn story(&self, steps: &[PlanStep], c: &Colors) -> Div {
        let width = self.body_width();
        let line = width >= STEP_MIN * steps.len() as f32;
        let half = ((width - f32::from(tokens::SPACE_6)) / 2.).floor();
        let mut row = div().flex().gap(tokens::SPACE_6).when(!line, |d| d.flex_wrap());
        for (i, step) in steps.iter().enumerate() {
            if line && i > 0 {
                let arrow = kit::icon("arrow-right", px(14.), c.fg_muted);
                row = row.child(div().flex().flex_none().items_center().child(arrow));
            }
            let card = kit::card(c)
                .min_w_0()
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_8)
                .line_height(px(18.))
                .child(small(step.title.clone(), c.fg_strong))
                .children(
                    step.detail
                        .clone()
                        .map(|d| small(d, c.fg_muted).text_size(tokens::TEXT_META)),
                );
            row = row.child(if line { card.flex_1() } else { card.w(px(half)) });
        }
        row
    }

    fn part_row(&self, plan: &BuildPlan, part: &PlanPart, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let pictures: Vec<Labelled> = part
            .screens
            .iter()
            .flat_map(|s| plan_now(plan, s).into_iter().chain(plan_after(plan, s)))
            .collect();
        let pictures = (!pictures.is_empty()).then(|| {
            div()
                .flex()
                .flex_none()
                .flex_wrap()
                .gap(tokens::SPACE_8)
                // Two beside each other.
                .max_w(THUMB.width * 2. + tokens::SPACE_8)
                .children(pictures.iter().map(|p| {
                    let thumb = if p.shot.phone { THUMB_PHONE } else { THUMB };
                    self.labelled(p, thumb.height, c, cx).flex_none().w(thumb.width)
                }))
        });
        let text = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w(px(220.))
            .gap(tokens::SPACE_4)
            .child(
                div()
                    .flex()
                    .gap(tokens::SPACE_8)
                    .child(strong(part.name.clone(), c).flex_1())
                    .child(tail(plural(part.tasks.len(), "task"), c.fg_muted, c)),
            )
            .child(small(part.notice.clone(), c.fg_muted));
        let id = part.id.clone();
        open_row(format!("build-part-{id}"), c)
            .debug_selector(|| format!("build-part-{id}"))
            .items_start()
            .flex_wrap()
            .gap(tokens::SPACE_16)
            .py(tokens::SPACE_12)
            .children(pictures)
            .child(text)
            .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)))
    }

    fn choice(&self, plan: &BuildPlan, q: &PlanChoice, c: &Colors, cx: &Context<Self>) -> Div {
        let open = !plan.started;
        let options = q
            .options
            .iter()
            .enumerate()
            .map(|(i, option)| self.option(q, i, option, open, c, cx));
        let asked = q.asked.as_ref().filter(|_| open);
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap_x(tokens::SPACE_16)
            .gap_y(tokens::SPACE_6)
            .py(tokens::SPACE_8)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w(px(240.))
                    .child(strong(q.question.clone(), c))
                    .child(small(q.why.clone(), c.fg_muted))
                    .children(
                        asked.map(|a| small(format!("Asked for \"{a}\", which the plan does not have yet"), c.needs)),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .min_w_0()
                    .max_w_full()
                    .gap(tokens::SPACE_4)
                    .children(options),
            )
    }

    // The option you asked for is on, else the plan's own. A long one wraps.
    fn option(
        &self,
        q: &PlanChoice,
        i: usize,
        option: &str,
        open: bool,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        let on = q.asked.as_ref().unwrap_or(&q.pick) == option;
        // The one on can be asked for once more, for when the chat did not change the plan.
        let again = on && q.asked.is_some();
        let clicks = open && !self.busy && (!on || again);
        let (hover, focus) = (c.list_hover, c.focus);
        let (choice, option) = (q.id.clone(), option.to_owned());
        div()
            .id(format!("build-choice-{choice}-{i}"))
            .debug_selector(|| format!("build-choice-{choice}-{i}"))
            .flex()
            .items_center()
            .min_w_0()
            .max_w_full()
            .min_h(tokens::H_CONTROL)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_4)
            .rounded(tokens::R_CONTROL)
            .border_1()
            .border_color(if on { c.border_strong } else { c.border_card })
            .text_size(tokens::TEXT_SMALL)
            .text_color(if on { c.fg_strong } else { c.fg_muted })
            .when(on, |d| d.bg(c.list_selected).font_weight(FontWeight::MEDIUM))
            .child(div().min_w_0().child(option.clone()))
            .when(again, |d| d.tip("Ask the chat again"))
            .when(clicks, |d| {
                d.tab_index(0)
                    .key_context(keys::CONTROL)
                    .focus_visible(move |d| d.border_color(focus))
                    .cursor_pointer()
                    .when(!on, |d| d.hover(move |d| d.bg(hover)))
                    .on_click(cx.listener(move |p, _, _, cx| {
                        let act = PlanAct::Choose {
                            choice: choice.clone(),
                            option: option.clone(),
                        };
                        p.plan_act(act, cx, |_, _, _| {});
                    }))
            })
    }

    // What the plan leaves alone, and the command Build all approves with it.
    fn good_to_know(plan: &BuildPlan, c: &Colors) -> Option<Div> {
        let stays = (!plan.untouched.is_empty()).then(|| {
            let verb = if plan.untouched.len() == 1 {
                "stays as it is"
            } else {
                "stay as they are"
            };
            format!("{} {verb}.", listed(&plan.untouched))
        });
        let lines: Vec<String> = plan.note.iter().cloned().chain(stays).collect();
        let check = plan.check.clone().map(|command| {
            div()
                .flex()
                .flex_wrap()
                .gap_x(tokens::SPACE_4)
                .child(small("Each merge is checked with", c.fg_muted))
                .child(small(command, c.fg).max_w_full().font_family(tokens::FONT_CODE))
        });
        if lines.is_empty() && check.is_none() {
            return None;
        }
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .children(lines.into_iter().map(|l| small(l, c.fg_muted)))
            .children(check);
        Some(kit::group(kit::section("Good to know", c), body))
    }
}
