// The Meetings list's other modes: Decisions (the log of all meetings, by person), Load (where the time went) and Week
// (what happened since Monday, what slipped and who I wait on). Each is blocks of lines, as are a topic's history and
// the parts of a person's page, so one row draws them all.
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use jiff::tz::TimeZone;

use super::acts::with_menu;
use super::inbox::{nudge_text, unanswered, waiting_by_person};
use super::list::{header, icon_line};
use super::load::{self, hours_text};
use super::rules::{DAY, decision_log, decisions_with, display_name, people_of};
use super::text::{decisions_markdown, series_audit};
use super::topics::{self, Kind};
use super::{Meetings, View};
use crate::hub::home::OpenTask;
use crate::hub::long::{card_row, in_column};
use crate::hub::menu::{self, Entry};
use crate::hub::now_ms;
use crate::hub::rows::{key, meeting_title, shown_title};
use crate::hub::search::{self, Open};
use crate::hub::tasks::actions;
use crate::hub::time::{at_time, local, when};
use crate::hub::wiki::index::{ago, plural};
use crate::hub::wiki::rules::page_of;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// Rows of a week's section until Show all.
const WEEK_SHOWN: usize = 8;
// Who a decision can be raised with from the log.
const RAISE_TO: usize = 6;
const BAR_W: Pixels = px(180.);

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
    Series(Row),
    Person(String),
    Task(Row),
    Claim(Row),
    Link(String),
    // Copies a text; the second is what the note calls it.
    Copy(String, &'static str),
}

pub struct Line {
    pub label: String,
    pub meta: String,
    icon: Option<&'static str>,
    // How full its bar is, 0 to 1.
    bar: Option<f32>,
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
            bar: None,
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

// What a mode shows.
#[derive(Default)]
pub struct Sheet {
    sub: String,
    // What Copy copies, when there is something.
    copy: String,
    // Who the log can be narrowed to.
    people: Vec<String>,
    pub blocks: Vec<Block>,
    empty: String,
}

fn short_day(t: i64) -> String {
    local(t).strftime("%-d %b").to_string()
}

// Row `i` of the `n` rows in a card.
fn in_card(row: Stateful<Div>, i: usize, n: usize, c: &Colors) -> Div {
    card_row(row.into_any_element(), i == 0, i + 1 == n, Some(kit::ROW_PAD), c)
}

fn from_meeting(m: &Row, at: i64, now: i64) -> String {
    format!("{} \u{b7} {}", meeting_title(m), when(at, now))
}

fn log_sheet(meetings: &[Row], person: &str, now: i64) -> Sheet {
    let log = decision_log(meetings);
    let mut people: Vec<String> = Vec::new();
    for name in log.iter().flat_map(|d| people_of(&d.meeting)).map(|p| display_name(&p)) {
        if !people.iter().any(|p| p.to_lowercase() == name.to_lowercase()) {
            people.push(name);
        }
    }
    people.sort_by_key(|p| p.to_lowercase());
    let rows = decisions_with(log, person);
    let lines = rows.iter().map(|d| {
        let to = To::Meeting(d.meeting.clone());
        Line::new(d.text.clone(), from_meeting(&d.meeting, d.at, now), to).said()
    });
    let empty = if person.is_empty() {
        "No decisions yet. They come from the meeting summaries".to_string()
    } else {
        format!("No decisions with {person}")
    };
    Sheet {
        copy: if rows.is_empty() {
            String::new()
        } else {
            decisions_markdown(&rows)
        },
        blocks: vec![Block::new("Decisions", usize::MAX, lines)],
        people,
        empty,
        ..Default::default()
    }
}

fn load_sheet(meetings: &[Row], items: &[Row], now: i64) -> Sheet {
    let load = load::load(meetings, items, now);
    let recorded: usize = load.weeks.iter().map(|w| w.recorded).sum();
    let total = recorded + load.weeks.iter().map(|w| w.unrecorded).sum::<usize>();
    let empty = "No meetings in the last 4 weeks".to_string();
    if total == 0 {
        return Sheet {
            empty,
            ..Default::default()
        };
    }
    let most = load.weeks.iter().map(|w| w.hours).fold(1., f64::max);
    let weeks = load.weeks.iter().map(|w| Line {
        bar: Some((w.hours / most) as f32),
        ..Line::new(
            format!("Week of {}", short_day(w.start)),
            hours_text(w.hours),
            To::Nothing,
        )
    });
    let people = load
        .people
        .iter()
        .map(|(name, hours)| Line::new(name.clone(), hours_text(*hours), To::Person(name.clone())));
    let series = load.series.iter().map(|s| {
        let change = match s.change {
            None => "new".to_string(),
            Some(n) => format!("{n:+}"),
        };
        let mut meta = vec![format!("{} min ({change})", s.minutes)];
        if s.total > 0 {
            meta.insert(0, format!("{} of {} done", s.done, s.total));
        }
        if let Some(at) = s.oldest_open {
            meta.insert(1, format!("oldest open {}d", ((now - at) / DAY).max(0)));
        }
        Line::new(
            meeting_title(&s.latest),
            meta.join(" \u{b7} "),
            To::Series(s.latest.clone()),
        )
    });
    let audit = series_audit(meetings, items, now, &TimeZone::system());
    let audit = audit.into_iter().map(|s| {
        let meta = if s.quiet {
            format!(
                "Nothing for you lately \u{b7} {} in 4 weeks",
                hours_text(s.recent_hours)
            )
        } else {
            let parts = [
                plural(s.count, "meeting"),
                hours_text(s.hours),
                plural(s.decisions, "decision"),
                format!("{} for me", plural(s.actions, "action")),
            ];
            parts.join(" \u{b7} ")
        };
        Line {
            flag: s.quiet.then_some("Quiet"),
            ..Line::new(s.title, meta, To::Series(s.latest))
        }
    });
    Sheet {
        sub: format!(
            "{recorded} of {total} meetings recorded ({}%)",
            (recorded as f64 / total as f64 * 100.).round()
        ),
        blocks: vec![
            Block::new("Last 4 weeks", usize::MAX, weeks).uncounted(),
            Block::new("Most time with", usize::MAX, people).uncounted(),
            Block::new("Time by series, against the 4 weeks before", usize::MAX, series).uncounted(),
            Block::new("Series value, last 8 weeks", usize::MAX, audit).uncounted(),
        ],
        empty,
        ..Default::default()
    }
}

fn week_sheet(meetings: &[Row], facts: &[Row], items: &[Row], briefs: &[Row], now: i64) -> Sheet {
    let w = load::week(meetings, facts, items, now);
    let waiting = waiting_by_person(items, &unanswered(briefs), now);
    let of = |r: &Row| {
        let k = format!("{}:{}", text(r, "profile"), text(r, "meeting_id"));
        meetings
            .iter()
            .find(|m| key(m) == k)
            .map(meeting_title)
            .unwrap_or_default()
    };
    let block = |label, rows: Vec<Line>| Block::new(label, WEEK_SHOWN, rows);
    let tasks = |rows: &[Row]| rows.iter().map(|r| Line::task(r, now)).collect::<Vec<_>>();
    let blocks = vec![
        block(
            "Decisions",
            w.decisions
                .iter()
                .map(|d| {
                    let to = To::Meeting(d.meeting.clone());
                    Line::new(d.text.clone(), from_meeting(&d.meeting, d.at, now), to).said()
                })
                .collect(),
        ),
        block("New claims", w.claims.iter().map(|f| Line::claim(f, "")).collect()),
        block("Tasks done", tasks(&w.done)),
        block(
            "Open meeting actions",
            w.open
                .iter()
                .map(|r| Line {
                    meta: of(r),
                    ..Line::task(r, now)
                })
                .collect(),
        ),
        block("Slipped", tasks(&w.slipped)),
        block("Stuck", tasks(&w.stuck)),
        block(
            "Waiting on",
            waiting
                .iter()
                .map(|g| {
                    let what: Vec<String> = g.rows.iter().map(|r| format!("{} ({}d)", r.title, r.days)).collect();
                    Line {
                        flag: g.rows[0].late.then_some("Late"),
                        ..Line::new(
                            format!("{}: {}", g.name, what.join(", ")),
                            "Copy a nudge",
                            To::Copy(nudge_text(g), "Nudge"),
                        )
                    }
                })
                .collect(),
        ),
    ];
    let day = short_day(w.start);
    let held = format!("{}, {}", plural(w.meetings, "meeting"), hours_text(w.hours));
    let mut md = vec![
        format!("# Week of {day}"),
        String::new(),
        format!("{held} in meetings"),
        String::new(),
    ];
    let mut list = |title: &str, rows: Vec<String>| {
        if !rows.is_empty() {
            md.push(format!("## {title} ({})", rows.len()));
            md.extend(rows.into_iter().map(|r| format!("- {r}")));
            md.push(String::new());
        }
    };
    let titles = |rows: &[Row]| rows.iter().map(shown_title).collect::<Vec<_>>();
    let decided = w
        .decisions
        .iter()
        .map(|d| format!("{} ({})", d.text, meeting_title(&d.meeting)));
    list("Decisions", decided.collect());
    list(
        "New claims",
        w.claims.iter().map(|f| text(f, "text").to_string()).collect(),
    );
    list("Tasks done", titles(&w.done));
    list("Open meeting actions", titles(&w.open));
    list("Slipped", titles(&w.slipped));
    list("Stuck", titles(&w.stuck));
    let waits = waiting.iter().flat_map(|g| {
        let days = |n: i64| plural(usize::try_from(n).unwrap_or(0), "day");
        g.rows
            .iter()
            .map(move |r| format!("{}: {} ({})", g.name, r.title, days(r.days)))
    });
    list("Waiting on", waits.collect());
    Sheet {
        sub: format!("Since {day}: {held}"),
        copy: md.join("\n").trim().to_string(),
        blocks,
        empty: "Nothing this week yet".into(),
        ..Default::default()
    }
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
        Block::new("Open questions", WEEK_SHOWN, asked),
        Block::new("History", WEEK_SHOWN, events),
    ];
    out.retain(|b| !b.lines.is_empty());
    out
}

#[derive(Clone, Copy)]
enum Item {
    Head,
    Empty,
    Label(usize),
    Line(usize, usize),
    All(usize),
}

impl Meetings {
    pub(super) fn sheet(&self, cx: &App) -> Rc<Sheet> {
        let k = (self.hub.read(cx).stamp(), self.mode, self.log_person.clone());
        self.sheet.get(k, || {
            let hub = self.hub.read(cx);
            let (meetings, items, now) = (hub.rows("meetings"), hub.rows("items"), now_ms());
            let mut sheet = match self.mode {
                Mode::List => Sheet::default(),
                Mode::Log => log_sheet(meetings, &self.log_person, now),
                Mode::Load => load_sheet(meetings, items, now),
                Mode::Week => week_sheet(meetings, hub.rows("facts"), items, hub.rows("briefs"), now),
            };
            sheet.blocks.retain(|b| !b.lines.is_empty());
            sheet
        })
    }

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

    // The keys of the lines in screen order, for the cursor.
    pub(super) fn line_keys(&self, cx: &App) -> Vec<String> {
        let sheet = self.sheet(cx);
        let of = |b: &Block| {
            (0..self.shown_of(b))
                .map(|i| format!("{}:{i}", b.label))
                .collect::<Vec<_>>()
        };
        sheet.blocks.iter().flat_map(of).collect()
    }

    pub(super) fn open_line_at(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        let sheet = self.sheet(cx);
        let to = k.rsplit_once(':').and_then(|(label, i)| {
            let b = sheet.blocks.iter().find(|b| b.label == label)?;
            b.lines.get(i.parse::<usize>().ok()?)
        });
        if let Some(l) = to {
            self.follow_line(&l.to, window, cx);
        }
    }

    fn follow_line(&mut self, to: &To, window: &mut Window, cx: &mut Context<Self>) {
        match to {
            To::Nothing => {}
            To::Meeting(m) => self.go(View::Meeting(key(m)), window, cx),
            To::Series(m) => self.open_series(m, window, cx),
            To::Person(name) => self.go(View::Person(name.clone()), window, cx),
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
            To::Copy(body, what) => self.copy(body.clone(), what, cx),
        }
    }

    fn task_menu(&self, r: &Row, cx: &Context<Self>) -> Rc<Vec<Entry>> {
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

    fn done_check(&self, id: &str, r: &Row, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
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

    // One line: its text, bar, note and flag, a task's check, and the menu of what it is.
    fn line_el(&self, id: &str, l: &Line, cx: &mut Context<Self>) -> (Stateful<Div>, Option<Rc<Vec<Entry>>>) {
        let c = Theme::of(cx).c;
        let to = l.to.clone();
        let mut row = icon_line(SharedString::from(id.to_string()), l.icon, l.label.clone(), None, &c);
        if let Some(full) = l.bar {
            let track = div().flex_none().w(BAR_W).h(px(6.)).rounded_full().bg(c.card_hover);
            row = row.child(track.child(div().h_full().w(relative(full)).rounded_full().bg(c.primary)));
        }
        row = row
            .when(!l.meta.is_empty(), |d| {
                d.child(
                    kit::meta(l.meta.clone(), c.fg_muted)
                        .max_w(px(320.))
                        // The bars of a block end at one place.
                        .when(l.bar.is_some(), |d| d.w(px(48.)).text_right()),
                )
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
        let row = row
            .px(kit::ROW_PAD)
            .rounded_none()
            .when(self.cursor.as_ref() == Some(&id), |d| d.bg(c.list_focus_selected));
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

    fn person_pick(&self, people: &[String], cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let me = cx.entity().downgrade();
        let now = self.log_person.clone();
        let all: Vec<String> = std::iter::once(String::new()).chain(people.iter().cloned()).collect();
        let name = |p: &str| {
            if p.is_empty() {
                "Everyone".to_string()
            } else {
                p.to_string()
            }
        };
        Button::new("log-person")
            .label(name(&now))
            .small()
            .dropdown_caret(true)
            .dropdown_menu_with_anchor(Anchor::TopLeft, move |m, _, _| {
                all.iter().fold(m.max_h(px(420.)).scrollable(true), |m, p| {
                    let (me, who) = (me.clone(), p.clone());
                    m.item(
                        PopupMenuItem::new(name(p))
                            .checked(*p == now)
                            .on_click(move |_, _, cx| {
                                let _ = me.update(cx, |page, cx| {
                                    page.log_person.clone_from(&who);
                                    page.cursor = None;
                                    page.list.top();
                                    cx.notify();
                                });
                            }),
                    )
                })
            })
    }

    fn mode_head(&self, sheet: &Sheet, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let copy = (!sheet.copy.is_empty()).then(|| {
            let (body, what) = (
                sheet.copy.clone(),
                if self.mode == Mode::Week { "Week" } else { "Decisions" },
            );
            Button::new("mode-copy")
                .label("Copy as Markdown")
                .ghost()
                .small()
                .on_click(cx.listener(move |p, _, _, cx| p.copy(body.clone(), what, cx)))
        });
        let pick = (!sheet.people.is_empty()).then(|| self.person_pick(&sheet.people, cx));
        let tools = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(px(28.))
            .children(pick)
            .child(div().flex_1().text_color(c.fg_muted).child(sheet.sub.clone()))
            .children(copy);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(self.title_el(cx))
            .child(tools)
    }

    pub(super) fn mode_list(&self, cx: &mut Context<Self>) -> List {
        let sheet = self.sheet(cx);
        let mut items = vec![(Item::Head, format!("head:{}", self.mode.label()))];
        let mut cursor = None;
        for (i, b) in sheet.blocks.iter().enumerate() {
            items.push((Item::Label(i), format!("label:{}", b.label)));
            let shown = self.shown_of(b);
            for j in 0..shown {
                let k = format!("{}:{j}", b.label);
                if self.cursor.as_ref() == Some(&k) {
                    cursor = Some(items.len());
                }
                items.push((Item::Line(i, j), k));
            }
            if shown < b.lines.len() {
                items.push((Item::All(i), format!("all:{}", b.label)));
            }
        }
        if sheet.blocks.is_empty() {
            items.push((Item::Empty, "empty".into()));
        }
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k)| (i, (k, None))).unzip();
        self.list.set(rows, cursor);
        self.list.view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
            let el = match items[i] {
                Item::Head => in_column(p.mode_head(&sheet, cx), px(36.)),
                Item::Empty => in_column(kit::empty(sheet.empty.clone(), &Theme::of(cx).c), px(28.)),
                Item::Label(b) => p.card_label(&sheet.blocks[b], cx),
                Item::Line(b, j) => div().child(p.card_line(&sheet.blocks[b], j, cx)),
                Item::All(b) => p.card_all(&sheet.blocks[b], cx),
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        }))
    }
}
