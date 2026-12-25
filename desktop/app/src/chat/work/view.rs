use gpui_kit::prelude::*;
use gpui_kit::*;

use super::AllWork;
use super::piece::Piece;
use crate::chat::head::{self, HEAD_H};
use crate::protocol::{WorkRow, WorkState};
use crate::shell::frames;
use crate::theme::{Colors, Theme, kit, tokens};
use crate::time::now_ms;

const ROW_H: Pixels = px(42.);
const STATE_W: Pixels = px(100.);
const TIME_W: Pixels = px(64.);

pub fn column() -> Div {
    div()
        .flex()
        .flex_col()
        .w_full()
        .max_w(px(640. + 48.))
        .mx_auto()
        .px(tokens::SPACE_24)
        .pt(tokens::SPACE_24)
        .pb(tokens::SPACE_24)
}

// What did not load, in one line with Retry.
pub fn failed(text: &'static str, retry: Stateful<Div>, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(px(10.))
        .bg(c.field)
        .text_color(c.fg_muted)
        .child(kit::icon("sign-stopped", px(16.), c.err))
        .child(div().flex_1().min_w_0().child(text))
        .child(retry)
}

fn state(r: &WorkRow, c: &Colors) -> Div {
    let (icon, color, word) = match r.state {
        WorkState::Needs => ("sign-needs", c.needs, "Needs you"),
        WorkState::Running => ("sign-work", c.needs, "Working"),
        WorkState::Failed => ("sign-stopped", c.err, "Failed"),
        WorkState::Stopped => ("circle-slash", c.fg_muted, "Stopped"),
        WorkState::Done => ("sign-ready", c.ok, "Done"),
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

// The way in, above the box while the page is closed.
pub fn way_in(work: &Entity<AllWork>, c: &Colors) -> Stateful<Div> {
    let (work, hover) = (work.clone(), c.fg_strong);
    div()
        .id("all-work")
        .debug_selector(|| "all-work".into())
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_6)
        .px(px(22.))
        .pb(tokens::SPACE_8)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.text_color(hover))
        .child("All work")
        .child(kit::icon("chevron-right", px(12.), c.fg_muted))
        .on_click(move |_, window, cx| work.update(cx, |w, cx| w.show(window, cx)))
}

impl AllWork {
    fn header(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let open = self.pieces.last();
        let next = || kit::icon("chevron-right", px(12.), c.fg_muted);
        let name = open.map_or("All work", Piece::title).to_owned();
        let all = open.map(|_| {
            kit::crumb("work-all", "All work", c)
                .flex_none()
                .on_click(cx.listener(|w, _, _, cx| {
                    w.pieces.clear();
                    cx.notify();
                }))
        });
        // The page this one was opened from.
        let up = self.pieces.iter().rev().nth(1).map(|p| {
            kit::crumb("work-up", p.title().to_owned(), c).on_click(cx.listener(|w, _, _, cx| {
                w.pieces.pop();
                cx.notify();
            }))
        });
        let crumbs = all.into_iter().chain(up).flat_map(|crumb| {
            let next = next();
            [crumb.into_any_element(), next.into_any_element()]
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
                kit::crumb("work-back", head::title(self.store.read(cx)), c)
                    .on_click(cx.listener(|w, _, _, cx| w.close(cx))),
            )
            .child(next())
            .children(crumbs)
            .child(
                div()
                    .min_w(px(60.))
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(name),
            )
            .child(div().flex_1())
            .children(open.map_or_else(|| self.stop_all_button(c, cx), |p| self.piece_acts(p, c, cx)))
    }

    fn stop_all_button(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let any = self.works_unread(cx) || self.held().unwrap_or_default().iter().any(|r| self.can_stop(r));
        any.then(|| {
            let button = kit::button("work-stop-all", "Stop all", c)
                .debug_selector(|| "work-stop-all".into())
                .on_click(cx.listener(|w, _, _, cx| w.stop_all(cx)));
            div().flex_none().child(button)
        })
    }

    fn piece_acts(&self, p: &Piece, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let copy = p.printed().map(|_| {
            kit::button("work-copy", "Copy", c)
                .debug_selector(|| "work-copy".into())
                .on_click(cx.listener(|w, _, _, cx| w.copy(cx)))
        });
        let stop = self.can_stop(p.row()).then(|| stop_button(p.row(), c, cx));
        Some(
            div()
                .flex()
                .flex_none()
                .gap(tokens::SPACE_8)
                .children(copy)
                .children(stop),
        )
    }

    fn list(&mut self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let shown: Vec<WorkRow> = self.shown(cx).into_iter().cloned().collect();
        let which = |id: &'static str, label, failed: bool| {
            kit::seg_item(id, label, self.only_failed == failed, c)
                .debug_selector(|| id.into())
                .on_click(cx.listener(move |w, _, _, cx| {
                    w.only_failed = failed;
                    cx.notify();
                }))
        };
        let which = kit::segmented(
            [
                which("work-any", "All", false),
                which("work-only-failed", "Failed", true),
            ],
            c,
        );
        let not_read = self.failed.then(|| {
            let retry = kit::button("work-retry", "Retry", c)
                .debug_selector(|| "work-retry".into())
                .on_click(cx.listener(|w, _, _, cx| w.retry(cx)));
            failed("The work could not be loaded.", retry, c)
        });
        let not_stopped = self.not_stopped.clone().map(|why| div().text_color(c.err).child(why));
        // With nothing to search there is only the title and what it says.
        let find = self.held().is_some_and(|rows| !rows.is_empty()).then(|| {
            div()
                .flex()
                .items_center()
                .gap(px(10.))
                .child(kit::search(&self.field, c).border_color(c.border_card).flex_1())
                .child(which)
        });
        let top = column()
            .flex_none()
            .pb(px(0.))
            .gap(tokens::SPACE_12)
            .child(kit::title_bar("All work", None, c))
            .children(find)
            .children(not_read)
            .children(not_stopped);
        let page = div().flex().flex_col().size_full().child(top);
        if shown.is_empty() {
            let says = match self.held() {
                None if self.failed => return page,
                None => return page.child(column().pt(tokens::SPACE_12).child(kit::loading_text("work-loading"))),
                Some([]) => "Nothing has run in this chat yet",
                Some(_) if self.only_failed && self.field.read(cx).value().trim().is_empty() => "Nothing failed",
                Some(_) => "Nothing found",
            };
            return page.child(column().pt(tokens::SPACE_12).text_color(c.fg_muted).child(says));
        }
        let head = line(c)
            .h(px(32.))
            .text_size(tokens::TEXT_META)
            .text_color(c.fg_muted)
            .child(div().flex_1().child("Step"))
            .child(div().flex_none().w(STATE_W).child("State"))
            .child(div().flex_none().w(TIME_W).child("Time"));
        let colors = *c;
        let rows = uniform_list(
            "work-rows",
            shown.len(),
            cx.processor(move |w: &mut Self, range: std::ops::Range<usize>, _, cx| {
                range.map(|i| w.row(&shown[i], i, &colors, cx)).collect::<Vec<_>>()
            }),
        )
        .track_scroll(&self.scroll)
        .size_full();
        page.child(column().flex_none().pt(tokens::SPACE_4).pb(px(0.)).child(head))
            .child(div().flex_1().min_h_0().child(rows))
    }

    fn row(&self, r: &WorkRow, at: usize, c: &Colors, cx: &Context<Self>) -> Div {
        let (id, hover) = (r.id.clone(), c.list_hover);
        let time = self.times.get(at).cloned().unwrap_or_default();
        let row = line(c)
            .id(SharedString::from(format!("work-row-{}", r.id)))
            .debug_selector(|| format!("work-row-{}", r.id))
            .h(ROW_H)
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .on_click(cx.listener(move |w, _, _, cx| w.pick(&id, cx)))
            .child(div().flex_1().min_w_0().truncate().child(r.title.clone()))
            .children(self.can_stop(r).then(|| stop_button(r, c, cx)))
            .child(state(r, c))
            .child(
                div()
                    .flex_none()
                    .w(TIME_W)
                    .whitespace_nowrap()
                    .text_color(c.fg_muted)
                    .child(time),
            );
        column().pt(px(0.)).pb(px(0.)).child(row)
    }
}

fn stop_button(r: &WorkRow, c: &Colors, cx: &Context<AllWork>) -> Stateful<Div> {
    let (name, row) = (format!("work-stop-{}", r.id), r.clone());
    kit::button(SharedString::from(name.clone()), "Stop", c)
        .debug_selector(|| name)
        .on_click(cx.listener(move |w, _, _, cx| {
            cx.stop_propagation();
            w.stop(&row, cx);
        }))
}

impl Render for AllWork {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("all work", cx);
        let c = Theme::of(cx).c;
        self.times = self.clocks(cx);
        let body = match self.pieces.last() {
            Some(p) => self.piece_body(p, now_ms(), &c, cx),
            None => self.list(&c, cx).into_any_element(),
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .child(self.header(&c, cx))
            .child(div().flex_1().min_h_0().child(body))
            .children(
                self.copied
                    .is_some()
                    .then(|| kit::toast("Output copied", None, window, &c)),
            )
            .children(self.stop_text().map(|text| {
                let yes = cx.listener(|w, _, _, cx| w.answer(true, cx));
                let no = cx.listener(|w, _, _, cx| w.answer(false, cx));
                kit::dialog(
                    "work-stop-ask",
                    "Stop everything in this chat?",
                    text,
                    "Stop all",
                    yes,
                    no,
                )
                .for_good()
            }))
    }
}
