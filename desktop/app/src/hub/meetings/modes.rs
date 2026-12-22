// The Meetings list's modes, each in its own file but the list, and the blocks of lines that a topic's history and the
// parts of a person's page are made of, so one row draws them all.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::acts::with_menu;
use super::list::{header, icon_line};
use super::rules::people_of;
use super::topics::{self, Kind};
use super::{Meetings, View};
use crate::hub::home::OpenTask;
use crate::hub::long::{card_row, in_column};
use crate::hub::menu::{self, Entry};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::search::{self, Open};
use crate::hub::tasks::actions;
use crate::hub::time::{at_time, when};
use crate::hub::wiki::index::ago;
use crate::hub::wiki::rules::page_of;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// Rows of a topic's block until Show all.
const SHOWN: usize = 8;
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
            shown_title(r),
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
    // How many lines show until Show all.
    pub cap: usize,
    // Whether the label counts the lines.
    counted: bool,
}

impl Block {
    pub fn new(label: &str, cap: usize, lines: impl IntoIterator<Item = Line>) -> Self {
        Self {
            label: label.into(),
            lines: lines.into_iter().collect(),
            cap,
            counted: true,
        }
    }

    pub fn uncounted(mut self) -> Self {
        self.counted = false;
        self
    }

    fn head(&self) -> String {
        if self.counted {
            format!("{} ({})", self.label, self.lines.len())
        } else {
            self.label.clone()
        }
    }
}

// Row `i` of the `n` rows in a card.
fn in_card(row: Stateful<Div>, i: usize, n: usize, c: &Colors) -> Div {
    card_row(row.into_any_element(), i == 0, i + 1 == n, Some(kit::ROW_PAD), c)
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
            Kind::Decision => ("check", To::Meeting(e.row)),
            Kind::Claim => ("book", To::Claim(e.row)),
        };
        let l = Line::new(e.text, when(e.at, now), to).icon(icon);
        if e.kind == Kind::Decision { l.said() } else { l }
    });
    let mut out = vec![
        Block::new("Open questions", SHOWN, asked),
        Block::new("History", SHOWN, events),
    ];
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
            b.lines.len().min(b.cap)
        }
    }

    fn follow_line(&mut self, to: &To, window: &mut Window, cx: &mut Context<Self>) {
        match to {
            To::Nothing => {}
            To::Meeting(m) => self.go(View::Meeting(key(m)), window, cx),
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
            let snooze = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| {
                p.run(actions::snooze(&row, now_ms()), cx);
            };
            out.push(self.entry("Snooze", "history", snooze, cx));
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
            .child(kit::check(done, c))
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
        let mut row = icon_line(SharedString::from(id.to_string()), l.icon, l.label.clone(), None, &c);
        row = row
            .when(!l.meta.is_empty(), |d| {
                d.child(kit::meta(l.meta.clone(), c.fg_muted).max_w(px(320.)))
            })
            .children(l.flag.map(|f| kit::pill(f, c.warn)));

        if !matches!(l.to, To::Nothing) {
            row = row
                .cursor_pointer()
                .hover(|d| d.bg(c.card_hover))
                .on_click(cx.listener(move |p, _, window, cx| p.follow_line(&to, window, cx)));
        }
        let entries = match &l.to {
            To::Meeting(m) if l.said => {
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

    fn all_el(&self, b: &Block, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let label = b.label.clone();
        kit::more_row(
            SharedString::from(format!("all-{label}")),
            format!("Show all {}", b.lines.len()),
            c,
        )
        .pl(tokens::SPACE_8)
        .on_click(cx.listener(move |p, _, _, cx| {
            p.opened.insert(label.clone());
            cx.notify();
        }))
    }

    // A block as a section of a person's page.
    pub(super) fn section_el(&self, b: &Block, cx: &mut Context<Self>) -> Option<Div> {
        if b.lines.is_empty() {
            return None;
        }
        let c = Theme::of(cx).c;
        let shown = self.shown_of(b);
        let rows: Vec<AnyElement> = b.lines[..shown]
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let id = format!("{}:{i}", b.label);
                match self.line_el(&id, l, cx) {
                    (row, Some(entries)) => with_menu(&id, row, entries),
                    (row, None) => row.into_any_element(),
                }
            })
            .collect();
        let all = (shown < b.lines.len()).then(|| self.all_el(b, &c, cx).rounded(tokens::R_DIALOG));
        Some(div().child(header(b.head(), &c)).children(rows).children(all))
    }

    // A line as a row of its block's card in a long list.
    pub(super) fn card_line(&self, b: &Block, i: usize, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let id = format!("{}:{i}", b.label);
        let (row, entries) = self.line_el(&id, &b.lines[i], cx);
        let row = row.px(kit::ROW_PAD).rounded_none();
        let row = match &entries {
            Some(e) => row.group(kit::ROW_GROUP).child(menu::button(&id, e.clone())),
            None => row,
        };
        let shown = self.shown_of(b);
        let n = shown + usize::from(shown < b.lines.len());
        let row = in_card(row, i, n, &c);
        let row = match entries {
            Some(e) => menu::on_right_click(&id, row, e),
            None => row.into_any_element(),
        };
        in_column(row, if i == 0 { tokens::SPACE_8 } else { px(0.) }).into_any_element()
    }

    pub(super) fn card_all(&self, b: &Block, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let i = self.shown_of(b);
        in_column(in_card(self.all_el(b, &c, cx).pl(kit::ROW_PAD), i, i + 1, &c), px(0.))
    }

    pub(super) fn card_label(&self, b: &Block, cx: &App) -> Div {
        in_column(header(b.head(), &Theme::of(cx).c), px(28.))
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
            .on_click(cx.listener(move |p, _, _, cx| p.set_mode(m, cx)))
        });
        kit::title_bar("Meetings", None, &c).child(kit::segmented(items, &c))
    }
}
