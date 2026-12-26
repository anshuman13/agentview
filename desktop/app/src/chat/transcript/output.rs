// What an open step printed. The server sends the first part of a long output, and Show all of it loads the rest.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::row::RowView;
use super::timeline::{code_box, icon};
use crate::net::NetResult;
use crate::theme::{Colors, kit, tokens};

// Longest run of text one row of the list draws.
const PART_LINES: usize = 40;
const PART_CHARS: usize = 4000;
const TALL: Pixels = px(420.);
const AHEAD: Pixels = px(400.);

#[derive(Default)]
pub enum Whole {
    #[default]
    First,
    Loading,
    Here(Vec<SharedString>, ListState),
    Gone,
    Failed,
}

impl Whole {
    pub fn of(answer: NetResult<Option<String>>) -> Self {
        match answer {
            Ok(Some(text)) => {
                let parts = parts(&text);
                let list = ListState::new(parts.len(), ListAlignment::Top, AHEAD);
                Self::Here(parts, list)
            }
            Ok(None) => Self::Gone,
            Err(_) => Self::Failed,
        }
    }
}

// A long output in parts of whole lines. A very long line is split.
fn parts(text: &str) -> Vec<SharedString> {
    let mut lines: Vec<&str> = Vec::new();
    for mut line in text.trim_end_matches('\n').split('\n') {
        while let Some((at, _)) = line.char_indices().nth(PART_CHARS) {
            lines.push(&line[..at]);
            line = &line[at..];
        }
        lines.push(line);
    }
    lines.chunks(PART_LINES).map(|l| l.join("\n").into()).collect()
}

// The lines of a whole output, which draws only those in sight.
pub fn whole_lines(parts: &[SharedString], state: &ListState) -> List {
    let parts = parts.to_vec();
    list(state.clone(), move |i, _, _| {
        div().w_full().child(parts[i].clone()).into_any()
    })
}

// Under a first part: that it is one, and how to load the rest.
pub fn rest_line(whole: &Whole, step: &str, c: &Colors, load: impl Fn(&mut App) + 'static) -> Div {
    let load = |label: &'static str| {
        kit::button(ElementId::Name(format!("whole-{step}").into()), label, c)
            .debug_selector(|| "whole-output".into())
            .on_click(move |_, _, cx| load(cx))
    };
    let row = div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .mt(tokens::SPACE_8)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .bg(c.background_quiet)
        .text_color(c.fg);
    let says = |text: &'static str| div().flex_1().min_w_0().child(text);
    match whole {
        Whole::Loading => row
            .child(icon("loading", tokens::ICON, c.fg_muted))
            .child("Loading the rest"),
        Whole::Gone => row.child(says("Only the first part is shown. The rest is gone.")),
        Whole::Failed => row.child(says("The rest could not be loaded.")).child(load("Retry")),
        _ => row
            .child(says("Only the first part is shown."))
            .child(load("Show all of it")),
    }
}

impl RowView {
    fn load_whole(&mut self, step: String, cx: &mut Context<Self>) {
        let Some(list) = self.list.upgrade() else { return };
        let store = list.read(cx).store.read(cx);
        let (api, chat) = (store.api(), store.chat_id().to_owned());
        self.whole = Whole::Loading;
        self.resized(cx);
        let answer = cx.background_spawn(async move { api.output(&chat, &step) });
        cx.spawn(async move |this, cx| {
            let whole = Whole::of(answer.await);
            this.update(cx, |r, cx| {
                r.whole = whole;
                r.resized(cx);
            })
            .ok();
        })
        .detach();
    }

    // `step` is the id of the tool call the output is of.
    pub(super) fn output(&self, step: &str, text: &str, cut: bool, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        if let Whole::Here(parts, state) = &self.whole {
            return Some(code_box(c.fg, c).h(TALL).child(whole_lines(parts, state).size_full()));
        }
        let first = (!text.is_empty()).then(|| code_box(c.fg, c).child(text.to_owned()));
        if !cut {
            return first;
        }
        let (this, id) = (cx.weak_entity(), step.to_owned());
        let row = rest_line(&self.whole, step, c, move |cx| {
            let _ = this.update(cx, |r, cx| r.load_whole(id.clone(), cx));
        });
        Some(div().children(first).child(row))
    }
}

#[cfg(test)]
mod tests {
    use super::{Whole, parts};

    #[test]
    fn the_last_line_is_in_the_last_part() {
        let long = "æ".repeat(9000);
        let mut lines: Vec<String> = (1..=500).map(|i| format!("test {i} pass")).collect();
        lines.extend([String::new(), long, "113 pass, 0 fail".into()]);
        let parts = parts(&format!("{}\n", lines.join("\n")));
        assert!(parts.last().is_some_and(|p| p.ends_with("\n113 pass, 0 fail")));
        let same = |t: String| t.replace('\n', "");
        assert_eq!(same(parts.join("")), same(lines.join("")));
    }

    #[test]
    fn an_output_that_is_gone_differs_from_one_that_did_not_load() {
        assert!(matches!(Whole::of(Ok(None)), Whole::Gone));
        assert!(matches!(Whole::of(Err("offline".into())), Whole::Failed));
        assert!(matches!(Whole::of(Ok(Some("all".into()))), Whole::Here(p, _) if p.len() == 1));
    }
}
