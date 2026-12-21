// The Components section: the window's shared view pieces, each with a live demo in the current theme.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::checkbox::Checkbox;
use gpui_kit::component::input::Input;
use gpui_kit::component::switch::Switch;
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Design;
use crate::finance::view::{Row, error_line, line_chart, note, section, spark, stat, stats, value_row};
use crate::hub::wiki::index::{nav, small};
use crate::ops::{header, mono, row, tag};
use crate::theme::{Theme, tokens};

pub struct Component {
    pub slug: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
    // Where the piece is defined, for the page's meta line.
    pub source: &'static str,
}

const fn c(slug: &'static str, name: &'static str, summary: &'static str, source: &'static str) -> Component {
    Component {
        slug,
        name,
        summary,
        source,
    }
}

pub const COMPONENTS: [Component; 15] = [
    c(
        "header",
        "Page header",
        "The page title, a back button when nested, actions on the right",
        "ops::header",
    ),
    c(
        "section",
        "Section header",
        "A small uppercase label over a group, with meta on the right",
        "finance::view::section",
    ),
    c(
        "row",
        "Row",
        "A label over muted meta, then trailing pieces",
        "ops::row",
    ),
    c(
        "nav-row",
        "Clickable row",
        "A row that opens something, filled on hover",
        "hub::wiki::index::nav",
    ),
    c(
        "value-row",
        "Value row",
        "A label on the left, a value and its coloured change on the right",
        "finance::view::value_row",
    ),
    c(
        "stat",
        "Stat tiles",
        "Key numbers in outlined tiles that wrap",
        "finance::view::{stat, stats}",
    ),
    c(
        "button",
        "Button",
        "Primary for the one main action, ghost for the rest",
        "component::button::Button",
    ),
    c(
        "segmented",
        "Segmented choice",
        "A few exclusive options as buttons, the picked one filled",
        "Finance::seg, settings::view::seg",
    ),
    c(
        "checkbox",
        "Checkbox and switch",
        "A checkbox for list items, a switch for a setting that applies at once",
        "component::{checkbox, switch}",
    ),
    c(
        "textfield",
        "Text field",
        "Field fill, the placeholder is the hint",
        "component::input::Input",
    ),
    c("tag", "Tag", "Short coloured status text after a row", "ops::tag"),
    c(
        "note",
        "Note and error",
        "A muted line under the header; an error line says what is wrong",
        "finance::view::{note, error_line}",
    ),
    c("code", "Code block", "Monospace text on the panel fill", "ops::mono"),
    c(
        "markdown",
        "Markdown",
        "Rendered Markdown, as in chat replies and guides",
        "component::text::TextView",
    ),
    c(
        "chart",
        "Line chart and sparkline",
        "A line scaled to its range, and a small one for rows",
        "finance::view::{line_chart, spark}",
    ),
];

pub const SEG_OPTIONS: [(&str, &str); 3] = [("day", "Day"), ("week", "Week"), ("month", "Month")];

const SERIES: [f64; 12] = [4., 5., 4.5, 6., 7., 6.5, 8., 7.5, 9., 8.5, 10., 11.];

impl Design {
    pub fn demo(&self, slug: &str, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let el = match slug {
            "header" => header(
                Some(small("ds-back", "Back").into_any_element()),
                "Meeting notes",
                vec![small("ds-copy", "Copy").into_any_element()],
                &c,
            ),
            "section" => div().child(section("Today", Some(tag("3", c.fg_muted)), &c)),
            "row" => div().child(row(
                "ds-row",
                "Deploy to production".into(),
                "main, 2 min ago".into(),
                vec![tag("Running", c.warn)],
                &c,
            )),
            "nav-row" => div().child(nav("ds-nav", "Weekly review", Some("Fri 10:00".into()), &c)),
            "value-row" => div().child(value_row(
                "ds-value",
                Row {
                    label: "Global index fund".into(),
                    meta: "120 units".into(),
                    value: "48 210".into(),
                    change: Some("+1,4 %".into()),
                    tone: Some(1.),
                },
                Some(spark(&SERIES, Some(true), &c)),
                &c,
            )),
            "stat" => stats([
                stat("Net worth", "1 240 000".into(), None, Some("NOK".into()), &c),
                stat("Today", "+3 100".into(), Some(1.), None, &c),
                stat("This year", "-1,2 %".into(), Some(-1.), None, &c),
            ]),
            "button" => div()
                .flex()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .child(Button::new("ds-primary").label("Save").primary().small())
                .child(Button::new("ds-ghost").label("Cancel").ghost().small())
                .child(small("ds-small", "Undo")),
            "segmented" => {
                let buttons = SEG_OPTIONS.iter().map(|&(v, label)| {
                    let b = Button::new(SharedString::from(format!("ds-seg-{v}")))
                        .label(label)
                        .xsmall();
                    if v == self.seg { b.primary() } else { b.ghost() }.on_click(cx.listener(move |d, _, _, cx| {
                        d.seg = v;
                        cx.notify();
                    }))
                });
                div().flex().gap(tokens::SPACE_4).px(tokens::SPACE_8).children(buttons)
            }
            "checkbox" => div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_8)
                .child(
                    Checkbox::new("ds-check")
                        .label("Book the room")
                        .checked(self.checked)
                        .on_click(cx.listener(|d, on: &bool, _, cx| {
                            d.checked = *on;
                            cx.notify();
                        })),
                )
                .child(
                    Switch::new("ds-switch")
                        .label("Word wrap")
                        .checked(self.switched)
                        .on_click(cx.listener(|d, on: &bool, _, cx| {
                            d.switched = *on;
                            cx.notify();
                        })),
                ),
            "textfield" => div().px(tokens::SPACE_8).child(Input::new(&self.field).small()),
            "tag" => div()
                .flex()
                .gap(tokens::SPACE_12)
                .px(tokens::SPACE_8)
                .child(tag("Done", c.ok))
                .child(tag("Due today", c.warn))
                .child(tag("Failed", c.err))
                .child(tag("Draft", c.fg_muted)),
            "note" => div()
                .child(note("Saved 2 min ago", &c))
                .child(error_line("Could not reach the hub", &c)),
            "code" => div().child(mono("bun run check", &c)),
            "markdown" => div().px(tokens::SPACE_8).child(TextView::markdown(
                "ds-md",
                "A **short** paragraph with `code` and a list:\n\n- one\n- two",
            )),
            "chart" => div()
                .flex()
                .items_end()
                .gap(tokens::SPACE_16)
                .px(tokens::SPACE_8)
                .child(line_chart(
                    SERIES.to_vec(),
                    c.accent,
                    px(320.),
                    px(120.),
                    vec![(11, c.accent)],
                ))
                .child(spark(&SERIES, Some(false), &c)),
            _ => div(),
        };
        el.into_any_element()
    }
}
