// The inline and split diff views: one fixed-height row per line in a virtual list, line numbers per side, removed
// lines tinted red and added ones green.
use std::cell::RefCell;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{Cell, InlineRow, Mark, acting_rows, inline_changed, inline_rows, split_changed, split_rows};
use crate::theme::{Colors, Theme, tokens};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DiffMode {
    Inline,
    Split,
}

impl DiffMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::Inline => "inline",
            Self::Split => "split",
        }
    }
}

const ROW_H: Pixels = px(20.);
const NUM_W: Pixels = px(44.);

fn tint(mark: Mark, c: &Colors) -> Option<Hsla> {
    match mark {
        Mark::Same => None,
        Mark::Del => Some(c.err.opacity(0.16)),
        Mark::Add => Some(c.ok.opacity(0.16)),
    }
}

fn num(n: Option<usize>, c: &Colors) -> Div {
    div()
        .flex_none()
        .w(NUM_W)
        .pr(tokens::SPACE_8)
        .flex()
        .justify_end()
        .text_color(c.fg_muted)
        .child(n.map(|n| n.to_string()).unwrap_or_default())
}

fn line(text: &str) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .whitespace_nowrap()
        .overflow_hidden()
        .child(text.replace('\t', "    "))
}

fn row(c: &Colors) -> Div {
    div()
        .flex()
        .w_full()
        .h(ROW_H)
        .items_center()
        .font_family(tokens::FONT_CODE)
        .text_size(crate::settings::prefs::code_size())
        .text_color(c.fg)
}

fn inline_row(r: &InlineRow, c: &Colors) -> Div {
    let sign = match r.mark {
        Mark::Same => " ",
        Mark::Del => "-",
        Mark::Add => "+",
    };
    row(c)
        .when_some(tint(r.mark, c), |d, bg| d.bg(bg))
        .child(num(r.old, c))
        .child(num(r.new, c))
        .child(div().flex_none().w(px(16.)).text_color(c.fg_muted).child(sign))
        .child(line(&r.text))
}

fn half(cell: &Cell, mark: Mark, c: &Colors) -> Div {
    let changed = cell.as_ref().is_some_and(|(_, _, ch)| *ch);
    div()
        .flex()
        .flex_none()
        .w_1_2()
        .overflow_hidden()
        .h_full()
        .items_center()
        .when(changed, |d| d.when_some(tint(mark, c), |d, bg| d.bg(bg)))
        .when(cell.is_none(), |d| d.bg(c.surf_panel))
        .child(num(cell.as_ref().map(|(n, _, _)| *n), c))
        .child(line(cell.as_ref().map_or("", |(_, t, _)| t.as_str())))
}

fn split_row((l, r): &(Cell, Cell), c: &Colors) -> Div {
    row(c)
        .child(half(l, Mark::Del, c))
        .child(half(r, Mark::Add, c).border_l_1().border_color(c.border))
}

// A blue bar at the left edge of a row in the block the actions take.
fn marked(row: Div, on: bool, c: &Colors) -> AnyElement {
    row.relative()
        .when(on, |d| {
            d.child(div().absolute().left_0().top_0().h_full().w(px(3.)).bg(c.accent_fill))
        })
        .into_any_element()
}

#[derive(Clone)]
enum Rows {
    Inline(Rc<Vec<InlineRow>>),
    Split(Rc<Vec<(Cell, Cell)>>),
}

struct Shown {
    original: String,
    content: String,
    mode: DiffMode,
    rows: Rows,
}

// A diff view's scroll place and its rows, kept between frames: a long file takes many milliseconds to compare.
#[derive(Default)]
pub struct DiffPane {
    shown: RefCell<Option<Shown>>,
    pub scroll: UniformListScrollHandle,
}

impl DiffPane {
    fn rows(&self, original: &str, content: &str, mode: DiffMode) -> Rows {
        if let Some(s) = &*self.shown.borrow()
            && s.mode == mode
            && s.content == content
            && s.original == original
        {
            return s.rows.clone();
        }
        let rows = match mode {
            DiffMode::Inline => Rows::Inline(Rc::new(inline_rows(original, content))),
            DiffMode::Split => Rows::Split(Rc::new(split_rows(original, content))),
        };
        *self.shown.borrow_mut() = Some(Shown {
            original: original.to_owned(),
            content: content.to_owned(),
            mode,
            rows: rows.clone(),
        });
        rows
    }
}

// The diff of `original` (left, old) against `content` (right, new). `acting` marks the block the actions take, given
// the row the last jump went to; None where the diff has no actions.
pub fn diff_view(
    id: impl Into<ElementId>,
    original: &str,
    content: &str,
    mode: DiffMode,
    pane: &DiffPane,
    acting: Option<Option<usize>>,
    cx: &App,
) -> AnyElement {
    let c = Theme::of(cx).c;
    let list = match pane.rows(original, content, mode) {
        Rows::Inline(rows) => {
            let block = acting.map_or(0..0, |at| acting_rows(&rows, inline_changed, at));
            uniform_list(id, rows.len(), move |range, _, _| {
                range
                    .map(|i| marked(inline_row(&rows[i], &c), block.contains(&i), &c))
                    .collect()
            })
        }
        Rows::Split(rows) => {
            let block = acting.map_or(0..0, |at| acting_rows(&rows, split_changed, at));
            uniform_list(id, rows.len(), move |range, _, _| {
                range
                    .map(|i| marked(split_row(&rows[i], &c), block.contains(&i), &c))
                    .collect()
            })
        }
    };
    list.track_scroll(&pane.scroll)
        .size_full()
        .bg(c.surf_bg)
        .into_any_element()
}
