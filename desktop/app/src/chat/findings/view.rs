use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Findings;
use super::rules::{file, found, key, line as says, none, weight};
use crate::chat::composer::message;
use crate::chat::head::{self, HEAD_H};
use crate::chat::work::{column, not_read};
use crate::protocol::Finding;
use crate::shell::frames;
use crate::store::Store;
use crate::theme::{Colors, Theme, kit, tokens};

const ROW_H: Pixels = px(42.);
const FILE_W: Pixels = px(160.);
const WEIGHT_W: Pixels = px(100.);

fn box_line(text: String, act: Stateful<Div>, c: &Colors) -> Div {
    div()
        .debug_selector(|| "findings-line".into())
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .bg(c.field)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg)
        .child(div().flex_1().min_w_0().child(text))
        .child(act)
}

// Over the box: the way into what the last review found while some of it waits, else the offer to review the changes you
// kept.
pub fn over_box(findings: &Entity<Findings>, store: &Entity<Store>, offers: bool, c: &Colors, cx: &App) -> Option<Div> {
    if store.read(cx).chats.session.read_only == Some(true) {
        return None;
    }
    let review = findings.read(cx).review.as_ref();
    if let Some((review, text)) = review.and_then(|r| Some((r, says(r)?))) {
        let look = match review.done {
            0 => kit::primary("findings-look", "Look through them", "", c),
            _ => kit::button("findings-look", "Next", c),
        };
        let findings = findings.clone();
        let look = look
            .debug_selector(|| "findings-look".into())
            .on_click(move |_, window, cx| findings.update(cx, |w, cx| w.show(window, cx)));
        return Some(box_line(format!("{text}."), look, c));
    }
    let store = store.clone();
    offers.then(|| {
        let review = kit::button("findings-review", "Review", c)
            .debug_selector(|| "findings-review".into())
            .on_click(move |_, _, cx| {
                let (id, text) = (uuid::Uuid::new_v4().to_string(), "/code-review");
                if let Some(msg) = message(text, false, false, id.clone()) {
                    store.update(cx, |s, cx| s.say(&id, text, msg, cx)).detach();
                }
            });
        box_line("A review looks for mistakes in them.".into(), review, c)
    })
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

fn cell(w: Pixels) -> Div {
    div().flex_none().w(w).truncate()
}

impl Findings {
    fn header(&self, listed: bool, c: &Colors, cx: &Context<Self>) -> Div {
        let next = || kit::icon("chevron-right", px(12.), c.fg_muted);
        let name = if listed { "All findings" } else { "Findings" };
        let up = listed.then(|| {
            // With none that waits there is nothing to go to.
            let up = match self.waiting().is_empty() {
                true => div().text_color(c.fg_muted).child("Findings").into_any_element(),
                false => kit::crumb("findings-one", "Findings", c)
                    .flex_none()
                    .on_click(cx.listener(|w, _, _, cx| w.go(w.at.clone(), cx)))
                    .into_any_element(),
            };
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .child(up)
                .child(next())
        });
        let all = (!listed).then(|| {
            let all = kit::button("findings-all", "All findings", c)
                .debug_selector(|| "findings-all".into())
                .on_click(cx.listener(|w, _, _, cx| w.go_all(cx)));
            div().flex_none().child(all)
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
                kit::crumb("findings-back", head::title(self.store.read(cx)), c)
                    .on_click(cx.listener(|w, _, _, cx| w.close(cx))),
            )
            .child(next())
            .children(up)
            .child(
                div()
                    .min_w(px(60.))
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(name),
            )
            .child(div().flex_1())
            .children(all)
    }

    fn failure(&self, c: &Colors) -> Option<Div> {
        (self.failed.clone()).map(|why| div().text_color(c.err).child(why))
    }

    fn page(&self, f: &Finding, c: &Colors, cx: &Context<Self>) -> Div {
        let code = (self.code.as_ref().filter(|(of, _)| *of == key(f))).map(|(_, code)| {
            div()
                .py(tokens::SPACE_8)
                .rounded(tokens::R_CARD)
                .bg(c.field)
                .overflow_hidden()
                .child(code.draw(cx))
        });
        let failure = f.failure.clone().filter(|t| !t.trim().is_empty());
        let body = column()
            .gap(tokens::SPACE_12)
            // Read whole, so it is not cut as the title of a page is.
            .child(
                div()
                    .text_size(tokens::TEXT_SIDE_TITLE)
                    .line_height(px(32.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(f.summary.clone()),
            )
            .children(failure.map(|t| div().child(t)))
            .child(div().text_color(c.fg_muted).child(f.file.clone()))
            .children(code);
        let page = div()
            .id("finding")
            .debug_selector(|| "finding".into())
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .child(body);
        let foot = self.can(cx).then(|| self.foot(f, c, cx));
        div().flex().flex_col().size_full().child(page).children(foot)
    }

    fn foot(&self, f: &Finding, c: &Colors, cx: &Context<Self>) -> Div {
        // Once one is answered the first that waits need not be the most serious of the review.
        let untouched = self.review.as_ref().is_some_and(|r| r.done == 0);
        let first = untouched && self.waiting().len() > 1 && self.waiting().first() == Some(f);
        let leave = kit::button("finding-leave", "Leave it", c)
            .debug_selector(|| "finding-leave".into())
            .on_click(cx.listener(|w, _, _, cx| w.leave(cx)));
        let fix = kit::primary("finding-fix", "Fix it", "", c)
            .debug_selector(|| "finding-fix".into())
            .on_click(cx.listener(|w, _, _, cx| w.fix(cx)));
        let row = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .flex_1()
                    .text_color(c.fg_muted)
                    .children(first.then_some("The most serious one")),
            )
            .child(leave)
            .child(fix);
        div().flex_none().border_t_1().border_color(c.border).child(
            column()
                .py(px(14.))
                .gap(tokens::SPACE_8)
                .children(self.failure(c))
                .child(row),
        )
    }

    fn all(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let missed = self.not_read.then(|| {
            let retry = kit::button("findings-retry", "Retry", c)
                .debug_selector(|| "findings-retry".into())
                .on_click(cx.listener(|w, _, _, cx| w.load(cx)));
            not_read("The findings could not be loaded.", retry, c)
        });
        let find = (!self.waiting().is_empty()).then(|| kit::search(&self.field, c).border_color(c.border_card));
        let top = column()
            .flex_none()
            .pb(px(0.))
            .gap(tokens::SPACE_12)
            .child(kit::side_title("All findings", None, c))
            .children(find)
            .children(missed)
            .children(self.failure(c));
        let page = div().flex().flex_col().size_full().child(top);
        let shown: Vec<Finding> = found(self.waiting(), &self.field.read(cx).value())
            .into_iter()
            .cloned()
            .collect();
        if shown.is_empty() {
            let under = column().pt(tokens::SPACE_12);
            let text = match &self.review {
                _ if self.not_read => return page,
                None if self.read.is_some() => return page.child(under.child(kit::loading_text("findings-loading"))),
                Some(r) if !r.findings.is_empty() => "Nothing found",
                review => none(review.as_ref().map_or(0, |r| r.done)),
            };
            return page.child(under.text_color(c.fg_muted).child(text));
        }
        let head = line(c)
            .h(px(32.))
            .text_size(tokens::TEXT_META)
            .text_color(c.fg_muted)
            .child(div().flex_1().child("Finding"))
            .child(cell(FILE_W).child("File"))
            .child(cell(WEIGHT_W).child("Weight"));
        let colors = *c;
        let rows = uniform_list(
            "finding-rows",
            shown.len(),
            cx.processor(move |_, range: std::ops::Range<usize>, _, cx| {
                range.map(|i| row(i, &shown[i], &colors, cx)).collect::<Vec<_>>()
            }),
        )
        .size_full();
        page.child(column().flex_none().pt(tokens::SPACE_4).pb(px(0.)).child(head))
            .child(div().flex_1().min_h_0().child(rows))
    }
}

fn row(at: usize, f: &Finding, c: &Colors, cx: &Context<Findings>) -> Div {
    let (hover, to) = (c.list_hover, key(f));
    let row = line(c)
        .id(("finding-row", at))
        .debug_selector(|| format!("finding-row-{at}"))
        .h(ROW_H)
        .cursor_pointer()
        .hover(move |d| d.bg(hover))
        .on_click(cx.listener(move |w, _, _, cx| w.go(Some(to.clone()), cx)))
        .child(div().flex_1().min_w_0().truncate().child(f.summary.clone()))
        .child(cell(FILE_W).text_color(c.fg_muted).child(file(f).to_owned()))
        .child(cell(WEIGHT_W).text_color(c.fg_muted).child(weight(f)));
    column().pt(px(0.)).pb(px(0.)).child(row)
}

impl Render for Findings {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("findings", cx);
        let c = Theme::of(cx).c;
        let one = self.one().filter(|_| !self.list);
        let (listed, body) = match one {
            Some(f) => (false, self.page(f, &c, cx)),
            None => (true, self.all(&c, cx)),
        };
        let note = self.left.as_ref().map(|_| {
            let undo = kit::toast_action("finding-back", "Undo")
                .debug_selector(|| "finding-back".into())
                .on_click(cx.listener(|w, _, _, cx| w.take_back(cx)));
            kit::toast("Finding left as it is", Some(undo), window, &c)
        });
        div()
            .track_focus(&self.keys)
            .on_key_down(cx.listener(|w, e: &KeyDownEvent, _, cx| {
                if e.keystroke.key == "escape" && !e.keystroke.modifiers.modified() {
                    w.close(cx);
                    cx.stop_propagation();
                }
            }))
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .child(self.header(listed, &c, cx))
            .child(div().flex_1().min_h_0().child(body))
            .children(note)
    }
}
