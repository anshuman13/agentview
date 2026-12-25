use gpui_kit::component::Icon;
use gpui_kit::component::button::Button;
use gpui_kit::component::input::Escape;
use gpui_kit::component::menu::DropdownMenu;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{Find, FindPage, searches};
use crate::chat::head::{self, HEAD_H};
use crate::chat::work::{column, not_read};
use crate::protocol::FindHit;
use crate::shell::frames;
use crate::sidebar::{marks, words};
use crate::theme::menu::{Entry, fill};
use crate::theme::{Colors, Theme, icons, kit, tokens};
use crate::time::{day, now_ms, whole_day};

const ROW_H: Pixels = px(42.);
const WHO_W: Pixels = px(60.);
const DAY_W: Pixels = px(60.);
const DAYS_H: Pixels = px(420.);

fn line(c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_16)
        .px(tokens::SPACE_8)
        .border_b_1()
        .border_color(c.border)
}

fn beside(text: impl Into<SharedString>, w: Pixels) -> Div {
    div().flex_none().w(w).whitespace_nowrap().truncate().child(text.into())
}

impl FindPage {
    fn header(&self, c: &Colors, cx: &Context<Self>) -> Div {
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
                kit::crumb("find-back", head::title(self.store.read(cx)), c)
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(Find::Leave))),
            )
            .child(kit::icon("chevron-right", px(12.), c.fg_muted))
            .child(
                div()
                    .flex_none()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child("Find"),
            )
    }

    fn day_button(&self, cx: &Context<Self>) -> Option<AnyElement> {
        let days = self.days.clone().filter(|days| !days.is_empty())?;
        let page = cx.weak_entity();
        let button = Button::new("find-day")
            .icon(Icon::empty().path(icons::path("calendar")))
            .label("Go to a day")
            .debug_selector(|| "find-day".into())
            .h(px(32.))
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                let now = now_ms();
                let entries: Vec<Entry> = (days.iter().cloned())
                    .map(|to| {
                        let page = page.clone();
                        Entry::new(whole_day(to.at, now), "", move |_, cx| {
                            let _ = page.update(cx, |f, cx| f.go_to_day(&to, cx));
                        })
                    })
                    .collect();
                fill(m.min_w(px(220.)).max_h(DAYS_H).scrollable(true), &entries)
            });
        Some(button.into_any_element())
    }

    fn body(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let query = self.query(cx);
        let none = searches(&query) && self.read.is_none() && self.hits.as_ref().is_some_and(Vec::is_empty);
        let field = div()
            .flex()
            .items_center()
            .gap(px(10.))
            .child(kit::search(&self.field, c).border_color(c.border_card).flex_1())
            .children(self.day_button(cx).filter(|_| !none));
        let retry = |id: &'static str| kit::button(id, "Retry", c).debug_selector(|| id.into());
        let failed = self.failed.then(|| {
            let retry = retry("find-retry").on_click(cx.listener(|f, _, _, cx| f.retry(cx)));
            not_read("The chat could not be searched.", retry, c)
        });
        let no_days = self.days_failed.then(|| {
            let retry = retry("find-days-retry").on_click(cx.listener(|f, _, _, cx| f.read_days(cx)));
            not_read("The days could not be loaded.", retry, c)
        });
        let not_opened = self.not_opened.then(|| {
            div()
                .text_color(c.err)
                .child("That part of the chat did not load. Try again.")
        });
        let top = column()
            .flex_none()
            .pb(px(0.))
            .gap(tokens::SPACE_12)
            .child(field)
            .children(failed)
            .children(no_days)
            .children(not_opened);
        let page = div().flex().flex_col().size_full().child(top);
        if self.failed || !searches(&query) {
            return page;
        }
        let Some(hits) = &self.hits else {
            return page.child(column().pt(tokens::SPACE_12).child(kit::loading_text("find-loading")));
        };
        if none {
            let clear = kit::button("find-clear", "Clear search", c)
                .debug_selector(|| "find-clear".into())
                .on_click(cx.listener(|f, _, window, cx| {
                    f.field.update(cx, |i, cx| {
                        i.set_value("", window, cx);
                        i.focus(window, cx);
                    });
                    f.search(std::time::Duration::ZERO, cx);
                }));
            let says = div().text_color(c.fg_muted).child(format!("No message has “{query}”"));
            return page.child(
                column()
                    .pt(tokens::SPACE_12)
                    .items_start()
                    .gap(tokens::SPACE_12)
                    .child(says)
                    .child(clear),
            );
        }
        let head = line(c)
            .h(px(32.))
            .border_t_1()
            .text_size(tokens::TEXT_META)
            .text_color(c.fg_muted)
            .child(beside("Who", WHO_W))
            .child(div().flex_1().child("Text"))
            .child(beside("Day", DAY_W));
        let colors = *c;
        let rows = uniform_list(
            "find-rows",
            hits.len(),
            cx.processor(move |f: &mut Self, range: std::ops::Range<usize>, _, cx| {
                let (words, now) = (words(&f.asked), now_ms());
                range
                    .filter_map(|at| Some(f.row(at, f.hits().get(at)?, &words, now, &colors, cx)))
                    .collect::<Vec<_>>()
            }),
        )
        .track_scroll(&self.scroll)
        .size_full();
        page.child(column().flex_none().pt(tokens::SPACE_12).pb(px(0.)).child(head))
            .child(div().flex_1().min_h_0().child(rows))
    }

    fn row(&self, at: usize, hit: &FindHit, words: &[String], now: i64, c: &Colors, cx: &Context<Self>) -> Div {
        let hover = c.list_hover;
        let bold = HighlightStyle {
            font_weight: Some(FontWeight::MEDIUM),
            ..HighlightStyle::default()
        };
        let marks = marks(&hit.text, words).into_iter().map(|r| (r, bold));
        let session = &self.store.read(cx).chats.session;
        let who = match hit.who.as_str() {
            "user" => "You",
            _ => head::provider_label(session.provider.as_deref()),
        };
        let row = line(c)
            .id(SharedString::from(format!("find-{}", hit.id)))
            .debug_selector(|| format!("find-{}", hit.id))
            .h(ROW_H)
            .cursor_pointer()
            .hover(move |d| d.bg(hover))
            .on_click(cx.listener(move |f, _, _, cx| f.go(at, cx)))
            .child(beside(who, WHO_W).text_color(c.fg_muted))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .child(StyledText::new(hit.text.clone()).with_highlights(marks)),
            )
            .child(beside(day(hit.at, now), DAY_W).text_color(c.fg_muted));
        column().pt(px(0.)).pb(px(0.)).child(row)
    }
}

impl Render for FindPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("find", cx);
        let c = Theme::of(cx).c;
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .capture_action(cx.listener(|_, _: &Escape, _, cx| {
                cx.stop_propagation();
                cx.emit(Find::Leave);
            }))
            .child(self.header(&c, cx))
            .child(div().flex_1().min_h_0().child(self.body(&c, cx)))
    }
}
