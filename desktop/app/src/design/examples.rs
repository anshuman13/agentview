// The drawings behind the `example: <id>` blocks in docs/design, built from the kit. They are pictures: nothing in them
// reacts to the mouse.
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::{Colors, kit, tokens};

type Draw = fn(&Colors) -> Div;

pub const EXAMPLES: [(&str, Draw); 27] = [
    ("calm-row", calm_row),
    ("loud-row", loud_row),
    ("one-primary", one_primary),
    ("many-primaries", many_primaries),
    ("space-groups", space_groups),
    ("boxed-groups", boxed_groups),
    ("folded-list", folded_list),
    ("long-list", long_list),
    ("template-list", template_list),
    ("template-detail", template_detail),
    ("template-settings", template_settings),
    ("settings-prose", settings_prose),
    ("template-sheet", template_sheet),
    ("sheet-many-actions", sheet_many_actions),
    ("status-badges", status_badges),
    ("status-prose", status_prose),
    ("colour-only", colour_only),
    ("icon-labelled", icon_labelled),
    ("icon-unlabelled", icon_unlabelled),
    ("contrast-text", contrast_text),
    ("contrast-faint", contrast_faint),
    ("empty-one-line", empty_one_line),
    ("empty-prose", empty_prose),
    ("two-sizes", two_sizes),
    ("many-sizes", many_sizes),
    ("muted-meta", muted_meta),
    ("muted-title", muted_title),
];

pub fn drawing(id: &str, c: &Colors) -> Option<Div> {
    let (_, draw) = EXAMPLES.iter().find(|(name, _)| *name == id)?;
    let cover = div().absolute().inset_0().block_mouse_except_scroll();
    Some(div().relative().child(draw(c)).child(cover))
}

const TASKS: [&str; 7] = [
    "Water the plants",
    "Book the train",
    "Call the bank",
    "Renew the passport",
    "Order the paint",
    "Return the books",
    "Clean the bike",
];

fn stack() -> Div {
    div().flex().flex_col().gap(tokens::SPACE_12)
}

fn line() -> Div {
    div().flex().flex_wrap().items_center().gap(tokens::SPACE_8)
}

fn text_row(title: &'static str, meta: &'static str, c: &Colors) -> AnyElement {
    kit::still_row(title)
        .child(kit::lines(title, None, c))
        .child(kit::meta(meta, c.fg_muted))
        .into_any_element()
}

fn tasks(n: usize, c: &Colors) -> Vec<AnyElement> {
    TASKS.iter().take(n).map(|t| text_row(t, "", c)).collect()
}

fn list(rows: Vec<AnyElement>, c: &Colors) -> Div {
    kit::list(rows, kit::ROW_PAD, c)
}

fn calm_row(c: &Colors) -> Div {
    list(vec![text_row("Weekly review", "Fri 10:00", c)], c)
}

fn loud_row(c: &Colors) -> Div {
    list(
        vec![
            kit::still_row("loud")
                .bg(c.primary)
                .text_color(c.on_primary)
                .font_weight(FontWeight::MEDIUM)
                .child(kit::icon("calendar", tokens::ICON_LARGE, c.on_primary))
                .child(div().flex_1().child("WEEKLY REVIEW"))
                .child(kit::pill("Fri 10:00", c.on_primary))
                .into_any_element(),
        ],
        c,
    )
}

fn one_primary(c: &Colors) -> Div {
    line()
        .child(kit::primary("add", "Add task", "add", c))
        .child(kit::action("search", "Search", "search", c))
        .child(kit::action("select", "Select", "check-all", c))
}

fn many_primaries(c: &Colors) -> Div {
    line()
        .child(kit::primary("add", "Add task", "add", c))
        .child(kit::primary("search", "Search", "search", c))
        .child(kit::primary("select", "Select", "check-all", c))
}

fn space_groups(c: &Colors) -> Div {
    let group = |label, title, meta| kit::group(kit::section(label, c), list(vec![text_row(title, meta, c)], c));
    stack()
        .child(group("Today", TASKS[0], "09:00"))
        .child(group("Tomorrow", TASKS[1], "14:00"))
}

fn boxed_groups(c: &Colors) -> Div {
    let boxed = |label, title, meta| {
        kit::card(c)
            .p(tokens::SPACE_8)
            .gap(tokens::SPACE_8)
            .child(kit::section(label, c))
            .child(list(vec![text_row(title, meta, c)], c))
    };
    kit::card(c)
        .p(tokens::SPACE_8)
        .gap(tokens::SPACE_8)
        .child(boxed("Today", TASKS[0], "09:00"))
        .child(boxed("Tomorrow", TASKS[1], "14:00"))
}

fn folded_list(c: &Colors) -> Div {
    let mut rows = tasks(3, c);
    let more = kit::more_row("more", "Show all 7", c).pl(kit::ROW_PAD);
    rows.push(more.into_any_element());
    list(rows, c)
}

fn long_list(c: &Colors) -> Div {
    list(tasks(TASKS.len(), c), c)
}

fn template_list(c: &Colors) -> Div {
    let label = kit::section("Today", c);
    stack()
        .child(kit::title_bar("Tasks", None, c).child(kit::primary("new", "New", "add", c)))
        .child(kit::group(label, folded_list(c)))
}

fn template_detail(c: &Colors) -> Div {
    let head = kit::title_bar("Weekly review", Some("Fri 10:00, 4 people".into()), c);
    stack()
        .child(head.child(kit::primary("join", "Join", "play", c)))
        .child(kit::group(
            kit::section("Actions", c),
            list(vec![text_row("Send the notes", "Fri", c)], c),
        ))
}

fn template_settings(c: &Colors) -> Div {
    let toggle = kit::still_row("wrap")
        .child(kit::lines("Word wrap", None, c))
        .child(kit::toggle("wrap-on", "Word wrap", true, c));
    let rows = vec![text_row("Autopilot", "Away", c), toggle.into_any_element()];
    kit::group(kit::section("General", c), list(rows, c))
}

fn settings_prose(c: &Colors) -> Div {
    let why = "Autopilot can write replies for you while you are away. When it is set to away it drafts them, and you \
               can change this at any time with the setting below.";
    stack()
        .child(div().text_color(c.fg).child(why))
        .child(list(vec![text_row("Autopilot", "Away", c)], c))
}

fn sheet(c: &Colors) -> Div {
    kit::card(c)
        .p(kit::ROW_PAD)
        .gap(tokens::SPACE_12)
        .child(
            div()
                .text_color(c.fg_strong)
                .font_weight(FontWeight::MEDIUM)
                .child("New task"),
        )
        .child(kit::field(c).child(div().text_color(c.fg).child(TASKS[1])))
}

fn template_sheet(c: &Colors) -> Div {
    sheet(c).child(line().justify_end().child(kit::primary("add", "Add task", "add", c)))
}

fn sheet_many_actions(c: &Colors) -> Div {
    let buttons = ["Add", "Add and open", "Add another", "Save draft", "Reset"];
    sheet(c).child(line().children(buttons.map(|b| kit::button(b, b, c))))
}

fn status_badges(c: &Colors) -> Div {
    line()
        .child(kit::pill("Sent", c.ok))
        .child(kit::pill("Waiting", c.warn))
        .child(kit::pill("Failed", c.err))
}

fn status_prose(c: &Colors) -> Div {
    div()
        .text_color(c.fg)
        .child("One reply was sent, one is still waiting for an answer and one could not be sent")
}

fn colour_only(c: &Colors) -> Div {
    line().children([c.ok, c.warn, c.err].map(|tone| div().size(tokens::SPACE_8).rounded_full().bg(tone)))
}

fn icon_with(name: &'static str, c: &Colors) -> Div {
    line()
        .child(kit::icon_button("icon", "Refresh", "refresh", c))
        .child(kit::meta(name, c.fg_muted))
}

fn icon_labelled(c: &Colors) -> Div {
    icon_with("Tooltip: Refresh", c)
}

fn icon_unlabelled(c: &Colors) -> Div {
    icon_with("No tooltip", c)
}

fn contrast_text(c: &Colors) -> Div {
    div()
        .child(div().text_color(c.fg_strong).child("Weekly review"))
        .child(div().text_color(c.fg_muted).child("Fri 10:00, 4 people"))
}

fn contrast_faint(c: &Colors) -> Div {
    let faint = c.fg_muted.opacity(0.4);
    div()
        .text_color(faint)
        .child(div().child("Weekly review"))
        .child(div().child("Fri 10:00, 4 people"))
}

fn empty_one_line(c: &Colors) -> Div {
    kit::empty("No meetings today", c)
}

fn empty_prose(c: &Colors) -> Div {
    let text = "There is nothing here yet! Meetings are read from your calendar, so once you add one there it will show \
                up on this page.";
    kit::card(c).p(kit::ROW_PAD).text_color(c.fg_muted).child(text)
}

fn two_sizes(c: &Colors) -> Div {
    let row = kit::still_row("two").child(kit::lines("Weekly review", Some("Fri 10:00, 4 people".into()), c));
    list(vec![row.into_any_element()], c)
}

fn many_sizes(c: &Colors) -> Div {
    let sized = |size: Pixels, text: &'static str| div().text_size(size).text_color(c.fg_strong).child(text);
    let row = kit::still_row("many")
        .child(sized(px(20.), "Weekly review"))
        .child(sized(px(16.), "Fri"))
        .child(sized(px(13.), "10:00"))
        .child(sized(px(9.), "4 people"));
    list(vec![row.into_any_element()], c)
}

fn muted_meta(c: &Colors) -> Div {
    calm_row(c)
}

fn muted_title(c: &Colors) -> Div {
    let row = kit::still_row("muted")
        .child(div().flex_1().text_color(c.fg_muted).child("Weekly review"))
        .child(div().text_color(c.fg_strong).child("Fri 10:00"));
    list(vec![row.into_any_element()], c)
}
