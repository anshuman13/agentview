// A build with a stop time: how long it runs or why it ended, what it found by itself and what happened by the clock.
// rules.rs says what was not built and what can go on, missing.rs has its card, look.rs the page of the search for more
// work and found.rs that of a plan the build wrote by itself.
mod found;
mod look;
mod missing;
mod rules;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::BuildPage;
use super::super::plan::{open_row, section, sentence};
use super::rules::{found_rows, look_row};
use crate::protocol::{BuildPart, BuildView, NightEvent};
use crate::theme::{Colors, kit, tokens};
use crate::time::{clock, now_ms};
pub use missing::{card_ids, problem_id};
use rules::look_at;
pub use rules::{Waiting, is_night, missing_feature, missing_task, night_line};

const TIME_W: Pixels = px(44.);
// So that a line of text has 9 points over and under it.
const LINE: Pixels = tokens::ROW_H;

impl BuildPage {
    pub(super) fn night_says(view: &BuildView, c: &Colors) -> Option<Div> {
        let line = night_line(view, now_ms())?;
        Some(div().text_color(c.fg_muted).child(line))
    }

    // Why the build added a feature by itself.
    pub(super) fn why_added(part: &BuildPart, c: &Colors) -> Option<Div> {
        let why = part.found.as_ref().map(|f| sentence(&f.why))?;
        (!why.is_empty()).then(|| section("Why it was added", None, c).child(div().child(why)))
    }

    // The plan of the chat that is made ready now, by its slug.
    fn planning(&self) -> Option<&str> {
        let plan = self.newest_plan().filter(|p| !p.started)?;
        Some(&plan.slug)
    }

    // Under what you asked for: what the build found by itself, and the night, newest first.
    pub(super) fn night_rows(&self, view: &BuildView, c: &Colors, cx: &Context<Self>) -> Vec<Div> {
        let asks = self.asked_at(view, cx);
        let found = found_rows(view, &asks, self.planning());
        let look = look_row(view, &asks);
        let any = !found.is_empty() || look.is_some();
        let found = found.into_iter().map(|row| Self::feature_row(row, c, cx));
        let look = look.map(|row| self.work_row(view, &row, c, cx));
        let rows = div().flex().flex_col().children(found).children(look);
        let found = any.then(|| section("Found by itself", None, c).child(rows));
        let lines = view.night.iter().rev().enumerate();
        let lines = lines.map(|(i, event)| Self::happened(view, i, event, c, cx));
        let lines = div().flex().flex_col().children(lines);
        let night = (!view.night.is_empty()).then(|| section("The night", None, c).child(lines));
        found.into_iter().chain(night).collect()
    }

    // It opens the search or the feature it is about. A build with one feature is on its page already.
    fn happened(view: &BuildView, i: usize, event: &NightEvent, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let id = ("build-night", i);
        let look = look_at(view).filter(|_| event.look);
        let part = view.parts.iter().find(|p| Some(&p.id) == event.feature.as_ref());
        let part = part.filter(|_| view.parts.len() > 1).map(|p| p.id.clone());
        let row = if let Some(n) = look {
            open_row(id, c).on_click(cx.listener(move |p, _, _, cx| p.open_task(n, cx)))
        } else if part.is_some() {
            open_row(id, c).on_click(cx.listener(move |p, _, _, cx| p.open_part(part.clone(), cx)))
        } else {
            kit::still_row(id).mx(-kit::ROW_PAD)
        };
        let time = div()
            .flex_none()
            .w(TIME_W)
            .text_color(c.fg_muted)
            .child(clock(event.at));
        row.debug_selector(move || format!("build-night-{i}"))
            .min_h(LINE)
            .items_start()
            .gap(tokens::SPACE_16)
            .py(tokens::SPACE_8)
            .child(time)
            .child(div().flex_1().min_w_0().child(event.text.clone()))
    }
}
