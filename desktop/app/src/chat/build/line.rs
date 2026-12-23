// The build's line above the box: what is being built or what needs you, and Show or Hide for the list. A second one is
// for its design while that is not beside the chat.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::Build;
use super::panel::{dot, mark_ask};
use super::rules::{self, Act};
use crate::chat::above;
use crate::design::step::{DesignStep, rules::line};
use crate::shell::frames;
use crate::theme::kit::Tip;
use crate::theme::{Colors, Theme, tokens};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mark {
    Needs,
    Working,
    Rest,
}

#[derive(Debug, Clone, PartialEq)]
struct Said {
    mark: Mark,
    title: String,
    rest: String,
    act: Option<(Act, bool)>,
    // Start design is offered beside it.
    start: bool,
    open: bool,
    failed: bool,
    // The card of a question shows, which says what the build waits for.
    asks: bool,
}

// The line of a design that is closed.
#[derive(Debug, Clone, PartialEq)]
struct Closed {
    needs: bool,
    failed: bool,
    rest: String,
}

pub struct BuildLine {
    build: Entity<Build>,
    design: Entity<DesignStep>,
    said: Option<Said>,
    closed: Option<Closed>,
    _subs: [Subscription; 2],
}

impl BuildLine {
    pub fn new(build: Entity<Build>, design: Entity<DesignStep>, cx: &mut Context<Self>) -> Self {
        let sub = cx.observe(&build, |l: &mut Self, build, cx| {
            let said = said(build.read(cx));
            if said != l.said {
                l.said = said;
                cx.notify();
            }
        });
        let closes = cx.observe(&design, |l: &mut Self, design, cx| {
            let closed = closed(design.read(cx));
            if closed != l.closed {
                l.closed = closed;
                cx.notify();
            }
        });
        Self {
            build,
            design,
            said: None,
            closed: None,
            _subs: [sub, closes],
        }
    }

    pub fn shows(&self) -> bool {
        self.said.is_some() || self.closed.is_some()
    }

    pub fn bridge_state(&self) -> Value {
        self.said.as_ref().map_or(
            Value::Null,
            |s| json!({ "title": s.title, "rest": s.rest, "open": s.open, "acts": s.act.is_some() }),
        )
    }

    // What the design's line says, null while the design is on show or there is none.
    pub fn design_state(&self) -> Option<&str> {
        self.closed.as_ref().map(|d| d.rest.as_str())
    }
}

fn closed(d: &DesignStep) -> Option<Closed> {
    if !d.is_there() || d.on_show() {
        return None;
    }
    let Some((needs, rest)) = d.design.as_ref().zip(d.run.as_ref()).map(|(d, run)| line(d, run)) else {
        return Some(Closed {
            needs: false,
            failed: true,
            rest: d.failed.clone().unwrap_or_default(),
        });
    };
    Some(Closed {
        needs,
        failed: false,
        rest,
    })
}

fn said(b: &Build) -> Option<Said> {
    if !b.shows() {
        return None;
    }
    let open = b.is_open();
    let Some((run, flow)) = b.run.as_ref().zip(b.flow.as_ref()) else {
        return Some(Said {
            mark: Mark::Rest,
            title: "Build".into(),
            rest: b.failed.clone().filter(|_| !open).unwrap_or_default(),
            act: None,
            start: false,
            open,
            failed: true,
            asks: false,
        });
    };
    let asks = b.asking();
    let notice = rules::notice(run, flow, asks);
    let failed = b.refused.clone().or_else(|| b.failed.clone()).filter(|_| !open);
    let mark = match &notice {
        Some(n) if n.needs => Mark::Needs,
        _ if run.state == "running" => Mark::Working,
        _ => Mark::Rest,
    };
    // Review changes stays in the list: the line of a finished build says that it is.
    let start = notice.as_ref().is_some_and(|n| n.start) && !open && !b.acting;
    let act = notice.and_then(|n| match n.act {
        Some(act @ Act::Resume(_)) if !open && !b.acting => Some((act, n.primary)),
        _ => None,
    });
    Some(Said {
        mark,
        title: format!("Build {} of {}", flow.merged, flow.total),
        failed: failed.is_some(),
        rest: match failed {
            Some(why) => why,
            None if open || asks => String::new(),
            None => rules::strip(run, flow),
        },
        act,
        start,
        open,
        asks,
    })
}

impl Render for BuildLine {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("build line", cx);
        let c = Theme::of(cx).c;
        let row = self.said.clone().map(|s| self.row(s, &c, cx));
        let design = self.closed.clone().map(|d| self.design_row(d, &c));
        above::panel("build-line", window, &c).children(design).children(row)
    }
}

fn mark_slot(mark: impl IntoElement) -> Div {
    div().flex().flex_none().w(px(14.)).justify_center().child(mark)
}

fn title(text: String, c: &Colors) -> Div {
    div()
        .flex_none()
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(text)
}

fn rest(text: String, failed: bool, c: &Colors) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .truncate()
        .text_color(if failed { c.err } else { c.fg_muted })
        .child(text)
}

fn toggles(text: &'static str, c: &Colors) -> Div {
    div().flex_none().pl(tokens::SPACE_4).text_color(c.fg_muted).child(text)
}

impl BuildLine {
    fn design_row(&self, d: Closed, c: &Colors) -> Stateful<Div> {
        let design = self.design.clone();
        above::row()
            .id("design-line")
            .debug_selector(|| "design-line".into())
            .cursor_pointer()
            .on_click(move |_, _, cx| design.update(cx, |d, cx| d.open(true, cx)))
            .child(if d.needs {
                mark_slot(mark_ask(c))
            } else {
                mark_slot(dot(c.fg_muted))
            })
            .child(title("Design".into(), c))
            .child(rest(d.rest, d.failed, c))
            .child(toggles("Show", c))
    }

    fn row(&self, s: Said, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let mark = match s.mark {
            Mark::Needs => mark_ask(c),
            Mark::Working => dot(c.agent),
            Mark::Rest => dot(c.fg_muted),
        };
        let act = s.act.map(|(act, primary)| {
            let Act::Resume(label) = act else {
                return Button::new("build-line-act");
            };
            let build = self.build.clone();
            Button::new("build-line-act")
                .label(label)
                .debug_selector(|| "build-line-act".into())
                .xsmall()
                .when(primary, |b| b.primary())
                .on_click(move |_, _, cx| {
                    cx.stop_propagation();
                    build.update(cx, |b, cx| b.act(act, cx));
                })
        });
        let start = s.start.then(|| {
            let build = self.build.clone();
            Button::new("build-line-design")
                .label("Start design")
                .debug_selector(|| "build-line-design".into())
                .xsmall()
                .on_click(move |_, _, cx| {
                    cx.stop_propagation();
                    build.update(cx, |b, cx| b.start_design(cx));
                })
        });
        above::row()
            .id("build-line-row")
            .debug_selector(|| "build-line-row".into())
            .cursor_pointer()
            .on_click(cx.listener(|l, _, _, cx| l.build.update(cx, |b, cx| b.toggle(cx))))
            .child(mark_slot(mark))
            .child(title(s.title, c).when(s.asks, |d| d.text_color(c.fg_muted)))
            .child(
                rest(s.rest.clone(), s.failed, c)
                    .id("build-line-rest")
                    .when(!s.rest.is_empty(), |d| d.tip(s.rest)),
            )
            .children(start)
            .children(act)
            .child(toggles(if s.open { "Hide" } else { "Show" }, c))
    }
}
