// The card of what was not built: why, and from when it can go on. You leave it out, or the build goes on with it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::super::BuildPage;
use super::super::feature_of;
use super::super::problem::{Card, card};
use super::rules::{Missing, Of, Waiting, is_night, missing_now};
use crate::protocol::{BuildAct, BuildView};
use crate::theme::press::{edged, press};
use crate::theme::{Colors, kit};
use crate::time::now_ms;

// What the answer to a card is held under. Build the rest answers all of them.
fn out_id(run: &str, of: &Of) -> String {
    format!("{run} out {of:?}")
}

fn rest_id(run: &str) -> String {
    format!("{run} rest")
}

pub fn problem_id(run: &str, id: &str) -> String {
    format!("{run} problem {id}")
}

impl Missing {
    pub fn ids(&self, run: &str) -> Vec<String> {
        let rest = self.again.map(|_| rest_id(run));
        [out_id(run, &self.of)].into_iter().chain(rest).collect()
    }
}

// Those of all cards the build can have.
pub fn card_ids(view: &BuildView) -> Vec<String> {
    let run = &view.sum.id;
    let parts = view.parts.iter().map(|p| out_id(run, &Of::Feature(p.id.clone())));
    let tasks = view.tasks.iter().map(|t| out_id(run, &Of::Task(t.n)));
    let problems = view.problems.iter().map(|p| problem_id(run, &p.id));
    parts.chain(tasks).chain(problems).chain([rest_id(run)]).collect()
}

fn leave_out(of: &Of) -> BuildAct {
    match of {
        Of::Feature(id) => BuildAct::SetAside {
            task: None,
            feature: Some(id.clone()),
        },
        Of::Task(n) => BuildAct::SetAside {
            task: Some(*n),
            feature: None,
        },
    }
}

impl BuildPage {
    // What waits for you on the page of the whole build, after its questions. At night nothing does.
    pub(in super::super) fn waits_in<'a>(&self, view: &'a BuildView, cx: &App) -> Waiting<'a> {
        let now = now_ms();
        if is_night(view, now) {
            return Waiting::default();
        }
        let asks = self.asked_at(view, cx);
        let asked = asks.iter().filter_map(|n| feature_of(view, *n));
        let asked: Vec<&str> = asked.map(|p| p.id.as_str()).collect();
        Waiting {
            missing: missing_now(view, &asked, now),
            problems: view.problems.iter().collect(),
        }
    }

    // more: how many cards come after it. from: it names its feature, which opens.
    pub(in super::super) fn missing_panel(
        &self,
        run: &str,
        it: &Missing,
        more: usize,
        from: bool,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Div {
        let from = match &it.of {
            Of::Feature(id) if from => {
                let id = id.clone();
                let link = kit::more_link("build-missing-of", it.name.clone(), c)
                    .debug_selector(|| "build-missing-of".into())
                    .px_0()
                    .on_click(cx.listener(move |p, _, _, cx| p.open_part(Some(id.clone()), cx)));
                Some(div().flex().child(link))
            }
            _ => None,
        };
        let rests = self.rest.of(&format!("missing {:?}", it.of), cx);
        let out = it.out.then(|| {
            let (id, act) = (out_id(run, &it.of), leave_out(&it.of));
            let label = "Leave it out";
            press(
                "build-missing-out",
                label,
                edged,
                rests,
                cx,
                move |p: &mut BuildPage, _, cx| {
                    p.hold_card(&id, label, act.clone(), cx);
                },
            )
        });
        let again = it.again.map(|label| {
            let id = "build-missing-again";
            let button = if self.busy || rests {
                kit::primary_off(id, label, "", c)
            } else {
                let rest = rest_id(run);
                kit::primary(id, label, "", c)
                    .on_click(cx.listener(move |p, _, _, cx| p.hold_card(&rest, label, BuildAct::BuildRest, cx)))
            };
            button.debug_selector(move || id.into()).into_any_element()
        });
        card(
            "build-missing",
            Card {
                from,
                title: it.title.into(),
                texts: std::slice::from_ref(&it.text),
                more,
                buttons: out.into_iter().chain(again).collect(),
            },
            c,
        )
        .children(it.ids(run).iter().find_map(|id| self.not_sent(id, c, cx)))
    }
}
