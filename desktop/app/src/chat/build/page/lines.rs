// What a build says in the conversation, such as "Refund list for staff is done": a small card that opens what it is
// about on the page.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::Pick;
use super::{BuildPage, Side};
use crate::format::capital;
use crate::protocol::BuildRun;
use crate::theme::{Colors, kit, tokens};
use crate::time::{now_ms, stamp};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Said {
    run: String,
    // "part-list", "task-9", "check" or "end".
    about: String,
    title: String,
    detail: String,
}

// The server names such a line "<build>:<what it is about>:<when>", and starts its text with the build's title.
pub fn said(id: &str, text: &str, builds: &[BuildRun]) -> Option<Said> {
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
                .child(div().flex().flex_none().items_center().h(px(20.)).child(kit::icon(
                    "chevron-right",
                    px(12.),
                    c.fg_muted,
                ))),
        )
        .child(div().text_color(c.fg_muted).child(detail))
        .on_click(move |_, _, cx| page.update(cx, |p, cx| p.show_said(&said, cx)))
        .into_any_element()
}

impl BuildPage {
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
            self.open_side(Side::Task(n), cx);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::said;
    use crate::protocol::BuildRun;

    #[test]
    fn a_line_of_a_build_is_known_by_its_id() {
        let run = BuildRun {
            id: "r1".into(),
            title: "Build: Shop: refunds".into(),
            engine: true,
            ..Default::default()
        };
        let builds = [run];
        let got = said(
            "r1:part-list:1700",
            "Shop: refunds: The list is done. Notes work.",
            &builds,
        )
        .unwrap();
        assert_eq!(
            (got.about.as_str(), got.title.as_str()),
            ("part-list", "The list is done")
        );
        assert_eq!(got.detail, "Notes work.");
        assert_eq!(said("r12:end:1700", "It ended", &builds), None);
        assert_eq!(said("e4", "Compacted", &builds), None);
    }
}
