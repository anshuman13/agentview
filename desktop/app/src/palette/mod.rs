// ⌘K, ⇧⌘P or F1: the one search, over every page. It finds the pages, the workbench actions with their keys, open and
// saved chats, open tasks, meetings, Library pages and routines, recent ones first (kept in `gpui-palette.json`). Its last
// row takes the text to the hub Search page, the only place that asks the hub for transcripts.
// Up/Down pick, Enter runs, Escape closes and gives the keys back.
pub mod rules;

use std::path::{Path, PathBuf};

use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row as HubRow, text};
use serde_json::{Value, json};

use crate::hub::Hub;
use crate::hub::jobs::rules::job_name;
use crate::hub::meetings::rules::starts;
use crate::hub::rows::{live, meeting_title, shown_title};
use crate::hub::search::rules::{Kind, is_task};
use crate::hub::wiki::rules::page_title;
use crate::sidebar::{ChatName, PAGES};
use crate::theme::{Theme, kit, tokens};
use crate::workspace::files::char_ranges;
use rules::{Command, From, MAX_ROWS, Row, rank_commands, remember};

const FILE: &str = "gpui-palette.json";

// The id of the last row, before the text to search for.
pub const EVERYTHING: &str = "everything:";

// A picked command's id for the shell to run: `page:<name>`, `chat:<id>` of an open chat, `saved:<session>`,
// `hit:<kind>:<profile>:<id>` of a hub row, `everything:<text>` or a workbench action.
pub struct Run(pub String);

// The palette closed, picked or not.
pub struct Closed;

pub struct Palette {
    pub open: bool,
    pub picked: usize,
    commands: Vec<Command>,
    recent: Vec<String>,
    // The rows for the text in the field.
    shown: Vec<Row>,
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
        from: None,
    }
}

fn found(id: String, label: String, kind: &'static str, more: &str) -> Command {
    let note = match more {
        "" => kind.to_owned(),
        more => format!("{kind} · {more}"),
    };
    Command {
        from: Some(From { kind, note }),
        ..cmd(id, label, None)
    }
}

// Every page, the workbench actions, then the chats.
pub fn commands(chats: Vec<ChatName>) -> Vec<Command> {
    let page_key = |name: &str| match name {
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
        cmd("back", "Back", Some("⌘[")),
        cmd("forward", "Forward", Some("⌘]")),
        cmd("findInFiles", "Search: Find in Files", Some("⇧⌘F")),
        cmd("terminal", "View: Toggle Terminal", Some("⌘J")),
        cmd("newChat", "Chat: New Chat", Some("⌘N")),
        cmd("nextChat", "Chat: Next Chat That Needs You", Some("⇧⌘N")),
        cmd("composer", "Chat: Focus Composer", Some("⇧⌘Space")),
        cmd("settings", "Preferences: Open Settings", Some("⌘,")),
    ]);
    out.extend(chats.into_iter().map(|c| {
        let (id, kind) = if c.open {
            (format!("chat:{}", c.id), "Open chat")
        } else {
            (format!("saved:{}", c.id), "Chat")
        };
        found(id, c.title, kind, &c.project)
    }));
    out
}

// The hub's open tasks, meetings with the latest first, Library pages and routines.
pub fn hub_commands(hub: &Hub) -> Vec<Command> {
    let hit = |kind: Kind, r: &HubRow, label: String, name: &'static str, more: &str| {
        let id = format!("hit:{}:{}:{}", kind.name(), text(r, "profile"), text(r, "id"));
        found(id, label, name, more)
    };
    let tasks = hub.rows("items").iter();
    let tasks = tasks.filter(|r| is_task(r) && text(r, "status") != "done");
    let mut out: Vec<Command> = tasks.map(|r| hit(Kind::Task, r, shown_title(r), "Task", "")).collect();
    let mut meetings: Vec<&HubRow> = live(hub.rows("meetings")).collect();
    meetings.sort_by_key(|m| std::cmp::Reverse(starts(m)));
    out.extend(meetings.into_iter().map(|m| {
        let day = starts(m)
            .map(|s| crate::hub::time::day(s, crate::hub::now_ms()))
            .unwrap_or_default();
        hit(Kind::Meeting, m, meeting_title(m), "Meeting", &day)
    }));
    out.extend(live(hub.rows("pages")).map(|p| hit(Kind::Wiki, p, page_title(p), "Library", "")));
    out.extend(live(hub.rows("jobs")).map(|j| hit(Kind::Job, j, job_name(j), "Routine", "")));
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
        let input = cx.new(|cx| {
            InputState::new(window, cx).placeholder("Search pages, actions, chats, tasks, meetings and more")
        });
        let sub = cx.subscribe_in(&input, window, |p, _, ev: &InputEvent, window, cx| match ev {
            InputEvent::PressEnter { .. } => p.choose(p.picked, window, cx),
            InputEvent::Change => {
                p.picked = 0;
                p.rank(cx);
                cx.notify();
            }
            _ => {}
        });
        let path = dir.join(FILE);
        Self {
            open: false,
            picked: 0,
            commands: vec![],
            shown: vec![],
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
        self.rank(cx);
        cx.notify();
    }

    fn rank(&mut self, cx: &App) {
        let query = self.input.read(cx).value();
        let query = query.trim();
        self.shown = rank_commands(&self.commands, query, &self.recent, MAX_ROWS);
        if !query.is_empty() {
            self.shown.push(Row {
                cmd: cmd(
                    format!("{EVERYTHING}{query}"),
                    format!("Search everything for “{query}”"),
                    None,
                ),
                hits: vec![],
                recent: false,
            });
        }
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
        let Some(row) = self.shown.get(i).cloned() else {
            return;
        };
        if !row.cmd.id.starts_with(EVERYTHING) {
            self.recent = remember(&self.recent, &row.cmd.id, MAX_ROWS);
            let _ = std::fs::write(&self.path, json!({ "recent": self.recent }).to_string());
        }
        self.close(window, cx);
        cx.emit(Run(row.cmd.id));
    }

    fn key(&mut self, ev: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let n = self.shown.len();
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
            "rows": self.open.then(|| self.shown.iter().map(|r| &r.cmd.label).collect::<Vec<_>>()),
            "recent": self.recent,
        })
    }
}

impl Render for Palette {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows: Vec<_> = self
            .shown
            .iter()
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
                    .child(div().flex_1().min_w_0().truncate().child(
                        StyledText::new(r.cmd.label.clone()).with_highlights(char_ranges(
                            &r.cmd.label,
                            &r.hits,
                            c.accent,
                        )),
                    ))
                    .when(r.recent, |d| d.child(kit::meta("recently used", c.fg_muted)))
                    .children(r.cmd.from.as_ref().map(|f| kit::meta(f.note.clone(), c.fg_muted)))
                    .children(r.cmd.key.map(|k| kit::meta(k, c.fg_muted)))
                    .on_click(cx.listener(move |p, _, window, cx| p.choose(i, window, cx)))
            })
            .collect();
        div()
            .w(px(560.))
            .max_h(px(460.))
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
            .child(
                div()
                    .id("palette-rows")
                    .flex()
                    .flex_col()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .children(rows),
            )
    }
}
