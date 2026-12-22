// One live demo per component page, in the current theme. A demo button names itself under the demo when it is clicked.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::checkbox::Checkbox;
use gpui_kit::component::input::Input;
use gpui_kit::component::switch::Switch;
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Design;
use crate::finance::view as finance;
use crate::ops;
use crate::theme::{Colors, Theme, kit, tokens};

pub const SEG_OPTIONS: [(&str, &str); 3] = [("day", "Day"), ("week", "Week"), ("month", "Month")];

const SERIES: [f64; 12] = [4., 5., 4.5, 6., 7., 6.5, 8., 7.5, 9., 8.5, 10., 11.];

type Cx<'a> = Context<'a, Design>;

fn press(name: &'static str, cx: &mut Cx) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
    cx.listener(move |d, _, _, cx| {
        d.pressed = Some(name);
        cx.notify();
    })
}

fn flip(cx: &mut Cx) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
    cx.listener(|d, _, _, cx| {
        d.on = !d.on;
        cx.notify();
    })
}

fn line() -> Div {
    div().flex().flex_wrap().items_center().gap(tokens::SPACE_12)
}

fn stack() -> Div {
    div().flex().flex_col().gap(tokens::SPACE_12)
}

fn colors(cx: &Cx) -> Colors {
    Theme::of(cx).c
}

pub fn page(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let head = kit::title_bar("Meetings", Some("3 today".into()), &c)
        .child(kit::primary("ds-page-new", "New meeting", "add", &c).on_click(press("New meeting", cx)));
    let column = kit::column()
        .child(head)
        .children((1..=4).map(|n| kit::empty(format!("Section {n}"), &c)));
    div()
        .h(px(260.))
        .rounded(tokens::R_DIALOG)
        .border_1()
        .border_color(c.border)
        .bg(c.surf_bg)
        .overflow_hidden()
        .child(kit::page("ds-page", column))
        .into_any_element()
}

pub fn section(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    kit::group(
        kit::section("Today", &c).child(kit::meta("3 tasks", c.fg_muted)),
        kit::empty("The body sits 8px under its label", &c),
    )
    .into_any_element()
}

pub fn card(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let item = |id: &'static str, title: &'static str| {
        kit::still_row(id).child(kit::lines(title, None, &c)).into_any_element()
    };
    stack()
        .child(kit::card(&c).p(kit::ROW_PAD).child("Anything can go in a card"))
        .child(kit::list(
            vec![
                item("ds-card-1", "Water the plants"),
                item("ds-card-2", "Book the train"),
                item("ds-card-3", "Call the bank"),
            ],
            kit::ROW_PAD,
            &c,
        ))
        .into_any_element()
}

pub fn row(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    kit::list(
        vec![
            kit::row("ds-row", &c)
                .child(kit::lines("Weekly review", Some("Opens on click".into()), &c))
                .child(kit::meta("Fri 10:00", c.fg_muted))
                .on_click(press("Weekly review", cx))
                .into_any_element(),
            kit::still_row("ds-row-still")
                .child(kit::lines("Backup", Some("Nothing to open".into()), &c))
                .child(kit::meta("Done", c.ok))
                .into_any_element(),
        ],
        kit::ROW_PAD,
        &c,
    )
    .into_any_element()
}

pub fn pill(d: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    stack()
        .child(
            line()
                .child(kit::pill("Daily", c.accent))
                .child(kit::pill("Done", c.ok))
                .child(kit::pill("Due today", c.warn))
                .child(kit::pill("Failed", c.err)),
        )
        .child(
            line()
                .child(kit::chip("ds-chip-mine", "Mine", d.on, &c).on_click(flip(cx)))
                .child(kit::chip("ds-chip-all", "Everyone", !d.on, &c).on_click(flip(cx))),
        )
        .into_any_element()
}

pub fn check(d: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    kit::list(
        vec![
            kit::row("ds-check", &c)
                .child(kit::check(d.on, &c))
                .child(kit::lines("Book the room", None, &c))
                .on_click(flip(cx))
                .into_any_element(),
            kit::still_row("ds-toggle-row")
                .child(kit::lines("Remind me", None, &c))
                .child(kit::toggle("ds-toggle", d.on, &c).on_click(flip(cx)))
                .into_any_element(),
        ],
        kit::ROW_PAD,
        &c,
    )
    .into_any_element()
}

pub fn tile(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    line()
        .child(kit::icon("search", px(16.), c.fg_muted))
        .child(kit::icon("calendar", px(16.), c.fg))
        .child(kit::icon("check", px(16.), c.ok))
        .child(kit::tile("calendar", c.accent))
        .child(kit::tile("book", c.agent))
        .child(kit::tile("bell", c.warn))
        .into_any_element()
}

pub fn empty(_: &Design, cx: &mut Cx) -> AnyElement {
    kit::empty("No meetings today", &colors(cx)).into_any_element()
}

pub fn failed(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let retry = kit::button("ds-failed-retry", "Retry", &c).on_click(press("Retry", cx));
    kit::failed("Could not refresh trips: Not connected to the server", Some(retry), &c).into_any_element()
}

pub fn changed(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let mine = kit::button("ds-changed-mine", "Keep mine", &c).on_click(press("Keep mine", cx));
    let other = kit::button("ds-changed-other", "Use the other", &c).on_click(press("Use the other", cx));
    kit::changed("Call the venue before noon", mine, other, &c).into_any_element()
}

pub fn page_note(d: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let end = vec![
        kit::action("ds-note-undo", "Undo", "history", &c).on_click(flip(cx)),
        kit::icon_button("ds-note-close", "close", &c).on_click(flip(cx)),
    ];
    div()
        .relative()
        .h(px(120.))
        .child(line().child(kit::button("ds-note-show", "Copy", &c).on_click(flip(cx))))
        .when(d.on, |d| d.child(kit::note("Summary copied", c.fg_strong, end, &c)))
        .into_any_element()
}

pub fn primary(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    line()
        .child(kit::primary("ds-primary", "Add task", "add", &c).on_click(press("Add task", cx)))
        .child(kit::primary_off("ds-primary-off", "Add task", "add", &c))
        .into_any_element()
}

pub fn action(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let list = kit::list(
        vec![
            kit::still_row("ds-action-row")
                .child(kit::lines("Morning summary", None, &c))
                .child(kit::button("ds-run", "Run now", &c).on_click(press("Run now", cx)))
                .into_any_element(),
            kit::more_row("ds-more", "Show 4 more", &c)
                .on_click(press("Show 4 more", cx))
                .into_any_element(),
        ],
        kit::ROW_PAD,
        &c,
    );
    kit::group(
        kit::section("Routines", &c)
            .child(kit::action("ds-action", "Refresh", "refresh", &c).on_click(press("Refresh", cx))),
        list,
    )
    .child(kit::more_link("ds-more-link", "2 more in Routines", &c).on_click(press("2 more in Routines", cx)))
    .into_any_element()
}

pub fn field(d: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    kit::field(&c)
        .child(kit::icon("search", px(14.), c.fg_muted))
        .child(div().flex_1().child(Input::new(&d.field).appearance(false)))
        .into_any_element()
}

pub fn icon_button(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    stack()
        .child(
            line()
                .child(kit::icon_button("ds-icon", "refresh", &c).on_click(press("Refresh", cx)))
                .child(kit::icon_button_off("ds-icon-off", "refresh", &c)),
        )
        .child(kit::list(
            vec![
                kit::still_row("ds-icon-row")
                    .child(kit::lines("Hover this row", None, &c))
                    .child(kit::hover_button("ds-icon-hover", "trash", &c).on_click(press("Delete", cx)))
                    .into_any_element(),
            ],
            kit::ROW_PAD,
            &c,
        ))
        .into_any_element()
}

pub fn segmented(d: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let items: Vec<_> = SEG_OPTIONS
        .iter()
        .map(|&(v, label)| {
            kit::seg_item(SharedString::from(format!("ds-seg-{v}")), label, v == d.seg, &c).on_click(cx.listener(
                move |d, _, _, cx| {
                    d.seg = v;
                    cx.notify();
                },
            ))
        })
        .collect();
    line().child(kit::segmented(items, &c)).into_any_element()
}

pub fn pane_header(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    let ghost = |id: &'static str, label: &'static str, cx: &mut Cx| {
        Button::new(id)
            .label(label)
            .ghost()
            .xsmall()
            .on_click(press(label, cx))
            .into_any_element()
    };
    let (back, copy) = (ghost("ds-back", "Back", cx), ghost("ds-copy", "Copy", cx));
    ops::header(Some(back), "Global index fund", vec![copy], &c).into_any_element()
}

pub fn pane_section(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    finance::section("Holdings", Some(ops::tag("3", c.fg_muted)), &c).into_any_element()
}

pub fn pane_row(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    ops::row(
        "ds-pane-row",
        "Deploy to production".into(),
        "main, 2 min ago".into(),
        vec![ops::tag("Running", c.warn)],
        &c,
    )
    .into_any_element()
}

pub fn value_row(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    finance::value_row(
        "ds-value",
        finance::Row {
            label: "Global index fund".into(),
            meta: "120 units".into(),
            value: "48 210".into(),
            change: Some("+1,4 %".into()),
            tone: Some(1.),
        },
        Some(finance::spark(&SERIES, Some(true), &c)),
        &c,
    )
    .into_any_element()
}

pub fn stat(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    finance::stats([
        finance::stat("Net worth", "1 240 000".into(), None, Some("NOK".into()), &c),
        finance::stat("Today", "+3 100".into(), Some(1.), None, &c),
        finance::stat("This year", "-1,2 %".into(), Some(-1.), None, &c),
    ])
    .into_any_element()
}

pub fn chart(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    line()
        .items_end()
        .child(finance::line_chart(
            SERIES.to_vec(),
            c.accent,
            px(240.),
            px(120.),
            vec![(11, c.accent)],
        ))
        .child(finance::spark(&SERIES, Some(false), &c))
        .into_any_element()
}

pub fn note(_: &Design, cx: &mut Cx) -> AnyElement {
    let c = colors(cx);
    div()
        .child(finance::note("Saved 2 min ago", &c))
        .child(finance::error_line("Could not reach the hub", &c))
        .into_any_element()
}

pub fn code(_: &Design, cx: &mut Cx) -> AnyElement {
    ops::mono("bun run check", &colors(cx)).into_any_element()
}

pub fn button(_: &Design, cx: &mut Cx) -> AnyElement {
    line()
        .child(
            Button::new("ds-save")
                .label("Save")
                .primary()
                .small()
                .on_click(press("Save", cx)),
        )
        .child(
            Button::new("ds-cancel")
                .label("Cancel")
                .ghost()
                .small()
                .on_click(press("Cancel", cx)),
        )
        .into_any_element()
}

pub fn checkbox(d: &Design, cx: &mut Cx) -> AnyElement {
    let set = |d: &mut Design, on: &bool, _: &mut Window, cx: &mut Cx| {
        d.on = *on;
        cx.notify();
    };
    stack()
        .child(
            Checkbox::new("ds-checkbox")
                .label("Book the room")
                .checked(d.on)
                .on_click(cx.listener(set)),
        )
        .child(
            Switch::new("ds-switch")
                .color(crate::theme::Theme::of(cx).c.accent)
                .label("Word wrap")
                .checked(d.on)
                .on_click(cx.listener(set)),
        )
        .into_any_element()
}

pub fn markdown(_: &Design, _: &mut Cx) -> AnyElement {
    TextView::markdown("ds-md", "A **short** paragraph with `code` and a list:\n\n- one\n- two").into_any_element()
}
