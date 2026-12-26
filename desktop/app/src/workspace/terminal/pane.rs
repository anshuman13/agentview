// One terminal: its socket, its grid, and the element that paints the grid in the code font and takes keys, mouse
// selection, the wheel, copy and paste.
use std::cell::Cell;
use std::rc::Rc;

use alacritty_terminal::index::Side;
use alacritty_terminal::term::TermMode;
use gpui_kit::*;

use super::grid::{Grid, Painted, Palette};
use super::rules::{Mods, key_bytes, paste_bytes};
use crate::net::{Api, TermEvent, TermInfo, TermSocket, clear_frame, input_frame, resize_frame};
use crate::theme::{Colors, Theme, tokens};

const LINE_H: Pixels = px(17.);
const PAD: Pixels = tokens::SPACE_6;

// The pane's cell size and where its grid starts, measured while painting.
#[derive(Clone, Copy, Default)]
struct Layout {
    origin: Point<Pixels>,
    cell_w: Pixels,
}

pub struct TermPane {
    pub info: TermInfo,
    grid: Grid,
    socket: TermSocket,
    pub focus: FocusHandle,
    layout: Rc<Cell<Layout>>,
    dragging: bool,
    wheel: f32,
    // Its session is over; what it wrote stays until the tab is closed.
    pub ended: bool,
    _pump: Task<()>,
}

// What a terminal asks of the panel.
pub enum Ask {
    // The server no longer has this terminal.
    Gone,
    New,
    Close,
    // The tab this many places on, or back when below zero.
    Step(isize),
}

impl EventEmitter<Ask> for TermPane {}

impl TermPane {
    pub fn new(api: &Api, info: TermInfo, cx: &mut Context<Self>) -> Self {
        let (socket, events) = TermSocket::start(api.term_socket_url(&info.id));
        let pump = cx.spawn(async move |this, cx| {
            while let Ok(ev) = events.recv().await {
                if this.update(cx, |p, cx| p.on_event(ev, cx)).is_err() {
                    break;
                }
            }
        });
        Self {
            info,
            grid: Grid::new(80, 24),
            socket,
            focus: cx.focus_handle(),
            layout: Rc::default(),
            dragging: false,
            wheel: 0.,
            ended: false,
            _pump: pump,
        }
    }

    fn on_event(&mut self, ev: TermEvent, cx: &mut Context<Self>) {
        match ev {
            TermEvent::Open { retry } => {
                if retry {
                    self.grid.reset();
                }
                let (c, r) = self.grid.size();
                self.socket.send(resize_frame(c, r));
            }
            TermEvent::Output(text) => {
                for reply in self.grid.feed(&text) {
                    self.socket.send(input_frame(&reply));
                }
            }
            TermEvent::Gone => {
                self.ended = true;
                self.grid
                    .feed("\x1b[0m\r\nThe session has ended. Press Enter to close this tab.\x1b[?25l");
                cx.emit(Ask::Gone);
            }
        }
        cx.notify();
    }

    // Types into the shell, as keys and run-in-terminal do.
    pub fn input(&mut self, text: &str, cx: &mut Context<Self>) {
        if self.ended {
            return;
        }
        self.grid.scroll_to_bottom();
        self.grid.clear_selection();
        self.socket.send(input_frame(text));
        cx.notify();
    }

    // ⌘K: drops the scrollback and the server's replay buffer; Ctrl+L redraws the prompt at the top.
    pub fn clear(&mut self, cx: &mut Context<Self>) {
        self.grid.clear_history();
        self.socket.send(clear_frame());
        self.input("\x0c", cx);
    }

    pub fn size(&self) -> (usize, usize) {
        self.grid.size()
    }

    // The screen as text, for the test bridge.
    pub fn screen(&self, cx: &App) -> Vec<String> {
        let t = Theme::of(cx);
        let (rows, _) = self.grid.rows(&palette(&t.c));
        let mut lines: Vec<String> = rows
            .iter()
            .map(|r| r.iter().map(|c| c.ch).collect::<String>().trim_end().to_owned())
            .collect();
        while lines.last().is_some_and(String::is_empty) {
            lines.pop();
        }
        lines
    }

    fn resize(&mut self, cols: usize, rows: usize, cx: &mut Context<Self>) {
        if self.grid.size() == (cols, rows) {
            return;
        }
        self.grid.resize(cols, rows);
        self.socket.send(resize_frame(cols, rows));
        cx.notify();
    }

    fn key(&mut self, ev: &KeyDownEvent, _: &mut Window, cx: &mut Context<Self>) {
        let k = &ev.keystroke;
        let m = &k.modifiers;
        if m.platform {
            match k.key.as_str() {
                "c" => {
                    if let Some(t) = self.grid.selection_text() {
                        cx.write_to_clipboard(ClipboardItem::new_string(t));
                    }
                }
                "v" => {
                    if let Some(t) = cx.read_from_clipboard().and_then(|i| i.text()) {
                        let bracketed = self.grid.mode().contains(TermMode::BRACKETED_PASTE);
                        self.input(&paste_bytes(&t, bracketed), cx);
                    }
                }
                "k" if !self.ended => self.clear(cx),
                "t" => cx.emit(Ask::New),
                "w" => cx.emit(Ask::Close),
                "[" | "{" if m.shift => cx.emit(Ask::Step(-1)),
                "]" | "}" if m.shift => cx.emit(Ask::Step(1)),
                _ => return,
            }
            cx.stop_propagation();
            return;
        }
        if m.shift && matches!(k.key.as_str(), "pageup" | "pagedown") {
            let (_, rows) = self.grid.size();
            let n = rows as i32 - 1;
            self.grid.scroll(if k.key == "pageup" { n } else { -n });
            cx.stop_propagation();
            cx.notify();
            return;
        }
        if self.ended {
            if k.key == "enter" {
                cx.emit(Ask::Close);
                cx.stop_propagation();
            }
            return;
        }
        let mods = Mods {
            ctrl: m.control,
            alt: m.alt,
            shift: m.shift,
        };
        let app_cursor = self.grid.mode().contains(TermMode::APP_CURSOR);
        if let Some(bytes) = key_bytes(&k.key, k.key_char.as_deref(), mods, app_cursor) {
            self.input(&bytes, cx);
            cx.stop_propagation();
        }
    }

    // The grid cell under a window position, and which half of it.
    fn cell_at(&self, pos: Point<Pixels>) -> (usize, usize, Side) {
        let l = self.layout.get();
        let x = f32::from(pos.x - l.origin.x).max(0.) / f32::from(l.cell_w).max(1.);
        let y = f32::from(pos.y - l.origin.y).max(0.) / f32::from(LINE_H);
        let side = if x.fract() > 0.5 { Side::Right } else { Side::Left };
        (y as usize, x as usize, side)
    }

    fn mouse_down(&mut self, ev: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        self.focus.focus(window, cx);
        let (row, col, side) = self.cell_at(ev.position);
        let p = self.grid.point(row, col);
        self.grid.select_start(p, side, ev.click_count);
        self.dragging = true;
        cx.notify();
    }

    fn mouse_move(&mut self, ev: &MouseMoveEvent, _: &mut Window, cx: &mut Context<Self>) {
        if !self.dragging || ev.pressed_button != Some(MouseButton::Left) {
            return;
        }
        let (row, col, side) = self.cell_at(ev.position);
        let p = self.grid.point(row, col);
        self.grid.select_to(p, side);
        cx.notify();
    }

    fn mouse_up(&mut self, _: &MouseUpEvent, _: &mut Window, cx: &mut Context<Self>) {
        self.dragging = false;
        if self.grid.selection_text().is_none() {
            self.grid.clear_selection();
        }
        cx.notify();
    }

    // The wheel scrolls the scrollback; on the alternate screen (vim, less, htop) it sends arrow keys instead.
    fn wheel(&mut self, ev: &ScrollEvent, _: &mut Window, cx: &mut Context<Self>) {
        self.wheel += f32::from(ev.delta.pixel_delta(LINE_H).y) / f32::from(LINE_H);
        let lines = self.wheel.trunc() as i32;
        if lines == 0 {
            return;
        }
        self.wheel -= lines as f32;
        let mode = self.grid.mode();
        if mode.contains(TermMode::ALT_SCREEN) {
            let app = mode.contains(TermMode::APP_CURSOR);
            let key = if lines > 0 { "up" } else { "down" };
            let bytes = key_bytes(key, None, Mods::default(), app).unwrap_or_default();
            self.socket
                .send(input_frame(&bytes.repeat(lines.unsigned_abs() as usize)));
        } else {
            self.grid.scroll(lines);
        }
        cx.notify();
    }
}

pub fn palette(c: &Colors) -> Palette {
    Palette {
        ansi: [
            c.ansi0, c.ansi1, c.ansi2, c.ansi3, c.ansi4, c.ansi5, c.ansi6, c.ansi7, c.ansi8, c.ansi9, c.ansi10,
            c.ansi11, c.ansi12, c.ansi13, c.ansi14, c.ansi15,
        ],
        fg: c.fg,
        bg: c.surf_panel,
    }
}

// Paints one row: background runs, the selection, then the text shaped to the cell width.
fn paint_row(
    row: &[Painted],
    origin: Point<Pixels>,
    cell_w: Pixels,
    selection: Hsla,
    window: &mut Window,
    cx: &mut App,
) {
    let mut col = 0usize;
    for cell in row {
        let w = if cell.wide { 2 } else { 1 };
        let bg = if cell.selected { Some(selection) } else { cell.bg };
        if let Some(bg) = bg {
            let at = point(origin.x + cell_w * col as f32, origin.y);
            window.paint_quad(fill(Bounds::new(at, size(cell_w * w as f32, LINE_H)), bg));
        }
        col += w;
    }
    let text: String = row.iter().map(|c| c.ch).collect();
    if text.trim().is_empty() {
        return;
    }
    let mut runs: Vec<TextRun> = Vec::new();
    for cell in row {
        let mut f = font(tokens::FONT_CODE);
        if cell.bold {
            f.weight = FontWeight::BOLD;
        }
        if cell.italic {
            f.style = FontStyle::Italic;
        }
        let underline = cell.underline.then(|| UnderlineStyle {
            thickness: px(1.),
            color: Some(cell.fg),
            wavy: false,
        });
        let len = cell.ch.len_utf8();
        match runs.last_mut() {
            Some(r) if r.color == cell.fg && r.font == f && r.underline == underline => r.len += len,
            _ => runs.push(TextRun {
                len,
                font: f,
                color: cell.fg,
                background_color: None,
                underline,
                strikethrough: None,
            }),
        }
    }
    // Forcing each glyph to the cell width keeps columns aligned; a row with wide characters keeps its own widths.
    let force = (!row.iter().any(|c| c.wide)).then_some(cell_w);
    let line = window.text_system().shape_line(text.into(), tokens::CODE, &runs, force);
    let _ = line.paint(origin, LINE_H, TextAlign::Left, None, window, cx);
}

impl Render for TermPane {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = Theme::of(cx);
        let (c, pal) = (t.c, palette(&t.c));
        let (rows, cursor) = self.grid.rows(&pal);
        let focused = self.focus.is_focused(window);
        let layout = self.layout.clone();
        let this = cx.entity().downgrade();
        let (cols_now, rows_now) = self.grid.size();
        let selection = c.selection;
        let cursor_color = c.fg;
        div()
            .id(SharedString::from(format!("term-{}", self.info.id)))
            .key_context("Terminal")
            .track_focus(&self.focus)
            .size_full()
            .bg(c.surf_panel)
            .p(PAD)
            .cursor(CursorStyle::IBeam)
            .on_key_down(cx.listener(Self::key))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::mouse_down))
            .on_mouse_move(cx.listener(Self::mouse_move))
            .on_mouse_up(MouseButton::Left, cx.listener(Self::mouse_up))
            .on_scroll(cx.listener(Self::wheel))
            .child(
                canvas(
                    move |b, window, cx| {
                        let font_id = window.text_system().resolve_font(&font(tokens::FONT_CODE));
                        let cell_w = window
                            .text_system()
                            .advance(font_id, tokens::CODE, 'm')
                            .map_or(px(8.), |s| s.width);
                        layout.set(Layout {
                            origin: b.origin,
                            cell_w,
                        });
                        let cols = (f32::from(b.size.width) / f32::from(cell_w)).floor().max(2.) as usize;
                        let lines = (f32::from(b.size.height) / f32::from(LINE_H)).floor().max(2.) as usize;
                        if (cols, lines) != (cols_now, rows_now) {
                            cx.defer(move |cx| {
                                let _ = this.update(cx, |p, cx| p.resize(cols, lines, cx));
                            });
                        }
                        cell_w
                    },
                    move |b, cell_w, window, cx| {
                        for (i, row) in rows.iter().enumerate() {
                            let origin = point(b.origin.x, b.origin.y + LINE_H * i as f32);
                            paint_row(row, origin, cell_w, selection, window, cx);
                        }
                        if let Some((r, col)) = cursor {
                            let at = point(b.origin.x + cell_w * col as f32, b.origin.y + LINE_H * r as f32);
                            let cell = Bounds::new(at, size(cell_w, LINE_H));
                            if focused {
                                window.paint_quad(fill(cell, cursor_color.opacity(0.6)));
                            } else {
                                window.paint_quad(outline(cell, cursor_color, BorderStyle::Solid));
                            }
                        }
                    },
                )
                .size_full(),
            )
    }
}
