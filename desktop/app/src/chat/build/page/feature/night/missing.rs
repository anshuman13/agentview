// The card of what was not built: why, and from when it can go on. You leave it out, or the build goes on with it.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::super::BuildPage;
use super::super::feature_of;
use super::super::problem::{Card, card};
use super::rules::{Missing, Of, Waiting, is_night, missing_now};
use crate::protocol::{BuildAct, BuildView};
use crate::theme::rest::unless;
use crate::theme::{Colors, kit};
use crate::time::now_ms;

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
            let act = leave_out(&it.of);
            let button = kit::button("build-missing-out", "Leave it out", c);
            unless(rests, button.debug_selector(|| "build-missing-out".into()), |b| {
                b.on_click(cx.listener(move |p, _, _, cx| p.tell(act.clone(), cx)))
            })
        });
        let again = it.again.map(|label| {
            let id = "build-missing-again";
            let button = if self.busy || rests {
                kit::primary_off(id, label, "", c)
            } else {
                kit::primary(id, label, "", c).on_click(cx.listener(|p, _, _, cx| p.tell(BuildAct::BuildRest, cx)))
            };
            button.debug_selector(move || id.into())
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
    }
}
