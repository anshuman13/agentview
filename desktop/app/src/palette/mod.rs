// ⌘K, ⇧⌘P or F1: the one search, over every page. It opens on the last used rows (kept in `gpui-palette.json`) and the
// pages. A typed text finds pages, workbench actions with their keys, open and saved chats, open tasks, meetings, Library
// pages and routines. Under them one row takes the text to the hub Search page, the only place that asks the hub for
// transcripts, and the last one adds it as a task.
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
use crate::hub::plan::split_estimate;
use crate::hub::rows::{finished, live, meeting_title, shown_title};
use crate::hub::search::rules::{Kind as Hit, is_task};
use crate::hub::tasks::capture::parse_capture;
use crate::hub::wiki::rules::page_title;
use crate::shell::over_h;
use crate::sidebar::{ChatName, PAGES};
use crate::theme::{Theme, kit, tokens};
use crate::time::local;
use crate::workspace::files::char_ranges;
use rules::{Command, Kind, MAX_ROWS, Row, rank_commands, remember};

const FILE: &str = "gpui-palette.json";

// The ids of the last two rows, before the text to search for or to add.
pub const EVERYTHING: &str = "everything:";
pub const ADD: &str = "add:";
pub const NEW_IN: &str = "newIn:";

// A picked command's id for the shell to run: `page:<name>`, `chat:<id>` of an open chat, `saved:<session>`,
// `hit:<kind>:<profile>:<id>` of a hub row, `everything:<text>`, `add:<text>` or a
// workbench action.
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
    scroll: ScrollHandle,
    back: Option<FocusHandle>,
    _sub: Subscription,
}

impl EventEmitter<Run> for Palette {}
impl EventEmitter<Closed> for Palette {}

fn cmd(kind: Kind, id: impl Into<String>, label: impl Into<String>, key: Option<&'static str>) -> Command {
    Command {
        id: id.into(),
        label: label.into(),
        key,
        kind,
        more: String::new(),
    }
}

fn found(kind: Kind, id: String, label: String, more: String) -> Command {
    Command {
        more,
        ..cmd(kind, id, label, None)
    }
}

// Every page, the workbench actions, a new chat in each of the other `projects` (name and folder), then the chats.
pub fn commands(projects: Vec<(String, String)>, chats: Vec<ChatName>) -> Vec<Command> {
    // The chat with the keys in the message box.
    let mut out = vec![cmd(Kind::Page, "composer", "Chat", Some("⇧⌘Space"))];
    out.extend(PAGES.iter().map(|(page, title)| {
        let key = (page.name() == "settings").then_some("⌘,");
        cmd(Kind::Page, format!("page:{}", page.name()), *title, key)
    }));
    let act = |id: &str, label: &str, key: &'static str| cmd(Kind::Action, id, label, Some(key));
    out.extend([
        act("newChat", "New chat", "⌘N"),
        act("nextChat", "Next chat that needs you", "⇧⌘N"),
        act("file", "Go to file", "⌘P"),
        act("findInFiles", "Find in files", "⇧⌘F"),
        act("terminal", "Toggle terminal", "⌘J"),
        act("sidebar", "Toggle sidebar", "⌘B"),
        cmd(Kind::Action, "addTask", "Add task", None),
        cmd(Kind::Action, "told", "What to tell you about", None),
        act("back", "Back", "⌘["),
        act("forward", "Forward", "⌘]"),
    ]);
    out.extend(projects.into_iter().map(|(name, cwd)| {
        cmd(
            Kind::Action,
            format!("{NEW_IN}{cwd}"),
            format!("New chat in {name}"),
            None,
        )
    }));
    out.extend(chats.into_iter().map(|c| {
        let id = if c.open { "chat" } else { "saved" };
        found(Kind::Chat, format!("{id}:{}", c.id), c.title, c.project)
    }));
    out
}

// A task's title without its estimate, as the Tasks page shows it.
fn task_label(r: &HubRow) -> String {
    let title = shown_title(r);
    let (plain, _) = split_estimate(&title);
    if plain.is_empty() { title } else { plain }
}

// The hub's open tasks, meetings with the latest first, Library pages and routines.
pub fn hub_commands(hub: &Hub) -> Vec<Command> {
    let hit = |kind: Kind, of: Hit, r: &HubRow, label: String, more: String| {
        let id = format!("hit:{}:{}:{}", of.name(), text(r, "profile"), text(r, "id"));
        found(kind, id, label, more)
    };
    let tasks = hub.rows("items").iter();
    let tasks = tasks.filter(|r| is_task(r) && !finished(r));
    let mut out: Vec<Command> = tasks
        .map(|r| hit(Kind::Task, Hit::Task, r, task_label(r), String::new()))
        .collect();
    let mut meetings: Vec<&HubRow> = live(hub.rows("meetings")).collect();
    meetings.sort_by_key(|m| std::cmp::Reverse(starts(m)));
    out.extend(meetings.into_iter().map(|m| {
        let day = starts(m)
            .map(|s| crate::time::day(s, crate::time::now_ms()))
            .unwrap_or_default();
        hit(Kind::Meeting, Hit::Meeting, m, meeting_title(m), day)
    }));
    out.extend(live(hub.rows("pages")).map(|p| hit(Kind::Library, Hit::Wiki, p, page_title(p), String::new())));
    out.extend(live(hub.rows("jobs")).map(|j| hit(Kind::Routine, Hit::Job, j, job_name(j), String::new())));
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
            scroll: ScrollHandle::new(),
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
                    Kind::Everything,
                    format!("{EVERYTHING}{query}"),
                    format!("Search everything for “{query}”"),
                    None,
                ),
                hits: vec![],
            });
            let now = crate::time::now_ms();
            let reads = parse_capture(query, None, &local(now)).reads(now).join(" · ");
            self.shown.push(Row {
                cmd: found(Kind::Add, format!("{ADD}{query}"), format!("Add task: {query}"), reads),
                hits: vec![],
            });
        }
        self.scroll.scroll_to_item(0);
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
        if !matches!(row.cmd.kind, Kind::Everything | Kind::Add) {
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
        self.scroll.scroll_to_item(self.picked);
        cx.stop_propagation();
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "open": self.open,
            "query": self.input.read(cx).value().to_string(),
            "picked": self.picked,
            "rows": self.open.then(|| self.shown.iter().map(|r| &r.cmd.label).collect::<Vec<_>>()),
            "notes": self.open.then(|| self.shown.iter().map(|r| r.cmd.note()).collect::<Vec<_>>()),
            "recent": self.recent,
        })
    }
}

impl Render for Palette {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows: Vec<_> = self
            .shown
            .iter()
            .enumerate()
            .map(|(i, r)| {
                div()
                    .id(("palette-row", i))
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .h(tokens::H_NAV)
                    .px(tokens::SPACE_8)
                    .rounded(tokens::R_CONTROL)
                    .when(i == self.picked, |d| kit::at(d, None, &c))
                    .when(i != self.picked, |d| d.hover(|d| d.bg(c.list_hover)))
                    .child(div().flex_1().min_w_0().truncate().child(
                        StyledText::new(r.cmd.label.clone()).with_highlights(char_ranges(
                            &r.cmd.label,
                            &r.hits,
                            c.accent,
                        )),
                    ))
                    .child(kit::meta(r.cmd.note(), c.fg_muted))
                    .children(r.cmd.key.map(|k| kit::meta(k, c.fg_muted)))
                    .on_click(cx.listener(move |p, _, window, cx| p.choose(i, window, cx)))
            })
            .collect();
        div()
            .w(px(560.))
            .max_h(over_h(px(460.), window))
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
                    .min_h_0()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(&self.scroll)
                    .children(rows),
            )
    }
}
