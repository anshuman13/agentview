// The build's line above the box: what is being built or what needs you, and Show or Hide for the list.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::Build;
use super::panel::{dot, mark_ask};
use super::rules::{self, Act};
use crate::chat::above;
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
    open: bool,
    failed: bool,
    // The card of a question shows, which says what the build waits for.
    asks: bool,
}

pub struct BuildLine {
    build: Entity<Build>,
    said: Option<Said>,
    _sub: Subscription,
}

impl BuildLine {
    pub fn new(build: Entity<Build>, cx: &mut Context<Self>) -> Self {
        let sub = cx.observe(&build, |l: &mut Self, build, cx| {
            let said = said(build.read(cx));
            if said != l.said {
                l.said = said;
                cx.notify();
            }
        });
        Self {
            build,
            said: None,
            _sub: sub,
        }
    }

    pub fn shows(&self) -> bool {
        self.said.is_some()
    }

    pub fn bridge_state(&self) -> Value {
        self.said.as_ref().map_or(
            Value::Null,
            |s| json!({ "title": s.title, "rest": s.rest, "open": s.open, "acts": s.act.is_some() }),
        )
    }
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
        open,
        asks,
    })
}

impl Render for BuildLine {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("build line", cx);
        let c = Theme::of(cx).c;
        let row = self.said.clone().map(|s| self.row(s, &c, cx));
        above::panel("build-line", window, &c).children(row)
    }
}

impl BuildLine {
    fn row(&self, s: Said, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let mark = match s.mark {
            Mark::Needs => mark_ask(c),
            Mark::Working => dot(c.agent),
            Mark::Rest => dot(c.fg_muted),
        };
        let mark = div().flex().flex_none().w(px(14.)).justify_center().child(mark);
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
        above::row()
            .id("build-line-row")
            .debug_selector(|| "build-line-row".into())
            .cursor_pointer()
            .on_click(cx.listener(|l, _, _, cx| l.build.update(cx, |b, cx| b.toggle(cx))))
            .child(mark)
            .child(
                div()
                    .flex_none()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(if s.asks { c.fg_muted } else { c.fg_strong })
                    .child(s.title),
            )
            .child(
                div()
                    .id("build-line-rest")
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(if s.failed { c.err } else { c.fg_muted })
                    .child(s.rest.clone())
                    .when(!s.rest.is_empty(), |d| d.tip(s.rest)),
            )
            .children(act)
            .child(
                div()
                    .flex_none()
                    .pl(tokens::SPACE_4)
                    .text_color(c.fg_muted)
                    .child(if s.open { "Hide" } else { "Show" }),
            )
    }
}
