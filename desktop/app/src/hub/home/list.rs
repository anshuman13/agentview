// The rows of today under the first thing, and the pages with all of them.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::Row;

use super::day::{ANY_FIRST, Entry, late_for};
use super::plan::no_tasks;
use super::rules::has_time;
use super::today::{Today, span_of};
use super::{Home, OpenMeeting, OpenTask, TickTask, View};
use crate::hub::rows::meeting_title;
use crate::hub::tasks::parts::task_title;
use crate::theme::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{clock, day_start};

// How many tasks without a time show at first and with each press on Show the next.
pub const ANY: usize = 8;
const COLUMN: Pixels = tokens::W_READING;
const ROW: Pixels = tokens::ROW_H;

pub fn column() -> Div {
    kit::column().max_w(COLUMN).pt(tokens::SPACE_24).gap_0()
}

pub fn lined(row: impl IntoElement, c: &Colors) -> AnyElement {
    div().border_b_1().border_color(c.border).child(row).into_any_element()
}

pub fn row(id: impl Into<ElementId>, c: &Colors) -> Stateful<Div> {
    kit::row(id, c).min_h(ROW).mx(-kit::ROW_PAD).rounded(tokens::R_ROW)
}

pub fn part(label: impl Into<SharedString>, c: &Colors) -> Div {
    div()
        .pt(tokens::SPACE_24)
        .pb(tokens::SPACE_4)
        .text_color(c.fg_strong)
        .font_weight(FontWeight::MEDIUM)
        .child(label.into())
}

impl Home {
    // A row that leads to a page of Home.
    fn leads(id: &'static str, label: String, to: View, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let row = keys::stop(row(id, c), c, cx)
            .debug_selector(|| id.into())
            .child(div().flex_1().min_w_0().child(label))
            .child(kit::icon("chevron-right", tokens::ICON, c.fg_muted))
            .on_click(cx.listener(move |h, _, window, cx| h.show(to, window, cx)));
        lined(row, c)
    }

    pub(super) fn check(id: impl Into<ElementId>, r: &Row, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let r = r.clone();
        div()
            .id(id)
            .flex_none()
            .child(kit::check(false, c))
            .on_click(cx.listener(move |h, _, _, cx| {
                cx.stop_propagation();
                h.tick(&r, cx);
            }))
    }

    // Enter or a click opens it, and `d` ticks a task while it has the keys. `lines` puts what it is about under it.
    fn entry(e: &Entry, t: &Today, lines: bool, now: i64, cx: &mut Context<Self>) -> Option<AnyElement> {
        let c = Theme::of(cx).c;
        let id = |part: &str| ElementId::Name(format!("home-{part}-{}", e.key).into());
        if e.meeting {
            let m = t.meeting(&e.key)?;
            let k = e.key.clone();
            let row = keys::stop(row(id("meeting"), &c), &c, cx)
                .child(kit::icon("calendar", tokens::ICON_ROW, c.fg_muted))
                .child(kit::cut(meeting_title(m)).flex_1().min_w_0())
                .child(kit::end(clock(e.at), c.fg_muted))
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenMeeting(k.clone()))));
            return Some(lined(row, &c));
        }
        let r = t.tasks.get(&e.key)?;
        let end = if t.unsaved.contains(&e.key) {
            Some(("Not saved".to_owned(), c.fg_muted))
        } else if e.at < day_start(now) {
            Some((late_for(e.at, now), c.err))
        } else {
            has_time(Some(e.at)).then(|| (clock(e.at), c.fg_muted))
        };
        let line = t.lines.get(&e.key).filter(|_| lines).cloned();
        let (ticked, open) = (r.clone(), r.clone());
        let row = keys::stop(row(id("task"), &c), &c, cx)
            .child(Self::check(id("done"), r, &c, cx))
            .child(kit::lines(task_title(r), line, &c))
            .children(end.map(|(text, tone)| kit::end(text, tone)))
            .on_action(cx.listener(move |h, _: &TickTask, _, cx| h.tick(&ticked, cx)))
            .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenTask(open.clone()))));
        Some(lined(row, &c))
    }

    fn entries<'a>(
        list: impl IntoIterator<Item = &'a Entry>,
        t: &Today,
        lines: bool,
        now: i64,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        list.into_iter()
            .filter_map(|e| Self::entry(e, t, lines, now, cx))
            .collect()
    }

    pub(super) fn day_rows(&self, t: &Today, first: Option<&str>, now: i64, cx: &mut Context<Self>) -> Div {
        if t.day.is_empty() {
            return div();
        }
        let c = Theme::of(cx).c;
        let rows = Self::entries(t.day.rows(first), t, false, now, cx);
        let all = Self::leads("home-all", "All of today".into(), View::Today, &c, cx);
        div().flex().flex_col().children(rows).child(all)
    }

    // What a day without tasks says, once they are read.
    pub(super) fn no_tasks_el(&self, t: &Today, now: i64, c: &Colors, cx: &App) -> Option<Div> {
        if !t.tasks.is_empty() || self.hub.read(cx).unread() {
            return None;
        }
        let starts: Vec<i64> = t.all.iter().map(|m| span_of(m).0).collect();
        Some(div().text_color(c.fg).child(no_tasks(&starts, now)))
    }

    pub(super) fn today_page(&self, t: &Today, now: i64, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let d = &t.day;
        let mut page = column()
            .child(kit::item_title("All of today", &c).pb(tokens::SPACE_8))
            .children(self.unsaved_el(t, &c, cx));
        if self.hub.read(cx).reading() {
            return page.child(kit::loading_lines("today-loading", 6));
        }
        if let Some(none) = self.no_tasks_el(t, now, &c, cx) {
            return page.child(none);
        }
        for (label, list) in [
            ("Late", &d.late),
            ("Before lunch", &d.before),
            ("After lunch", &d.after),
        ] {
            if !list.is_empty() {
                page = page
                    .child(part(label, &c))
                    .children(Self::entries(list, t, true, now, cx));
            }
        }
        if d.any.is_empty() {
            return page;
        }
        let rest = d.untimed();
        page.child(part("Any time today", &c))
            .children(Self::entries(d.any.iter().take(ANY_FIRST), t, true, now, cx))
            .children(rest.map(|label| Self::leads("home-any", label, View::Any, &c, cx)))
    }

    pub(super) fn any_page(&self, t: &Today, now: i64, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let left = t.day.any.len().saturating_sub(self.any);
        let next = (left > 0).then(|| {
            div().flex().pt(tokens::SPACE_12).child(
                kit::button("home-next", format!("Show the next {}", left.min(ANY)), &c).on_click(cx.listener(
                    |h, _, _, cx| {
                        h.any += ANY;
                        cx.notify();
                    },
                )),
            )
        });
        column()
            .child(kit::item_title("Any time today", &c).pb(tokens::SPACE_8))
            .children(Self::entries(t.day.any.iter().take(self.any), t, true, now, cx))
            .children(next)
    }

    pub(super) fn waits_page(&self, now: i64, c: &Colors, cx: &mut Context<Self>) -> (String, Div) {
        let Some(full) = self.hub.read(cx).full(now) else {
            return (String::new(), column());
        };
        let name = format!("What waits until {}", clock(full.until));
        let rows = full.waits.iter().map(|w| {
            let since = w.since.map(|t| format!("since {}", clock(t)));
            let end = since.or_else(|| w.due.map(|t| format!("due {}", clock(t))));
            let row = div()
                .flex()
                .items_center()
                .min_h(ROW)
                .gap(tokens::SPACE_12)
                .child(kit::cut(w.what.clone()).flex_1().min_w_0())
                .children(end.map(|t| kit::end(t, c.fg_muted)));
            lined(row, c)
        });
        let line = "All of it runs in this order when an account is free again.";
        let page = column()
            .child(kit::item_title(name.clone(), c))
            .child(
                div()
                    .pt(tokens::SPACE_4)
                    .pb(tokens::SPACE_12)
                    .text_color(c.fg_muted)
                    .child(line),
            )
            .children(rows);
        (name, page)
    }
}
