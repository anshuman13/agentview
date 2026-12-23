// The inline and split diff views: one row per line in a virtual list, coloured as code and wrapped when Settings says so,
// removed lines tinted red and added ones green. Unchanged lines away from a change fold behind one line, which opens them.
use std::cell::RefCell;
use std::collections::HashSet;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use gpui_kit::component::Rope;
use gpui_kit::component::highlighter::{HighlightTheme, SyntaxHighlighter};

use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{
    Cell, InlineRow, Line, Mark, acting_rows, folded, inline_changed, inline_rows, patch_rows, split_changed,
    split_rows,
};
use crate::settings::prefs::{Prefs, code_size};
use crate::theme::{Colors, Theme, icons, tokens};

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
// A file that takes longer to read as code shows without colours.
const PARSE_MAX: Duration = Duration::from_millis(150);

// One side of the diff as code, for the colours of its lines.
struct Code {
    parsed: SyntaxHighlighter,
    starts: Vec<usize>,
}

impl Code {
    fn new(text: &str, grammar: &str) -> Self {
        let mut parsed = SyntaxHighlighter::new(grammar);
        parsed.update(None, &Rope::from(text), Some(PARSE_MAX));
        let starts = std::iter::once(0)
            .chain(text.match_indices('\n').map(|(i, _)| i + 1))
            .collect();
        Self { parsed, starts }
    }

    // Some lines of a file, each with its 1-based number.
    fn of_lines<'a>(lines: impl Iterator<Item = (usize, &'a str)>, grammar: &str) -> Self {
        let (mut text, mut starts) = (String::new(), Vec::new());
        for (n, line) in lines {
            if starts.len() < n {
                starts.resize(n, 0);
            }
            starts[n - 1] = text.len();
            text.push_str(line);
            text.push('\n');
        }
        Self {
            starts,
            ..Self::new(&text, grammar)
        }
    }

    // The colours of the 1-based line `n`, by place in `text`, which is that line.
    fn colours(&self, n: usize, text: &str, theme: &HighlightTheme) -> Vec<(Range<usize>, HighlightStyle)> {
        let Some(&start) = n.checked_sub(1).and_then(|i| self.starts.get(i)) else {
            return Vec::new();
        };
        let end = start + text.len();
        self.parsed
            .styles(&(start..end), theme)
            .into_iter()
            .map(|(r, style)| (r.start.max(start) - start..r.end.clamp(start, end) - start, style))
            .filter(|(r, _)| r.start < r.end)
            .collect()
    }
}

const TAB: &str = "    ";

// Where a place in `text` is once its tabs are spaces.
fn spaced(text: &str, at: usize) -> usize {
    at + text.as_bytes()[..at].iter().filter(|b| **b == b'\t').count() * (TAB.len() - 1)
}

// What a row needs to draw itself.
struct Ink {
    c: Colors,
    theme: Arc<HighlightTheme>,
    old: Rc<Code>,
    new: Rc<Code>,
    wrap: bool,
}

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

fn line(text: &str, n: usize, code: &Code, ink: &Ink) -> Div {
    let (theme, wrap) = (&ink.theme, ink.wrap);
    let colours = code
        .colours(n, text, theme)
        .into_iter()
        .map(|(r, style)| (spaced(text, r.start)..spaced(text, r.end), style));
    let shown = StyledText::new(text.replace('\t', TAB)).with_highlights(colours);
    div()
        .flex_1()
        .min_w_0()
        .overflow_hidden()
        .when(!wrap, |d| d.whitespace_nowrap())
        .child(shown)
}

fn row(c: &Colors) -> Div {
    div()
        .flex()
        .w_full()
        .min_h(ROW_H)
        .line_height(ROW_H)
        .items_start()
        .font_family(tokens::FONT_CODE)
        .text_size(code_size())
        .text_color(c.fg)
}

fn inline_row(r: &InlineRow, numbered: bool, ink: &Ink) -> Div {
    let c = &ink.c;
    let (n, code) = match r.mark {
        Mark::Del => (r.old, &ink.old),
        _ => (r.new, &ink.new),
    };
    let sign = match r.mark {
        Mark::Same => " ",
        Mark::Del => "-",
        Mark::Add => "+",
    };
    row(c)
        .when_some(tint(r.mark, c), |d, bg| d.bg(bg))
        .when(numbered, |d| d.child(num(n, c)))
        .child(div().flex_none().w(px(16.)).text_color(c.fg_muted).child(sign))
        .child(line(&r.text, n.unwrap_or(0), code, ink))
}

fn half(cell: &Cell, mark: Mark, ink: &Ink) -> Div {
    let c = &ink.c;
    let code = if mark == Mark::Del { &ink.old } else { &ink.new };
    let changed = cell.as_ref().is_some_and(|(_, _, ch)| *ch);
    div()
        .flex()
        .flex_none()
        .w_1_2()
        .overflow_hidden()
        .items_start()
        .when(changed, |d| d.when_some(tint(mark, c), |d, bg| d.bg(bg)))
        .when(cell.is_none(), |d| d.bg(c.surf_panel))
        .child(num(cell.as_ref().map(|(n, _, _)| *n), c))
        .children(cell.as_ref().map(|(n, t, _)| line(t, *n, code, ink)))
}

fn split_row((l, r): &(Cell, Cell), ink: &Ink) -> Div {
    row(&ink.c)
        .items_stretch()
        .child(half(l, Mark::Del, ink))
        .child(half(r, Mark::Add, ink).border_l_1().border_color(ink.c.border))
}

type Open = Rc<RefCell<HashSet<usize>>>;

fn unchanged(hidden: &Range<usize>) -> String {
    format!("{} unchanged lines", hidden.len())
}

// The line unchanged rows are folded behind; a click shows them.
fn fold_row(hidden: &Range<usize>, open: &Open, c: &Colors) -> AnyElement {
    let (open, at) = (open.clone(), hidden.start);
    let fg = c.fg;
    div()
        .id(("diff-fold", at))
        .flex()
        .w_full()
        .h(ROW_H)
        .items_center()
        .gap(tokens::SPACE_8)
        .pl(NUM_W - tokens::SPACE_24)
        .bg(c.card)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.text_color(fg))
        .child(
            svg()
                .path(icons::path("unfold"))
                .size(px(14.))
                .flex_none()
                .text_color(c.fg_muted),
        )
        .child(unchanged(hidden))
        .on_click(move |_, window, _| {
            open.borrow_mut().insert(at);
            window.refresh();
        })
        .into_any_element()
}

// An accent bar at the left edge of a row in the block the actions take.
fn marked(row: Div, on: bool, c: &Colors) -> AnyElement {
    row.relative()
        .when(on, |d| {
            d.child(div().absolute().left_0().top_0().h_full().w(px(3.)).bg(c.accent))
        })
        .into_any_element()
}

#[derive(Clone)]
enum Rows {
    Inline(Rc<Vec<InlineRow>>),
    Split(Rc<Vec<(Cell, Cell)>>),
}

impl Rows {
    fn lines(&self, open: &Open) -> Vec<Line> {
        let open = open.borrow();
        match self {
            Self::Inline(rows) => folded(rows, inline_changed, |at| open.contains(&at)),
            Self::Split(rows) => folded(rows, split_changed, |at| open.contains(&at)),
        }
    }
}

struct Shown {
    original: String,
    content: String,
    grammar: String,
    mode: DiffMode,
    look: (bool, Pixels),
    rows: Rows,
    old: Rc<Code>,
    new: Rc<Code>,
}

// A diff view's scroll place, its rows and the folds you opened, kept between frames: a long file takes many
// milliseconds to compare.
// What stays on screen of the page before.
const KEPT: Pixels = px(48.);

pub struct DiffPane {
    shown: RefCell<Option<Shown>>,
    open: Open,
    list: ListState,
}

impl Default for DiffPane {
    fn default() -> Self {
        Self {
            shown: RefCell::default(),
            open: Open::default(),
            list: ListState::new(0, ListAlignment::Top, px(400.)),
        }
    }
}

impl DiffPane {
    // Reads the two sides again when they changed. Another file starts at its first change with its folds closed.
    fn read(&self, original: &str, content: &str, grammar: &str, mode: DiffMode, look: (bool, Pixels)) {
        let mut shown = self.shown.borrow_mut();
        let same = shown
            .as_ref()
            .is_some_and(|s| s.original == original && s.grammar == grammar);
        if same
            && shown
                .as_ref()
                .is_some_and(|s| s.mode == mode && s.look == look && s.content == content)
        {
            return;
        }
        if !same || shown.as_ref().is_some_and(|s| s.mode != mode) {
            self.open.borrow_mut().clear();
            self.list.scroll_to(ListOffset::default());
        }
        let rows = match mode {
            DiffMode::Inline => Rows::Inline(Rc::new(inline_rows(original, content))),
            DiffMode::Split => Rows::Split(Rc::new(split_rows(original, content))),
        };
        let kept = shown.take().filter(|_| same);
        let old = kept
            .as_ref()
            .map_or_else(|| Rc::new(Code::new(original, grammar)), |s| s.old.clone());
        let new = kept
            .filter(|s| s.content == content)
            .map_or_else(|| Rc::new(Code::new(content, grammar)), |s| s.new);
        *shown = Some(Shown {
            original: original.to_owned(),
            content: content.to_owned(),
            grammar: grammar.to_owned(),
            mode,
            look,
            rows,
            old,
            new,
        });
        self.lay_out(0);
    }

    // Measures the rows again and keeps the scroll place.
    fn lay_out(&self, count: usize) {
        let top = self.list.logical_scroll_top();
        self.list.reset(count);
        self.list.scroll_to(top);
    }

    // Scrolls a page down or up; false when it already stood at that end.
    pub fn page(&self, down: bool) -> bool {
        let before = self.list.logical_scroll_top();
        let page = (self.list.viewport_bounds().size.height - KEPT).max(KEPT);
        self.list.scroll_by(if down { page } else { -page });
        let after = self.list.logical_scroll_top();
        (after.item_ix, after.offset_in_item) != (before.item_ix, before.offset_in_item)
    }

    // Scrolls to a row, with a few lines above it.
    pub fn show(&self, row: usize) {
        let shown = self.shown.borrow();
        let Some(s) = &*shown else { return };
        let at = s.rows.lines(&self.open).iter().position(|l| *l == Line::Row(row));
        self.list.scroll_to(ListOffset {
            item_ix: at.unwrap_or(row).saturating_sub(3),
            offset_in_item: px(0.),
        });
    }
}

// How many lines a `Snippet` shows before the whole of it is asked for, and how high they are.
pub const SNIPPET: usize = 8;
pub const SNIPPET_H: Pixels = px(160.);

// A part of a file, or a new one, in a card: its lines wrapped and without numbers, since where they stand is not known.
pub struct Snippet {
    rows: Vec<InlineRow>,
    old: Rc<Code>,
    new: Rc<Code>,
}

impl Snippet {
    // Without a change when both sides are the same.
    pub fn new(original: &str, content: &str, grammar: &str) -> Self {
        Self {
            rows: inline_rows(original, content),
            old: Rc::new(Code::new(original, grammar)),
            new: Rc::new(Code::new(content, grammar)),
        }
    }

    // More than its first lines hold.
    pub fn long(&self) -> bool {
        let lines = folded(&self.rows, inline_changed, |_| false);
        lines.len() > SNIPPET || lines.iter().any(|l| matches!(l, Line::Fold(_)))
    }

    // How many lines come after the first ones.
    pub fn past(&self) -> usize {
        let lines = folded(&self.rows, inline_changed, |_| false);
        let after = lines.iter().skip(SNIPPET).map(|l| match l {
            Line::Row(_) => 1,
            Line::Fold(hidden) => hidden.len(),
        });
        after.sum()
    }

    // Unless `whole`, the first lines with the unchanged ones away from a change folded.
    pub fn draw(&self, whole: bool, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let ink = Ink {
            c,
            theme: gpui_kit::component::Theme::global(cx).highlight_theme.clone(),
            old: self.old.clone(),
            new: self.new.clone(),
            wrap: true,
        };
        let mut lines = folded(&self.rows, inline_changed, |_| whole);
        if !whole {
            lines.truncate(SNIPPET);
        }
        div().w_full().children(lines.iter().map(|l| match l {
            Line::Row(i) => inline_row(&self.rows[*i], false, &ink),
            Line::Fold(hidden) => row(&c).pl(px(16.)).text_color(c.fg_muted).child(unchanged(hidden)),
        }))
    }
}

// One file of a pull request: the lines of its patch, wrapped and with their numbers.
pub struct Patch {
    rows: Vec<Option<InlineRow>>,
    old: Rc<Code>,
    new: Rc<Code>,
}

impl Patch {
    pub fn new(patch: &str, grammar: &str) -> Self {
        let rows = patch_rows(patch);
        let side = |of: fn(&InlineRow) -> Option<usize>| {
            let lines = rows.iter().flatten().filter_map(|r| Some((of(r)?, r.text.as_str())));
            Rc::new(Code::of_lines(lines, grammar))
        };
        let (old, new) = (side(|r| r.old), side(|r| r.new));
        Self { rows, old, new }
    }

    // How many lines come after the first `most`.
    pub fn past(&self, most: usize) -> usize {
        self.rows.len().saturating_sub(most)
    }

    // The first `most` lines.
    pub fn draw(&self, most: usize, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let ink = Ink {
            c,
            theme: gpui_kit::component::Theme::global(cx).highlight_theme.clone(),
            old: self.old.clone(),
            new: self.new.clone(),
            wrap: true,
        };
        let gap = || div().my(tokens::SPACE_4).h(px(1.)).w_full().bg(c.border);
        div().w_full().children(self.rows.iter().take(most).map(|r| match r {
            Some(r) => inline_row(r, true, &ink),
            None => gap(),
        }))
    }
}

// The diff of `original` (left, old) against `content` (right, new), coloured by `grammar`. `acting` marks the block the
// actions take, given the row the last jump went to; None where the diff has no actions.
#[allow(clippy::too_many_arguments)]
pub fn diff_view(
    id: impl Into<ElementId>,
    original: &str,
    content: &str,
    grammar: &str,
    mode: DiffMode,
    pane: &DiffPane,
    acting: Option<Option<usize>>,
    cx: &App,
) -> AnyElement {
    let c = Theme::of(cx).c;
    let wrap = Prefs::of(cx).word_wrap;
    pane.read(original, content, grammar, mode, (wrap, code_size()));
    let shown = pane.shown.borrow();
    let s = shown.as_ref().expect("the pane was just read");
    let ink = Ink {
        c,
        theme: gpui_kit::component::Theme::global(cx).highlight_theme.clone(),
        old: s.old.clone(),
        new: s.new.clone(),
        wrap,
    };
    let (rows, lines, open) = (s.rows.clone(), s.rows.lines(&pane.open), pane.open.clone());
    let block = acting.map_or(0..0, |at| match &rows {
        Rows::Inline(rows) => acting_rows(rows, inline_changed, at),
        Rows::Split(rows) => acting_rows(rows, split_changed, at),
    });
    if pane.list.item_count() != lines.len() {
        pane.lay_out(lines.len());
    }
    let rows = list(pane.list.clone(), move |i, _, _| match &lines[i] {
        Line::Fold(hidden) => fold_row(hidden, &open, &c),
        Line::Row(i) => {
            let row = match &rows {
                Rows::Inline(rows) => inline_row(&rows[*i], true, &ink),
                Rows::Split(rows) => split_row(&rows[*i], &ink),
            };
            marked(row, block.contains(i), &c)
        }
    })
    .size_full();
    div().id(id).size_full().bg(c.surf_bg).child(rows).into_any_element()
}
