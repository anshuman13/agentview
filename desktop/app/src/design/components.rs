// The Components and Other pages sections: the window's shared view pieces, each page with a live demo (`demos.rs`).
use gpui_kit::{AnyElement, Context};

use super::{Design, charts, demos};

pub struct Component {
    pub slug: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
    // The pieces the page shows, as code names them.
    pub pieces: &'static [&'static str],
    pub demo: fn(&Design, &mut Context<Design>) -> AnyElement,
}

// The pieces of `theme/kit.rs`.
pub const COMPONENTS: [Component; 18] = [
    Component {
        slug: "page",
        name: "Page and title",
        summary: "A header that stays over the scrolling page, its centred column and the large title with actions on the right",
        pieces: &[
            "kit::held",
            "kit::page",
            "kit::body",
            "kit::column",
            "kit::crumb",
            "kit::title_bar",
        ],
        demo: demos::page,
    },
    Component {
        slug: "section",
        name: "Section and group",
        summary: "A label row over its body, with meta or an action on the right",
        pieces: &["kit::section", "kit::group"],
        demo: demos::section,
    },
    Component {
        slug: "card",
        name: "Card and list",
        summary: "A rounded card, and a card of rows with hairline separators",
        pieces: &["kit::card", "kit::list"],
        demo: demos::card,
    },
    Component {
        slug: "row",
        name: "Row",
        summary: "A title over a muted line with trailing meta. Only a row that opens something fills on hover, and the arrow keys stop at it",
        pieces: &[
            "kit::row",
            "kit::stop",
            "kit::still_row",
            "kit::lines",
            "kit::cut",
            "kit::meta",
            "kit::end",
        ],
        demo: demos::row,
    },
    Component {
        slug: "pill",
        name: "Pill and chip",
        summary: "A pill states a status or count, a chip switches a filter",
        pieces: &["kit::pill", "kit::chip"],
        demo: demos::pill,
    },
    Component {
        slug: "check",
        name: "Check and toggle",
        summary: "A round check for a task, a toggle for a setting that applies at once",
        pieces: &["kit::check", "kit::done_check", "kit::toggle"],
        demo: demos::check,
    },
    Component {
        slug: "tile",
        name: "Icon and tile",
        summary: "A codicon in a text colour, and one on a tinted tile that leads a row",
        pieces: &["kit::icon", "kit::tile"],
        demo: demos::tile,
    },
    Component {
        slug: "empty",
        name: "Empty state",
        summary: "One line in a card where a list has no rows",
        pieces: &["kit::empty"],
        demo: demos::empty,
    },
    Component {
        slug: "loading",
        name: "Loading",
        summary: "Nothing for the first 300 ms, then the page's rows as muted bars",
        pieces: &["kit::loading", "kit::loading_text", "kit::loading_bars"],
        demo: demos::loading,
    },
    Component {
        slug: "failed",
        name: "Failed load",
        summary: "One line on what could not be loaded or saved, with Retry, and a raw reason behind Details; what the page already shows stays",
        pieces: &["kit::failed", "kit::notice"],
        demo: demos::failed,
    },
    Component {
        slug: "changed",
        name: "Changed twice",
        summary: "Under a field typed in while another device changed it: both texts with the difference marked, Keep the other and Keep this one",
        pieces: &["kit::changed"],
        demo: demos::changed,
    },
    Component {
        slug: "page-note",
        name: "Page note",
        summary: "What an action did, on a strip at the foot of the page; the rows above it do not move",
        pieces: &["kit::note", "kit::noted"],
        demo: demos::page_note,
    },
    Component {
        slug: "note",
        name: "Note and error",
        summary: "A muted line under the header. An error line says what is wrong",
        pieces: &["kit::note_line", "kit::error_line"],
        demo: demos::note,
    },
    Component {
        slug: "primary",
        name: "Primary action",
        summary: "The page's one main action in the app blue, and the same while it cannot be used",
        pieces: &["kit::primary", "kit::primary_off"],
        demo: demos::primary,
    },
    Component {
        slug: "action",
        name: "Quiet actions",
        summary: "A header action, a bordered button in a row, the line that shows more rows and the one that opens the rest elsewhere",
        pieces: &[
            "kit::action",
            "kit::button",
            "kit::more_row",
            "kit::show_all",
            "kit::more_link",
        ],
        demo: demos::action,
    },
    Component {
        slug: "field",
        name: "Search field",
        summary: "A rounded field around an input. The placeholder is the hint",
        pieces: &["kit::field", "kit::search"],
        demo: demos::field,
    },
    Component {
        slug: "icon-button",
        name: "Icon button",
        summary: "A round button with only an icon, unusable, or shown while its row is hovered",
        pieces: &["kit::icon_button", "kit::icon_button_off", "kit::hover_button"],
        demo: demos::icon_button,
    },
    Component {
        slug: "segmented",
        name: "Segmented control",
        summary: "A few exclusive options in one track",
        pieces: &["kit::segmented", "kit::seg_item"],
        demo: demos::segmented,
    },
];

// What Finance, Deploy, MCP servers and Settings use beside the kit.
pub const HELPERS: [Component; 9] = [
    Component {
        slug: "pane-section",
        name: "Pane section",
        summary: "A small label over a group, with meta on the right",
        pieces: &["finance::view::section"],
        demo: demos::pane_section,
    },
    Component {
        slug: "pane-row",
        name: "Pane row",
        summary: "A label over muted meta, then trailing pieces",
        pieces: &["ops::row", "ops::tag"],
        demo: demos::pane_row,
    },
    Component {
        slug: "value-row",
        name: "Value row",
        summary: "A label on the left, a value and its coloured change on the right",
        pieces: &["finance::view::value_row"],
        demo: demos::value_row,
    },
    Component {
        slug: "stat",
        name: "Stat tiles",
        summary: "Key numbers in tiles that wrap",
        pieces: &["finance::view::stats", "finance::view::stat"],
        demo: demos::stat,
    },
    Component {
        slug: "chart",
        name: "Line chart and sparkline",
        summary: "A period's values over real dates, and a small line for rows",
        pieces: &["theme::chart::chart", "theme::chart::head", "theme::chart::spark"],
        demo: charts::charts,
    },
    Component {
        slug: "code",
        name: "Code block",
        summary: "Monospace text on the panel fill",
        pieces: &["ops::mono"],
        demo: demos::code,
    },
    Component {
        slug: "button",
        name: "Button",
        summary: "Primary for the one main action, ghost for the rest",
        pieces: &["component::button::Button"],
        demo: demos::button,
    },
    Component {
        slug: "checkbox",
        name: "Checkbox and switch",
        summary: "gpui-component's own, for dense lists and forms",
        pieces: &["component::checkbox::Checkbox", "component::switch::Switch"],
        demo: demos::checkbox,
    },
    Component {
        slug: "markdown",
        name: "Markdown",
        summary: "Rendered Markdown, as in chat replies and guides",
        pieces: &["component::text::TextView"],
        demo: demos::markdown,
    },
];
