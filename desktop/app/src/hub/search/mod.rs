// The hub Search page over the hub copy: one field over tasks and notes, meetings, transcripts (asked of the hub),
// the Library and Routines. Blank, it shows the filter chips, recent searches and recently opened rows; with a query,
// scope chips with counts and up to 5 hits per group (Show all scopes to one group, 50 at a time). Enter in the
// field moves into the hits; j/k or Up/Down, Enter opens, / or Escape goes back to the field.
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use super::Hub;
use super::now_ms;
use super::reveal::Reveal;
use crate::hub::tasks::search::parse_query;
use rules::{
    Data, Group, Hit, Kind, Recent, Results, SCOPE_PAGE, opened_hits, parse_recent, remember, render_recent,
    search_all, transcript_hits,
};

actions!(hub_search, [NextHit, PrevHit, OpenHit, FocusField]);

const CONTEXT: &str = "HubSearch";
const FILE: &str = "gpui-search.json";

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
}

impl EventEmitter<Open> for HubSearch {}

// One row the cursor can stand on, in the order the page draws them.
#[derive(Clone)]
pub enum Pick {
    Query(String),
    Hit(&'static str, Hit),
    Opened(Kind, Hit),
}

pub struct ScopeGroup {
    pub key: &'static str,
    pub label: &'static str,
    pub group: Group,
}

pub struct HubSearch {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub field: Entity<InputState>,
    scope: &'static str,
    shown: usize,
    cursor: Option<usize>,
    reveal: Reveal,
    recent: Recent,
    path: PathBuf,
    // The transcript hits and the words they were asked for.
    said: (String, Vec<(String, String)>),
    // Why the last transcript search has no answer.
    unsaid: Option<String>,
    _asking: Option<Task<()>>,
    _remembering: Option<Task<()>>,
    _subs: Vec<Subscription>,
}

impl HubSearch {
    pub fn new(hub: Entity<Hub>, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field =
            cx.new(|cx| InputState::new(window, cx).placeholder("Search tasks, meetings, transcripts, wiki and jobs"));
        let subs = vec![
            cx.observe(&hub, |_, _, cx| cx.notify()),
            cx.subscribe_in(&field, window, |s, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::Change => s.changed(cx),
                InputEvent::PressEnter { .. } => s.enter_hits(window, cx),
                _ => {}
            }),
        ];
        let path = dir.join(FILE);
        let recent = parse_recent(&std::fs::read_to_string(&path).unwrap_or_default());
        Self {
            hub,
            focus: cx.focus_handle(),
            field,
            scope: "all",
            shown: SCOPE_PAGE,
            cursor: None,
            reveal: Reveal::default(),
            recent,
            path,
            said: (String::new(), Vec::new()),
            unsaid: None,
            _asking: None,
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
        if q.trim().is_empty() {
            self.scope = "all";
        }
        self.ask_transcripts(&q, cx);
        // A query that found something is remembered once it has stood for 2 seconds.
        self._remembering = (!q.trim().is_empty()).then(|| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(Duration::from_secs(2)).await;
                let _ = this.update(cx, |s, cx| {
                    if s.query(cx) == q && s.found(cx) > 0 {
                        s.change_recent(|r| r.queries = remember(&r.queries, &q));
                    }
                });
            })
        });
        cx.notify();
    }

    pub fn ask_again(&mut self, cx: &mut Context<Self>) {
        self.said = Default::default();
        let q = self.query(cx);
        self.ask_transcripts(&q, cx);
    }

    fn ask_transcripts(&mut self, q: &str, cx: &mut Context<Self>) {
        let plain = parse_query(q).words.join(" ");
        if plain.is_empty() {
            self.said = (String::new(), Vec::new());
            self.unsaid = None;
            self._asking = None;
            return;
        }
        if plain == self.said.0 {
            return;
        }
        let api = self.hub.read(cx).api();
        self._asking = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(300)).await;
            let words = plain.clone();
            let hits = cx
                .background_spawn(async move { api.hub_transcript_search(&words, None) })
                .await;
            let _ = this.update(cx, |s, cx| {
                s.unsaid = hits.as_ref().err().cloned();
                s.said = (plain, hits.unwrap_or_default());
                cx.notify();
            });
        }));
    }

    fn change_recent(&mut self, f: impl FnOnce(&mut Recent)) {
        f(&mut self.recent);
        let tmp = self.path.with_extension("tmp");
        if std::fs::write(&tmp, render_recent(&self.recent)).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
        }
    }

    pub fn clear_recent(&mut self, queries: bool, cx: &mut Context<Self>) {
        self.change_recent(|r| {
            if queries {
                r.queries.clear();
            } else {
                r.opened.clear();
            }
        });
        cx.notify();
    }

    fn results(&self, caps: &HashMap<&str, usize>, cx: &App) -> Results {
        let hub = self.hub.read(cx);
        let data = Data {
            items: hub.rows("items"),
            meetings: hub.rows("meetings"),
            facts: hub.rows("facts"),
            pages: hub.rows("pages"),
            jobs: hub.rows("jobs"),
        };
        search_all(&data, &self.query(cx), caps, now_ms())
    }

    fn transcripts(&self, cap: usize, cx: &App) -> Group {
        let q = parse_query(&self.query(cx));
        let plain = q.words.join(" ");
        if self.said.0 != plain {
            return Group::default();
        }
        let hits = transcript_hits(&self.said.1, self.hub.read(cx).rows("meetings"), &plain, &q.people);
        Group {
            total: hits.len(),
            hits: hits.into_iter().take(cap).collect(),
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
        let r = self.results(&caps, cx);
        let said = self.transcripts(caps.get("transcripts").copied().unwrap_or(rules::GROUP_CAP), cx);
        vec![
            ScopeGroup {
                key: "tasks",
                label: "Tasks and notes",
                group: r.tasks,
            },
            ScopeGroup {
                key: "meetings",
                label: "Meetings",
                group: r.meetings,
            },
            ScopeGroup {
                key: "transcripts",
                label: "Transcripts",
                group: said,
            },
            ScopeGroup {
                key: "wiki",
                label: "Library",
                group: r.wiki,
            },
            ScopeGroup {
                key: "jobs",
                label: "Routines",
                group: r.jobs,
            },
        ]
    }

    pub fn shown_scope(&self, groups: &[ScopeGroup]) -> &'static str {
        let hits = groups.iter().find(|g| g.key == self.scope).map_or(0, |g| g.group.total);
        rules::shown_scope(self.scope, hits)
    }

    pub fn opened(&self, cx: &App) -> Vec<(Kind, Hit)> {
        let hub = self.hub.read(cx);
        let data = Data {
            items: hub.rows("items"),
            meetings: hub.rows("meetings"),
            facts: &[],
            pages: hub.rows("pages"),
            jobs: hub.rows("jobs"),
        };
        opened_hits(&self.recent.opened, &data, now_ms())
    }

    pub fn picks(&self, cx: &App) -> Vec<Pick> {
        if self.query(cx).trim().is_empty() {
            return self
                .recent
                .queries
                .iter()
                .map(|q| Pick::Query(q.clone()))
                .chain(self.opened(cx).into_iter().map(|(k, h)| Pick::Opened(k, h)))
                .collect();
        }
        let groups = self.groups(cx);
        let scope = self.shown_scope(&groups);
        groups
            .into_iter()
            .filter(|g| scope == "all" || g.key == scope)
            .flat_map(|g| g.group.hits.into_iter().map(move |h| Pick::Hit(g.key, h)))
            .collect()
    }

    pub fn set_scope(&mut self, scope: &'static str, cx: &mut Context<Self>) {
        self.scope = scope;
        self.shown = SCOPE_PAGE;
        self.cursor = None;
        cx.notify();
    }

    pub fn more(&mut self, cx: &mut Context<Self>) {
        self.shown += SCOPE_PAGE;
        cx.notify();
    }

    fn enter_hits(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.picks(cx).is_empty() {
            return;
        }
        self.cursor = Some(0);
        self.reveal.ask();
        self.focus.focus(window, cx);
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
        let pick = self.cursor.and_then(|i| self.picks(cx).into_iter().nth(i));
        if let Some(p) = pick {
            self.pick(p, window, cx);
        }
    }

    fn field_key(&mut self, _: &FocusField, window: &mut Window, cx: &mut Context<Self>) {
        self.focus_field(window, cx);
    }

    // Opens a hit through the shell and remembers the query and what was opened.
    pub fn pick(&mut self, p: Pick, window: &mut Window, cx: &mut Context<Self>) {
        let (kind, h) = match p {
            Pick::Query(q) => return self.set_query(q, window, cx),
            Pick::Opened(kind, h) => (kind, h),
            Pick::Hit(group, h) => match (group, h.page.clone()) {
                ("tasks", Some(page)) => (Kind::Meeting, Hit { id: page, ..h }),
                ("tasks", None) => (Kind::Task, h),
                ("wiki", page) => (
                    Kind::Wiki,
                    Hit {
                        id: page.unwrap_or_default(),
                        ..h
                    },
                ),
                ("jobs", _) => (Kind::Job, h),
                _ => (Kind::Meeting, h),
            },
        };
        let q = self.query(cx);
        if !(kind == Kind::Wiki && h.id.is_empty()) {
            let k = format!("{}:{}:{}", kind.name(), h.profile, h.id);
            self.change_recent(|r| {
                r.queries = remember(&r.queries, &q);
                r.opened = remember(&r.opened, &k);
            });
        }
        cx.emit(Open {
            kind,
            profile: h.profile,
            id: h.id,
        });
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
            "recent": self.recent.queries,
            "unsaid": self.unsaid,
            "opened": self.opened(cx).len(),
        })
    }
}
