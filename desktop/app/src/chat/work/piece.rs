// The page of one row: what a command printed, what an agent was asked, said and did, or an earlier part of the chat.
use std::collections::HashSet;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::AllWork;
use super::rules;
use crate::chat::composer::pending::{Change, changes};
use crate::chat::transcript::log::{Log, small, step_words};
use crate::chat::transcript::output::{Whole, rest_line, whole_lines};
use crate::chat::transcript::timeline::{self, code_box};
use crate::diff::Snippet;
use crate::net::NetResult;
use crate::protocol::{ChatEvent, WorkKind, WorkPage, WorkRow, WorkState};
use crate::shell::wake::{self, Scope};
use crate::sidebar::Page;
use crate::theme::{Colors, kit, tokens};
use crate::workspace::editor::{code_lang, grammar};

const AGAIN: Duration = Duration::from_secs(2);
// The most a long command takes over its output.
const COMMAND_MAX: Pixels = px(160.);

pub struct Piece {
    row: WorkRow,
    // The agent it is a step of, whose page has what it did.
    agent: Option<String>,
    // None until it is read.
    page: Option<WorkPage>,
    // The lines a step changed, one part per edit. They show in place of what it was given and answered.
    changed: Vec<Snippet>,
    failed: bool,
    // The older steps are on their way.
    older: Option<Task<()>>,
    whole: Whole,
    // All it printed, once that is here, for Copy.
    all: Option<String>,
    // The keys of the open folds and long messages.
    open: HashSet<String>,
    read: Option<Task<()>>,
}

impl Piece {
    pub fn of(row: WorkRow) -> Self {
        Self {
            row,
            agent: None,
            page: None,
            changed: Vec::new(),
            failed: false,
            older: None,
            whole: Whole::First,
            all: None,
            open: HashSet::new(),
            read: None,
        }
    }

    pub fn title(&self) -> &str {
        &self.row.title
    }

    pub fn live(&self) -> bool {
        rules::live(&self.row)
    }

    // You asked for all it printed, which is less than all when it ran.
    fn asked_whole(&self) -> bool {
        matches!(self.whole, Whole::Here(..) | Whole::Loading)
    }

    pub fn row(&self) -> &WorkRow {
        &self.row
    }

    pub fn says(&self, now: i64) -> String {
        match &self.page {
            Some(p) => rules::row_says(&p.row, now),
            None => String::new(),
        }
    }

    // All a command printed, None while only the first part of it is here.
    pub fn printed(&self) -> Option<&str> {
        let page = self
            .page
            .as_ref()
            .filter(|p| p.command.is_some() && self.changed.is_empty())?;
        let text = self.all.as_deref().or((!page.cut).then_some(page.text.as_str()))?;
        (!text.is_empty()).then_some(text)
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "title": self.row.title,
            "state": format!("{:?}", self.row.state),
            "failed": self.failed,
            "text": self.page.as_ref().map(|p| &p.text),
            "cut": self.page.as_ref().is_some_and(|p| p.cut) && self.all.is_none(),
            "steps": self.page.as_ref().map(|p| p.events.len()),
            "changed": self.changed.iter().map(Snippet::rows).collect::<Vec<_>>(),
        })
    }
}

// The steps an agent took itself are the top of its page. Those of the agents it started stay theirs.
fn own(mut page: WorkPage) -> WorkPage {
    let id = page.row.id.clone();
    for e in &mut page.events {
        let (ChatEvent::Assistant { parent, .. }
        | ChatEvent::ToolUse { parent, .. }
        | ChatEvent::ToolResult { parent, .. }) = e
        else {
            continue;
        };
        parent.take_if(|p| *p == id);
    }
    page
}

// The newest steps after the older ones that are loaded, as long as the two meet.
pub fn newest(had: Option<WorkPage>, got: WorkPage) -> WorkPage {
    let first = got.events.first().and_then(ChatEvent::id);
    let at = had.as_ref().and_then(|h| h.events.iter().position(|e| e.id() == first));
    match (had, at) {
        (Some(mut had), Some(at)) if at > 0 => {
            had.events.truncate(at);
            had.events.extend(got.events);
            WorkPage {
                events: had.events,
                earlier: had.earlier,
                ..got
            }
        }
        _ => got,
    }
}

// The page of a step of an agent, from what is loaded. runs: the agent does, and so does a step without a result.
fn step_of(events: &[ChatEvent], step: &str, cwd: &str, runs: bool) -> Option<Piece> {
    let used = events.iter().find(|e| e.id() == Some(step))?;
    let ended = events
        .iter()
        .rfind(|e| matches!(e, ChatEvent::ToolResult { tool_use_id, .. } if tool_use_id == step));
    let title = step_words(used, ended, cwd)?;
    let ChatEvent::ToolUse { name, input, at, .. } = used else {
        return None;
    };
    let mut row = WorkRow {
        id: step.to_owned(),
        kind: WorkKind::Command,
        title,
        state: WorkState::Running,
        started_at: *at,
        ended_at: None,
        chat: None,
        stop: false,
    };
    if matches!(name.as_str(), "Agent" | "Task") {
        row.kind = WorkKind::Agent;
        return Some(Piece::of(row));
    }
    let result = events.iter().rev().find_map(|e| match e {
        ChatEvent::ToolResult {
            tool_use_id,
            text,
            cut,
            is_error,
            stopped,
            at,
            ..
        } if tool_use_id == step => Some((text, *cut, *is_error, *stopped, *at)),
        _ => None,
    });
    let (text, cut) = result.map_or((String::new(), false), |r| (r.0.clone(), r.1));
    row.state = match result {
        None if runs => WorkState::Running,
        Some((.., true, _)) | None => WorkState::Stopped,
        Some((_, _, true, ..)) => WorkState::Failed,
        Some(_) => WorkState::Done,
    };
    row.ended_at = result.map(|r| r.4);
    let ran = input.get("command").and_then(Value::as_str).filter(|_| name == "Bash");
    let ran = ran.map_or_else(
        || serde_json::to_string_pretty(input).unwrap_or_default(),
        str::to_owned,
    );
    let page = WorkPage {
        row: row.clone(),
        command: Some(ran),
        text,
        cut,
        prompt: None,
        report: None,
        events: Vec::new(),
        earlier: 0,
    };
    // One that failed changed nothing, so it shows why.
    let edits = if result.is_some_and(|r| r.2) {
        Vec::new()
    } else {
        changes(name, input)
    };
    let part = |e: Change| Snippet::new(e.old.unwrap_or_default(), e.new, grammar(code_lang(e.path)));
    Some(Piece {
        page: Some(page),
        changed: edits.into_iter().map(part).collect(),
        ..Piece::of(row)
    })
}

impl AllWork {
    fn piece(&mut self, id: &str) -> Option<&mut Piece> {
        self.pieces.iter_mut().find(|p| p.row.id == id)
    }

    pub(super) fn open_piece(&mut self, piece: Piece, cx: &mut Context<Self>) {
        let (id, read) = (piece.row.id.clone(), piece.page.is_none());
        self.pieces.push(piece);
        if read {
            self.read_piece(&id, cx);
        }
        self.follow_clock(cx);
        cx.notify();
    }

    fn open_step(&mut self, step: &str, cx: &mut Context<Self>) {
        let cwd = self.store.read(cx).chats.session.cwd.clone().unwrap_or_default();
        let Some(agent) = self.pieces.last() else { return };
        let page = agent.page.as_ref();
        if let Some(mut piece) = page.and_then(|p| step_of(&p.events, step, &cwd, agent.live())) {
            piece.agent = Some(agent.row.id.clone());
            self.open_piece(piece, cx);
        }
    }

    // The open step of an agent goes on with the agent's page.
    fn follow_steps(&mut self, agent: &str, cx: &mut Context<Self>) {
        let cwd = self.store.read(cx).chats.session.cwd.clone().unwrap_or_default();
        let Some(at) = self.pieces.iter().position(|p| p.row.id == agent) else {
            return;
        };
        let runs = self.pieces[at].live();
        let Some(events) = self.pieces[at].page.as_ref().map(|p| p.events.clone()) else {
            return;
        };
        let mut ended = Vec::new();
        for p in self.pieces.iter_mut().filter(|p| p.agent.as_deref() == Some(agent)) {
            // An agent it started has its own page.
            let Some(new) = step_of(&events, &p.row.id, &cwd, runs).filter(|n| n.page.is_some()) else {
                continue;
            };
            let was = p.live();
            (p.row, p.page, p.changed) = (new.row, new.page, new.changed);
            if was && !p.live() && p.asked_whole() {
                ended.push(p.row.id.clone());
            }
        }
        for id in ended {
            self.load_whole(&id, cx);
        }
    }

    // Reads the page, and again while the piece runs.
    fn read_piece(&mut self, id: &str, cx: &mut Context<Self>) {
        let (api, chat, of) = (self.store.read(cx).api(), self.chat.clone(), id.to_owned());
        let Some(p) = self.piece(id) else { return };
        p.failed = false;
        p.read = Some(cx.spawn(async move |this, cx| {
            loop {
                let (api, chat, id) = (api.clone(), chat.clone(), of.clone());
                let got = cx.background_spawn(async move { api.work_page(&chat, &id, "") }).await;
                let runs = this.update(cx, |w, cx| w.took_piece(&of, got, cx));
                if !matches!(runs, Ok(true)) {
                    return;
                }
                wake::wait(AGAIN, Scope::Page(Page::Chat), cx).await;
            }
        }));
        cx.notify();
    }

    // Whether it still runs.
    fn took_piece(&mut self, id: &str, got: NetResult<WorkPage>, cx: &mut Context<Self>) -> bool {
        let Some(p) = self.piece(id) else { return false };
        let was = p.live() && p.page.is_some();
        let failed = got.is_err();
        let mut anew = std::mem::replace(&mut p.failed, failed) != failed;
        if let Ok(got) = got {
            let page = newest(p.page.clone(), own(got));
            if p.page.as_ref() != Some(&page) {
                p.row = page.row.clone();
                p.page = Some(page);
                anew = true;
            }
        }
        let runs = p.live() && p.page.is_some();
        // What it printed after the whole output was loaded.
        let more = was && !runs && p.asked_whole();
        if more {
            self.load_whole(id, cx);
        }
        if anew {
            self.follow_steps(id, cx);
            self.follow_clock(cx);
            cx.notify();
        }
        runs
    }

    fn load_older(&mut self, id: &str, cx: &mut Context<Self>) {
        let (api, chat, of) = (self.store.read(cx).api(), self.chat.clone(), id.to_owned());
        let Some(p) = self.piece(id).filter(|p| p.older.is_none()) else {
            return;
        };
        let first = p.page.as_ref().and_then(|p| p.events.first()).and_then(ChatEvent::id);
        let Some(first) = first.map(str::to_owned) else { return };
        p.older = Some(cx.spawn(async move |this, cx| {
            let id = of.clone();
            let got = cx
                .background_spawn(async move { api.work_page(&chat, &id, &first) })
                .await;
            let _ = this.update(cx, |w, cx| {
                let Some(p) = w.piece(&of) else { return };
                p.older = None;
                if let (Some(page), Ok(old)) = (&mut p.page, got) {
                    let old = own(old);
                    page.events.splice(0..0, old.events);
                    page.earlier = old.earlier;
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    fn load_whole(&mut self, id: &str, cx: &mut Context<Self>) {
        let (api, chat, of) = (self.store.read(cx).api(), self.chat.clone(), id.to_owned());
        let Some(p) = self.piece(id) else { return };
        if !matches!(p.whole, Whole::Here(..)) {
            p.whole = Whole::Loading;
        }
        cx.spawn(async move |this, cx| {
            let id = of.clone();
            let got = cx.background_spawn(async move { api.output(&chat, &id) }).await;
            let _ = this.update(cx, |w, cx| {
                let Some(p) = w.piece(&of) else { return };
                if p.all.is_some() && !matches!(got, Ok(Some(_))) {
                    return;
                }
                p.all = got.as_ref().ok().cloned().flatten();
                p.whole = Whole::of(got);
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    pub(super) fn piece_body(&self, p: &Piece, now: i64, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let column = super::view::column().gap(tokens::SPACE_12);
        let id = p.row.id.clone();
        let Some(page) = &p.page else {
            let retry = cx.listener(move |w, _, _, cx| w.read_piece(&id, cx));
            let retry = kit::button("work-piece-retry", "Retry", c)
                .debug_selector(|| "work-piece-retry".into())
                .on_click(retry);
            return column
                .child(if p.failed {
                    super::view::failed("This piece of work could not be loaded.", retry, c).into_any_element()
                } else {
                    kit::loading_lines("work-piece-loading", 6).into_any_element()
                })
                .into_any_element();
        };
        if let Some(command) = &page.command {
            let column = column.child(div().text_color(c.fg_muted).child(p.says(now)));
            if !p.changed.is_empty() {
                let parts = p
                    .changed
                    .iter()
                    .map(|s| filled(c).px(tokens::SPACE_4).overflow_hidden().child(s.draw(cx)));
                return scrolled(column.children(parts));
            }
            if let Whole::Here(parts, state) = &p.whole {
                let command = ran(command, c).flex_none().max_h(COMMAND_MAX).overflow_hidden();
                let lines = whole_lines(parts, state).flex_1().min_h_0();
                let text = filled(c).flex().flex_col().flex_1().min_h_0();
                return column
                    .h_full()
                    .child(text.child(command).child(lines))
                    .into_any_element();
            }
            let this = cx.weak_entity();
            let rest = page.cut.then(|| {
                rest_line(&p.whole, &p.row.id, c, move |cx| {
                    let _ = this.update(cx, |w, cx| w.load_whole(&id, cx));
                })
            });
            let none = if p.live() { "No output yet" } else { "No output" };
            let text = if page.text.is_empty() {
                div().text_color(c.fg_muted).child(none)
            } else {
                div().child(page.text.clone())
            };
            let text = filled(c).child(ran(command, c)).child(text);
            return scrolled(column.child(text).children(rest));
        }
        let cwd = self.store.read(cx).chats.session.cwd.clone().unwrap_or_default();
        let (page_of, steps_of, key) = (cx.weak_entity(), cx.weak_entity(), id.clone());
        // Its last words are the report, which stands over the steps.
        let events = match page.events.split_last() {
            Some((ChatEvent::Assistant { text, .. }, rest)) if page.report.as_deref() == Some(text) && !p.live() => {
                rest
            }
            _ => &page.events[..],
        };
        let log = Log {
            events,
            cwd: &cwd,
            live: p.live(),
            open: &p.open,
            toggle: Rc::new(move |line, cx| {
                let _ = page_of.update(cx, |w, cx| {
                    let Some(p) = w.piece(&key) else { return };
                    if !p.open.remove(line) {
                        p.open.insert(line.to_owned());
                    }
                    cx.notify();
                });
            }),
            flat: p.row.kind == WorkKind::Agent,
            step: Some(Rc::new(move |step, cx| {
                let _ = steps_of.update(cx, |w, cx| w.open_step(step, cx));
            })),
        };
        let prompt = page.prompt.as_deref().filter(|t| !t.is_empty());
        let report = page.report.as_deref().filter(|t| !t.is_empty() && !p.live());
        let earlier = (page.earlier > 0).then(|| {
            let label = if p.older.is_some() {
                "Loading earlier"
            } else {
                "Show earlier"
            };
            kit::more_link("work-piece-earlier", label, c)
                .debug_selector(|| "work-piece-earlier".into())
                .on_click(cx.listener(move |w, _, _, cx| w.load_older(&id, cx)))
        });
        let rows = log.rows(c);
        let none = rows.is_empty() && report.is_none();
        scrolled(
            column
                .children(prompt.map(|t| log.your_words("prompt", t, c)))
                .children(report.map(|t| timeline::markdown(&format!("work-report-{}", p.row.id), t)))
                .children(earlier)
                .children(rows)
                .children(none.then(|| small("Nothing to show yet", c.fg_muted))),
        )
    }
}

fn filled(c: &Colors) -> Div {
    code_box(c.fg, c)
        .mt_0()
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .border_0()
        .bg(c.background_quiet)
}

// The command over what it printed.
fn ran(command: &str, c: &Colors) -> Div {
    div()
        .pb(tokens::SPACE_6)
        .text_color(c.fg_muted)
        .child(command.to_owned())
}

fn scrolled(column: Div) -> AnyElement {
    div()
        .id("work-piece")
        .size_full()
        .overflow_y_scroll()
        .child(column)
        .into_any_element()
}
