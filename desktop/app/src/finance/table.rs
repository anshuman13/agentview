// A table whose headings sort it: the first column takes the room that is left, the others have a fixed width, so that
// every row lines up with the headings. Under `WIDE` some columns go. Holdings, the Watchlist and Markets use it.
use std::cmp::Ordering;
use std::rc::Rc;

use gpui_kit::component::ElementExt;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::theme::in_view::card_rows;
use crate::theme::menu::{Entry, on_right_click};
use crate::theme::{Colors, tokens};
use crate::theme::{Theme, kit};

const WIDE: Pixels = px(700.);
// A row of two lines, on every tab of Finance; one of a single line is `tokens::ROW_H`.
pub const ROW_H: Pixels = tokens::H_ROW_TWO;
const GAP: Pixels = tokens::SPACE_16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sort {
    // The key of the column that sorts.
    pub by: &'static str,
    // Smallest or A first.
    pub up: bool,
}

impl Sort {
    pub const fn down(by: &'static str) -> Self {
        Self { by, up: false }
    }

    pub const fn up(by: &'static str) -> Self {
        Self { by, up: true }
    }

    // A click on the active heading turns the order around; another one starts at its largest number or at A.
    fn click(self, col: &Column) -> Self {
        Self {
            by: col.key,
            up: if self.by == col.key {
                !self.up
            } else {
                col.width.is_none()
            },
        }
    }

    // Unknown numbers come last in both orders.
    pub fn numbers(self, a: Option<f64>, b: Option<f64>) -> Ordering {
        match (a, b) {
            (Some(a), Some(b)) if self.up => a.total_cmp(&b),
            (Some(a), Some(b)) => b.total_cmp(&a),
            _ => a.is_none().cmp(&b.is_none()),
        }
    }

    pub fn words(self, a: &str, b: &str) -> Ordering {
        let order = a.to_lowercase().cmp(&b.to_lowercase());
        if self.up { order } else { order.reverse() }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Column {
    label: &'static str,
    // Empty for a column that does not sort.
    key: &'static str,
    // None for the first column, whose text stands at the left.
    width: Option<Pixels>,
    wide_only: bool,
}

impl Column {
    pub const fn first(label: &'static str, key: &'static str) -> Self {
        Self {
            label,
            key,
            width: None,
            wide_only: false,
        }
    }

    pub const fn new(label: &'static str, key: &'static str, width: Pixels) -> Self {
        Self {
            label,
            key,
            width: Some(width),
            wide_only: false,
        }
    }

    // Left out of a narrow table.
    pub const fn wide_only(mut self) -> Self {
        self.wide_only = true;
        self
    }

    // "Best today" is "Best 19 Dec" over prices of that day.
    fn text(&self, day: Option<&str>) -> SharedString {
        match day {
            Some(day) => self.label.replace("Today", day).replace("today", day).into(),
            None => self.label.into(),
        }
    }

    fn cell(&self) -> Div {
        let cell = div().flex().items_center().min_w_0();
        match self.width {
            Some(w) => cell.flex_none().w(w).justify_end(),
            None => cell.flex_1(),
        }
    }
}

// A row: its frame with an id and what a click does, and a cell for every column, also those a narrow table leaves out.
pub struct Row {
    pub frame: kit::Stop,
    pub cells: Vec<AnyElement>,
}

// A number at the right of its column, with a muted one under it.
pub fn number(text: impl Into<SharedString>, color: Hsla, under: Option<String>, c: &Colors) -> AnyElement {
    div()
        .flex()
        .flex_col()
        .items_end()
        .whitespace_nowrap()
        .child(div().text_color(color).child(text.into()))
        .children(under.map(|u| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(u)))
        .into_any_element()
}

type Pick = Rc<dyn Fn(Sort, &mut Window, &mut App)>;
type Draw = Box<dyn Fn(usize, &mut Window, &mut App) -> Row>;
type Menu = Box<dyn Fn(usize) -> Option<(String, Vec<Entry>)>>;

#[derive(IntoElement)]
pub struct Table {
    id: ElementId,
    columns: &'static [Column],
    sort: Sort,
    pick: Pick,
    day: Option<String>,
    n: usize,
    draw: Draw,
    menu: Option<Menu>,
    foot: Option<AnyElement>,
}

// `n` rows that are in the order of `sort` already; `pick` keeps the new order after a click on a heading. `draw` runs
// for the rows in view only: both get at the page through `cx.processor`.
pub fn table(
    id: impl Into<ElementId>,
    columns: &'static [Column],
    sort: Sort,
    pick: impl Fn(Sort, &mut Window, &mut App) + 'static,
    n: usize,
    draw: impl Fn(usize, &mut Window, &mut App) -> Row + 'static,
) -> Table {
    Table {
        id: id.into(),
        columns,
        sort,
        pick: Rc::new(pick),
        day: None,
        n,
        draw: Box::new(draw),
        menu: None,
        foot: None,
    }
}

impl Table {
    // The day the headings name in place of today, when the newest price is from before it.
    pub fn day(mut self, day: Option<String>) -> Self {
        self.day = day;
        self
    }

    // What a right click on a row offers, with a key of its own for each row.
    pub fn menu(mut self, of: impl Fn(usize) -> Option<(String, Vec<Entry>)> + 'static) -> Self {
        self.menu = Some(Box::new(of));
        self
    }

    // A last line in the card, such as "Show all 40".
    pub fn foot(mut self, el: Option<impl IntoElement>) -> Self {
        self.foot = el.map(IntoElement::into_any_element);
        self
    }
}

fn heading(col: &Column, sort: Sort, pick: &Pick, day: Option<&str>, c: &Colors) -> Div {
    let label = col.text(day);
    let text = div().id(col.label).flex().items_center().gap(tokens::SPACE_2);
    if col.key.is_empty() {
        return col.cell().child(text.child(label));
    }
    let arrow = (sort.by == col.key).then(|| {
        let name = if sort.up { "arrow-up" } else { "arrow-down" };
        kit::icon(name, tokens::ICON_SMALL, c.fg_strong)
    });
    // The arrow stands on the side away from the numbers, so the label keeps their edge.
    let (before, after) = if col.width.is_some() {
        (arrow, None)
    } else {
        (None, arrow)
    };
    let (next, pick, strong) = (sort.click(col), pick.clone(), c.fg_strong);
    col.cell().child(
        text.py(tokens::SPACE_4)
            .cursor_pointer()
            .hover(move |d| d.text_color(strong))
            .when(sort.by == col.key, |d| d.text_color(strong))
            .on_click(move |_, window, cx| pick(next, window, cx))
            .children(before)
            .child(label)
            .children(after),
    )
}

impl RenderOnce for Table {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let wide = window.use_keyed_state(self.id.clone(), cx, |_, _| true);
        let is_wide = *wide.read(cx);
        let (columns, draw, menu, n) = (self.columns, self.draw, self.menu, self.n);
        let head = columns
            .iter()
            .filter(|col| is_wide || !col.wide_only)
            .map(|col| heading(col, self.sort, &self.pick, self.day.as_deref(), &c));
        let rows = card_rows(self.n, ROW_H, kit::ROW_PAD, true, &c, move |i, window, cx| {
            let row = draw(i, window, cx);
            let cells = columns
                .iter()
                .zip(row.cells)
                .filter(|(col, _)| is_wide || !col.wide_only)
                .map(|(col, cell)| col.cell().child(cell));
            let row = row
                .frame
                .flex()
                .items_center()
                .gap(GAP)
                .h(ROW_H)
                .px(kit::ROW_PAD)
                .children(cells);
            match menu.as_ref().and_then(|of| of(i)) {
                // The card rounds only a row that stands in it by itself.
                Some((key, entries)) => {
                    on_right_click(&key, kit::round_ends(row, i == 0, i + 1 == n), Rc::new(entries))
                }
                None => row.into_any_element(),
            }
        });
        div()
            .id(self.id)
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(GAP)
                    // The rows' padding and the card's border.
                    .px(kit::ROW_PAD + px(1.))
                    .whitespace_nowrap()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .children(head),
            )
            .child(kit::card(&c).child(rows).children(self.foot.map(|foot| {
                div()
                    .flex()
                    .flex_col()
                    .when(self.n > 0, |d| {
                        d.child(div().ml(kit::ROW_PAD).h(tokens::LINE).bg(c.border))
                    })
                    .child(foot)
            })))
            .on_prepaint(move |b, _, cx| {
                let now = b.size.width >= WIDE;
                if *wide.read(cx) != now {
                    cx.defer(move |cx| {
                        wide.update(cx, |wide, cx| {
                            *wide = now;
                            cx.notify();
                        });
                    });
                }
            })
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    const NAME: Column = Column::first("Name", "name");
    const DAY: Column = Column::new("Today", "day", px(72.));

    #[test]
    fn a_heading_turns_its_own_order_and_starts_another() {
        let value = Sort::down("value");
        assert_eq!(value.click(&DAY), Sort::down("day"));
        assert_eq!(value.click(&DAY).click(&DAY), Sort::up("day"));
        assert_eq!(value.click(&NAME), Sort::up("name"));
        assert_eq!(value.click(&NAME).click(&NAME), Sort::down("name"));
    }

    #[test]
    fn a_heading_names_the_day_of_older_prices() {
        let best = Column::new("Best today", "", px(144.));
        assert_eq!(DAY.text(None), "Today");
        assert_eq!(DAY.text(Some("19 Dec")), "19 Dec");
        assert_eq!(best.text(Some("19 Dec")), "Best 19 Dec");
        assert_eq!(NAME.text(Some("19 Dec")), "Name");
    }

    #[test]
    fn unknown_numbers_are_last_in_both_orders() {
        let sorted = |sort: Sort| {
            let mut v = [None, Some(1.), Some(3.), None, Some(-2.)];
            v.sort_by(|a, b| sort.numbers(*a, *b));
            v
        };
        assert_eq!(sorted(Sort::down("x")), [Some(3.), Some(1.), Some(-2.), None, None]);
        assert_eq!(sorted(Sort::up("x")), [Some(-2.), Some(1.), Some(3.), None, None]);
        assert_eq!(Sort::up("x").words("apple", "Beta"), Ordering::Less);
    }
}
