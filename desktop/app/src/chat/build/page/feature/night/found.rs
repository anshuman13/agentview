// What the build found by itself. A new feature is only written as a plan: its page says why, what it would do and what
// is left for you to decide. A small change is built, and its chat takes it out again.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::super::BuildPage;
use super::super::super::plan::{section, sentence};
use super::rules::is_night;
use crate::chat::markdown;
use crate::protocol::{BuildAct, BuildPart, BuildState, BuildView, PlanAct};
use crate::theme::{Colors, kit, tokens};
use crate::time::now_ms;

// What goes to the chat, whose agent then has the plan as its own.
const GO_ON: &str = "I want this. Ask me what is not decided yet, one question at a time, then write the plan again.";

fn points(id: &str, title: &'static str, lines: &[String], c: &Colors) -> Option<Div> {
    let list: Vec<String> = lines.iter().map(|l| format!("- {l}")).collect();
    (!list.is_empty()).then(|| section(title, None, c).child(markdown(id, &list.join("\n"))))
}

impl BuildPage {
    pub(in super::super) fn found_plan_body(
        &self,
        part: &BuildPart,
        slug: &str,
        c: &Colors,
        cx: &Context<Self>,
    ) -> AnyElement {
        let plan = self.plans.get(slug);
        let parts = plan.map(|p| p.parts.as_slice()).unwrap_or_default();
        let does: Vec<String> = parts
            .iter()
            .map(|p| sentence(&p.notice))
            .filter(|x| !x.is_empty())
            .collect();
        let before = plan.map(|p| p.before.as_slice()).unwrap_or_default();
        let open = before.iter().filter(|q| q.kind == "question");
        let open: Vec<String> = open.map(|q| q.needs.text.clone()).collect();
        let failed = self.found_failed.clone().filter(|_| plan.is_none()).map(|why| {
            let retry =
                kit::button("build-found-retry", "Retry", c).on_click(cx.listener(|p, _, _, cx| p.load_found_plan(cx)));
            kit::failed(why, Some(retry), c)
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_24)
            .child(Self::page_top(&part.name, part.text.clone(), c))
            .children(Self::why_added(part, c))
            .children(points("build-found-does", "What it would do", &does, c))
            .children(points("build-found-open", "Not decided", &open, c))
            .children(failed)
            .into_any_element()
    }

    // The buttons of a feature the build found. A plan has none while the night runs, once you left it out, or while the
    // chat makes it ready.
    pub(in super::super::super) fn found_buttons(
        &self,
        view: &BuildView,
        part: &BuildPart,
        c: &Colors,
        cx: &Context<Self>,
    ) -> Vec<Stateful<Div>> {
        let night = is_night(view, now_ms());
        let plan = part.found.as_ref().and_then(|f| f.plan.clone());
        let Some(slug) = plan else {
            if self.tried_on().is_none() {
                return self.hold_button(view, part, c, cx).into_iter().collect();
            }
            let out = (!night).then(|| Self::remove_button(part, c, cx));
            return out.into_iter().collect();
        };
        if night || part.not_built.is_some() || self.planning() == Some(slug.as_str()) {
            return Vec::new();
        }
        let id = part.id.clone();
        // A build you stopped takes no answer any more.
        let leave = (view.sum.state != BuildState::Stopped).then(|| {
            kit::button("build-found-leave", "Not now", c)
                .debug_selector(|| "build-found-leave".into())
                .on_click(cx.listener(move |p, _, _, cx| {
                    let feature = Some(id.clone());
                    p.tell(BuildAct::SetAside { task: None, feature }, cx);
                }))
        });
        let (go, label) = ("build-found-go", "Go on with it");
        let go_on = if self.busy {
            kit::primary_off(go, label, "", c)
        } else {
            kit::primary(go, label, "", c).on_click(cx.listener(move |p, _, _, cx| p.go_on_with(slug.clone(), cx)))
        };
        let go_on = go_on.debug_selector(move || go.into());
        leave.into_iter().chain([go_on]).collect()
    }

    fn remove_button(part: &BuildPart, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let name = part.name.clone();
        kit::button("build-found-remove", "Remove", c)
            .debug_selector(|| "build-found-remove".into())
            .on_click(cx.listener(move |p, _, window, cx| {
                p.talk_about(format!("Take \u{201c}{name}\u{201d} out again."), window, cx);
            }))
    }

    fn go_on_with(&mut self, slug: String, cx: &mut Context<Self>) {
        let act = PlanAct::Change {
            part: None,
            screen: None,
            text: GO_ON.into(),
        };
        self.send(
            move |api, chat| api.plan_act(chat, &slug, &act),
            cx,
            |p, ok, cx| {
                if ok {
                    p.uncover(cx);
                }
            },
        );
    }
}
