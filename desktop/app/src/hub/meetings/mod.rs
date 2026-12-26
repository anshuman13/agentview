// The Meetings page over the hub copy: the list (Now and next, Today, the coming days, or the days of a topic), Load and
// Week, all meetings, what was decided, a meeting, a series and a person. What a page changes is said in a note with an
// Undo. Keys on the list: j/k or Up/Down, Enter opens, / opens All meetings; on the other pages the arrows move between
// the rows that open something. Escape goes back.
mod acts;
mod all;
mod dates;
mod decided;
pub mod decisions;
pub mod deeds;
pub mod find;
mod frame;
mod groups;
mod inbox;
pub(crate) mod list;
mod load;
mod modes;
mod page;
mod people;
pub mod rules;
mod series;
#[cfg(test)]
mod tests;
pub mod text;
mod topics;
mod week;

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::Hub;
use super::heard::Heard;
use super::home::OpenTask;
use super::long::LongList;
use super::memo::Memo;
use super::rows::{key, live};
use super::search::Open;
use super::undo::Note;
use crate::held::{Field, Pick};
use crate::page_text::{self, PageText};
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::time::{at_time, now_ms};
use all::AllMeetings;
use decisions::Log;
use groups::When;
use load::LoadView;
use modes::{Block, Mode};
use page::{Prep, Said};
use people::Person;
use rules::{ActionCount, Entry, series_title};
use series::Series;
use topics::Topics;
use week::WeekView;

actions!(meetings, [NextRow, PrevRow, OpenRow, SearchMeetings, Back]);

const CONTEXT: &str = "MeetingList";
// A meeting, series or person page holds only Escape, so its fields take every other key.
const PAGE_CONTEXT: &str = "MeetingPage";

// The search field is inside the list, so letters are left to it.
const LIST_ONLY: &str = "MeetingList && !Input";

// Notes are saved this long after the last key, and the page says so for a while.
const SAVE_AFTER: Duration = Duration::from_millis(800);
const SAID_SAVED: Duration = Duration::from_secs(2);
// Parts of a meeting's page that show although they are empty, by their key in `opened`.
const NOTES: &str = "notes";
const ACTIONS: &str = "actions";

pub(super) fn bindings() -> Vec<KeyBinding> {
    vec![
        KeyBinding::new("j", NextRow, Some(LIST_ONLY)),
        KeyBinding::new("down", NextRow, Some(CONTEXT)),
        KeyBinding::new("k", PrevRow, Some(LIST_ONLY)),
        KeyBinding::new("up", PrevRow, Some(CONTEXT)),
        KeyBinding::new("enter", OpenRow, Some(CONTEXT)),
        KeyBinding::new("/", SearchMeetings, Some(LIST_ONLY)),
        KeyBinding::new("escape", Back, Some(CONTEXT)),
        KeyBinding::new("escape", Back, Some(PAGE_CONTEXT)),
    ]
}

pub fn init(cx: &mut App) {
    cx.bind_keys(bindings());
}

#[derive(Clone, PartialEq, Eq, Hash)]
pub enum View {
    List,
    // A meeting by its row key.
    Meeting(String),
    Series { profile: String, title: String },
    Person(String),
    All,
    // Where the words of the search were said in this meeting.
    Said(String),
    Decisions,
    AllDecisions,
    // A decision that was changed later: its meeting and its words.
    Changed(String, String),
    // All meetings of a series.
    Occurrences { profile: String, title: String },
}

pub enum Transcript {
    Loading,
    Text(Option<String>),
    Failed(String),
}

pub struct Meetings {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub view: View,
    back: Vec<View>,
    // The groups that showed all their rows and the scroll place of the pages left, for the way back.
    left: HashMap<View, (HashSet<String>, Top)>,
    // Another page opened what shows: Escape then steps back as ⌘[ does, until the list shows.
    pub visiting: bool,
    // The search of All meetings and of All decisions.
    search: Entity<InputState>,
    decisions: Entity<InputState>,
    all: AllMeetings,
    log: Memo<(u64, i64), Log>,
    // The meetings whose notes the hub looks for again.
    reading: HashSet<String>,
    mode: Mode,
    load: LoadView,
    week: WeekView,
    topics: Topics,
    // The field that adds a topic, while it shows.
    tracking: bool,
    topic: Entity<InputState>,
    folds: HashSet<String>,
    cursor: Option<String>,
    list: LongList,
    // The rows of the open meeting, series or person.
    page: LongList,
    // The groups that show all their rows, and the empty parts that show.
    opened: HashSet<String>,
    // What the views compute from all rows, by the hub's stamp and what they show.
    shown: Memo<Shown, Vec<Section>>,
    history: Memo<((u64, i64), String), Vec<Block>>,
    // How much is new on each topic.
    fresh: Memo<Tracked, Vec<usize>>,
    in_series: Memo<u64, HashSet<String>>,
    counts: Memo<u64, HashMap<String, ActionCount>>,
    prep: Memo<((u64, i64), String), Prep>,
    person: Memo<((u64, i64), String), Person>,
    series: Memo<((u64, i64), String, String), Series>,
    said: Memo<(String, usize, String), Said>,
    // Who the open meeting's points can be raised with.
    near: Memo<((u64, i64), String), Vec<String>>,
    heard: Entity<Heard>,
    // The fields that add an action to the open meeting and a point for the open person.
    action: Field<InputState>,
    point: Field<InputState>,
    notes: Field<TextareaState>,
    notes_for: Option<String>,
    // The save that waits for a pause in the typing, and how long "Saved" still shows.
    notes_due: Option<Task<()>>,
    saved: Option<Task<()>>,
    transcript: Option<(String, Transcript)>,
    transcript_open: bool,
    transcript_query: Entity<InputState>,
    // Scroll to the first line with these words once the transcript is there.
    jump: Option<String>,
    // The decision the meeting was opened at, until its mark fades.
    marked: Option<(String, Task<()>)>,
    note: Note,
    _subs: Vec<Subscription>,
    _tick: Entity<Every>,
}

impl EventEmitter<OpenTask> for Meetings {}
impl EventEmitter<Open> for Meetings {}
impl EventEmitter<StepBack> for Meetings {}

// Asks the shell to go back to the place before.
pub struct StepBack;

// The hub's stamp, the topics and the open folds.
type Shown = ((u64, i64), Vec<String>, HashSet<String>);

// The hub's stamp and the topics.
type Tracked = ((u64, i64), Vec<topics::Topic>);

// One shown list row: a meeting, or a fold of routine meetings keyed by its first one.
pub enum ListRow {
    One(Row),
    Fold(String, Vec<Row>),
}

// A group of the list as it shows.
pub struct Section {
    pub label: String,
    pub when: When,
    pub rows: Vec<ListRow>,
}

impl ListRow {
    fn key(&self) -> String {
        match self {
            ListRow::One(m) => key(m),
            ListRow::Fold(k, _) => format!("fold:{k}"),
        }
    }
}

impl Meetings {
    pub fn new(hub: Entity<Hub>, dir: &Path, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Find a meeting"));
        let notes = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(4, 24)
                .placeholder("Write notes")
        });
        let transcript_query = cx.new(|cx| InputState::new(window, cx).placeholder("Search transcript"));
        let action =
            cx.new(|cx| InputState::new(window, cx).placeholder("Add an action, like: send the slides friday"));
        let point = cx.new(|cx| InputState::new(window, cx).placeholder("Add a point for your next meeting"));
        let topic = cx.new(|cx| InputState::new(window, cx).placeholder("Track a topic"));
        let heard = cx.new(|_| Heard::new(hub.clone()));
        let (decisions, decisions_sub) = decided::search_field(window, cx);
        let subs = vec![
            decisions_sub,
            cx.observe(&heard, |_, _, cx| cx.notify()),
            cx.subscribe_in(&action, window, |m, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => m.add_action(window, cx),
                InputEvent::Blur => m.action.stash(cx),
                _ => {}
            }),
            cx.subscribe_in(&topic, window, |m, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = ev {
                    m.add_topic(window, cx);
                }
            }),
            cx.subscribe_in(&point, window, |m, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => m.add_point(window, cx),
                InputEvent::Blur => m.point.stash(cx),
                _ => {}
            }),
            cx.observe_in(&hub, window, |m, _, window, cx| {
                if let Some(row) = m.noted(cx) {
                    m.notes.follow(text(&row, "notes"), window, cx);
                }
                cx.notify();
            }),
            cx.subscribe(&search, |m, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    m.narrowed(cx);
                }
            }),
            cx.subscribe(&notes, |m, _, ev: &InputEvent, cx| match ev {
                InputEvent::Change => m.notes_typed(cx),
                InputEvent::Blur => m.save_notes(cx),
                _ => {}
            }),
            cx.subscribe(&transcript_query, |_, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    cx.notify();
                }
            }),
        ];
        let tick = wake::every(Duration::from_secs(60), Scope::Page(Page::Meetings), cx, |_, cx| {
            cx.notify()
        });
        Self {
            hub,
            focus: cx.focus_handle(),
            view: View::List,
            back: Vec::new(),
            left: HashMap::new(),
            visiting: false,
            search,
            decisions,
            all: AllMeetings::default(),
            log: Memo::default(),
            reading: HashSet::new(),
            mode: Mode::List,
            load: LoadView::default(),
            week: WeekView::default(),
            topics: Topics::open(dir),
            tracking: false,
            topic,
            folds: HashSet::new(),
            cursor: None,
            list: LongList::default(),
            page: LongList::default(),
            opened: HashSet::new(),
            shown: Memo::default(),
            history: Memo::default(),
            fresh: Memo::default(),
            in_series: Memo::default(),
            counts: Memo::default(),
            prep: Memo::default(),
            person: Memo::default(),
            series: Memo::default(),
            said: Memo::default(),
            near: Memo::default(),
            heard,
            action: Field::new(action),
            point: Field::new(point),
            notes: Field::new(notes),
            notes_for: None,
            notes_due: None,
            saved: None,
            transcript: None,
            transcript_open: false,
            transcript_query,
            jump: None,
            marked: None,
            note: Note::default(),
            _subs: subs,
            _tick: tick,
        }
    }

    // What hears the keys: the calendar over the page, else the page.
    pub fn takes_keys(&self, cx: &App) -> FocusHandle {
        let dates = self.all.dating.as_ref().map(|d| d.0.read(cx).focus.clone());
        dates.unwrap_or_else(|| self.focus.clone())
    }

    fn meetings<'a>(&self, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows("meetings")
    }

    fn items<'a>(&self, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows("items")
    }

    fn series_keys(&self, cx: &App) -> Rc<HashSet<String>> {
        self.in_series
            .get(self.hub.read(cx).rev, || rules::in_series(self.meetings(cx)))
    }

    fn is_series(&self, m: &Row, cx: &App) -> bool {
        self.series_keys(cx).contains(&key(m))
    }

    // How many actions came out of each meeting, by its key.
    fn counts(&self, cx: &App) -> Rc<HashMap<String, ActionCount>> {
        self.counts
            .get(self.hub.read(cx).rev, || rules::action_counts(self.items(cx)))
    }

    pub fn find(&self, k: &str, cx: &App) -> Option<Row> {
        live(self.hub.read(cx).rows("meetings")).find(|m| key(m) == k).cloned()
    }

    // The list rows in screen order: folds count as one row, folded meetings show only while their fold is open.
    pub fn rows(&self, cx: &App) -> Rc<Vec<Section>> {
        let key = (self.hub.read(cx).stamp(), self.topics.on.clone(), self.folds.clone());
        self.shown.get(key, || self.make_rows(cx))
    }

    fn make_rows(&self, cx: &App) -> Vec<Section> {
        let now = now_ms();
        if !self.topics.on.is_empty() {
            let all = |g: groups::Group| Section {
                label: g.label,
                when: g.when,
                rows: g.rows.into_iter().map(ListRow::One).collect(),
            };
            let on = |m: &&Row| topics::on_any(m, &self.topics.on);
            let of: Vec<Row> = self.meetings(cx).iter().filter(on).cloned().collect();
            return groups::groups(&of, true, now).into_iter().map(all).collect();
        }
        let (series, counts) = (self.series_keys(cx), self.counts(cx));
        let facts = |m: &Row| rules::fold_facts(m, &counts, &series, now);
        let folded = |g: groups::Group| Section {
            // What runs now and all of today are what the page is opened for, so they never fold.
            rows: if g.when == When::Now || g.label == groups::TODAY {
                g.rows.into_iter().map(ListRow::One).collect()
            } else {
                self.entries(rules::fold_meetings(&g.rows, facts))
            },
            label: g.label,
            when: g.when,
        };
        groups::groups(self.meetings(cx), false, now)
            .into_iter()
            .map(folded)
            .collect()
    }

    fn entries(&self, entries: Vec<Entry<Row>>) -> Vec<ListRow> {
        let mut out = Vec::new();
        for e in entries {
            match e {
                Entry::One(m) => out.push(ListRow::One(m)),
                Entry::Fold(rows) => {
                    let k = key(&rows[0]);
                    let open = self.folds.contains(&k);
                    out.push(ListRow::Fold(k, rows.clone()));
                    if open {
                        out.extend(rows.into_iter().map(ListRow::One));
                    }
                }
            }
        }
        out
    }

    fn keys(&self, cx: &App) -> Vec<String> {
        match self.mode {
            Mode::List => {}
            Mode::Load => return self.load_keys(cx),
            Mode::Week => return self.week_keys(cx),
        }
        self.rows(cx)
            .iter()
            .flat_map(|s| s.rows.iter().map(ListRow::key))
            .collect()
    }

    pub fn go(&mut self, view: View, window: &mut Window, cx: &mut Context<Self>) {
        self.save_typed(cx);
        // The list marks the meeting on the way back, also one that another page opened.
        if let (View::Meeting(k), Mode::List) = (&view, self.mode) {
            self.cursor = Some(k.clone());
        }
        if self.view != view {
            self.leave();
            self.left.remove(&view);
            self.back.push(std::mem::replace(&mut self.view, view));
        }
        self.enter(window, cx);
    }

    fn leave(&mut self) {
        if self.view != View::List {
            let left = (self.opened.clone(), self.page.at());
            self.left.insert(self.view.clone(), left);
        }
    }

    // Shows the page as it was left.
    fn restore(&mut self) {
        if let Some((opened, top)) = self.left.get(&self.view) {
            self.opened.extend(opened.iter().cloned());
            self.page.put(*top);
        }
    }

    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.view == View::List {
            self.visiting = false;
        }
        self.transcript_open = false;
        self.transcript_query.update(cx, |i, cx| i.set_value("", window, cx));
        self.page.top();
        self.opened.clear();
        self.jump = None;
        self.marked = None;
        self.notes_due = None;
        self.saved = None;
        self.note.clear();
        self.mark_raised(cx);
        match &self.view {
            View::Meeting(k) => self.action.fill(format!("meeting:{k}:action"), "", window, cx),
            View::Person(name) => self.point.fill(format!("person:{name}:point"), "", window, cx),
            _ => {}
        }
        if let View::Meeting(k) = &self.view {
            let notes = self
                .find(k, cx)
                .map(|m| text(&m, "notes").to_string())
                .unwrap_or_default();
            self.notes.fill(format!("meeting:{k}:notes"), &notes, window, cx);
            self.notes_for = Some(k.clone());
            self.keep_notes(cx);
        } else {
            self.notes_for = None;
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    pub fn open_meeting(&mut self, m: &Row, window: &mut Window, cx: &mut Context<Self>) {
        self.cursor = Some(key(m));
        self.go(View::Meeting(key(m)), window, cx);
    }

    // Opens a meeting by key, at the first line of its transcript with the words of a hit there.
    pub fn open_at(&mut self, k: String, said: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let m = self.find(&k, cx);
        self.go(View::Meeting(k), window, cx);
        if let (Some(m), Some(words)) = (m, said) {
            self.transcript_query
                .update(cx, |i, cx| i.set_value(words.clone(), window, cx));
            self.jump = Some(words);
            self.toggle_transcript(&m, cx);
        }
    }

    pub fn open_series(&mut self, m: &Row, window: &mut Window, cx: &mut Context<Self>) {
        let view = View::Series {
            profile: text(m, "profile").into(),
            title: series_title(text(m, "title")),
        };
        self.go(view, window, cx);
    }

    pub fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.save_typed(cx);
        if self.view == View::List {
            if self.mode != Mode::List {
                self.set_mode(Mode::List, cx);
            } else if self.tracking {
                self.track(window, cx);
            }
        } else {
            self.leave();
            self.view = self.back.pop().unwrap_or(View::List);
        }
        self.enter(window, cx);
        self.restore();
    }

    // Goes to one of the pages over this one, as it was left when this one was opened from it.
    pub(super) fn up_to(&mut self, to: &View, window: &mut Window, cx: &mut Context<Self>) {
        let at = self.back.iter().rposition(|v| v == to);
        if at.is_none() && *to != View::List {
            return self.go(to.clone(), window, cx);
        }
        self.save_typed(cx);
        self.leave();
        self.back.truncate(at.unwrap_or(0));
        self.view = to.clone();
        self.enter(window, cx);
        self.restore();
    }

    // Where back leads: the list by name, any other view as plain Back.
    pub fn back_label(&self) -> &'static str {
        match self.back.last() {
            None | Some(View::List) => "Meetings",
            Some(_) => "Back",
        }
    }

    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        self.escape(window, cx);
    }

    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.visiting {
            return self.back(window, cx);
        }
        self.save_typed(cx);
        cx.emit(StepBack);
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let keys = self.keys(cx);
        if keys.is_empty() {
            return;
        }
        let at = self.cursor.as_ref().and_then(|c| keys.iter().position(|k| k == c));
        let i = match at {
            None => 0,
            Some(i) => (i as isize + by).clamp(0, keys.len() as isize - 1) as usize,
        };
        self.cursor = Some(keys[i].clone());
        self.list.ask();
        cx.notify();
    }

    fn next_row(&mut self, _: &NextRow, _: &mut Window, cx: &mut Context<Self>) {
        self.step(1, cx);
    }

    fn prev_row(&mut self, _: &PrevRow, _: &mut Window, cx: &mut Context<Self>) {
        self.step(-1, cx);
    }

    fn open_row(&mut self, _: &OpenRow, window: &mut Window, cx: &mut Context<Self>) {
        let Some(k) = self.cursor.clone() else {
            return;
        };
        match self.mode {
            Mode::List => {}
            Mode::Load => return self.open_load_key(&k, window, cx),
            Mode::Week => return self.open_week_key(&k, window, cx),
        }
        match k.strip_prefix("fold:") {
            Some(f) => self.toggle_fold(f.to_string(), cx),
            None => {
                if let Some(m) = self.find(&k, cx) {
                    self.open_meeting(&m, window, cx);
                }
            }
        }
    }

    fn search_key(&mut self, _: &SearchMeetings, window: &mut Window, cx: &mut Context<Self>) {
        self.open_all(window, cx);
    }

    fn toggle_fold(&mut self, k: String, cx: &mut Context<Self>) {
        if !self.folds.remove(&k) {
            self.folds.insert(k);
        }
        cx.notify();
    }

    // Shows or hides the field that adds a topic.
    fn track(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.tracking = !self.tracking;
        self.topic.update(cx, |i, cx| i.set_value("", window, cx));
        if self.tracking {
            self.topic.update(cx, |i, cx| i.focus(window, cx));
        } else {
            self.focus.focus(window, cx);
        }
        cx.notify();
    }

    fn add_topic(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.topic.read(cx).value().to_string();
        if self.topics.add(&typed, now_ms()) {
            self.track(window, cx);
        }
    }

    fn toggle_topic(&mut self, name: &str, cx: &mut Context<Self>) {
        self.topics.toggle(name, now_ms());
        self.cursor = None;
        cx.notify();
    }

    fn say(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.note.say(text, Vec::new());
        cx.notify();
    }

    // The meeting whose notes the field shows.
    fn noted(&self, cx: &App) -> Option<Row> {
        self.find(self.notes_for.as_ref()?, cx)
    }

    fn settle_notes(&mut self, pick: Pick, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(m) = self.noted(cx) {
            self.notes.settle(text(&m, "notes"), pick, window, cx);
            self.save_notes(cx);
            cx.notify();
        }
    }

    // Saves the notes and keeps what the add fields have, before the page is left or the app quits.
    pub fn save_typed(&mut self, cx: &mut Context<Self>) {
        self.save_notes(cx);
        self.action.stash(cx);
        self.point.stash(cx);
    }

    // Notes with text stay on the page, also while they are emptied.
    fn keep_notes(&mut self, cx: &App) {
        if !self.notes.text(cx).trim().is_empty() {
            self.opened.insert(NOTES.into());
        }
    }

    fn notes_typed(&mut self, cx: &mut Context<Self>) {
        self.keep_notes(cx);
        self.saved = None;
        self.notes_due = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SAVE_AFTER).await;
            let _ = this.update(cx, |p, cx| p.save_notes(cx));
        }));
        cx.notify();
    }

    fn save_notes(&mut self, cx: &mut Context<Self>) {
        let Some(m) = self.noted(cx) else {
            return;
        };
        let Some(typed) = self.notes.take(text(&m, "notes"), str::to_string, cx) else {
            return;
        };
        if let Ok(patch) = serde_json::from_value(json!({ "notes": typed })) {
            self.hub.update(cx, |h, cx| h.edit_row("meetings", m, patch, cx));
            self.saved = Some(cx.spawn(async move |this, cx| {
                cx.background_executor().timer(SAID_SAVED).await;
                let _ = this.update(cx, |p, cx| {
                    p.saved = None;
                    cx.notify();
                });
            }));
            cx.notify();
        }
    }

    fn use_template(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        let body = text::notes_template_text(k);
        self.notes.input.update(cx, |n, cx| {
            n.set_value(body, window, cx);
            n.focus(window, cx);
        });
        // Text set by the app is not heard as typed.
        self.notes_typed(cx);
    }

    fn copy(&mut self, body: String, what: &str, cx: &mut Context<Self>) {
        cx.write_to_clipboard(ClipboardItem::new_string(body));
        self.say(format!("{what} copied"), cx);
    }

    fn toggle_transcript(&mut self, m: &Row, cx: &mut Context<Self>) {
        self.transcript_open = !self.transcript_open;
        let k = key(m);
        let loaded = self
            .transcript
            .as_ref()
            .is_some_and(|(at, t)| *at == k && !matches!(t, Transcript::Failed(_)));
        if self.transcript_open && !loaded {
            self.load_transcript(m, cx);
        }
        cx.notify();
    }

    fn load_transcript(&mut self, m: &Row, cx: &mut Context<Self>) {
        let k = key(m);
        self.transcript = Some((k.clone(), Transcript::Loading));
        let api = self.hub.read(cx).api();
        let (profile, id) = (text(m, "profile").to_string(), text(m, "id").to_string());
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.hub_transcript(&profile, &id) })
                .await;
            let _ = this.update(cx, |p, cx| {
                if p.transcript.as_ref().is_some_and(|(at, _)| *at == k) {
                    p.transcript = Some((
                        k,
                        match got {
                            Ok(t) => Transcript::Text(t),
                            Err(e) => Transcript::Failed(e),
                        },
                    ));
                    cx.notify();
                }
            });
        })
        .detach();
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        match &self.view {
            View::List if self.mode == Mode::List => Spot::new(&[], self.list.at()),
            View::List => Spot::new(&["mode", self.mode.label()], self.list.at()),
            View::Meeting(k) => Spot::new(&["meeting", k], self.page.at()),
            View::Series { profile, title } => Spot::new(&["series", profile, title], self.page.at()),
            View::Person(name) => Spot::new(&["person", name], self.page.at()),
            View::All => Spot::new(&["all"], self.page.at()),
            View::Said(k) => Spot::new(&["said", k], self.page.at()),
            View::Decisions => Spot::new(&["decisions"], self.page.at()),
            View::AllDecisions => Spot::new(&["all-decisions"], self.page.at()),
            View::Changed(k, said) => Spot::new(&["changed", k, said], self.page.at()),
            View::Occurrences { profile, title } => Spot::new(&["occurrences", profile, title], self.page.at()),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let mut mode = Mode::List;
        let view = match spot.parts().as_slice() {
            [] => View::List,
            ["mode", label] => {
                mode = Mode::ALL.into_iter().find(|m| m.label() == *label).unwrap_or(mode);
                View::List
            }
            ["meeting", k] if self.find(k, cx).is_some() => View::Meeting((*k).to_owned()),
            ["series", profile, title] => View::Series {
                profile: (*profile).to_owned(),
                title: (*title).to_owned(),
            },
            ["person", name] => View::Person((*name).to_owned()),
            ["all"] => View::All,
            ["said", k] if self.was_said(k) => View::Said((*k).to_owned()),
            ["decisions"] => View::Decisions,
            ["all-decisions"] => View::AllDecisions,
            ["changed", k, said] if self.find(k, cx).is_some() => View::Changed((*k).to_owned(), (*said).to_owned()),
            ["occurrences", profile, title] => View::Occurrences {
                profile: (*profile).to_owned(),
                title: (*title).to_owned(),
            },
            _ => return false,
        };
        if view == View::List && self.mode != mode {
            self.set_mode(mode, cx);
        }
        if self.view != view {
            self.save_typed(cx);
            self.leave();
            self.view = view;
            self.back.clear();
            self.enter(window, cx);
            self.restore();
        }
        let list = if self.view == View::List {
            &self.list
        } else {
            &self.page
        };
        list.put(spot.top);
        cx.notify();
        true
    }

    // What a chat reads of it: the open meeting, series or person, else the list that shows.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = PageText::new("Meetings");
        let blocks = |mut page: PageText, blocks: &[&Block]| {
            for b in blocks {
                let line = |l: &modes::Line| [l.label.as_str(), l.meta.as_str()].join(" | ");
                page = page.list(&b.label, b.lines.iter().map(line));
            }
            page
        };
        match &self.view {
            View::Meeting(k) => {
                let Some(m) = self.find(k, cx) else { return page };
                let actions = rules::actions_of(self.hub.read(cx).rows("items"), &m);
                let page = page
                    .on(&crate::hub::rows::meeting_title(&m))
                    .line(page_text::ids(&m))
                    .fact("Starts", page_text::date(at_time(m.get("starts_at"))))
                    .fact("Ends", page_text::date(at_time(m.get("ends_at"))))
                    .fact("People", text(&m, "people"))
                    .fact("Notes", self.notes.text(cx))
                    .fact("Summary", text(&m, "summary"))
                    .fact("Decisions", text(&m, "decisions"))
                    .list("Actions", actions.iter().map(page_text::row));
                match self
                    .transcript
                    .as_ref()
                    .filter(|(of, _)| self.transcript_open && of == k)
                {
                    Some((_, Transcript::Text(Some(t)))) => page.fact("Transcript", t),
                    _ => page,
                }
            }
            View::Series { profile, title } => {
                let held = rules::series_meetings(self.hub.read(cx).rows("meetings"), profile, title, now_ms());
                page.on(title)
                    .list("Meetings of the series", held.iter().map(page_text::row))
            }
            View::Occurrences { profile, title } => {
                let held = rules::series_meetings(self.hub.read(cx).rows("meetings"), profile, title, now_ms());
                page.on(title).list("Its meetings", held.iter().map(page_text::row))
            }
            View::All => page
                .on("All meetings")
                .fact("Search", self.query(cx))
                .list("Meetings", self.all_state(cx)),
            View::Said(k) => {
                let Some(m) = self.find(k, cx) else { return page };
                page.on(&crate::hub::rows::meeting_title(&m))
                    .line(page_text::ids(&m))
                    .fact("Summary", text(&m, "summary"))
                    .fact("Decisions", text(&m, "decisions"))
            }
            View::Decisions | View::AllDecisions | View::Changed(..) => {
                let log = self.log(cx);
                let said = |g: &decisions::Group| g.said.iter().map(|d| d.text.clone()).collect::<Vec<_>>();
                match &self.view {
                    View::Changed(k, now) => {
                        let newer = log
                            .groups
                            .iter()
                            .filter(|g| g.key == *k)
                            .flat_map(|g| &g.said)
                            .find(|d| d.text == *now)
                            .and_then(|d| d.newer.as_ref());
                        page.on("A decision that may have changed")
                            .fact("Decision", now)
                            .fact("Later", newer.map(|n| n.text.as_str()).unwrap_or_default())
                    }
                    _ => {
                        let page = page.on("Decisions").fact("Search", self.decisions.read(cx).value());
                        log.groups.iter().fold(page, |page, g| page.list(&g.title, said(g)))
                    }
                }
            }
            View::Person(name) => {
                let who = self.person_of(name, cx);
                let all: Vec<&Block> = who.between.iter().chain([&who.claims]).collect();
                blocks(page.on(name), &all)
            }
            View::List => {
                let page = page.on(self.mode.label()).fact("Search", self.query(cx));
                let states = match self.mode {
                    Mode::List => {
                        let mut page = page;
                        for s in self.rows(cx).iter() {
                            let rows = s.rows.iter().flat_map(|r| match r {
                                ListRow::One(m) => vec![page_text::row(m)],
                                ListRow::Fold(_, ms) => ms.iter().map(page_text::row).collect(),
                            });
                            page = page.list(&s.label, rows);
                        }
                        return blocks(page, &self.history(cx).iter().collect::<Vec<_>>());
                    }
                    Mode::Load => self.load_state(cx),
                    Mode::Week => self.week_state(cx),
                };
                states.iter().fold(page, |page, s| {
                    let rows = s["rows"].as_array().into_iter().flatten();
                    page.list(
                        s["label"].as_str().unwrap_or_default(),
                        rows.filter_map(Value::as_str).map(str::to_owned),
                    )
                })
            }
        }
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let view = match &self.view {
            View::List => json!({ "kind": "list" }),
            View::Meeting(k) => {
                let m = self.find(k, cx);
                json!({
                    "kind": "meeting",
                    "key": k,
                    "title": m.as_ref().map(crate::hub::rows::meeting_title),
                    "state": m.as_ref().map(|m| rules::meeting_state(m, now_ms()).name()),
                    "notes": self.notes.text(cx),
                    "transcript": self.transcript_open.then(|| match self.transcript.as_ref().map(|t| &t.1) {
                        Some(Transcript::Text(Some(t))) => json!(t.len()),
                        Some(Transcript::Text(None)) => json!("none"),
                        Some(Transcript::Failed(e)) => json!(e),
                        _ => json!("loading"),
                    }),
                })
            }
            View::Series { profile, title } => json!({ "kind": "series", "profile": profile, "title": title }),
            View::Person(name) => json!({ "kind": "person", "name": name }),
            View::All => json!({
                "kind": "all",
                "query": self.query(cx),
                "show": self.all.show.label(now_ms()),
                "dates": self.all.dating.is_some(),
                "rows": self.all_state(cx),
            }),
            View::Said(k) => json!({ "kind": "said", "key": k }),
            View::Decisions => json!({ "kind": "decisions" }),
            View::AllDecisions => json!({ "kind": "all-decisions", "query": self.decisions.read(cx).value() }),
            View::Changed(k, said) => json!({ "kind": "changed", "key": k, "said": said }),
            View::Occurrences { profile, title } => {
                json!({ "kind": "occurrences", "profile": profile, "title": title })
            }
        };
        let block = |b: &Block| {
            json!({
                "label": b.label,
                "rows": b.lines.iter().map(|l| format!("{} | {}", l.label, l.meta)).collect::<Vec<_>>(),
            })
        };
        let blocks: Vec<Value> = match &self.view {
            View::List if self.mode == Mode::List => self.history(cx).iter().map(block).collect(),
            View::List if self.mode == Mode::Load => self.load_state(cx),
            View::List => self.week_state(cx),
            View::Person(name) => {
                let who = self.person_of(name, cx);
                who.between.iter().chain([&who.claims]).map(block).collect()
            }
            _ => Vec::new(),
        };
        let sections: Vec<Value> = if self.view == View::List && self.mode == Mode::List {
            self.rows(cx)
                .iter()
                .map(|s| {
                    json!({
                        "label": s.label,
                        "rows": s.rows.iter().map(|r| match r {
                            ListRow::One(m) => crate::hub::rows::meeting_title(m),
                            ListRow::Fold(_, rs) => rules::fold_label(rs.len()),
                        }).collect::<Vec<_>>(),
                    })
                })
                .collect()
        } else {
            Vec::new()
        };
        json!({
            "view": view,
            "mode": self.mode.label(),
            "blocks": blocks,
            "topics": self.topics.list.iter().map(|t| &t.name).collect::<Vec<_>>(),
            "on": self.topics.on,
            "sections": sections,
            "cursor": self.cursor,
            "note": self.note.text,
            "undo": self.note.can_undo(),
            "heard": self.heard.read(cx).hits(&self.words(cx)).len(),
            "unheard": self.heard.read(cx).failed,
            "typed": { "action": self.action.text(cx), "point": self.point.text(cx) },
        })
    }
}
