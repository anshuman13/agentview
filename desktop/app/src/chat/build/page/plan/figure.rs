// The small pictures of a plan: a screen with its name, and the one at the end of a task's row.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::pictures::{Shot, plan_shot};
use super::rules::{self, Opened};
use crate::protocol::{BuildPlan, DesignVersion, PlanPart, PlanScreen};
use crate::theme::kit::Tip;
use crate::theme::{Colors, keys, kit, tokens};

pub(in super::super) const PHONE_SHAPE: f32 = 390. / 844.;
pub(in super::super) const DESKTOP_SHAPE: f32 = 1280. / 800.;
const MINI: (f32, f32) = (60., 36.);
const DOT: Pixels = px(4.);

// A screen there is a picture of.
pub(super) struct Drawn<'a> {
    pub screen: &'a PlanScreen,
    pub shot: Shot,
    // None for the screen as it is today.
    pub version: Option<&'a DesignVersion>,
}

impl<'a> Drawn<'a> {
    pub fn states(&self) -> &'a [String] {
        self.version.map(|v| v.states.as_slice()).unwrap_or_default()
    }

    // One that is not drawn yet shows the screen as it is.
    pub fn name(&self) -> String {
        self.or_today(&self.screen.name)
    }

    pub fn app(&self) -> String {
        self.or_today(if self.shot.phone { "Phone" } else { "Mac" })
    }

    fn or_today(&self, name: &str) -> String {
        if self.version.is_some() {
            name.to_owned()
        } else {
            format!("{name} today")
        }
    }
}

// Those of the Mac first.
pub(super) fn drawn<'a>(plan: &BuildPlan, parts: &'a [PlanPart]) -> Vec<Drawn<'a>> {
    let screens = parts.iter().flat_map(|p| &p.screens);
    let mut all: Vec<_> = screens
        .filter_map(|screen| {
            let version = rules::version_of(screen);
            let shot = plan_shot(plan, screen, version)?;
            Some(Drawn { screen, shot, version })
        })
        .collect();
    all.sort_by_key(|d| d.shot.phone);
    all
}

// The frame, and how wide the picture in it is drawn. It shows the top left of a larger one.
#[derive(Clone, Copy)]
pub(in super::super) struct Fit {
    pub wide: f32,
    pub tall: f32,
    pub drawn: f32,
}

impl Fit {
    // As tall as the frame, so that a phone shows the whole width and the Mac its left part.
    pub fn tall(shot: &Shot, wide: f32, tall: f32) -> Self {
        let drawn = if shot.phone {
            wide
        } else {
            (tall * DESKTOP_SHAPE).max(wide)
        };
        Self { wide, tall, drawn }
    }
}

impl BuildPage {
    // A press opens `to`.
    pub(super) fn figure(
        &self,
        d: &Drawn<'_>,
        name: String,
        fit: Fit,
        to: Opened,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        self.framed(&d.screen.id, &d.shot, (name, d.states().len()), fit, c, cx)
            .on_click(cx.listener(move |p, _, _, cx| p.open_in_plan(to.clone(), cx)))
    }

    // A picture over its name, for what a press does. Dots beside the name say that it is drawn in more than one state.
    pub(in super::super) fn framed(
        &self,
        id: &str,
        shot: &Shot,
        (name, states): (String, usize),
        fit: Fit,
        c: &Colors,
        cx: &App,
    ) -> Stateful<Div> {
        let focus = c.focus;
        let dots = (states > 1).then(|| {
            let dot = || div().size(DOT).rounded_full().bg(c.fg_muted);
            div()
                .id(SharedString::from(format!("build-states-{id}")))
                .flex()
                .flex_none()
                .gap(tokens::SPACE_2)
                .children((0..states).map(|_| dot()))
                .tip(format!("{states} states"))
        });
        let id = SharedString::from(format!("build-figure-{id}"));
        let selector = id.clone();
        div()
            .id(id)
            .debug_selector(move || selector.to_string())
            .flex()
            .flex_col()
            .flex_none()
            .w(px(fit.wide))
            .gap(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .tab_index(0)
            .key_context(keys::CONTROL)
            .cursor_pointer()
            .hover(|d| d.opacity(0.85))
            .focus_visible(move |d| d.bg(focus.opacity(0.1)))
            .child(self.cropped(shot, (px(fit.wide), px(fit.tall)), px(fit.drawn), c, cx))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .text_size(tokens::TEXT_SMALL)
                    .child(kit::cut(name).min_w_0())
                    .children(dots),
            )
    }

    pub(super) fn mini(&self, d: &Drawn<'_>, c: &Colors, cx: &App) -> Div {
        let (wide, tall) = MINI;
        self.cropped(&d.shot, (px(wide), px(tall)), px(wide), c, cx)
    }
}
