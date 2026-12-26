// The calendar behind "Pick a date and time": one month from today on, then a time when you want one. The arrows go
// from day to day, Enter takes the day, Escape or a click beside it closes.
use gpui_kit::prelude::*;
use gpui_kit::*;
use jiff::ToSpan;
use jiff::civil::Date;
use jiff::tz::TimeZone;

use super::moves::date as date_words;
use super::when::ms;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, dialog, kit, tokens};
use crate::time::{MORNING, local, now_ms};

actions!(task_date, [Left, Right, Up, Down, Take, Leave]);

pub const CONTEXT: &str = "TaskDate";
const DAY_W: Pixels = px(36.);
const TIMES: [i8; 5] = [8, 10, 13, 15, 19];
const NO_TIME: &str = "No time";

pub(super) fn bindings() -> [KeyBinding; 6] {
    [
        KeyBinding::new("left", Left, Some(CONTEXT)),
        KeyBinding::new("right", Right, Some(CONTEXT)),
        KeyBinding::new("up", Up, Some(CONTEXT)),
        KeyBinding::new("down", Down, Some(CONTEXT)),
        KeyBinding::new("enter", Take, Some(CONTEXT)),
        KeyBinding::new("escape", Leave, Some(CONTEXT)),
    ]
}

// None when it is left without a date.
pub struct Picked(pub Option<i64>);

pub struct DateDialog {
    pub focus: FocusHandle,
    back: Option<FocusHandle>,
    // The first day of the month that shows.
    month: Date,
    day: Option<Date>,
    hour: Option<i8>,
    // The times are open.
    times: bool,
}

impl EventEmitter<Picked> for DateDialog {}

fn today() -> Date {
    local(now_ms()).date()
}

fn clock_of(hour: Option<i8>) -> String {
    hour.map_or_else(|| NO_TIME.into(), |h| format!("{h:02}:00"))
}

// A day without a time is kept as 09:00, which no row shows.
fn due(day: Date, hour: Option<i8>) -> Option<i64> {
    let at = day.at(hour.unwrap_or(MORNING), 0, 0, 0);
    at.to_zoned(TimeZone::system()).ok().map(|z| ms(&z))
}

// "March 2026" with the arrows to the months beside it.
pub fn month_bar(month: Date, arrows: impl IntoIterator<Item = Stateful<Div>>, c: &Colors) -> Div {
    let name = month.strftime("%B %Y").to_string();
    div()
        .flex()
        .items_center()
        .pb(tokens::SPACE_4)
        .child(div().flex_1().px(tokens::SPACE_8).text_color(c.fg_strong).child(name))
        .children(arrows)
}

// The days of a month under their weekdays. `day` finishes the cell of one.
pub fn grid(month: Date, mut day: impl FnMut(Date, Div) -> AnyElement, c: &Colors) -> Div {
    let cell = || div().flex().items_center().justify_center().w(DAY_W).h(px(32.));
    let names = ["M", "T", "W", "T", "F", "S", "S"];
    let names = names.map(|n| cell().text_color(c.fg_muted).child(n).into_any_element());
    let lead = month.weekday().to_monday_zero_offset();
    let blank = (0..lead).map(|_| cell().into_any_element());
    let days = (1..=month.days_in_month()).filter_map(|n| month.with().day(n).build().ok());
    let days: Vec<AnyElement> = days.map(|d| day(d, cell().child(d.day().to_string()))).collect();
    div()
        .flex()
        .flex_wrap()
        .w(DAY_W * 7.)
        .text_size(tokens::TEXT_SMALL)
        .children(names.into_iter().chain(blank).chain(days))
}

impl DateDialog {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let (back, focus) = (window.focused(cx), cx.focus_handle());
        focus.focus(window, cx);
        Self {
            focus,
            back,
            month: today().first_of_month(),
            day: None,
            hour: None,
            times: false,
        }
    }

    fn close(&mut self, at: Option<i64>, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(back) = &self.back {
            back.focus(window, cx);
        }
        cx.emit(Picked(at));
    }

    fn take(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(at) = self.day.and_then(|day| due(day, self.hour)) {
            self.close(Some(at), window, cx);
        }
    }

    fn turn(&mut self, months: i64, cx: &mut Context<Self>) {
        let to = self.month.saturating_add(months.months());
        self.month = to.max(today().first_of_month());
        self.times = false;
        cx.notify();
    }

    fn choose(&mut self, day: Date, cx: &mut Context<Self>) {
        self.day = Some(day);
        self.month = day.first_of_month();
        self.times = false;
        cx.notify();
    }

    // The first arrow goes to today, or to the first of a later month.
    fn step(&mut self, days: i64, cx: &mut Context<Self>) {
        let first = self.month.max(today());
        let day = self.day.map_or(first, |d| d.saturating_add(days.days()));
        self.choose(day.max(today()), cx);
    }

    fn head(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let back = self.month > today().first_of_month();
        let back = back.then(|| {
            kit::icon_button("date-before", "Month before", "chevron-left", &c)
                .on_click(cx.listener(|t, _, _, cx| t.turn(-1, cx)))
        });
        let on = kit::icon_button("date-after", "Month after", "chevron-right", &c)
            .on_click(cx.listener(|t, _, _, cx| t.turn(1, cx)));
        month_bar(self.month, back.into_iter().chain([on]), &c)
    }

    fn day_el(&self, d: Date, cell: Div, cx: &mut Context<Self>) -> AnyElement {
        let (c, now, on) = (Theme::of(cx).c, today(), self.day == Some(d));
        let el = cell.rounded(tokens::R_CONTROL);
        if d < now {
            return el.text_color(c.fg_muted).opacity(0.5).into_any_element();
        }
        el.id(SharedString::from(d.to_string()))
            .debug_selector(|| format!("date-{d}"))
            .cursor_pointer()
            .when(d == now && !on, |e| e.text_color(c.accent))
            .when(on, |e| e.bg(c.primary).text_color(c.on_primary))
            .when(!on, |e| e.hover(|e| e.bg(c.card_hover)))
            .on_click(cx.listener(move |t, _, _, cx| t.choose(d, cx)))
            .into_any_element()
    }

    fn days(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        grid(self.month, |d, cell| self.day_el(d, cell, cx), &c)
    }

    // The chosen day, and the time it may have.
    fn chosen(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let says = self.day.and_then(|d| due(d, None)).map_or_else(
            || "Choose a day".to_owned(),
            |at| format!("{} {}", local(at).strftime("%A"), date_words(at, now_ms())),
        );
        let time = self.day.is_some().then(|| {
            kit::button("date-time", clock_of(self.hour), &c).on_click(cx.listener(|t, _, _, cx| {
                t.times = !t.times;
                cx.notify();
            }))
        });
        let choices = self.times.then(|| {
            let hours = std::iter::once(None).chain(TIMES.map(Some));
            div()
                .absolute()
                .bottom(px(34.))
                .right_0()
                .w(px(120.))
                .p(tokens::SPACE_4)
                .rounded(tokens::R_DIALOG)
                .border_1()
                .border_color(c.border_strong)
                .bg(c.surf_overlay)
                .shadow_lg()
                .children(hours.map(|hour| {
                    div()
                        .id(("date-hour", hour.map_or(0, |h| h as usize)))
                        .flex()
                        .items_center()
                        .h(px(28.))
                        .px(tokens::SPACE_8)
                        .rounded(tokens::R_CONTROL)
                        .cursor_pointer()
                        .hover(|d| d.bg(c.card_hover))
                        .child(div().flex_1().child(clock_of(hour)))
                        .when(hour == self.hour, |d| d.child(kit::icon("check", px(14.), c.fg_muted)))
                        .on_click(cx.listener(move |t, _, _, cx| {
                            t.hour = hour;
                            t.times = false;
                            cx.notify();
                        }))
                }))
        });
        div()
            .relative()
            .flex()
            .items_center()
            .h(px(36.))
            .mt(tokens::SPACE_8)
            .text_size(tokens::TEXT_SMALL)
            .child(
                div()
                    .flex_1()
                    .px(tokens::SPACE_8)
                    .text_color(if self.day.is_some() { c.fg_strong } else { c.fg_muted })
                    .child(says),
            )
            .children(time)
            .children(choices)
    }
}

impl Render for DateDialog {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let take = if self.day.is_some() {
            kit::primary("date-take", "Move", "", &c).on_click(cx.listener(|t, _, window, cx| t.take(window, cx)))
        } else {
            kit::primary_off("date-take", "Move", "", &c)
        };
        let buttons = div()
            .flex()
            .justify_end()
            .gap(tokens::SPACE_8)
            .pt(tokens::SPACE_8)
            .child(
                kit::button("date-cancel", "Cancel", &c)
                    .on_click(cx.listener(|t, _, window, cx| t.close(None, window, cx))),
            )
            .child(take);
        let card = dialog::card(&c)
            .on_mouse_down_out(cx.listener(|t, _, window, cx| t.close(None, window, cx)))
            .child(
                div()
                    .px(tokens::SPACE_8)
                    .pb(tokens::SPACE_8)
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child("Move to"),
            )
            .child(self.head(cx))
            .child(self.days(cx))
            .child(self.chosen(cx))
            .child(buttons);
        let layer = div()
            .id("task-date")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|t, _: &Left, _, cx| t.step(-1, cx)))
            .on_action(cx.listener(|t, _: &Right, _, cx| t.step(1, cx)))
            .on_action(cx.listener(|t, _: &Up, _, cx| t.step(-7, cx)))
            .on_action(cx.listener(|t, _: &Down, _, cx| t.step(7, cx)))
            .on_action(cx.listener(|t, _: &Take, window, cx| t.take(window, cx)))
            .on_action(cx.listener(|t, _: &Leave, window, cx| t.close(None, window, cx)));
        dialog::over(layer, card, window, &c)
    }
}
