// The calendar behind Choose dates: press the first day, then the last. The arrows go from day to day, Enter takes the
// day, Escape or a click beside it closes.
use gpui_kit::prelude::*;
use gpui_kit::*;
use jiff::ToSpan;
use jiff::civil::Date;
use jiff::tz::TimeZone;

use super::find::long_day;
use crate::hub::tasks::date::{self, Down, Leave, Left, Right, Take, Up};
use crate::theme::{Theme, dialog, kit, tokens};
use crate::time::{local, now_ms};

// The first and the last day as local midnights, or None when it was left.
pub struct Dated(pub Option<(i64, i64)>);

pub struct DatesDialog {
    pub focus: FocusHandle,
    back: Option<FocusHandle>,
    // The first day of the month that shows.
    month: Date,
    first: Option<Date>,
    // The day under the pointer or the arrows.
    at: Option<Date>,
}

impl EventEmitter<Dated> for DatesDialog {}

fn midnight(day: Date) -> i64 {
    let at = day.to_zoned(TimeZone::system());
    at.map_or(0, |z| z.timestamp().as_millisecond())
}

impl DatesDialog {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let (back, focus) = (window.focused(cx), cx.focus_handle());
        focus.focus(window, cx);
        Self {
            focus,
            back,
            month: local(now_ms()).date().first_of_month(),
            first: None,
            at: None,
        }
    }

    fn close(&mut self, dates: Option<(i64, i64)>, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(back) = &self.back {
            back.focus(window, cx);
        }
        cx.emit(Dated(dates));
    }

    fn turn(&mut self, months: i64, cx: &mut Context<Self>) {
        self.month = self.month.saturating_add(months.months());
        self.at = None;
        cx.notify();
    }

    // The second day may be before the first.
    fn press(&mut self, day: Date, window: &mut Window, cx: &mut Context<Self>) {
        match self.first {
            None => {
                self.first = Some(day);
                self.at = Some(day);
                cx.notify();
            }
            Some(first) => {
                let (from, to) = (first.min(day), first.max(day));
                self.close(Some((midnight(from), midnight(to))), window, cx);
            }
        }
    }

    fn step(&mut self, days: i64, cx: &mut Context<Self>) {
        let today = local(now_ms()).date();
        let start = if self.month == today.first_of_month() {
            today
        } else {
            self.month
        };
        let day = self.at.map_or(start, |d| d.saturating_add(days.days()));
        self.at = Some(day);
        self.month = day.first_of_month();
        cx.notify();
    }

    fn day_el(&self, day: Date, cell: Div, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let ends = self.first.map(|first| {
            let at = self.at.unwrap_or(first);
            (first.min(at), first.max(at))
        });
        let inside = ends.is_some_and(|(from, to)| (from..=to).contains(&day));
        let edge = self.first == Some(day);
        cell.id(SharedString::from(day.to_string()))
            .debug_selector(|| format!("dates-{day}"))
            .cursor_pointer()
            .when(!inside, |d| d.rounded(tokens::R_CONTROL).hover(|d| d.bg(c.card_hover)))
            .when(inside && !edge, |d| d.bg(c.list_selected))
            .when(edge, |d| {
                d.rounded(tokens::R_CONTROL).bg(c.primary).text_color(c.on_primary)
            })
            .when(self.first.is_none() && self.at == Some(day), |d| d.bg(c.card_hover))
            .on_hover(cx.listener(move |t, over: &bool, _, cx| {
                if *over && t.first.is_some() {
                    t.at = Some(day);
                    cx.notify();
                }
            }))
            .on_click(cx.listener(move |t, _, window, cx| t.press(day, window, cx)))
            .into_any_element()
    }
}

impl Render for DatesDialog {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let title = self.first.map_or_else(
            || "Choose the first day".to_string(),
            |day| format!("From {} to", long_day(midnight(day), now_ms())),
        );
        let arrow = |id, label: &'static str, icon, by: i64| {
            kit::icon_button(id, label, icon, &c).on_click(cx.listener(move |t: &mut Self, _, _, cx| t.turn(by, cx)))
        };
        let arrows = [
            arrow("dates-before", "Month before", "chevron-left", -1),
            arrow("dates-after", "Month after", "chevron-right", 1),
        ];
        let head = date::month_bar(self.month, arrows, &c);
        let grid = date::grid(self.month, |day, cell| self.day_el(day, cell, cx), &c);
        let cancel = kit::button("dates-cancel", "Cancel", &c)
            .on_click(cx.listener(|t, _, window, cx| t.close(None, window, cx)));
        let card = dialog::card(&c)
            .on_mouse_down_out(cx.listener(|t, _, window, cx| t.close(None, window, cx)))
            .child(
                div()
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .child(head)
            .child(grid)
            .child(div().flex().justify_end().pt(tokens::SPACE_8).child(cancel));
        let layer = div()
            .id("meeting-dates")
            .key_context(date::CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|t, _: &Left, _, cx| t.step(-1, cx)))
            .on_action(cx.listener(|t, _: &Right, _, cx| t.step(1, cx)))
            .on_action(cx.listener(|t, _: &Up, _, cx| t.step(-7, cx)))
            .on_action(cx.listener(|t, _: &Down, _, cx| t.step(7, cx)))
            .on_action(cx.listener(|t, _: &Take, window, cx| {
                if let Some(day) = t.at {
                    t.press(day, window, cx);
                }
            }))
            .on_action(cx.listener(|t, _: &Leave, window, cx| t.close(None, window, cx)));
        dialog::over(layer, card, window, &c)
    }
}
