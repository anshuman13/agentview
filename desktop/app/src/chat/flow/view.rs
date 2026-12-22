// The panel: one line with the counts, what is tested and the helpers, then the lanes, which fold away under it.
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Flow;
use super::helpers::MOST;
use super::rules::{self, Mark};
use crate::protocol::{BuildFlow, FlowLane, FlowState, FlowTask};
use crate::shell::frames;
use crate::theme::{Colors, Theme, kit, tokens};

const LABEL_W: Pixels = px(96.);
const CARD_W: Pixels = px(168.);

impl Render for Flow {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("flow", cx);
        self.drawn = self.helpers(cx);
        let c = Theme::of(cx).c;
        let failed = self.failed.clone().map(|why| {
            let retry = kit::button("flow-retry", "Retry", &c).on_click(cx.listener(|f, _, _, cx| f.load(cx)));
            div()
                .px(tokens::SPACE_16)
                .pb(tokens::SPACE_8)
                .child(kit::failed(why, Some(retry), &c))
        });
        let flow = self.flow.clone().filter(|f| f.total > 0);
        div()
            .flex()
            .flex_col()
            .w_full()
            .border_b_1()
            .border_color(c.border)
            .children(flow.as_ref().map(|f| self.bar(f, &c, cx)))
            .children(failed)
            .children(flow.filter(|_| !self.folded).map(|f| self.lanes(&f, &c, cx)))
    }
}

impl Flow {
    fn bar(&self, flow: &BuildFlow, c: &Colors, cx: &mut Context<Self>) -> Div {
        let chevron = if self.folded { "chevron-right" } else { "chevron-down" };
        let testing = rules::testing(flow).map(|text| {
            let whole = SharedString::from(text.clone());
            div()
                .id("flow-testing")
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .tooltip(move |w, cx| Tooltip::new(whole.clone()).build(w, cx))
                .child(text)
        });
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(tokens::H_HEADER)
            .px(tokens::SPACE_16)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .child(
                div()
                    .id("flow-fold")
                    .flex()
                    .flex_1()
                    .min_w_0()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .cursor_pointer()
                    .on_click(cx.listener(|f, _, _, cx| {
                        f.folded = !f.folded;
                        cx.notify();
                    }))
                    .child(
                        div()
                            .flex()
                            .flex_none()
                            .items_center()
                            .gap(tokens::SPACE_4)
                            .text_color(c.fg)
                            .child(kit::icon(chevron, px(16.), c.fg_muted))
                            .child(rules::summary(flow)),
                    )
                    .children(testing),
            )
            .children(self.drawn.map(|n| Self::stepper(n, c, cx)))
    }

    fn stepper(n: u32, c: &Colors, cx: &mut Context<Self>) -> Div {
        let button = |id: &'static str, icon: &str, tip: &'static str, to: Option<u32>| match to {
            Some(to) => kit::icon_button(id, icon, c)
                .tooltip(move |w, cx| Tooltip::new(tip).build(w, cx))
                .on_click(cx.listener(move |f, _, _, cx| f.pick_helpers(to, cx))),
            None => kit::icon_button_off(id, icon, c),
        };
        div()
            .flex()
            .flex_none()
            .items_center()
            .child(button("flow-fewer", "remove", "Fewer helpers", n.checked_sub(1)))
            .child(format!("Helpers: {n}"))
            .child(button("flow-more", "add", "More helpers", (n < MOST).then_some(n + 1)))
    }

    fn lanes(&self, flow: &BuildFlow, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let rows: Vec<Div> = flow
            .lanes
            .iter()
            .zip(&self.lanes)
            .enumerate()
            .map(|(ix, (lane, (_, scroll)))| self.lane(ix, lane, scroll, c, cx))
            .collect();
        div()
            .id("flow-lanes")
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .max_h(self.tall)
            .overflow_y_scroll()
            .px(tokens::SPACE_16)
            .pb(tokens::SPACE_12)
            .children(rows)
    }

    fn lane(&self, ix: usize, lane: &FlowLane, scroll: &ScrollHandle, c: &Colors, cx: &mut Context<Self>) -> Div {
        let cards: Vec<Div> = lane
            .tasks
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let link = div()
                    .flex_none()
                    .w(tokens::SPACE_16)
                    .h(px(1.))
                    .mt(px(17.))
                    .bg(c.border_strong);
                div()
                    .flex()
                    .flex_none()
                    .when(i > 0, |d| d.child(link))
                    .child(self.card(t, c, cx))
            })
            .collect();
        div()
            .flex()
            .flex_none()
            .w_full()
            .when(!lane.title.is_empty(), |d| {
                d.child(
                    div()
                        .flex_none()
                        .w(LABEL_W)
                        .pt(tokens::SPACE_8)
                        .pr(tokens::SPACE_12)
                        .text_size(tokens::TEXT_SMALL)
                        .line_height(px(18.))
                        .text_color(c.fg_muted)
                        .child(lane.title.clone()),
                )
            })
            .child(
                div()
                    .id(("flow-lane", ix))
                    .flex()
                    .flex_1()
                    .min_w_0()
                    .overflow_x_scroll()
                    // The wheel over a lane scrolls the lanes.
                    .restrict_scroll_to_axis()
                    .track_scroll(scroll)
                    .children(cards),
            )
    }

    fn card(&self, t: &FlowTask, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let working = t.state == FlowState::Working;
        let over = matches!(t.state, FlowState::Merged | FlowState::Blocked) && !t.needs;
        let edge = match t.state {
            _ if t.needs => c.warn,
            FlowState::Working => c.agent,
            FlowState::Built | FlowState::Started => c.fg_muted,
            _ => c.border,
        };
        let title = format!("{}. {}", t.n, t.text);
        let line = rules::line(t);
        let commits = rules::commits(t);
        let whole = [&title, &line, &commits]
            .map(String::as_str)
            .join("\n")
            .trim_end()
            .to_owned();
        let small = || {
            div()
                .text_size(tokens::TEXT_SMALL)
                .line_height(px(16.))
                .text_color(c.fg_muted)
        };
        let now = if working { c.agent } else { c.fg };
        let steps = rules::marks(t).map(|marks| {
            div().flex().gap(px(3.)).mt(tokens::SPACE_2).children(marks.map(|m| {
                div().flex_1().h(tokens::SPACE_4).rounded(px(2.)).bg(match m {
                    Mark::Done => c.fg_muted,
                    Mark::Now => now,
                    Mark::Open => c.border,
                })
            }))
        });
        let resume = (t.needs && self.resumes()).then(|| {
            let button = kit::button(("flow-resume", t.n as usize), "Resume", c)
                .on_click(cx.listener(|f, _, _, cx| f.resume(cx)));
            div().flex().mt(tokens::SPACE_4).child(button)
        });
        div()
            .id(("flow-card", t.n as usize))
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_4)
            .w(CARD_W)
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(edge)
            .when(t.state == FlowState::Built, |d| d.border_dashed())
            .when(over, |d| d.bg(c.field))
            .tooltip(move |w, cx| Tooltip::new(whole.clone()).build(w, cx))
            .child(
                div()
                    .text_size(tokens::TEXT_BODY)
                    .line_height(px(18.))
                    .line_clamp(2)
                    .text_ellipsis()
                    .text_color(if over { c.fg_muted } else { c.fg })
                    .child(title),
            )
            .when(!line.is_empty(), |d| {
                d.child(
                    small()
                        .line_clamp(3)
                        .text_ellipsis()
                        .when(t.needs, |d| d.text_color(c.warn))
                        .child(line),
                )
            })
            .children(t.round.clone().map(|r| small().child(r)))
            .children(steps)
            .children(resume)
    }
}
