// The screen of one terminal: `alacritty_terminal` parses the pty's output into a grid with scrollback, selection
// and modes; `rows` gives what the view paints.
use std::sync::{Arc, Mutex};

use alacritty_terminal::event::{Event, EventListener};
use alacritty_terminal::grid::{Dimensions, Scroll};
use alacritty_terminal::index::{Column, Line, Point, Side};
use alacritty_terminal::selection::{Selection, SelectionType};
use alacritty_terminal::term::cell::Flags;
use alacritty_terminal::term::{Config, Term, TermMode};
use alacritty_terminal::vte::ansi::{Color, CursorShape, NamedColor, Processor};
use gpui_kit::{Hsla, rgb};

use super::rules::indexed_rgb;

pub const SCROLLBACK: usize = 10_000;

#[derive(Clone, Copy)]
struct Size {
    cols: usize,
    rows: usize,
}

impl Dimensions for Size {
    fn total_lines(&self) -> usize {
        self.rows
    }
    fn screen_lines(&self) -> usize {
        self.rows
    }
    fn columns(&self) -> usize {
        self.cols
    }
}

// Answers the terminal owes the program (cursor position, device attributes), sent back as input.
#[derive(Clone, Default)]
struct Replies(Arc<Mutex<Vec<String>>>);

impl EventListener for Replies {
    fn send_event(&self, event: Event) {
        if let Event::PtyWrite(s) = event
            && let Ok(mut out) = self.0.lock()
        {
            out.push(s);
        }
    }
}

// The theme's colours for the 16 ANSI colours, text and background.
#[derive(Clone, Copy)]
pub struct Palette {
    pub ansi: [Hsla; 16],
    pub fg: Hsla,
    pub bg: Hsla,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Painted {
    pub ch: char,
    pub fg: Hsla,
    // None where the cell shows the terminal's background.
    pub bg: Option<Hsla>,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub selected: bool,
    // Two columns wide; the next column is its spacer and is left out.
    pub wide: bool,
}

pub struct Grid {
    term: Term<Replies>,
    parser: Processor,
    replies: Replies,
    size: Size,
}

impl Grid {
    pub fn new(cols: usize, rows: usize) -> Self {
        let size = Size {
            cols: cols.max(2),
            rows: rows.max(2),
        };
        let replies = Replies::default();
        let config = Config {
            scrolling_history: SCROLLBACK,
            ..Config::default()
        };
        Self {
            term: Term::new(config, &size, replies.clone()),
            parser: Processor::new(),
            replies,
            size,
        }
    }

    // Parses output; returns the replies the program asked for.
    pub fn feed(&mut self, text: &str) -> Vec<String> {
        self.parser.advance(&mut self.term, text.as_bytes());
        self.replies
            .0
            .lock()
            .map(|mut r| std::mem::take(&mut *r))
            .unwrap_or_default()
    }

    pub fn size(&self) -> (usize, usize) {
        (self.size.cols, self.size.rows)
    }

    pub fn resize(&mut self, cols: usize, rows: usize) {
        self.size = Size {
            cols: cols.max(2),
            rows: rows.max(2),
        };
        self.term.resize(self.size);
    }

    // Starts over empty, as xterm's reset before a reconnect replays the server's snapshot.
    pub fn reset(&mut self) {
        *self = Self::new(self.size.cols, self.size.rows);
    }

    pub fn clear_history(&mut self) {
        self.term.grid_mut().clear_history();
        self.term.scroll_display(Scroll::Bottom);
    }

    pub fn mode(&self) -> TermMode {
        *self.term.mode()
    }

    pub fn scroll(&mut self, lines: i32) {
        self.term.scroll_display(Scroll::Delta(lines));
    }

    pub fn scroll_to_bottom(&mut self) {
        self.term.scroll_display(Scroll::Bottom);
    }

    pub fn display_offset(&self) -> usize {
        self.term.grid().display_offset()
    }

    // The grid point under screen row `row`, column `col`.
    pub fn point(&self, row: usize, col: usize) -> Point {
        let line = row.min(self.size.rows - 1) as i32 - self.display_offset() as i32;
        Point::new(Line(line), Column(col.min(self.size.cols - 1)))
    }

    // `clicks` 2 selects a word, 3 a line.
    pub fn select_start(&mut self, p: Point, side: Side, clicks: usize) {
        let ty = match clicks {
            2 => SelectionType::Semantic,
            3 => SelectionType::Lines,
            _ => SelectionType::Simple,
        };
        self.term.selection = Some(Selection::new(ty, p, side));
    }

    pub fn select_to(&mut self, p: Point, side: Side) {
        if let Some(s) = self.term.selection.as_mut() {
            s.update(p, side);
        }
    }

    pub fn clear_selection(&mut self) {
        self.term.selection = None;
    }

    pub fn selection_text(&self) -> Option<String> {
        self.term.selection_to_string().filter(|s| !s.is_empty())
    }

    // The screen's cells by row, and the cursor's row and column when it shows.
    pub fn rows(&self, pal: &Palette) -> (Vec<Vec<Painted>>, Option<(usize, usize)>) {
        let content = self.term.renderable_content();
        let offset = content.display_offset as i32;
        let selection = content.selection;
        let mut rows = vec![Vec::with_capacity(self.size.cols); self.size.rows];
        for cell in content.display_iter {
            let row = cell.point.line.0 + offset;
            if row < 0 || row as usize >= rows.len() || cell.flags.contains(Flags::WIDE_CHAR_SPACER) {
                continue;
            }
            let f = cell.flags;
            let mut fg = self.color(cell.fg, f.contains(Flags::BOLD), pal);
            let mut bg = match cell.bg {
                Color::Named(NamedColor::Background) => None,
                c => Some(self.color(c, false, pal)),
            };
            if f.contains(Flags::INVERSE) {
                (fg, bg) = (bg.unwrap_or(pal.bg), Some(fg));
            }
            fg = match bg {
                Some(bg) => readable(fg, bg, pal),
                None => on_light(fg, pal),
            };
            if f.contains(Flags::DIM) {
                fg = fg.opacity(0.7);
            }
            if f.contains(Flags::HIDDEN) {
                fg = bg.unwrap_or(pal.bg);
            }
            rows[row as usize].push(Painted {
                ch: if cell.c == '\t' { ' ' } else { cell.c },
                fg,
                bg,
                bold: f.contains(Flags::BOLD),
                italic: f.contains(Flags::ITALIC),
                underline: f.intersects(Flags::ALL_UNDERLINES),
                selected: selection.is_some_and(|s| s.contains(cell.point)),
                wide: f.contains(Flags::WIDE_CHAR),
            });
        }
        let cur = content.cursor;
        let row = cur.point.line.0 + offset;
        let shown = cur.shape != CursorShape::Hidden && row >= 0 && (row as usize) < self.size.rows;
        (rows, shown.then_some((row as usize, cur.point.column.0)))
    }

    fn color(&self, c: Color, bold: bool, pal: &Palette) -> Hsla {
        let set = self.term.colors();
        match c {
            Color::Spec(rgbv) => rgb(u32::from(rgbv.r) << 16 | u32::from(rgbv.g) << 8 | u32::from(rgbv.b)).into(),
            Color::Indexed(i) => {
                let i = if bold && i < 8 { i + 8 } else { i };
                match set[i as usize] {
                    Some(v) => rgb(u32::from(v.r) << 16 | u32::from(v.g) << 8 | u32::from(v.b)).into(),
                    None if i < 16 => pal.ansi[i as usize],
                    None => rgb(indexed_rgb(i)).into(),
                }
            }
            Color::Named(n) => {
                let mut i = n as usize;
                if bold && i < 8 {
                    i += 8;
                }
                if let Some(v) = set[i] {
                    return rgb(u32::from(v.r) << 16 | u32::from(v.g) << 8 | u32::from(v.b)).into();
                }
                match i {
                    0..16 => pal.ansi[i],
                    // Background
                    257 => pal.bg,
                    // DimBlack to DimWhite
                    259..=266 => pal.ansi[i - 259].opacity(0.7),
                    // DimForeground
                    268 => pal.fg.opacity(0.7),
                    _ => pal.fg,
                }
            }
        }
    }
}

// Text on a coloured background, such as a red FAIL. Programs count on dark reds and greens with light text; where the
// theme's are pale, or its text dark, the text takes the terminal's own light or dark.
fn readable(fg: Hsla, bg: Hsla, pal: &Palette) -> Hsla {
    if contrast(fg, bg) >= 3. {
        return fg;
    }
    if contrast(pal.fg, bg) > contrast(pal.bg, bg) {
        pal.fg
    } else {
        pal.bg
    }
}

// White and light grey text on the light terminal, which programs choose for a dark one. Colours keep their hue.
fn on_light(fg: Hsla, pal: &Palette) -> Hsla {
    let c = fg.to_rgb();
    let grey = c.r.max(c.g).max(c.b) - c.r.min(c.g).min(c.b) < 0.1;
    if grey && pal.bg.l > pal.fg.l && contrast(fg, pal.bg) < 4.5 {
        pal.fg
    } else {
        fg
    }
}

// The WCAG contrast of two colours, 1 to 21.
fn contrast(a: Hsla, b: Hsla) -> f32 {
    let light = |c: Hsla| {
        let c = c.to_rgb();
        let part = |v: f32| {
            if v <= 0.04045 {
                v / 12.92
            } else {
                ((v + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * part(c.r) + 0.7152 * part(c.g) + 0.0722 * part(c.b) + 0.05
    };
    let (a, b) = (light(a), light(b));
    a.max(b) / a.min(b)
}

#[cfg(test)]
mod tests {
    use super::{Grid, Palette, contrast};
    use gpui_kit::{Hsla, rgb};

    fn pal() -> Palette {
        let c = |n: u32| -> Hsla { rgb(n).into() };
        Palette {
            ansi: std::array::from_fn(|i| c(i as u32)),
            fg: c(0xffffff),
            bg: c(0x000000),
        }
    }

    fn text(g: &Grid, row: usize) -> String {
        g.rows(&pal()).0[row]
            .iter()
            .map(|c| c.ch)
            .collect::<String>()
            .trim_end()
            .to_owned()
    }

    #[test]
    fn parses_colours_and_cursor() {
        let mut g = Grid::new(20, 4);
        g.feed("hi \x1b[31mred\x1b[0m\r\nnext");
        assert_eq!(text(&g, 0), "hi red");
        assert_eq!(text(&g, 1), "next");
        let (rows, cursor) = g.rows(&pal());
        assert_eq!(rows[0][3].fg, pal().ansi[1]);
        assert_eq!(rows[0][0].fg, pal().fg);
        assert_eq!(cursor, Some((1, 4)));
    }

    #[test]
    fn text_on_a_coloured_background_can_be_read() {
        let mut p = pal();
        p.ansi[1] = rgb(0xffa19d).into();
        let mut g = Grid::new(20, 2);
        g.feed("\x1b[41mFAIL\x1b[0m \x1b[41;30mx");
        let row = &g.rows(&p).0[0];
        assert_eq!(row[0].fg, p.bg);
        assert!(contrast(row[0].fg, p.ansi[1]) >= 4.5);
        // A pair that can be read stays as the program chose it.
        assert_eq!(row[5].fg, p.ansi[0]);
    }

    #[test]
    fn white_and_light_grey_text_can_be_read_in_light() {
        let mut p = pal();
        (p.fg, p.bg) = (rgb(0x1f1f1f).into(), rgb(0xf2f2f0).into());
        (p.ansi[7], p.ansi[3]) = (rgb(0x8a8a85).into(), rgb(0xa36b00).into());
        let mut g = Grid::new(20, 2);
        g.feed("\x1b[37ma\x1b[38;2;255;255;255mb\x1b[33mc");
        let row = &g.rows(&p).0[0];
        assert_eq!((row[0].fg, row[1].fg), (p.fg, p.fg));
        assert_eq!(row[2].fg, p.ansi[3]);
        // In dark the same grey stays.
        (p.fg, p.bg) = (p.bg, p.fg);
        assert_eq!(g.rows(&p).0[0][0].fg, p.ansi[7]);
    }

    #[test]
    fn scrollback_resize_and_selection() {
        let mut g = Grid::new(10, 3);
        g.feed("one\r\ntwo\r\nthree\r\nfour");
        assert_eq!(text(&g, 0), "two");
        g.scroll(1);
        assert_eq!(text(&g, 0), "one");
        g.scroll_to_bottom();
        let (a, b) = (g.point(1, 0), g.point(1, 4));
        g.select_start(a, alacritty_terminal::index::Side::Left, 1);
        g.select_to(b, alacritty_terminal::index::Side::Right);
        assert_eq!(g.selection_text().as_deref(), Some("three"));
        g.resize(20, 5);
        assert_eq!(g.size(), (20, 5));
    }

    #[test]
    fn answers_cursor_position_requests() {
        let mut g = Grid::new(10, 3);
        assert_eq!(g.feed("ab\x1b[6n"), vec!["\x1b[1;3R".to_owned()]);
    }
}
