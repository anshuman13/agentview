// The hub Search page rules: queries, ranking, marks and snippets (as `shared/text/snippet.ts`), and recent searches.
use std::collections::{HashMap, HashSet};

use hubstore::sync::{Row, text};
use serde_json::Value;

use crate::hub::heard::SaidHit;
use crate::hub::jobs::rules::job_name;
use crate::hub::meetings::decisions::{self, with_words};
use crate::hub::meetings::rules::{attends, list_of, people_of, rank_meetings, starts};
use crate::hub::rows::{deleted, finished, key, live, meeting_title};
use crate::hub::tasks::parts::task_title;
use crate::hub::tasks::search::{hit_state, match_hits, parse_query, search_tasks};
use crate::hub::tasks::when::due_when;
use crate::hub::wiki::rules::{page_title, rank, search_wiki, sources_of};
use crate::time::{day, meeting_when, now_ms, week_day};

pub const GROUP_CAP: usize = 5;
pub const SCOPE_PAGE: usize = 50;
pub const RECENT_CAP: usize = 5;
const WIKI_CLAIM_CAP: usize = 30;
const SNIPPET: usize = 48;

// Search page scopes in chip order: key and label.
pub const SCOPES: &[(&str, &str)] = &[
    ("all", "All"),
    ("tasks", "Tasks"),
    ("meetings", "Meetings"),
    ("decisions", "Decisions"),
    ("transcripts", "Transcripts"),
    ("wiki", "Library"),
    ("jobs", "Routines"),
];

// Web's `shownScope`: the picked scope while the query has hits in it, else All.
pub fn shown_scope(scope: &'static str, hits: usize) -> &'static str {
    if hits > 0 { scope } else { "all" }
}

fn lower_chars(s: &str) -> Vec<char> {
    s.chars().map(|c| c.to_lowercase().next().unwrap_or(c)).collect()
}

fn find(hay: &[char], word: &[char]) -> Option<usize> {
    if word.is_empty() {
        return Some(0);
    }
    hay.windows(word.len()).position(|w| w == word)
}

// The first text holding a word, cut to 48 chars either side of the first hit, with "..." where cut.
pub fn snippet(words: &[String], texts: &[&str]) -> String {
    for t in texts.iter().filter(|t| !t.is_empty()) {
        let chars: Vec<char> = t.chars().collect();
        let low = lower_chars(t);
        let Some(at) = words
            .iter()
            .filter_map(|w| find(&low, &w.chars().collect::<Vec<_>>()))
            .min()
        else {
            continue;
        };
        let from = at.saturating_sub(SNIPPET);
        let to = (at + SNIPPET).min(chars.len());
        let cut: String = chars[from..to].iter().collect();
        let body = cut.split_whitespace().collect::<Vec<_>>().join(" ");
        let pre = if from > 0 { "..." } else { "" };
        let post = if to < chars.len() { "..." } else { "" };
        return format!("{pre}{body}{post}");
    }
    String::new()
}

pub fn hit_snippet(title: &str, words: &[String], texts: &[&str]) -> String {
    if match_hits(title, &words.join(" ")).is_empty() {
        snippet(words, texts)
    } else {
        String::new()
    }
}

fn tag_text(tags: &str) -> String {
    tags.to_lowercase()
        .split_whitespace()
        .map(|t| format!("#{}", t.trim_start_matches('#')))
        .collect::<Vec<_>>()
        .join(" ")
}

// A query's plain words marked in the shown title; when the title has none, the marked snippet of the text, people,
// source or #tags. Tag, person and filter tokens are never marked.
pub fn search_marks(row: &Row, query: &str) -> (Vec<usize>, Option<(String, Vec<usize>)>) {
    let words = parse_query(query).words;
    let plain = words.join(" ");
    let hits = match_hits(&task_title(row), &plain);
    let snip = if hits.is_empty() && !words.is_empty() {
        let tags = tag_text(text(row, "tags"));
        snippet(
            &words,
            &[text(row, "text"), text(row, "people"), text(row, "source"), &tags],
        )
    } else {
        String::new()
    };
    let snip = (!snip.is_empty()).then(|| {
        let h = match_hits(&snip, &plain);
        (snip, h)
    });
    (hits, snip)
}

fn labels(f: &Row) -> String {
    sources_of(f).into_iter().map(|s| s.label).collect::<Vec<_>>().join(" ")
}

pub struct WikiJobs<'a> {
    pub pages: Vec<&'a Row>,
    pub claims: Vec<&'a Row>,
    pub jobs: Vec<&'a Row>,
}

// Every word and person in the title or body; all in the title first, then some, then none; newest first within.
pub fn search_wiki_jobs<'a>(
    pages: Vec<&'a Row>,
    claims: Vec<&'a Row>,
    jobs: Vec<&'a Row>,
    words: &[String],
    people: &[String],
) -> WikiJobs<'a> {
    let ws: Vec<String> = words
        .iter()
        .chain(people)
        .map(|w| w.to_lowercase())
        .filter(|w| !w.is_empty())
        .collect();
    if ws.is_empty() {
        return WikiJobs {
            pages: Vec::new(),
            claims: Vec::new(),
            jobs: Vec::new(),
        };
    }
    WikiJobs {
        pages: rank(pages, &ws, "title", |p| text(p, "summary").to_string()),
        claims: rank(claims, &ws, "text", labels),
        jobs: rank(jobs, &ws, "name", |j| text(j, "prompt").to_string()),
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Hit {
    pub id: String,
    pub profile: String,
    pub title: String,
    pub snippet: String,
    pub page: Option<String>,
    pub when: Option<String>,
    pub state: Option<String>,
    pub done: bool,
    pub title_hits: Vec<usize>,
    pub snippet_hits: Vec<usize>,
}

impl Hit {
    fn marked(mut self, query: &str) -> Self {
        self.title_hits = match_hits(&self.title, query);
        self.snippet_hits = match_hits(&self.snippet, query);
        self
    }

    // The row key the pages open by.
    pub fn key(&self) -> String {
        format!("{}:{}", self.profile, self.id)
    }
}

#[derive(Clone, Debug, Default)]
pub struct Group {
    pub hits: Vec<Hit>,
    pub total: usize,
    // How many of the total All leaves out, since another group there has them.
    pub folded: usize,
}

impl Group {
    pub fn on_all(&self) -> usize {
        self.total - self.folded
    }
}

#[derive(Default)]
pub struct Results {
    pub tasks: Group,
    pub meetings: Group,
    pub decisions: Group,
    pub wiki: Group,
    pub jobs: Group,
    pub total: usize,
}

pub struct Data<'a> {
    pub items: &'a [Row],
    pub meetings: &'a [Row],
    // The decisions of `meetings`, from `decisions::groups`.
    pub decided: &'a [decisions::Group],
    pub facts: &'a [Row],
    pub pages: &'a [Row],
    pub jobs: &'a [Row],
}

pub fn is_task(r: &Row) -> bool {
    !deleted(r) && (finished(r) || !["dismissed", "point", "raised", "goal", "project"].contains(&text(r, "status")))
}

fn task_hit(r: &Row, query: &str, now: i64) -> Hit {
    let (title_hits, snip) = search_marks(r, query);
    let (snippet, snippet_hits) = snip.unwrap_or_default();
    let meeting = text(r, "meeting_id");
    Hit {
        id: text(r, "id").into(),
        profile: text(r, "profile").into(),
        title: task_title(r),
        snippet,
        page: (!meeting.is_empty()).then(|| meeting.into()),
        when: None,
        state: hit_state(r, now, |at| due_when(at, now), |at| day(at, now)),
        done: finished(r),
        title_hits,
        snippet_hits,
    }
}

fn meeting_hit(m: &Row, snippet: String, when: Option<String>) -> Hit {
    Hit {
        id: text(m, "id").into(),
        profile: text(m, "profile").into(),
        title: meeting_title(m),
        snippet,
        when,
        ..Hit::default()
    }
}

// What a meeting's snippet is cut from. The row keeps its decisions and people as JSON, which is never shown.
fn meeting_texts(m: &Row) -> Vec<String> {
    let mut out = vec![text(m, "summary").to_string()];
    out.extend(list_of(text(m, "decisions")));
    out.push(text(m, "notes").to_string());
    out.push(people_of(m).join(", "));
    out
}

// Under the decision its meeting and day, and whether a later one may have changed it.
fn decision_hit(g: &decisions::Group, said: &decisions::Said, now: i64) -> Hit {
    Hit {
        id: text(&g.meeting, "id").into(),
        profile: text(&g.meeting, "profile").into(),
        title: said.text.clone(),
        state: Some(g.title.clone()),
        when: Some(week_day(g.at, now)),
        snippet: said.newer.as_ref().map_or("", |_| "Maybe changed").into(),
        ..Hit::default()
    }
}

// Whether a meeting has every word without its decisions.
fn found_beside_decisions(m: &Row, words: &[String]) -> bool {
    let hay = ["title", "people", "notes", "summary"]
        .map(|f| text(m, f).to_lowercase())
        .join(" ");
    words.iter().all(|w| hay.contains(w.as_str()))
}

fn cap_of(caps: &HashMap<&str, usize>, k: &str) -> usize {
    caps.get(k).copied().unwrap_or(GROUP_CAP)
}

// Tasks and notes, meetings, decisions, Library pages and claims, and routines matching the query; each group builds hits
// only for the rows it shows (`caps` per scope, else 5). A meeting found only by a listed decision is in its own scope alone.
pub fn search_all(data: &Data, query: &str, caps: &HashMap<&str, usize>, now: i64) -> Results {
    let q = parse_query(query);
    let plain = q.words.join(" ");
    let items: Vec<Row> = data.items.iter().filter(|r| is_task(r)).cloned().collect();
    let tasks = search_tasks(&items, query, now);
    let live_meetings: Vec<Row> = live(data.meetings).cloned().collect();
    let meetings = rank_meetings(&live_meetings, &q.words, &q.people, now);
    let decided = with_words(data.decided, &q.words, &q.people);
    let listed: HashSet<&str> = decided.iter().map(|(i, _)| data.decided[*i].key.as_str()).collect();
    let apart = |m: &Row| !listed.contains(key(m).as_str()) || found_beside_decisions(m, &q.words);
    let matched = meetings.len();
    let folded = meetings.iter().filter(|m| !apart(m)).count();
    let meetings: Vec<&Row> = if caps.contains_key("meetings") {
        meetings
    } else {
        meetings.into_iter().filter(|m| apart(m)).collect()
    };
    let need: Vec<String> = q.words.iter().chain(&q.people).cloned().collect();
    if need.is_empty() && tasks.is_empty() {
        return Results::default();
    }
    let hit_job = |j: &Row| {
        let hay = format!("{} {}", text(j, "name"), text(j, "prompt")).to_lowercase();
        !need.is_empty() && need.iter().all(|w| hay.contains(w.as_str()))
    };
    let (pages, claims) = if need.is_empty() {
        (Vec::new(), Vec::new())
    } else {
        search_wiki(data.pages, data.facts, &need.join(" "))
    };
    let jobs: Vec<&Row> = live(data.jobs).filter(|j| hit_job(j)).collect();
    let found = search_wiki_jobs(pages, claims, jobs, &q.words, &q.people);
    let wiki_total = found.pages.len() + found.claims.len().min(WIKI_CLAIM_CAP);
    let wiki: Vec<Hit> = found
        .pages
        .iter()
        .map(|p| {
            let title = page_title(p);
            Hit {
                id: text(p, "id").into(),
                profile: text(p, "profile").into(),
                snippet: hit_snippet(&title, &q.words, &[text(p, "summary")]),
                title,
                page: Some(text(p, "id").into()),
                ..Hit::default()
            }
        })
        .chain(found.claims.iter().take(WIKI_CLAIM_CAP).map(|f| Hit {
            id: text(f, "id").into(),
            profile: text(f, "profile").into(),
            title: text(f, "text").into(),
            page: Some(text(f, "page_id").into()).filter(|p: &String| !p.is_empty()),
            ..Hit::default()
        }))
        .take(cap_of(caps, "wiki"))
        .map(|h| h.marked(&plain))
        .collect();
    let total = tasks.len() + matched - folded + decided.len() + wiki_total + found.jobs.len();
    Results {
        tasks: Group {
            hits: tasks
                .iter()
                .take(cap_of(caps, "tasks"))
                .map(|r| task_hit(r, query, now))
                .collect(),
            total: tasks.len(),
            folded: 0,
        },
        meetings: Group {
            hits: meetings
                .iter()
                .take(cap_of(caps, "meetings"))
                .map(|m| {
                    let t = meeting_title(m);
                    let texts = meeting_texts(m);
                    let texts: Vec<&str> = texts.iter().map(String::as_str).collect();
                    let snip = hit_snippet(&t, &q.words, &texts);
                    meeting_hit(m, snip, starts(m).map(|at| meeting_when(at, now))).marked(&plain)
                })
                .collect(),
            total: matched,
            folded,
        },
        decisions: Group {
            hits: decided
                .iter()
                .take(cap_of(caps, "decisions"))
                .map(|&(i, j)| {
                    let g = &data.decided[i];
                    decision_hit(g, &g.said[j], now).marked(&plain)
                })
                .collect(),
            total: decided.len(),
            folded: 0,
        },
        wiki: Group {
            hits: wiki,
            total: wiki_total,
            folded: 0,
        },
        jobs: Group {
            hits: found
                .jobs
                .iter()
                .take(cap_of(caps, "jobs"))
                .map(|j| {
                    let name = job_name(j);
                    Hit {
                        id: text(j, "id").into(),
                        profile: text(j, "profile").into(),
                        snippet: hit_snippet(&name, &q.words, &[text(j, "prompt")]),
                        title: name,
                        ..Hit::default()
                    }
                    .marked(&plain)
                })
                .collect(),
            total: found.jobs.len(),
            folded: 0,
        },
        total,
    }
}

// The hub's transcript hits (profile:id and said text, in the hub's order) as marked hits on the live meetings that
// have every @person.
pub fn transcript_hits(said: &[SaidHit], meetings: &[Row], plain: &str, people: &[String]) -> Vec<Hit> {
    let by_key: HashMap<String, &Row> = live(meetings)
        .filter(|m| attends(m, people))
        .map(|m| (format!("{}:{}", text(m, "profile"), text(m, "id")), m))
        .collect();
    said.iter()
        .filter_map(|h| {
            let m = by_key.get(&h.meeting)?;
            Some(meeting_hit(m, h.snippet.clone(), starts(m).map(|s| day(s, now_ms()))).marked(plain))
        })
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Task,
    Meeting,
    // A meeting, at one of its decisions.
    Decision,
    Wiki,
    // A claim without a page.
    Memory,
    Job,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Task => "task",
            Kind::Meeting => "meeting",
            Kind::Decision => "decision",
            Kind::Wiki => "wiki",
            Kind::Memory => "memory",
            Kind::Job => "job",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [
            Kind::Task,
            Kind::Meeting,
            Kind::Decision,
            Kind::Wiki,
            Kind::Memory,
            Kind::Job,
        ]
        .into_iter()
        .find(|k| k.name() == name)
    }
}

// Whether the hits name their profile: not while all are Work.
pub fn names_profile<'a>(mut hits: impl Iterator<Item = &'a Hit>) -> bool {
    hits.any(|h| h.profile != "work")
}

// A hit's meta line: its profile where hits name it, state, when, snippet, joined by " · ".
pub fn hit_meta(h: &Hit, named: bool) -> String {
    let profile = if h.profile == "work" { "Work" } else { "Personal" };
    [
        named.then_some(profile),
        h.state.as_deref(),
        h.when.as_deref(),
        Some(h.snippet.as_str()),
    ]
    .into_iter()
    .flatten()
    .filter(|p| !p.is_empty())
    .collect::<Vec<_>>()
    .join(" \u{b7} ")
}

// Moves through `count` rows; -1 is the query field.
pub fn next_hit(count: usize, active: i64, dir: i64) -> i64 {
    if count == 0 {
        return -1;
    }
    (active + dir).clamp(-1, count as i64 - 1)
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Recent {
    pub queries: Vec<String>,
}

pub fn remember(list: &[String], v: &str) -> Vec<String> {
    let s = v.trim();
    if s.is_empty() {
        return list.to_vec();
    }
    std::iter::once(s.to_string())
        .chain(list.iter().filter(|x| *x != s).cloned())
        .take(RECENT_CAP)
        .collect()
}

pub fn parse_recent(json: &str) -> Recent {
    let v: Value = serde_json::from_str(if json.is_empty() { "{}" } else { json }).unwrap_or_default();
    let queries = v["queries"].as_array().map(|a| {
        let words = a.iter().filter_map(|x| x.as_str().map(str::to_string));
        words.take(RECENT_CAP).collect()
    });
    Recent {
        queries: queries.unwrap_or_default(),
    }
}

pub fn render_recent(r: &Recent) -> String {
    serde_json::json!({ "queries": r.queries }).to_string()
}
