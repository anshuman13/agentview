use crate::theme::kit::Tip as _;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Running;
use super::rules::{self, Act, Item, Kind};
use crate::chat::{above, timeline};
use crate::protocol::PendingRequest;
use crate::shell::frames;
use crate::store::Chats;
use crate::theme::{Colors, Theme, kit, tokens};

fn dot(color: Hsla) -> Div {
    let dot = div().size(px(7.)).rounded_full().bg(color);
    div().flex().flex_none().w(px(14.)).justify_center().child(dot)
}

fn mark(i: &Item, needs: bool, c: &Colors) -> AnyElement {
    let color = if needs { c.accent } else { c.fg_muted };
    match i.kind {
        Kind::Agent => dot(c.agent).into_any_element(),
        Kind::Build => kit::icon("tasklist", px(14.), color).into_any_element(),
        Kind::Side => kit::icon("comment-discussion", px(14.), color).into_any_element(),
        Kind::Command => kit::icon("terminal", px(14.), color).into_any_element(),
    }
}

// Whether a child's request can still be open, as the live list says.
fn still_open(chats: &Chats, chat: &str, request: &PendingRequest) -> bool {
    let child = chats.live.iter().find(|c| c.id == chat);
    child.is_none_or(|c| c.request.as_ref() == Some(request))
}

impl Running {
    // The line does not show, so no card of it may take keys.
    pub fn put_away(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.clone();
        self.asks.keep(Vec::new(), still_open, &store, window, cx);
    }

    fn button(&self, at: usize, item: &Item, act: &Act, c: &Colors, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        if !matches!(act, Act::OpenSpec(_)) && self.used.contains(&item.state()) {
            return None;
        }
        let label = match act {
            Act::StopTask | Act::StopTurn => "Stop",
            Act::Run { label, .. } => label,
            Act::OpenSpec(_) => "Open spec",
        };
        let (name, act) = (format!("running-{label}-{at}"), act.clone());
        Some(
            kit::button(SharedString::from(name.clone()), label, c)
                .debug_selector(|| name)
                .on_click(cx.listener(move |r, _, _, cx| {
                    cx.stop_propagation();
                    r.act(at, &act, cx);
                })),
        )
    }

    fn row(&self, at: usize, item: &Item, c: &Colors, cx: &mut Context<Self>) -> Div {
        let buttons: Vec<_> = item
            .acts
            .iter()
            .filter_map(|a| self.button(at, item, a, c, cx))
            .collect();
        let whole = SharedString::from(format!("{}\n{}", item.title, item.line));
        let clicks = item.kind != Kind::Agent;
        let quiet = self.quiet && !self.open;
        let needs = item.needs && !quiet;
        let text = div()
            .flex()
            .flex_1()
            .min_w_0()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .flex_none()
                    .max_w(relative(0.6))
                    .truncate()
                    .child(item.title.clone()),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(if needs { c.accent } else { c.fg_muted })
                    .child(item.line.clone()),
            );
        let line = above::row()
            .id(("running-row", at))
            .debug_selector(|| format!("running-row-{at}"))
            .tip(whole.clone())
            .when(clicks, |d| {
                d.cursor_pointer()
                    .on_click(cx.listener(move |r, _, _, cx| r.pick(at, cx)))
            })
            .when(quiet, |d| d.text_color(c.fg_muted))
            .child(mark(item, needs, c))
            .child(text)
            .children(
                self.times
                    .get(at)
                    .filter(|t| !t.is_empty())
                    .map(|t| div().flex_none().text_color(c.fg_muted).child(t.clone())),
            )
            .children(buttons);
        let detail = item.detail.as_ref().filter(|_| self.details.contains(&item.id));
        // One card at a time over the box.
        let ask = item.ask.as_ref().filter(|_| !quiet);
        let card = ask.and_then(|ask| self.asks.of(ask, cx));
        div()
            .flex()
            .flex_col()
            .flex_none()
            .child(line)
            .children(detail.map(|d| {
                div()
                    .id(("running-output", at))
                    .max_h(px(160.))
                    .overflow_y_scroll()
                    .pb(tokens::SPACE_4)
                    .child(timeline::code_block(d, c.fg, c))
            }))
            .children(card.map(|card| div().pb(tokens::SPACE_8).child(card)))
    }
}

impl Render for Running {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("running", cx);
        let c = Theme::of(cx).c;
        self.times = self.clocks();
        let asked: Vec<(String, PendingRequest)> = self
            .work
            .iter()
            .filter_map(|i| Some((i.chat.clone()?, i.ask.clone()?)))
            .collect();
        let store = self.store.clone();
        self.asks.keep(asked, still_open, &store, window, cx);
        let head = (self.work.len() > 1).then(|| {
            let needs = !self.quiet && self.work.iter().any(|i| i.needs);
            above::head("running-head", dot(c.agent).into_any_element())
                .cursor_pointer()
                .when(self.quiet, |d| d.text_color(c.fg_muted))
                .on_click(cx.listener(|r, _, _, cx| {
                    r.open = !r.open;
                    cx.notify();
                }))
                .child(rules::counts(&self.work))
                .when(needs, |d| d.child(div().text_color(c.accent).child("Needs you")))
                .child(above::chevron(self.open, &c))
        });
        let rows: Vec<Div> = if self.listed() {
            let work = self.work.iter().enumerate();
            work.map(|(at, i)| self.row(at, i, &c, cx)).collect()
        } else {
            Vec::new()
        };
        let failed = self.failed.clone().map(|e| div().text_color(c.err).child(e));
        above::panel("running", window, &c)
            .children(head)
            .children(rows)
            .children(failed)
    }
}
