// What a build says in the conversation, such as "Refund list for staff is done": a small card that opens what it is
// about on the page.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::BuildPage;
use super::rules::Pick;
use crate::format::capital;
use crate::protocol::BuildRun;
use crate::theme::{Colors, kit, tokens};
use crate::time::{now_ms, stamp};

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(test, derive(serde::Deserialize))]
pub struct Said {
    // The id of the build, or the slug of a plan that is ready.
    run: String,
    // "part-list", "task-9", "check", "end" or "plan".
    about: String,
    title: String,
    detail: String,
}

impl Said {
    pub fn is_plan(&self) -> bool {
        self.about == PLAN
    }
}

const PLAN: &str = "plan";

// "<slug>:plan:<when>", at the end of the turn that wrote it.
fn plan_ready(id: &str, text: &str) -> Option<Said> {
    let (rest, at) = id.rsplit_once(':')?;
    let (slug, about) = rest.rsplit_once(':')?;
    let known = about == PLAN && !slug.is_empty() && !slug.contains(':') && at.parse::<u64>().is_ok();
    known.then(|| Said {
        run: slug.to_owned(),
        about: PLAN.to_owned(),
        title: text.to_owned(),
        detail: String::new(),
    })
}

// The server names such a line "<build>:<what it is about>:<when>", and starts its text with the build's title.
pub fn said(id: &str, text: &str, builds: &[BuildRun]) -> Option<Said> {
    if let Some(plan) = plan_ready(id, text) {
        return Some(plan);
    }
    let of = |r: &BuildRun| id.strip_prefix(r.id.as_str())?.strip_prefix(':')?.rsplit_once(':');
    let run = builds.iter().filter(|r| r.engine).find(|r| of(r).is_some())?;
    let (about, _) = of(run)?;
    let title = run.title.strip_prefix("Build: ").unwrap_or(&run.title);
    // With several builds in the chat it says which one.
    let own = |r: &&BuildRun| r.engine && r.chat_id == run.chat_id;
    let words = if builds.iter().filter(own).count() > 1 {
        text.to_owned()
    } else {
        let rest = text.strip_prefix(title).and_then(|t| t.strip_prefix(": "));
        rest.map_or_else(|| text.to_owned(), capital)
    };
    let (title, detail) = words.split_once(". ").unwrap_or((&words, ""));
    Some(Said {
        run: run.id.clone(),
        about: about.to_owned(),
        title: title.trim_end_matches('.').to_owned(),
        detail: detail.to_owned(),
    })
}

pub fn card(said: Said, at: i64, page: Entity<BuildPage>, c: &Colors) -> AnyElement {
    let hover = c.card_hover;
    let when = stamp(at, now_ms());
    let detail = if said.detail.is_empty() {
        when
    } else {
        format!("{when} · {}", said.detail)
    };
    kit::card(c)
        .id(SharedString::from(format!("build-said-{}-{}", said.run, said.about)))
        .my(tokens::SPACE_4)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .text_size(tokens::TEXT_SMALL)
        .cursor_pointer()
        .hover(move |d| d.bg(hover))
        .child(
            div()
                .flex()
                .items_start()
                .gap(tokens::SPACE_8)
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_color(c.fg_strong)
                        .child(said.title.clone()),
                )
                .child(
                    div()
                        .flex()
                        .flex_none()
                        .items_center()
                        .h(tokens::H_PILL)
                        .child(kit::icon("chevron-right", tokens::ICON_SMALL, c.fg_muted)),
                ),
        )
        .child(div().text_color(c.fg_muted).child(detail))
        .on_click(move |_, _, cx| page.update(cx, |p, cx| p.show_said(&said, cx)))
        .into_any_element()
}

// The plan waits for you. An older plan of the chat is only named, because the page has the newest.
pub fn plan_card(said: &Said, page: Entity<BuildPage>, c: &Colors, cx: &App) -> AnyElement {
    let newest = page.read(cx).has_newest(&said.run);
    let read = newest.then(|| {
        kit::primary("build-plan-read", "Read the plan", "", c)
            .debug_selector(|| "build-plan-read".into())
            .on_click(move |_, _, cx| page.update(cx, |p, cx| p.read_plan(cx)))
    });
    let row = div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .min_h(tokens::H_BAR)
        .pl(tokens::SPACE_16)
        .pr(tokens::SPACE_8)
        .child(kit::icon("checklist", tokens::ICON_ROW, c.fg_muted))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(said.title.clone()),
        )
        .children(read);
    kit::card(c).my(tokens::SPACE_4).child(row).into_any_element()
}

impl BuildPage {
    fn has_newest(&self, slug: &str) -> bool {
        self.key.plan.as_ref().is_some_and(|(s, _)| s == slug)
    }

    // A plan that is being built is on the page of its build.
    fn read_plan(&mut self, cx: &mut Context<Self>) {
        self.leave_talk(cx);
        if self.newest_plan().is_some_and(|p| !p.started) {
            self.choose(Pick::Plan, cx);
        }
    }

    fn show_said(&mut self, said: &Said, cx: &mut Context<Self>) {
        self.leave_talk(cx);
        if !matches!(self.shown(), Some(super::Shown::Build(v)) if v.sum.id == said.run) {
            self.choose(Pick::Build(said.run.clone()), cx);
        }
        if let Some(part) = said.about.strip_prefix("part-") {
            return self.open_part(Some(part.to_owned()), cx);
        }
        self.open_part(None, cx);
        if let Some(n) = said.about.strip_prefix("task-").and_then(|n| n.parse().ok()) {
            self.open_task(n, cx);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Said, said};
    use crate::protocol::BuildRun;

    // The phone reads the same list.
    #[test]
    fn a_line_of_a_build_is_known_by_its_id() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            id: String,
            text: String,
            builds: Vec<BuildRun>,
            expected: Option<Said>,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/build-lines.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            assert_eq!(said(&c.id, &c.text, &c.builds), c.expected, "{}", c.name);
        }
    }
}
