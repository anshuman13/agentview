// The Decisions mode of the Meetings page: what the meetings decided, one group per meeting under time headings, with a
// search, a person and a series. An older decision says which later one of its series may have changed it.
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::button::Button;
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::load::monday;
use super::rules::{
    Decision, attends, decision_log, display_name, first_name, people_of, same_name, series_title, shares_guests,
};
use super::text::decisions_markdown;
use super::{Meetings, View};
use crate::hub::long::{LongList, card_row, in_column};
use crate::hub::memo::Memo;
use crate::hub::menu::{self, Entry};
use crate::hub::now_ms;
use crate::hub::rows::{deleted, key, meeting_title};
use crate::hub::tasks::actions::Deed;
use crate::hub::tasks::search::{match_hits, parse_query};
use crate::hub::time::{day, day_start, local, week_day};
use crate::hub::undo::Change;
use crate::hub::wiki::claims::{DecisionKey, decision_key, may_change, state, title_words};
use crate::hub::wiki::never_store::never_store;
use crate::hub::wiki::rules::{new_fact, new_page, next_sort, page_title, sections};
use crate::theme::kit::Tip as _;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::workspace::files::char_ranges;

// How long the decision a meeting was opened at stays marked.
const MARKED: Duration = Duration::from_secs(2);
// A longer series name is cut on its button.
const SERIES_CHARS: usize = 24;

// The later decision that may have changed one, and its meeting by row key.
#[derive(Debug, Clone, PartialEq)]
pub struct Newer {
    pub meeting: String,
    pub text: String,
    pub at: i64,
}

pub struct Said {
    pub text: String,
    low: String,
    pub newer: Option<Newer>,
}

// The decisions of one meeting.
pub struct Group {
    // The time heading it stands under.
    pub time: String,
    pub key: String,
    pub meeting: Row,
    pub title: String,
    pub at: i64,
    people: Vec<String>,
    series: String,
    // The title and the people in lower case: a word in them is in every decision of the meeting.
    hay: String,
    pub said: Vec<Said>,
}

fn time_label(at: i64, now: i64) -> String {
    if at >= monday(now, 0) {
        return "This week".into();
    }
    if at >= monday(now, 1) {
        return "Last week".into();
    }
    let day = local(at);
    let form = if day.year() == local(now).year() { "%B" } else { "%B %Y" };
    day.strftime(form).to_string()
}

fn series_key(title: &str) -> String {
    let series = series_title(title);
    if series.is_empty() {
        title.trim().to_lowercase()
    } else {
        series
    }
}

// Newest meeting first.
pub fn groups(meetings: &[Row], now: i64) -> Vec<Group> {
    let mut out: Vec<Group> = Vec::new();
    for d in decision_log(meetings) {
        let k = key(&d.meeting);
        let said = Said {
            low: d.text.to_lowercase(),
            text: d.text,
            newer: None,
        };
        match out.last_mut() {
            Some(g) if g.key == k => g.said.push(said),
            _ => {
                let title = meeting_title(&d.meeting);
                let people: Vec<String> = people_of(&d.meeting).iter().map(|p| display_name(p)).collect();
                out.push(Group {
                    time: time_label(d.at, now),
                    key: k,
                    at: d.at,
                    series: series_key(text(&d.meeting, "title")),
                    hay: format!("{title} {}", people.join(" ")).to_lowercase(),
                    title,
                    people,
                    meeting: d.meeting,
                    said: vec![said],
                });
            }
        }
    }
    mark_changed(&mut out);
    out
}

// Finds for each decision the newest later one of its series that the Library's drift rule would hold against it.
fn mark_changed(groups: &mut [Group]) {
    let mut series: HashMap<(String, String), Vec<usize>> = HashMap::new();
    for (i, g) in groups.iter().enumerate().filter(|(_, g)| !g.series.is_empty()) {
        let of = (text(&g.meeting, "profile").to_string(), g.series.clone());
        series.entry(of).or_default().push(i);
    }
    let keys: Vec<Vec<DecisionKey>> = groups
        .iter()
        .map(|g| g.said.iter().map(|s| decision_key(&s.text, &g.title)).collect())
        .collect();
    let mut found: Vec<(usize, usize, Newer)> = Vec::new();
    for ((_, name), members) in &series {
        let title = title_words(name);
        for (n, &old) in members.iter().enumerate() {
            for (j, own) in keys[old].iter().enumerate() {
                let newer = members[..n].iter().find_map(|&i| {
                    let (g, was) = (&groups[i], &groups[old]);
                    if g.at <= was.at {
                        return None;
                    }
                    let hit = keys[i].iter().position(|k| may_change(k, &own.words, &title))?;
                    shares_guests(&g.people, &was.people).then(|| Newer {
                        meeting: g.key.clone(),
                        text: g.said[hit].text.clone(),
                        at: g.at,
                    })
                });
                found.extend(newer.map(|newer| (old, j, newer)));
            }
        }
    }
    for (i, j, newer) in found {
        groups[i].said[j].newer = Some(newer);
    }
}

// A meeting by its place among the groups, with the places of its decisions that are shown.
pub type Kept = (usize, Vec<usize>);

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Narrow {
    pub query: String,
    // Empty is everyone.
    pub person: String,
    pub series: Option<String>,
    // Leaves out the decisions a later one may have changed.
    pub hide_changed: bool,
}

// The groups that have a hit, by index, each with its decisions that show.
pub fn narrow(groups: &[Group], by: &Narrow) -> Vec<Kept> {
    let q = parse_query(&by.query);
    let words: Vec<String> = q.words.into_iter().chain(q.tags).chain(q.people).collect();
    let mut out = Vec::new();
    for (i, g) in groups.iter().enumerate() {
        let with = by.person.is_empty() || g.people.iter().any(|p| same_name(p, &by.person));
        if !with || by.series.as_ref().is_some_and(|s| *s != g.series) {
            continue;
        }
        let rest: Vec<&String> = words.iter().filter(|w| !g.hay.contains(w.as_str())).collect();
        let said: Vec<usize> = (0..g.said.len())
            .filter(|&j| {
                let s = &g.said[j];
                !(by.hide_changed && s.newer.is_some()) && rest.iter().all(|w| s.low.contains(w.as_str()))
            })
            .collect();
        if !said.is_empty() {
            out.push((i, said));
        }
    }
    out
}

// The decisions with every word in them or in their meeting's title, of meetings with every person: the group and the
// decision by index, newest first.
pub fn with_words(groups: &[Group], words: &[String], people: &[String]) -> Vec<(usize, usize)> {
    if words.is_empty() && people.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for (i, g) in groups.iter().enumerate().filter(|(_, g)| attends(&g.meeting, people)) {
        let title = g.title.to_lowercase();
        let rest: Vec<&String> = words.iter().filter(|w| !title.contains(w.as_str())).collect();
        let hit = |j: &usize| rest.iter().all(|w| g.said[*j].low.contains(w.as_str()));
        out.extend((0..g.said.len()).filter(hit).map(|j| (i, j)));
    }
    out
}

// The decisions of these meetings: the group and the decision by index, newest meeting first.
pub fn decided_in(groups: &[Group], meetings: &[Row]) -> Vec<(usize, usize)> {
    let keys: HashSet<String> = meetings.iter().map(key).collect();
    let own = groups.iter().enumerate().filter(|(_, g)| keys.contains(&g.key));
    own.flat_map(|(i, g)| (0..g.said.len()).map(move |j| (i, j))).collect()
}

// "Ada, Grace +1".
pub(super) fn who(people: &[String]) -> String {
    let two: Vec<String> = people.iter().take(2).map(|p| first_name(p)).collect();
    match people.len() {
        n if n > 2 => format!("{} +{}", two.join(", "), n - 2),
        _ => two.join(", "),
    }
}

fn low_words(t: &str) -> Vec<String> {
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

// Proposes the decision as a claim on the Library page its text or its meeting names, the longest title first. Without
// one it proposes a page with the meeting's name too.
pub fn to_library(said: &str, m: &Row, pages: &[Row], now: i64) -> Deed {
    let (title, profile) = (meeting_title(m), text(m, "profile"));
    let hay = low_words(&format!("{title} {said}"));
    let kept = |p: &&Row| !deleted(p) && matches!(state(p), None | Some("live" | "proposed"));
    let named = pages
        .iter()
        .filter(|p| kept(p) && text(p, "profile") == profile)
        .filter_map(|p| {
            let words = low_words(text(p, "title"));
            let all = !words.is_empty() && words.iter().all(|w| hay.contains(w));
            all.then_some((words.len(), p))
        })
        .max_by_key(|(n, _)| *n);
    let mut changes = Vec::new();
    let (page, name) = if let Some((_, p)) = named {
        (text(p, "id").to_string(), page_title(p))
    } else {
        let id = uuid::Uuid::new_v4().to_string();
        let page = new_page(id.clone(), &title, next_sort(&sections(pages)), profile, now);
        changes.push(Change::added("pages", page, json!({ "state": "proposed" })));
        (id, title.clone())
    };
    let mut source = json!({ "kind": "meeting", "label": title });
    let url = text(m, "calendar_url");
    if url.starts_with("https://") {
        source["url"] = json!(url);
    }
    let fact = new_fact(uuid::Uuid::new_v4().to_string(), said, Some(&page), profile, now);
    let sources = json!([source]).to_string();
    changes.push(Change::added("facts", fact, json!({ "sources": sources })));
    Deed {
        said: format!("Proposed on {name}"),
        changes,
    }
}

// What the page derives from all meetings: the groups and the choices of its two menus.
pub struct Log {
    pub groups: Vec<Group>,
    people: Vec<String>,
    // Each series by its key, with the title of its newest meeting.
    series: Vec<(String, String)>,
}

impl Log {
    fn new(meetings: &[Row], now: i64) -> Self {
        let groups = groups(meetings, now);
        let mut people: Vec<String> = Vec::new();
        let mut series: Vec<(String, String)> = Vec::new();
        for g in &groups {
            for p in &g.people {
                if !people.iter().any(|q| q.to_lowercase() == p.to_lowercase()) {
                    people.push(p.clone());
                }
            }
            if !series.iter().any(|(k, _)| *k == g.series) {
                series.push((g.series.clone(), g.title.clone()));
            }
        }
        people.sort_by_key(|p| p.to_lowercase());
        series.sort_by_key(|(_, title)| title.to_lowercase());
        Self { groups, people, series }
    }

    // The meetings of a stretch of time, by their place in `groups`.
    pub fn within(&self, from: i64, to: i64) -> Vec<usize> {
        let inside = |i: &usize| (from..to).contains(&self.groups[*i].at);
        (0..self.groups.len()).filter(inside).collect()
    }
}

// What the mode keeps while a meeting is open or another mode shows.
pub struct Decisions {
    search: Entity<InputState>,
    // The choices without the query, which is in the field.
    by: Narrow,
    pub list: LongList,
    log: Memo<(u64, i64), Log>,
    shown: Memo<((u64, i64), Narrow), Vec<Kept>>,
    _sub: Subscription,
}

impl Decisions {
    pub fn new(window: &mut Window, cx: &mut Context<Meetings>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search decisions"));
        let sub = cx.subscribe(&search, |p: &mut Meetings, _, ev: &InputEvent, cx| {
            if let InputEvent::Change = ev {
                p.log_changed(cx);
            }
        });
        Self {
            search,
            by: Narrow::default(),
            list: LongList::default(),
            log: Memo::default(),
            shown: Memo::default(),
            _sub: sub,
        }
    }

    fn now_by(&self, cx: &App) -> Narrow {
        Narrow {
            query: self.search.read(cx).value().trim().to_string(),
            ..self.by.clone()
        }
    }

    // Whether Escape has something to clear.
    pub fn narrowed(&self, cx: &App) -> bool {
        let by = self.now_by(cx);
        !by.query.is_empty() || !by.person.is_empty() || by.series.is_some()
    }
}

// A line of one of the two menus.
struct Choice {
    label: String,
    on: bool,
    // Whether a separator stands above it.
    apart: bool,
    set: Rc<dyn Fn(&mut Narrow)>,
}

#[derive(Clone, Copy)]
enum Item {
    Time(usize),
    Head(usize),
    // A decision of a group, and whether it is the first and the last that shows.
    Said(usize, usize, bool, bool),
    Empty,
    NoHit,
}

pub(super) fn said_key(g: &Group, j: usize) -> String {
    format!("{}#{j}", g.key)
}

fn marked(s: &str, query: &str, c: &Colors) -> StyledText {
    let marks = char_ranges(s, &match_hits(s, query), c.accent);
    StyledText::new(s.to_string()).with_highlights(marks)
}

impl Meetings {
    pub(super) fn log(&self, cx: &App) -> Rc<Log> {
        let (hub, now) = (self.hub.read(cx), now_ms());
        self.decisions
            .log
            .get((hub.rev, day_start(now)), || Log::new(hub.rows("meetings"), now))
    }

    fn log_shown(&self, cx: &App) -> Rc<Vec<Kept>> {
        let by = self.decisions.now_by(cx);
        let at = (self.hub.read(cx).rev, day_start(now_ms()));
        self.decisions
            .shown
            .get((at, by.clone()), || narrow(&self.log(cx).groups, &by))
    }

    // The keys of the decisions in screen order, for the cursor.
    pub(super) fn log_keys(&self, cx: &App) -> Vec<String> {
        let log = self.log(cx);
        let shown = self.log_shown(cx);
        let of = |(i, said): &Kept| {
            let g = &log.groups[*i];
            said.iter().map(|&j| said_key(g, j)).collect::<Vec<_>>()
        };
        shown.iter().flat_map(of).collect()
    }

    fn log_changed(&mut self, cx: &mut Context<Self>) {
        self.cursor = None;
        self.decisions.list.top();
        cx.notify();
    }

    pub(super) fn clear_log(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.decisions.search.update(cx, |i, cx| i.set_value("", window, cx));
        self.decisions.by.person.clear();
        self.decisions.by.series = None;
        self.log_changed(cx);
    }

    pub(super) fn search_log(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // Without decisions there is no field to focus.
        if !self.log(cx).groups.is_empty() {
            self.decisions.search.update(cx, |i, cx| i.focus(window, cx));
        }
    }

    // Opens a meeting at one of its decisions, which is marked for a moment.
    pub fn open_decision(&mut self, k: String, said: String, window: &mut Window, cx: &mut Context<Self>) {
        self.go(View::Meeting(k), window, cx);
        self.page.ask_part();
        self.mark(said, cx);
    }

    // Marks a line of the open meeting for a moment.
    pub(super) fn mark(&mut self, line: String, cx: &mut Context<Self>) {
        let fade = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(MARKED).await;
            let _ = this.update(cx, |p, cx| {
                p.marked = None;
                cx.notify();
            });
        });
        self.marked = Some((line, fade));
    }

    pub(super) fn open_log_key(&mut self, k: &str, window: &mut Window, cx: &mut Context<Self>) {
        let log = self.log(cx);
        let said = k.rsplit_once('#').and_then(|(of, j)| {
            let g = log.groups.iter().find(|g| g.key == of)?;
            Some((g, g.said.get(j.parse::<usize>().ok()?)?))
        });
        if let Some((g, s)) = said {
            self.open_decision(g.key.clone(), s.text.clone(), window, cx);
        }
    }

    fn copy_log(&mut self, cx: &mut Context<Self>) {
        let log = self.log(cx);
        let mut rows: Vec<Decision> = Vec::new();
        for (i, said) in self.log_shown(cx).iter() {
            let g = &log.groups[*i];
            rows.extend(said.iter().map(|&j| Decision {
                meeting: g.meeting.clone(),
                text: g.said[j].text.clone(),
                at: g.at,
            }));
        }
        self.copy(decisions_markdown(&rows), "Decisions", cx);
    }

    fn add_to_library(&mut self, said: &str, m: &Row, cx: &mut Context<Self>) {
        if let Some(kind) = never_store(said) {
            return self.say(format!("Not saved: it contains {kind}"), cx);
        }
        let deed = to_library(said, m, self.hub.read(cx).rows("pages"), now_ms());
        self.run(deed, cx);
    }

    fn log_menu(&self, g: &Group, said: &str, cx: &Context<Self>) -> Rc<Vec<Entry>> {
        let (words, k) = (said.to_string(), g.key.clone());
        let copy = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| p.copy(words.clone(), "Decision", cx);
        let open = move |p: &mut Self, window: &mut Window, cx: &mut Context<Self>| {
            p.go(View::Meeting(k.clone()), window, cx);
        };
        let (words, m) = (said.to_string(), g.meeting.clone());
        let add = move |p: &mut Self, _: &mut Window, cx: &mut Context<Self>| p.add_to_library(&words, &m, cx);
        Rc::new(vec![
            self.entry("Copy", "copy", copy, cx),
            self.entry("Open meeting", "arrow-right", open, cx),
            self.entry("Add to Library", "book", add, cx),
        ])
    }

    fn log_pick(
        &self,
        id: &'static str,
        label: String,
        choices: Vec<Choice>,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let me = cx.entity().downgrade();
        Button::new(id)
            .label(label)
            .outline()
            .dropdown_caret(true)
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                choices.iter().fold(m.max_h(px(420.)).scrollable(true), |m, choice| {
                    let (me, set) = (me.clone(), choice.set.clone());
                    let m = if choice.apart { m.separator() } else { m };
                    m.item(
                        PopupMenuItem::new(choice.label.clone())
                            .checked(choice.on)
                            .on_click(move |_, _, cx| {
                                let _ = me.update(cx, |p, cx| {
                                    set(&mut p.decisions.by);
                                    p.log_changed(cx);
                                });
                            }),
                    )
                })
            })
    }

    fn person_choice(&self, log: &Log, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let now = &self.decisions.by.person;
        let choice = |label: &str, person: String| Choice {
            label: label.to_string(),
            on: *now == person,
            apart: false,
            set: Rc::new(move |by: &mut Narrow| by.person.clone_from(&person)),
        };
        let mut choices = vec![choice("Everyone", String::new())];
        choices.extend(log.people.iter().map(|p| choice(p, p.clone())));
        let label = if now.is_empty() { "Everyone" } else { now.as_str() };
        self.log_pick("decisions-person", label.to_string(), choices, cx)
    }

    fn series_choice(&self, log: &Log, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let by = &self.decisions.by;
        let choice = |label: &str, series: Option<String>| Choice {
            label: label.to_string(),
            on: by.series == series,
            apart: series.is_none(),
            set: Rc::new(move |by: &mut Narrow| by.series.clone_from(&series)),
        };
        let mut choices = vec![
            Choice {
                label: "Hide changed".into(),
                on: by.hide_changed,
                apart: false,
                set: Rc::new(|by: &mut Narrow| by.hide_changed = !by.hide_changed),
            },
            choice("All meetings", None),
        ];
        choices.extend(log.series.iter().map(|(k, title)| choice(title, Some(k.clone()))));
        let chosen = by.series.as_ref().map(|k| {
            let title = log.series.iter().find(|s| s.0 == *k).map_or(k, |s| &s.1);
            if title.chars().count() > SERIES_CHARS {
                let cut: String = title.chars().take(SERIES_CHARS).collect();
                format!("{}\u{2026}", cut.trim_end())
            } else {
                title.clone()
            }
        });
        let label = chosen.unwrap_or_else(|| "All meetings".into());
        self.log_pick("decisions-series", label, choices, cx)
    }

    fn log_head(&self, log: &Log, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let head = div().flex().flex_col().gap(tokens::SPACE_12).child(self.title_el(cx));
        if log.groups.is_empty() {
            return head;
        }
        let some = !self.log_shown(cx).is_empty();
        let copy = some.then(|| {
            kit::icon_button("decisions-copy", "copy", &c)
                .tip("Copy as Markdown")
                .on_click(cx.listener(|p, _, _, cx| p.copy_log(cx)))
        });
        let search = kit::search(&self.decisions.search, &c).flex_1();
        let people = self.person_choice(log, cx);
        let series = self.series_choice(log, cx);
        head.child(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(search)
                .child(people)
                .child(series)
                .children(copy),
        )
    }

    // The meeting's name, day and people over its decisions.
    pub(super) fn log_group(&self, g: &Group, query: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let (day, people) = (week_day(g.at, now_ms()), who(&g.people));
        let before = if people.is_empty() {
            day
        } else {
            format!("{day} \u{b7} ")
        };
        let marks = char_ranges(&people, &match_hits(&people, query), c.accent);
        let marks: Vec<_> = marks
            .into_iter()
            .map(|(at, style)| (at.start + before.len()..at.end + before.len(), style))
            .collect();
        let meta = StyledText::new(format!("{before}{people}")).with_highlights(marks);
        let k = g.key.clone();
        div()
            .id(SharedString::from(format!("decisions-of-{}", g.key)))
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .min_h(px(24.))
            .px(tokens::SPACE_4)
            .rounded(tokens::R_ROW)
            .cursor_pointer()
            .hover(|d| d.bg(c.card_hover))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(marked(&g.title, query, &c)),
            )
            .child(
                div()
                    .flex_none()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(meta),
            )
            .when(g.people.len() > 2, |d| d.tip(g.people.join(", ")))
            .on_click(cx.listener(move |p, _, window, cx| p.go(View::Meeting(k.clone()), window, cx)))
    }

    fn newer_el(&self, id: &str, newer: &Newer, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let to = newer.clone();
        div()
            .id(SharedString::from(format!("newer-{id}")))
            .flex()
            .gap(tokens::SPACE_4)
            .text_size(tokens::TEXT_SMALL)
            .cursor_pointer()
            .child(
                div()
                    .flex_none()
                    .text_color(c.fg_muted)
                    .child(format!("Maybe changed {}:", day(newer.at, now_ms()))),
            )
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_color(c.accent)
                    .child(newer.text.clone()),
            )
            .on_click(cx.listener(move |p, _, window, cx| {
                cx.stop_propagation();
                p.open_decision(to.meeting.clone(), to.text.clone(), window, cx);
            }))
    }

    pub(super) fn log_row(
        &self,
        g: &Group,
        j: usize,
        (first, last): (bool, bool),
        query: &str,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let c = Theme::of(cx).c;
        let (id, s) = (said_key(g, j), &g.said[j]);
        let entries = self.log_menu(g, &s.text, cx);
        let newer = s.newer.as_ref().map(|n| self.newer_el(&id, n, &c, cx));
        let at = id.clone();
        let chosen = self.view == View::List && self.cursor.as_ref() == Some(&id);
        let row = self
            .stop(kit::row(SharedString::from(id.clone()), &c), cx)
            .when(chosen, |d| kit::at(d, Some(&self.focus), &c))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(tokens::SPACE_2)
                    .child(
                        div()
                            .line_clamp(3)
                            .text_ellipsis()
                            .text_color(if s.newer.is_some() { c.fg_muted } else { c.fg_strong })
                            .child(marked(&s.text, query, &c)),
                    )
                    .children(newer),
            )
            .child(menu::button(&id, entries.clone()))
            .on_click(cx.listener(move |p, _, window, cx| {
                p.cursor = Some(at.clone());
                p.open_log_key(&at, window, cx);
            }));
        let row = card_row(row.into_any_element(), first, last, Some(kit::ROW_PAD), &c);
        menu::on_right_click(&id, row, entries)
    }

    fn no_hit(&self, query: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let said = if query.is_empty() {
            "No decision matches".to_string()
        } else {
            format!("No decision matches '{query}'")
        };
        let clear = kit::button("decisions-clear", "Clear", &c)
            .on_click(cx.listener(|p, _, window, cx| p.clear_log(window, cx)));
        kit::card(&c)
            .flex_row()
            .items_center()
            .gap(tokens::SPACE_12)
            .min_h(px(64.))
            .px(kit::ROW_PAD)
            .child(div().flex_1().min_w_0().text_color(c.fg_muted).child(said))
            .child(clear)
    }

    pub(super) fn log_view(&self, cx: &mut Context<Self>) -> Div {
        let log = self.log(cx);
        let shown = self.log_shown(cx);
        let query = self.decisions.now_by(cx).query;
        let mut items: Vec<Item> = Vec::new();
        let mut rows: Vec<(String, Option<FocusHandle>)> = Vec::new();
        let mut cursor = None;
        let mut time = "";
        for (i, said) in shown.iter() {
            let g = &log.groups[*i];
            if g.time != time {
                time = &g.time;
                items.push(Item::Time(*i));
                rows.push((format!("time:{time}"), None));
            }
            items.push(Item::Head(*i));
            rows.push((format!("head:{}", g.key), None));
            for (n, &j) in said.iter().enumerate() {
                let k = said_key(g, j);
                if self.cursor.as_ref() == Some(&k) {
                    cursor = Some(items.len());
                }
                items.push(Item::Said(*i, j, n == 0, n + 1 == said.len()));
                rows.push((k, None));
            }
        }
        if items.is_empty() {
            let none = log.groups.is_empty();
            let (item, k) = if none {
                (Item::Empty, "empty")
            } else {
                (Item::NoHit, "no-hit")
            };
            items.push(item);
            rows.push((k.to_string(), None));
        }
        let head = self.log_head(&log, cx);
        self.decisions.list.set(rows, cursor);
        let list = self
            .decisions
            .list
            .view(cx.processor(move |p: &mut Self, i: usize, _, cx| {
                let c = Theme::of(cx).c;
                let el = match items[i] {
                    Item::Time(g) => {
                        let above = if i == 0 { tokens::SPACE_4 } else { px(28.) };
                        in_column(kit::section(log.groups[g].time.clone(), &c), above)
                    }
                    Item::Head(g) => {
                        let above = if matches!(items[i - 1], Item::Time(_)) {
                            tokens::SPACE_4
                        } else {
                            tokens::SPACE_16
                        };
                        in_column(p.log_group(&log.groups[g], &query, cx), above)
                    }
                    Item::Said(g, j, first, last) => {
                        let above = if first { tokens::SPACE_8 } else { px(0.) };
                        in_column(p.log_row(&log.groups[g], j, (first, last), &query, cx), above)
                    }
                    Item::Empty => in_column(
                        p.hub.read(cx).empty_state(
                            "checklist",
                            "No decisions yet",
                            "Decisions from your meeting summaries appear here.",
                            &c,
                        ),
                        tokens::SPACE_4,
                    ),
                    Item::NoHit => in_column(p.no_hit(&query, cx), tokens::SPACE_4),
                };
                el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
            }));
        kit::held(head, list)
    }

    // The shown groups, for the test bridge.
    pub(super) fn log_state(&self, cx: &App) -> Vec<Value> {
        let log = self.log(cx);
        let row = |s: &Said| match &s.newer {
            Some(n) => format!("{} | Maybe changed: {}", s.text, n.text),
            None => s.text.clone(),
        };
        self.log_shown(cx)
            .iter()
            .map(|(i, said)| {
                let g = &log.groups[*i];
                json!({
                    "time": g.time,
                    "label": g.title,
                    "rows": said.iter().map(|&j| row(&g.said[j])).collect::<Vec<_>>(),
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use hubstore::sync::{Row, text};
    use serde_json::json;

    use super::{Group, Narrow, decided_in, groups, narrow, to_library, who};
    use crate::hub::meetings::rules::series_meetings;
    use crate::hub::time::parse;
    use crate::hub::wiki::rules::new_page;

    // A Tuesday.
    fn now() -> i64 {
        parse("2026-12-22T12:00:00").unwrap()
    }

    fn meeting(id: &str, title: &str, at: &str, people: &[&str], decisions: &[&str]) -> Row {
        let row = json!({
            "id": id, "profile": "work", "deleted": 0, "title": title, "starts_at": parse(at).unwrap(),
            "people": json!(people).to_string(), "decisions": json!(decisions).to_string(),
        });
        row.as_object().unwrap().clone()
    }

    fn ids(groups: &[Group]) -> Vec<&str> {
        groups.iter().map(|g| text(&g.meeting, "id")).collect()
    }

    const TEAM: [&str; 3] = ["Ada Lovelace", "grace.hopper@example.com", "Alan Turing"];

    #[test]
    fn decisions_stand_by_meeting_under_their_time() {
        let sync = "Weekly platform sync";
        let ms = [
            meeting("nov", sync, "2026-11-30T10:00:00", &TEAM, &["d"]),
            meeting("sun", sync, "2026-12-20T10:00:00", &TEAM, &["b"]),
            meeting("mon", sync, "2026-12-21T10:00:00", &TEAM, &["a1", " ", "a2"]),
            meeting("early", sync, "2026-12-13T10:00:00", &TEAM, &["c"]),
            meeting("old", sync, "2025-11-30T10:00:00", &TEAM, &["e"]),
            meeting("none", sync, "2026-12-21T12:00:00", &TEAM, &[]),
        ];
        let got = groups(&ms, now());
        assert_eq!(ids(&got), ["mon", "sun", "early", "nov", "old"]);
        let times: Vec<&str> = got.iter().map(|g| g.time.as_str()).collect();
        assert_eq!(
            times,
            ["This week", "Last week", "December", "November", "November 2025"]
        );
        let said: Vec<&str> = got[0].said.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(said, ["a1", "a2"]);
        assert_eq!(who(&got[0].people), "Ada, Grace +1");
    }

    #[test]
    fn search_person_and_series_narrow_together() {
        let ms = [
            meeting(
                "sync",
                "Platform sync",
                "2026-12-21T10:00:00",
                &TEAM,
                &["Freeze deploys", "Buy a database"],
            ),
            meeting(
                "shops",
                "Store rollout",
                "2026-12-20T10:00:00",
                &["Ada Lovelace"],
                &["Freeze the list"],
            ),
        ];
        let log = groups(&ms, now());
        let got = |query: &str, person: &str, series: Option<&str>| {
            let by = Narrow {
                query: query.into(),
                person: person.into(),
                series: series.map(str::to_string),
                hide_changed: false,
            };
            narrow(&log, &by)
        };
        assert_eq!(got("freeze", "", None), [(0, vec![0]), (1, vec![0])]);
        // A title or a person keeps all decisions of the meeting, and the words can be spread over all three.
        assert_eq!(got("PLATFORM", "", None), [(0, vec![0, 1])]);
        assert_eq!(got("hopper database", "", None), [(0, vec![1])]);
        assert_eq!(got("freeze", "Grace Hopper", None), [(0, vec![0])]);
        assert_eq!(got("freeze", "Ada Lovelace", Some("store rollout")), [(1, vec![0])]);
        assert!(got("freeze", "Grace Hopper", Some("store rollout")).is_empty());
        assert!(got("printer", "", None).is_empty());
    }

    #[test]
    fn a_later_decision_of_the_series_may_change_one() {
        let old = "Move the nightly import to 03:00";
        let new = "Start the nightly import at 01:30";
        let at = |day: u8| format!("2026-12-{day:02}T10:00:00");
        // What the older decision says of the newer one, for another title, day or guests of the newer meeting.
        let newer = |title: &str, day: u8, people: &[&str]| {
            let ms = [
                meeting("old", "Platform sync 1", &at(14), &TEAM, &["Buy a printer", old]),
                meeting("new", title, &at(day), people, &[new]),
            ];
            let log = groups(&ms, now());
            assert!(log.iter().all(|g| g.key != "work:new" || g.said[0].newer.is_none()));
            let g = log.iter().find(|g| g.key == "work:old").unwrap();
            assert_eq!(g.said[0].newer, None);
            let shown: usize = narrow(
                &log,
                &Narrow {
                    hide_changed: true,
                    ..Default::default()
                },
            )
            .iter()
            .map(|(_, said)| said.len())
            .sum();
            assert_eq!(shown, if g.said[1].newer.is_some() { 2 } else { 3 });
            g.said[1].newer.as_ref().map(|n| (n.meeting.clone(), n.text.clone()))
        };
        assert_eq!(
            newer("Platform sync 2", 21, &TEAM),
            Some(("work:new".into(), new.into()))
        );
        assert_eq!(newer("Import review", 21, &TEAM), None);
        assert_eq!(newer("Platform sync 2", 14, &TEAM), None);
        assert_eq!(newer("Platform sync 2", 21, &["Mary Shaw"]), None);
    }

    #[test]
    fn a_series_page_has_only_its_own_decisions() {
        let (sync, at) = ("Platform sync", |day: u8| format!("2026-12-{day:02}T10:00:00"));
        let mut home = [
            meeting("home-1", sync, &at(14), &TEAM, &["Paint the shed"]),
            meeting("home-2", sync, &at(21), &TEAM, &["Buy paint"]),
        ];
        for m in &mut home {
            m.insert("profile".into(), json!("home"));
        }
        let mut ms = vec![
            meeting("old", sync, &at(14), &TEAM, &["Freeze deploys"]),
            meeting(
                "new",
                "Platform sync 2",
                &at(21),
                &TEAM,
                &["Buy a database", "Drop the printers"],
            ),
            meeting("other", "Store rollout", &at(18), &TEAM, &["Call every shop"]),
            meeting("other-2", "Store rollout", &at(11), &TEAM, &["Start small"]),
        ];
        ms.extend(home);
        let log = groups(&ms, now());
        let said = |profile: &str, title: &str| -> Vec<&str> {
            let members = series_meetings(&ms, profile, title, now());
            let own = decided_in(&log, &members);
            own.iter().map(|&(i, j)| log[i].said[j].text.as_str()).collect()
        };
        assert_eq!(
            said("work", "platform sync"),
            ["Buy a database", "Drop the printers", "Freeze deploys"]
        );
        assert_eq!(said("home", "platform sync"), ["Buy paint", "Paint the shed"]);
    }

    #[test]
    fn a_decision_goes_to_the_page_it_names() {
        let page = |id: &str, title: &str| new_page(id.into(), title, 1., "work", 0);
        let m = meeting("m", "Platform sync", "2026-12-21T10:00:00", &TEAM, &[]);
        let pages = [
            page("short", "Import"),
            page("long", "Nightly import"),
            page("part", "Form"),
        ];
        let on = |said: &str| to_library(said, &m, &pages, now());
        let deed = on("Start the nightly import at 01:30");
        assert_eq!(deed.said, "Proposed on Nightly import");
        assert_eq!(deed.changes.len(), 1);
        assert_eq!(text(&deed.changes[0].row, "page_id"), "long");
        // Without a page for it, one with the meeting's name is proposed too.
        let deed = on("Buy a printer");
        let tables: Vec<&str> = deed.changes.iter().map(|c| c.table).collect();
        assert_eq!(tables, ["pages", "facts"]);
        assert_eq!(text(&deed.changes[1].row, "page_id"), text(&deed.changes[0].row, "id"));
    }
}
