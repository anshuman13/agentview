// ⇧⌘P or F1: the command palette over every page. Commands go to each sidebar page, the workbench actions with
// their keys, and each chat; typing ranks them as web's palette does, recent ones first (kept in `gpui-palette.json`).
// Up/Down pick, Enter runs, Escape closes and gives the keys back.
pub mod rules;

use std::path::{Path, PathBuf};

use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use crate::sidebar::PAGES;
use crate::theme::{Theme, tokens};
use crate::workspace::files::char_ranges;
use rules::{Command, MAX_ROWS, Row, rank_commands, remember};

const FILE: &str = "gpui-palette.json";

// A picked command's id for the shell to run: `page:<name>`, `chat:<id>` or a workbench action.
pub struct Run(pub String);

// The palette closed, picked or not.
pub struct Closed;

pub struct Palette {
    pub open: bool,
    pub picked: usize,
    commands: Vec<Command>,
    recent: Vec<String>,
    path: PathBuf,
    input: Entity<InputState>,
    back: Option<FocusHandle>,
    _sub: Subscription,
}

impl EventEmitter<Run> for Palette {}
impl EventEmitter<Closed> for Palette {}

fn cmd(id: impl Into<String>, label: impl Into<String>, key: Option<&'static str>) -> Command {
    Command {
        id: id.into(),
        label: label.into(),
        key,
    }
}

// Every page, the workbench actions, then the chats by title.
pub fn commands(chats: &[(String, String)]) -> Vec<Command> {
    let page_key = |name: &str| match name {
        "files" => Some("⌘P"),
        "search" => Some("⇧⌘F"),
        "settings" => Some("⌘,"),
        _ => None,
    };
    let mut out = vec![cmd("page:chat", "View: Chat", Some("⇧⌘Space"))];
    out.extend(PAGES.iter().map(|(page, title)| {
        let prefix = if page.is_hub() { "Codex" } else { "View" };
        cmd(
            format!("page:{}", page.name()),
            format!("{prefix}: {title}"),
            page_key(page.name()),
        )
    }));
    out.extend([
        cmd("file", "Go to File", Some("⌘P")),
        cmd("findInFiles", "Search: Find in Files", Some("⇧⌘F")),
        cmd("terminal", "View: Toggle Terminal", Some("⌘J")),
        cmd("composer", "Chat: Focus Composer", Some("⇧⌘Space")),
        cmd("settings", "Preferences: Open Settings", Some("⌘,")),
    ]);
    out.extend(
        chats
            .iter()
            .map(|(id, title)| cmd(format!("chat:{id}"), format!("Chat: {title}"), None)),
    );
    out
}

fn load(path: &Path) -> Vec<String> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| serde_json::from_value(v["recent"].clone()).ok())
        .unwrap_or_default()
}

impl Palette {
    pub fn new(dir: &Path, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Type a command or a page"));
        let sub = cx.subscribe_in(&input, window, |p, _, ev: &InputEvent, window, cx| match ev {
            InputEvent::PressEnter { .. } => p.choose(p.picked, window, cx),
            InputEvent::Change => {
                p.picked = 0;
                cx.notify();
            }
            _ => {}
        });
        let path = dir.join(FILE);
        Self {
            open: false,
            picked: 0,
            commands: vec![],
            recent: load(&path),
            path,
            input,
            back: None,
            _sub: sub,
        }
    }

    pub fn show(&mut self, commands: Vec<Command>, window: &mut Window, cx: &mut Context<Self>) {
        self.commands = commands;
        self.open = true;
        self.picked = 0;
        self.back = window.focused(cx);
        self.input.update(cx, |i, cx| {
            i.set_value("", window, cx);
            i.focus(window, cx);
        });
        cx.notify();
    }

    pub fn rows(&self, cx: &App) -> Vec<Row> {
        rank_commands(&self.commands, &self.input.read(cx).value(), &self.recent, MAX_ROWS)
    }

    pub fn close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !std::mem::take(&mut self.open) {
            return;
        }
        if let Some(back) = self.back.take() {
            back.focus(window, cx);
        }
        cx.emit(Closed);
        cx.notify();
    }

    fn choose(&mut self, i: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Some(row) = self.rows(cx).into_iter().nth(i) else {
            return;
        };
        self.recent = remember(&self.recent, &row.cmd.id, MAX_ROWS);
        let _ = std::fs::write(&self.path, json!({ "recent": self.recent }).to_string());
        self.close(window, cx);
        cx.emit(Run(row.cmd.id));
    }

    fn key(&mut self, ev: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let n = self.rows(cx).len();
        match ev.keystroke.key.as_str() {
            "up" => self.picked = self.picked.saturating_sub(1),
            "down" => self.picked = (self.picked + 1).min(n.saturating_sub(1)),
            "escape" => self.close(window, cx),
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "open": self.open,
            "query": self.input.read(cx).value().to_string(),
            "picked": self.picked,
            "rows": self.open.then(|| self.rows(cx).into_iter().map(|r| r.cmd.label).collect::<Vec<_>>()),
            "recent": self.recent,
        })
    }
}

impl Render for Palette {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows: Vec<_> = self
            .rows(cx)
            .into_iter()
            .enumerate()
            .map(|(i, r)| {
                div()
                    .id(("palette-row", i))
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .h(tokens::H_NAV)
                    .px(tokens::SPACE_8)
                    .rounded(tokens::R_CONTROL)
                    .when(i == self.picked, |d| d.bg(c.list_focus_selected))
                    .when(i != self.picked, |d| d.hover(|d| d.bg(c.list_hover)))
                    .child(div().flex_1().min_w_0().overflow_hidden().whitespace_nowrap().child(
                        StyledText::new(r.cmd.label.clone()).with_highlights(char_ranges(
                            &r.cmd.label,
                            &r.hits,
                            c.accent,
                        )),
                    ))
                    .when(r.recent, |d| {
                        d.child(
                            div()
                                .text_size(tokens::TEXT_SMALL)
                                .text_color(c.fg_muted)
                                .child("recently used"),
                        )
                    })
                    .children(
                        r.cmd
                            .key
                            .map(|k| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(k)),
                    )
                    .on_click(cx.listener(move |p, _, window, cx| p.choose(i, window, cx)))
            })
            .collect();
        let empty = rows.is_empty();
        div()
            .w(px(560.))
            .max_h(px(420.))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .p(tokens::SPACE_8)
            .bg(c.surf_overlay)
            .border_1()
            .border_color(c.border_strong)
            .rounded(tokens::R_DIALOG)
            .shadow_lg()
            .on_mouse_down_out(cx.listener(|p, _, window, cx| p.close(window, cx)))
            .capture_key_down(cx.listener(|p, ev, window, cx| p.key(ev, window, cx)))
            .child(Input::new(&self.input))
            .when(empty, |d| {
                d.child(
                    div()
                        .px(tokens::SPACE_8)
                        .text_color(c.fg_muted)
                        .child("No matching commands"),
                )
            })
            .child(
                div()
                    .id("palette-rows")
                    .flex()
                    .flex_col()
                    .overflow_y_scroll()
                    .children(rows),
            )
    }
}
