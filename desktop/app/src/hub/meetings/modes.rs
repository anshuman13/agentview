// The Meetings list's modes, each in its own file but the list, and the blocks of lines that a topic's history and the
// parts of a person's page are made of, so one row draws them all.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::list::{Part, group, header, icon_line};
use super::rules::people_of;
use super::topics::{self, Kind};
use super::{Meetings, View};
use crate::hub::home::OpenTask;
use crate::hub::long::in_column;
use crate::hub::rows::{key, meeting_title};
use crate::hub::search::{self, Open};
use crate::hub::tasks::actions::{self, Shift};
use crate::hub::tasks::parts::task_title;
use crate::hub::wiki::index::ago;
use crate::hub::wiki::rules::page_of;
use crate::theme::menu::Entry;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{at_time, now_ms, when};

// Who a decision can be raised with from the log.
const RAISE_TO: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    List,
    Log,
    Load,
    Week,
}

impl Mode {
    pub const ALL: [Self; 4] = [Self::List, Self::Log, Self::Load, Self::Week];

    pub fn label(self) -> &'static str {
        match self {
            Self::List => "List",
            Self::Log => "Decisions",
            Self::Load => "Load",
            Self::Week => "Week",
        }
    }
}

// What a click on a line does.
#[derive(Clone)]
pub enum To {
    Nothing,
    Meeting(Row),
    // A meeting at one of its decisions.
    Decision(Row, String),
    Task(Row),
    Claim(Row),
    Link(String),
}

pub struct Line {
    pub label: String,
    pub meta: String,
    icon: Option<&'static str>,
    flag: Option<&'static str>,
    // Something said in the meeting it opens, so it can become a task or a point.
    said: bool,
    pub to: To,
}

impl Line {
    pub fn new(label: impl Into<String>, meta: impl Into<String>, to: To) -> Self {
        Self {
            label: label.into(),
            meta: meta.into(),
            icon: None,
            flag: None,
            said: false,
            to,
        }
    }

    pub fn task(r: &Row, now: i64) -> Self {
        let due = at_time(r.get("at")).filter(|_| text(r, "status") == "open");
        Self::new(
            task_title(r),
            due.map_or(String::new(), |a| when(a, now)),
            To::Task(r.clone()),
        )
    }

    // A message of someone, with where it came from.
    pub fn ask(r: &Row) -> Self {
        let from = if text(r, "source") == "gmail" { "Gmail" } else { "Slack" };
        let mut l = Self::task(r, 0);
        l.meta = format!("{from} \u{b7} {}", ago(hubstore::sync::num(r, "updated_at")));
        l.flag = (text(r, "status") == "suggested").then_some("To review");
        l
    }

    pub fn claim(f: &Row, meta: impl Into<String>) -> Self {
        Self::new(text(f, "text"), meta, To::Claim(f.clone()))
    }

    fn said(mut self) -> Self {
        self.said = true;
        self
    }

    fn icon(mut self, icon: &'static str) -> Self {
        self.icon = Some(icon);
        self
    }
}

pub struct Block {
    pub label: String,
    pub lines: Vec<Line>,
}

impl Block {
    pub fn new(label: &str, lines: impl IntoIterator<Item = Line>) -> Self {
        Self {
            label: label.into(),
            lines: lines.into_iter().collect(),
        }
    }
}

fn from_meeting(m: &Row, at: i64, now: i64) -> String {
    format!("{} \u{b7} {}", meeting_title(m), when(at, now))
}

// The questions and the history of the one topic that narrows the list.
fn topic_blocks(topic: &str, meetings: &[Row], facts: &[Row], now: i64) -> Vec<Block> {
    let asked = topics::questions(topic, meetings, now);
    let asked = asked.into_iter().map(|q| {
        let meta = from_meeting(&q.meeting, q.at, now);
        Line::new(q.text, meta, To::Meeting(q.meeting)).said()
    });
    let events = topics::timeline(topic, meetings, facts, now).into_iter().map(|e| {
        let (icon, to) = match e.kind {
            Kind::Meeting => ("calendar", To::Meeting(e.row)),
            Kind::Decision => ("check", To::Decision(e.row, e.text.clone())),
            Kind::Claim => ("book", To::Claim(e.row)),
        };
        let l = Line::new(e.text, when(e.at, now), to).icon(icon);
        if e.kind == Kind::Decision { l.said() } else { l }
    });
    let mut out = vec![Block::new("Open questions", asked), Block::new("History", events)];
    out.retain(|b| !b.lines.is_empty());
    out
}

impl Meetings {
    // What the list shows above its meetings while one topic narrows it.
    pub(super) fn history(&self, cx: &App) -> Rc<Vec<Block>> {
        let topic = match self.topics.on.as_slice() {
            [one] => one.clone(),
            _ => String::new(),
        };
        self.history.get((self.hub.read(cx).stamp(), topic.clone()), || {
            let hub = self.hub.read(cx);
            if topic.is_empty() {
                Vec::new()
            } else {
                topic_blocks(&topic, hub.rows("meetings"), hub.rows("facts"), now_ms())
            }
        })
    }

    pub(super) fn set_mode(&mut self, mode: Mode, cx: &mut Context<Self>) {
        self.mode = mode;
        self.week.back = 0;
        self.cursor = None;
        self.opened.clear();
        self.note.clear();
        self.list.top();
        cx.notify();
    }

    // How many of a block's lines show.
    pub(super) fn shown_of(&self, b: &Block) -> usize {
        if self.opened.contains(&b.label) {
            b.lines.len()
        } else {
            b.lines.len().min(kit::FOLD)
        }
    }

    fn follow_line(&mut self, to: &To, window: &mut Window, cx: &mut Context<Self>) {
        match to {
            To::Nothing => {}
            To::Meeting(m) => self.go(View::Meeting(key(m)), window, cx),
            To::Decision(m, said) => self.open_decision(key(m), said.clone(), window, cx),
            To::Task(r) => cx.emit(OpenTask(r.clone())),
            To::Claim(f) => {
                let (kind, id) = match page_of(f) {
                    Some(page) => (search::rules::Kind::Wiki, page),
                    None => (search::rules::Kind::Memory, text(f, "id")),
                };
                cx.emit(Open {
                    kind,
                    profile: text(f, "profile").into(),
                    id: id.into(),
                    said: None,
                });
            }
            To::Link(url) => cx.open_url(url),
        }
    }

    pub(super) fn task_menu(&self, r: &Row, cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let open = r.clone();
        let mut out = vec![self.entry(
            "Open",
            "arrow-right",
            move |_, _, cx| cx.emit(OpenTask(open.clone())),
            cx,
        )];
        let url = text(r, "source_url").to_string();
        if url.starts_with("https://") {
            let label = match text(r, "source") {
                "gmail" => "Open in Gmail",
                "slack" => "Open in Slack",
                _ => "Open link",
            };
            out.push(self.entry(label, "globe", move |_, _, cx| cx.open_url(&url), cx));
        }
        if text(r, "status") != "done" {
            let row = r.clone();
            let later = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| {
                p.run(Shift::Tomorrow.deed(std::slice::from_ref(&row), now_ms()), cx);
            };
            out.push(self.entry("Move to tomorrow", "calendar", later, cx));
        }
        let row = r.clone();
        out.push(
            self.entry("Delete", "trash", move |p, _, cx| p.run(actions::remove(&row), cx), cx)
                .danger(),
        );
        Rc::new(out)
    }

    pub(super) fn done_check(&self, id: &str, r: &Row, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let done = text(r, "status") == "done";
        let row = r.clone();
        div()
            .id(SharedString::from(format!("done-{id}")))
            .flex_none()
            .cursor_pointer()
            .child(kit::done_check(done, c))
            .on_click(cx.listener(move |p, _, _, cx| {
                cx.stop_propagation();
                let deed = if done {
                    actions::reopen(&row)
                } else {
                    actions::done(&row, p.items(cx), now_ms())
                };
                p.run(deed, cx);
            }))
    }

    // One line: its text, note and flag, a task's check, and the menu of what it is.
    fn line_el(&self, id: &str, l: &Line, cx: &mut Context<Self>) -> (Stateful<Div>, Option<Rc<Vec<Entry>>>) {
        let c = Theme::of(cx).c;
        let to = l.to.clone();
        let mut row = icon_line(SharedString::from(id.to_string()), l.icon, l.label.clone(), None, &c)
            .px(kit::ROW_PAD)
            .rounded_none()
            .when(!l.meta.is_empty(), |d| {
                d.child(kit::meta(l.meta.clone(), c.fg_muted).max_w(px(320.)))
            })
            .children(l.flag.map(|f| kit::pill(f, c.warn)));

        if !matches!(l.to, To::Nothing) {
            row = self
                .stop(row, cx)
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .on_click(cx.listener(move |p, _, window, cx| p.follow_line(&to, window, cx)));
        }
        let entries = match &l.to {
            To::Meeting(m) | To::Decision(m, _) if l.said => {
                let near: Vec<String> = people_of(m).into_iter().take(RAISE_TO).collect();
                Some(self.said_menu(&l.label, m, &near, cx))
            }
            To::Task(r) => {
                row = row.child(self.done_check(id, r, &c, cx));
                Some(self.task_menu(r, cx))
            }
            _ => None,
        };
        (row, entries)
    }

    fn line_part(&self, b: &Block, i: usize, cx: &mut Context<Self>) -> Part {
        let id = format!("{}:{i}", b.label);
        match self.line_el(&id, &b.lines[i], cx) {
            (row, Some(entries)) => Part::with_menu(&id, row, entries),
            (row, None) => Part::plain(row),
        }
    }

    // A block as a group of a person's page.
    pub(super) fn section_el(&self, b: &Block, cx: &mut Context<Self>) -> Option<Div> {
        if b.lines.is_empty() {
            return None;
        }
        let c = Theme::of(cx).c;
        let shown = self.shown_of(b);
        let mut rows: Vec<Part> = (0..shown).map(|i| self.line_part(b, i, cx)).collect();
        if shown < b.lines.len() {
            rows.push(Part::plain(self.all_row(&b.label, b.lines.len(), cx)));
        }
        Some(group(header(b.label.clone(), &c), rows, &c))
    }

    // A line as a row of its block's card in a long list.
    pub(super) fn card_line(&self, b: &Block, i: usize, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let shown = self.shown_of(b);
        let n = shown + usize::from(shown < b.lines.len());
        let row = self.line_part(b, i, cx).draw(i, n, &c);
        in_column(row, if i == 0 { tokens::SPACE_8 } else { px(0.) }).into_any_element()
    }

    pub(super) fn card_all(&self, b: &Block, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let i = self.shown_of(b);
        let row = Part::plain(self.all_row(&b.label, b.lines.len(), cx));
        in_column(row.draw(i, i + 1, &c), px(0.))
    }

    pub(super) fn card_label(&self, b: &Block, cx: &App) -> Div {
        in_column(header(b.label.clone(), &Theme::of(cx).c), px(28.))
    }

    pub(super) fn title_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let items = Mode::ALL.map(|m| {
            kit::seg_item(
                SharedString::from(format!("mode-{}", m.label())),
                m.label(),
                self.mode == m,
                &c,
            )
            .on_click(cx.listener(move |p, _, window, cx| {
                p.set_mode(m, cx);
                // The arrows go on in the view that was picked.
                p.focus.focus(window, cx);
            }))
        });
        kit::title_bar("Meetings", None, &c).child(kit::segmented(items, &c))
    }
}
