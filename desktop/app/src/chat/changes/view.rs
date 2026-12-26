use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Changes;
use super::rules::{Change, changed, changes, undo_all};
use crate::chat::head::{self, HEAD_H};
use crate::chat::work::column;
use crate::shell::frames;
use crate::theme::{Colors, Theme, kit, tokens};

const ROW_H: Pixels = px(42.);
const FILE_W: Pixels = px(160.);
const STATE_W: Pixels = px(130.);

// The line over the box, while there are changes to look through.
pub fn look_line(files: usize, c: &Colors) -> (Div, Stateful<Div>) {
    let line = div()
        .debug_selector(|| "changed-line".into())
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .bg(c.field)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg)
        .child(div().flex_1().min_w_0().child(format!("{}.", changed(files))));
    let look = kit::primary("look-through", "Look through them", "", c).debug_selector(|| "look-through".into());
    (line, look)
}

fn state(change: &Change, c: &Colors) -> Div {
    let (icon, color, word) = match change.state() {
        Some("undone") => ("sign-ended", c.fg_muted, "Undone"),
        Some(_) => ("sign-ready", c.ok, "Kept"),
        None => ("sign-ended", c.fg_muted, "Not looked at"),
    };
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_8)
        .w(STATE_W)
        .whitespace_nowrap()
        .text_color(c.fg_muted)
        .child(kit::icon(icon, px(16.), color))
        .child(word)
}

fn line(c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_16)
        .px(tokens::SPACE_8)
        .border_b_1()
        .border_color(c.border)
}

impl Changes {
    fn header(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let next = || kit::icon("chevron-right", px(12.), c.fg_muted);
        let name = if self.at.is_some() { "Changes" } else { "All changes" };
        let up = self.at.is_none().then(|| {
            kit::crumb("changes-one", "Changes", c)
                .flex_none()
                .on_click(cx.listener(|w, _, _, cx| w.resume(cx)))
        });
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(HEAD_H)
            .pl(px(22.))
            .pr(tokens::SPACE_16)
            .text_size(tokens::TEXT_SMALL)
            .border_b_1()
            .border_color(c.border)
            .child(
                kit::crumb("changes-back", head::title(self.store.read(cx)), c)
                    .on_click(cx.listener(|w, _, _, cx| w.close(cx))),
            )
            .child(next())
            .children(up.map(|up| {
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .child(up)
                    .child(next())
            }))
            .child(
                div()
                    .min_w(px(60.))
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(name),
            )
            .child(div().flex_1())
            .child(self.acts(c, cx))
    }

    fn acts(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let acts = div().flex().flex_none().gap(tokens::SPACE_8);
        if self.at.is_some() {
            return acts.child(
                kit::button("changes-all", "All changes", c)
                    .debug_selector(|| "changes-all".into())
                    .on_click(cx.listener(|w, _, _, cx| w.go(None, cx))),
            );
        }
        let all = changes(self.files(cx));
        let some = |is: fn(&Change) -> bool| self.can(cx) && all.iter().any(is);
        let undo = some(|c| !c.file.binary && c.state() != Some("undone")).then(|| {
            kit::button("changes-undo-all", "Undo all", c)
                .debug_selector(|| "changes-undo-all".into())
                .on_click(cx.listener(|w, _, _, cx| {
                    w.asks = true;
                    cx.notify();
                }))
        });
        let keep = some(|c| c.state().is_none()).then(|| {
            kit::primary("changes-keep-all", "Keep all", "", c)
                .debug_selector(|| "changes-keep-all".into())
                .on_click(cx.listener(|w, _, _, cx| w.decide_all("keep", cx)))
        });
        acts.children(undo).children(keep)
    }

    fn failure(&self, c: &Colors) -> Option<Div> {
        (self.failed.clone()).map(|why| div().text_color(c.err).child(why))
    }

    fn one(&self, at: usize, all: &[Change], c: &Colors, cx: &Context<Self>) -> Div {
        let change = &all[at];
        let code = match &self.code {
            Some((i, code)) if *i == at => div()
                .py(tokens::SPACE_8)
                .rounded(tokens::R_CARD)
                .bg(c.field)
                .overflow_hidden()
                .child(code.draw(cx)),
            _ => div().text_color(c.fg_muted).child(match change.file.large {
                true => "Too large to show, see Changes",
                false => "This file has no lines to show",
            }),
        };
        let body = column()
            .gap(tokens::SPACE_12)
            .child(kit::side_title(change.name(), Some(change.file.path.clone()), c))
            .child(code);
        let page = div()
            .id("change")
            .debug_selector(|| "change".into())
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .child(body);
        let foot = self.can(cx).then(|| self.foot(at, all, c, cx));
        div().flex().flex_col().size_full().child(page).children(foot)
    }

    fn foot(&self, at: usize, all: &[Change], c: &Colors, cx: &Context<Self>) -> Div {
        let state = all[at].state();
        let undo = (!all[at].file.binary && state != Some("undone")).then(|| {
            kit::button("change-undo", "Undo it", c)
                .debug_selector(|| "change-undo".into())
                .on_click(cx.listener(|w, _, _, cx| w.decide("undo", cx)))
        });
        let keep = kit::primary("change-keep", "Keep", "", c)
            .debug_selector(|| "change-keep".into())
            .on_click(cx.listener(|w, _, _, cx| w.decide("keep", cx)));
        let row = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .flex_1()
                    .text_color(c.fg_muted)
                    .child(format!("{} of {}", at + 1, all.len())),
            )
            .children(undo)
            .child(keep);
        div().flex_none().border_t_1().border_color(c.border).child(
            column()
                .py(px(14.))
                .gap(tokens::SPACE_8)
                .children(self.failure(c))
                .child(row),
        )
    }

    fn list(&self, all: &[Change], c: &Colors, cx: &Context<Self>) -> Div {
        let top = column()
            .flex_none()
            .pb(px(0.))
            .gap(tokens::SPACE_12)
            .child(kit::side_title("All changes", None, c))
            .children(self.failure(c));
        let head = line(c)
            .h(px(32.))
            .text_size(tokens::TEXT_META)
            .text_color(c.fg_muted)
            .child(div().flex_1().child("Change"))
            .child(div().flex_none().w(FILE_W).child("File"))
            .child(div().flex_none().w(STATE_W).child("State"));
        let (colors, count) = (*c, all.len());
        let rows = uniform_list(
            "change-rows",
            count,
            cx.processor(move |w: &mut Self, range: std::ops::Range<usize>, _, cx| {
                let all = changes(w.files(cx));
                let rows = range.filter_map(|i| Some(row(i, all.get(i)?, &colors, cx)));
                rows.collect::<Vec<_>>()
            }),
        )
        .size_full();
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(top)
            .child(column().flex_none().pt(tokens::SPACE_4).pb(px(0.)).child(head))
            .child(div().flex_1().min_h_0().child(rows))
    }
}

fn row(at: usize, change: &Change, c: &Colors, cx: &Context<Changes>) -> Div {
    let hover = c.list_hover;
    let row = line(c)
        .id(("change-row", at))
        .debug_selector(|| format!("change-row-{at}"))
        .h(ROW_H)
        .cursor_pointer()
        .hover(move |d| d.bg(hover))
        .on_click(cx.listener(move |w, _, _, cx| w.go(Some(at), cx)))
        .child(div().flex_1().min_w_0().truncate().child(change.name()))
        .child(
            div()
                .flex_none()
                .w(FILE_W)
                .truncate()
                .text_color(c.fg_muted)
                .child(change.file.path.clone()),
        )
        .child(state(change, c));
    column().pt(px(0.)).pb(px(0.)).child(row)
}

impl Render for Changes {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("changes", cx);
        let c = Theme::of(cx).c;
        let all = changes(self.files(cx));
        let body = match self.at.filter(|at| *at < all.len()) {
            Some(at) => self.one(at, &all, &c, cx),
            None => self.list(&all, &c, cx),
        };
        let count = all.len();
        let note = self.note.as_ref().map(|n| {
            let undo = kit::toast_action("change-back", "Undo")
                .debug_selector(|| "change-back".into())
                .on_click(cx.listener(|w, _, _, cx| w.take_back(cx)));
            kit::toast(n.text.clone(), Some(undo), window, &c)
        });
        let ask = self.asks.then(|| {
            let yes = cx.listener(|w, _, _, cx| w.decide_all("undo", cx));
            let no = cx.listener(|w, _, _, cx| {
                w.asks = false;
                cx.notify();
            });
            let text =
                "The files get the text they had before this answer. You can bring the changes back from the chat.";
            kit::dialog("undo-all", undo_all(count), text, "Undo all", yes, no).for_good()
        });
        div()
            .track_focus(&self.keys)
            // Enter keeps, one press for each change.
            .on_key_down(cx.listener(|w, e: &KeyDownEvent, _, cx| {
                if w.asks || e.keystroke.modifiers.modified() {
                    return;
                }
                match e.keystroke.key.as_str() {
                    "enter" if !e.is_held && w.at.is_some() => w.decide("keep", cx),
                    "escape" => w.close(cx),
                    _ => return,
                }
                cx.stop_propagation();
            }))
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .child(self.header(&c, cx))
            .child(div().flex_1().min_h_0().child(body))
            .children(note)
            .children(ask)
    }
}
