// The hub Search page over the hub copy: one field over tasks and notes, meetings, their decisions, transcripts (asked of
// the hub), the Library and Routines. Blank, it shows the recent searches; with a query, scope tabs with counts and up to 5 hits per
// group (Show all scopes to one group, 50 at a time). Up and Down move in the hits, also from the field, and Enter opens
// the marked one or the first; / or Escape goes back to the field.
pub mod recent;
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use std::collections::HashMap;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use super::Hub;
use super::heard::Heard;
use super::meetings::decisions;
use super::memo::Memo;
use crate::hub::tasks::search::parse_query;
use crate::page_text::PageText;
use crate::shell::history::{Spot, Top};
use crate::theme::in_view::Reveal;
use crate::time::{day_start, now_ms};
use recent::Recents;
use rules::{Data, Group, Hit, Kind, Results, SCOPE_PAGE, search_all, transcript_hits};

actions!(hub_search, [NextHit, PrevHit, OpenHit, FocusField]);

const CONTEXT: &str = "HubSearch";

// The field is inside the page, so letters are left to it.
const HITS_ONLY: &str = "HubSearch && !Input";

pub(super) fn bindings() -> Vec<KeyBinding> {
    vec![
        KeyBinding::new("j", NextHit, Some(HITS_ONLY)),
        KeyBinding::new("down", NextHit, Some(CONTEXT)),
        KeyBinding::new("k", PrevHit, Some(HITS_ONLY)),
        KeyBinding::new("up", PrevHit, Some(CONTEXT)),
        KeyBinding::new("enter", OpenHit, Some(CONTEXT)),
        KeyBinding::new("/", FocusField, Some(HITS_ONLY)),
        KeyBinding::new("escape", FocusField, Some(CONTEXT)),
    ]
}

pub fn init(cx: &mut App) {
    cx.bind_keys(bindings());
}

// A picked hit for the shell to open: a task, meeting, Library page or routine by profile and id.
#[derive(Clone)]
pub struct Open {
    pub kind: Kind,
    pub profile: String,
    pub id: String,
    // The words a transcript hit was found by, or the decision to open the meeting at.
    pub said: Option<String>,
}

impl EventEmitter<Open> for HubSearch {}

// One row the cursor can stand on, in the order the page draws them.
#[derive(Clone)]
pub enum Pick {
    Query(String),
    Hit(&'static str, Box<Hit>),
}

pub struct ScopeGroup {
    pub key: &'static str,
    pub label: &'static str,
    pub group: Group,
}

// The hub's stamp, the query, and the scope with its rows shown.
type Asked = ((u64, i64), String, &'static str, usize);

pub struct HubSearch {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub field: Entity<InputState>,
    scope: &'static str,
    shown: usize,
    cursor: Option<usize>,
    // The hit that was opened, for the way back.
    left: Option<usize>,
    reveal: Reveal,
    recent: Entity<Recents>,
    heard: Entity<Heard>,
    decided: Memo<(u64, i64), Vec<decisions::Group>>,
    found: Memo<Asked, Results>,
    _remembering: Option<Task<()>>,
    _subs: Vec<Subscription>,
}

impl HubSearch {
    pub fn new(hub: Entity<Hub>, recent: Entity<Recents>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field =
            cx.new(|cx| InputState::new(window, cx).placeholder("Search tasks, meetings, Library and routines"));
        let heard = cx.new(|_| Heard::new(hub.clone()));
        let subs = vec![
            cx.observe(&hub, |_, _, cx| cx.notify()),
            cx.observe(&heard, |_, _, cx| cx.notify()),
            cx.observe(&recent, |_, _, cx| cx.notify()),
            cx.subscribe(&field, |s, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    s.changed(cx);
                }
            }),
        ];
        Self {
            hub,
            focus: cx.focus_handle(),
            field,
            scope: "all",
            shown: SCOPE_PAGE,
            cursor: None,
            left: None,
            reveal: Reveal::default(),
            recent,
            heard,
            decided: Memo::default(),
            found: Memo::default(),
            _remembering: None,
            _subs: subs,
        }
    }

    pub fn query(&self, cx: &App) -> String {
        self.field.read(cx).value().to_string()
    }

    pub fn set_query(&mut self, q: String, window: &mut Window, cx: &mut Context<Self>) {
        self.field.update(cx, |i, cx| i.set_value(q, window, cx));
        self.changed(cx);
    }

    // Focuses the field, as opening the page does.
    pub fn focus_field(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.cursor = None;
        self.reveal.top();
        self.field.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn changed(&mut self, cx: &mut Context<Self>) {
        let q = self.query(cx);
        self.shown = SCOPE_PAGE;
        self.cursor = None;
        self.left = None;
        if q.trim().is_empty() {
            self.scope = "all";
        }
        let words = parse_query(&q).words.join(" ");
        self.heard.update(cx, |h, cx| h.ask(words, None, cx));
        // A query that found something is remembered once it has stood for 2 seconds.
        self._remembering = (!q.trim().is_empty()).then(|| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(Duration::from_secs(2)).await;
                let _ = this.update(cx, |s, cx| {
                    if s.query(cx) == q && s.found(cx) > 0 {
                        s.recent.update(cx, |r, cx| r.searched(&q, cx));
                    }
                });
            })
        });
        cx.notify();
    }

    pub fn ask_again(&mut self, cx: &mut Context<Self>) {
        self.heard.update(cx, Heard::again);
    }

    pub fn clear_recent(&mut self, cx: &mut Context<Self>) {
        self.recent.update(cx, |r, cx| r.clear(cx));
    }

    fn results(&self, caps: &HashMap<&str, usize>, cx: &App) -> Results {
        let (hub, now) = (self.hub.read(cx), now_ms());
        let decided = self
            .decided
            .get((hub.rev, day_start(now)), || decisions::groups(hub.rows("meetings")));
        let data = Data {
            items: hub.rows("items"),
            meetings: hub.rows("meetings"),
            decided: &decided,
            facts: hub.rows("facts"),
            pages: hub.rows("pages"),
            jobs: hub.rows("jobs"),
        };
        search_all(&data, &self.query(cx), caps, now)
    }

    fn transcripts(&self, cap: usize, cx: &App) -> Group {
        let q = parse_query(&self.query(cx));
        let plain = q.words.join(" ");
        let hits = transcript_hits(
            self.heard.read(cx).hits(&plain),
            self.hub.read(cx).rows("meetings"),
            &plain,
            &q.people,
        );
        Group {
            total: hits.len(),
            hits: hits.into_iter().take(cap).collect(),
            folded: 0,
        }
    }

    fn found(&self, cx: &App) -> usize {
        self.results(&HashMap::new(), cx).total + self.transcripts(0, cx).total
    }

    // The groups in page order, each capped by the scope.
    pub fn groups(&self, cx: &App) -> Vec<ScopeGroup> {
        if self.query(cx).trim().is_empty() {
            return Vec::new();
        }
        let caps: HashMap<&str, usize> = if self.scope == "all" {
            HashMap::new()
        } else {
            HashMap::from([(self.scope, self.shown)])
        };
        let key = (self.hub.read(cx).stamp(), self.query(cx), self.scope, self.shown);
        let r = self.found.get(key, || self.results(&caps, cx));
        let said = self.transcripts(caps.get("transcripts").copied().unwrap_or(rules::GROUP_CAP), cx);
        vec![
            ScopeGroup {
                key: "tasks",
                label: "Tasks and notes",
                group: r.tasks.clone(),
            },
            ScopeGroup {
                key: "meetings",
                label: "Meetings",
                group: r.meetings.clone(),
            },
            ScopeGroup {
                key: "decisions",
                label: "Decisions",
                group: r.decisions.clone(),
            },
            ScopeGroup {
                key: "transcripts",
                label: "Transcripts",
                group: said,
            },
            ScopeGroup {
                key: "wiki",
                label: "Library",
                group: r.wiki.clone(),
            },
            ScopeGroup {
                key: "jobs",
                label: "Routines",
                group: r.jobs.clone(),
            },
        ]
    }

    pub fn shown_scope(&self, groups: &[ScopeGroup]) -> &'static str {
        let hits = groups.iter().find(|g| g.key == self.scope).map_or(0, |g| g.group.total);
        rules::shown_scope(self.scope, hits)
    }

    pub fn picks(&self, cx: &App) -> Vec<Pick> {
        if self.query(cx).trim().is_empty() {
            return self
                .recent
                .read(cx)
                .list
                .queries
                .iter()
                .map(|q| Pick::Query(q.clone()))
                .collect();
        }
        let groups = self.groups(cx);
        let scope = self.shown_scope(&groups);
        groups
            .into_iter()
            .filter(|g| scope == "all" || g.key == scope)
            .flat_map(|g| g.group.hits.into_iter().map(move |h| Pick::Hit(g.key, Box::new(h))))
            .collect()
    }

    pub fn set_scope(&mut self, scope: &'static str, cx: &mut Context<Self>) {
        self.scope = scope;
        self.left = None;
        self.shown = SCOPE_PAGE;
        self.cursor = None;
        cx.notify();
    }

    pub fn more(&mut self, cx: &mut Context<Self>) {
        self.shown += SCOPE_PAGE;
        cx.notify();
    }

    fn step(&mut self, dir: i64, window: &mut Window, cx: &mut Context<Self>) {
        let n = self.picks(cx).len();
        let at = self.cursor.map_or(-1, |i| i as i64);
        match rules::next_hit(n, at, dir) {
            -1 => self.focus_field(window, cx),
            i => {
                self.cursor = Some(i as usize);
                self.reveal.ask();
            }
        }
        cx.notify();
    }

    fn next_key(&mut self, _: &NextHit, window: &mut Window, cx: &mut Context<Self>) {
        self.step(1, window, cx);
    }

    fn prev_key(&mut self, _: &PrevHit, window: &mut Window, cx: &mut Context<Self>) {
        self.step(-1, window, cx);
    }

    fn open_key(&mut self, _: &OpenHit, window: &mut Window, cx: &mut Context<Self>) {
        // The field sends its Enter here too. It opens the first hit, but never a recent search nobody chose.
        let first = (!self.query(cx).trim().is_empty()).then_some(0);
        let pick = self.cursor.or(first).and_then(|i| self.picks(cx).into_iter().nth(i));
        if let Some(p) = pick {
            self.pick(p, window, cx);
        }
    }

    fn field_key(&mut self, _: &FocusField, window: &mut Window, cx: &mut Context<Self>) {
        self.focus_field(window, cx);
    }

    // Opens a hit through the shell and remembers the query and what was opened.
    pub fn pick(&mut self, p: Pick, window: &mut Window, cx: &mut Context<Self>) {
        let mut said = None;
        let (kind, h) = match p {
            Pick::Query(q) => {
                self.set_query(q, window, cx);
                return self.focus_field(window, cx);
            }
            Pick::Hit(group, h) => {
                let h = *h;
                match (group, h.page.clone()) {
                    ("tasks", Some(page)) => (Kind::Meeting, Hit { id: page, ..h }),
                    ("tasks", None) => (Kind::Task, h),
                    ("wiki", Some(page)) => (Kind::Wiki, Hit { id: page, ..h }),
                    ("wiki", None) => (Kind::Memory, h),
                    ("jobs", _) => (Kind::Job, h),
                    ("decisions", _) => {
                        said = Some(h.title.clone());
                        (Kind::Decision, h)
                    }
                    ("transcripts", _) => {
                        said = Some(parse_query(&self.query(cx)).words.join(" "));
                        (Kind::Meeting, h)
                    }
                    _ => (Kind::Meeting, h),
                }
            }
        };
        let q = self.query(cx);
        self.left = self.cursor;
        self.recent.update(cx, |r, cx| r.searched(&q, cx));
        cx.emit(Open {
            kind,
            profile: h.profile,
            id: h.id,
            said,
        });
    }

    // Where it is scrolled to, for Back and Forward, which also mark the opened hit again.
    pub fn place(&self) -> Spot {
        Spot::new(&[], Top::of(&self.reveal.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        spot.top.put(&self.reveal.scroll);
        self.cursor = self.left;
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = PageText::new("Search").fact("Search", self.query(cx));
        self.groups(cx).iter().fold(page, |page, g| {
            let hits = g.group.hits.iter();
            page.list(
                g.label,
                hits.map(|h| format!("{} (id {}, {}) {}", h.title, h.id, h.profile, h.snippet)),
            )
        })
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let groups: Vec<Value> = self
            .groups(cx)
            .iter()
            .filter(|g| g.group.total > 0)
            .map(|g| json!({ "key": g.key, "total": g.group.total, "shown": g.group.hits.len() }))
            .collect();
        json!({
            "query": self.query(cx),
            "scope": self.scope,
            "groups": groups,
            "cursor": self.cursor,
            "recent": self.recent.read(cx).list.queries,
            "unsaid": self.heard.read(cx).failed,
        })
    }
}
