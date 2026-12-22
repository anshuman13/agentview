// The hub Search page rules: queries, ranking, marks and snippets (as `shared/text/snippet.ts`), and recent searches.
use std::collections::HashMap;

use hubstore::sync::{Row, text};
use serde_json::Value;

use crate::hub::jobs::rules::job_name;
use crate::hub::meetings::rules::{attends, rank_meetings, starts};
use crate::hub::rows::{deleted, live, meeting_title, shown_title};
use crate::hub::tasks::search::{hit_state, match_hits, parse_query, search_tasks};
use crate::hub::time::{local, meeting_when, when};
use crate::hub::wiki::rules::{page_title, rank, search_wiki, sources_of};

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
    ("transcripts", "Transcripts"),
    ("wiki", "Library"),
    ("jobs", "Routines"),
];

// Web's `shownScope`: the picked scope while the query has hits in it, else All.
pub fn shown_scope(scope: &'static str, hits: usize) -> &'static str {
    if hits > 0 { scope } else { "all" }
}

pub fn filter_chips_shown(scope: &str) -> bool {
    scope == "all" || scope == "tasks"
}

// Web's `dayLabel`: "3 Dec".
pub fn day_label(t: i64) -> String {
    local(t).strftime("%-d %b").to_string()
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
    let hits = match_hits(&shown_title(row), &plain);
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
}

#[derive(Default)]
pub struct Results {
    pub tasks: Group,
    pub meetings: Group,
    pub wiki: Group,
    pub jobs: Group,
    pub total: usize,
}

pub struct Data<'a> {
    pub items: &'a [Row],
    pub meetings: &'a [Row],
    pub facts: &'a [Row],
    pub pages: &'a [Row],
    pub jobs: &'a [Row],
}

pub fn is_task(r: &Row) -> bool {
    !deleted(r) && !["dismissed", "point", "raised", "goal"].contains(&text(r, "status"))
}

fn task_hit(r: &Row, query: &str, now: i64) -> Hit {
    let (title_hits, snip) = search_marks(r, query);
    let (snippet, snippet_hits) = snip.unwrap_or_default();
    let meeting = text(r, "meeting_id");
    Hit {
        id: text(r, "id").into(),
        profile: text(r, "profile").into(),
        title: shown_title(r),
        snippet,
        page: (!meeting.is_empty()).then(|| meeting.into()),
        when: None,
        state: hit_state(r, now, |at| when(at, now), day_label),
        done: text(r, "status") == "done",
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

fn cap_of(caps: &HashMap<&str, usize>, k: &str) -> usize {
    caps.get(k).copied().unwrap_or(GROUP_CAP)
}

// Tasks and notes, meetings, Library pages and claims, and routines matching the query; each group builds hits only
// for the rows it shows (`caps` per scope, else 5).
pub fn search_all(data: &Data, query: &str, caps: &HashMap<&str, usize>, now: i64) -> Results {
    let q = parse_query(query);
    let plain = q.words.join(" ");
    let items: Vec<Row> = data.items.iter().filter(|r| is_task(r)).cloned().collect();
    let tasks = search_tasks(&items, query, now);
    let live_meetings: Vec<Row> = live(data.meetings).cloned().collect();
    let meetings = rank_meetings(&live_meetings, &q.words, &q.people, now);
    let need: Vec<String> = q.words.iter().chain(&q.people).cloned().collect();
    if need.is_empty() && tasks.is_empty() && meetings.is_empty() {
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
    let total = tasks.len() + meetings.len() + wiki_total + found.jobs.len();
    Results {
        tasks: Group {
            hits: tasks
                .iter()
                .take(cap_of(caps, "tasks"))
                .map(|r| task_hit(r, query, now))
                .collect(),
            total: tasks.len(),
        },
        meetings: Group {
            hits: meetings
                .iter()
                .take(cap_of(caps, "meetings"))
                .map(|m| {
                    let t = meeting_title(m);
                    let snip = hit_snippet(
                        &t,
                        &q.words,
                        &[
                            text(m, "summary"),
                            text(m, "decisions"),
                            text(m, "notes"),
                            text(m, "people"),
                        ],
                    );
                    meeting_hit(m, snip, starts(m).map(|at| meeting_when(at, now))).marked(&plain)
                })
                .collect(),
            total: meetings.len(),
        },
        wiki: Group {
            hits: wiki,
            total: wiki_total,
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
        },
        total,
    }
}

// The hub's transcript hits (profile:id and said text, in the hub's order) as marked hits on the live meetings that
// have every @person.
pub fn transcript_hits(said: &[(String, String)], meetings: &[Row], plain: &str, people: &[String]) -> Vec<Hit> {
    let by_key: HashMap<String, &Row> = live(meetings)
        .filter(|m| attends(m, people))
        .map(|m| (format!("{}:{}", text(m, "profile"), text(m, "id")), m))
        .collect();
    said.iter()
        .filter_map(|(k, t)| {
            let m = by_key.get(k)?;
            Some(meeting_hit(m, t.clone(), starts(m).map(day_label)).marked(plain))
        })
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Task,
    Meeting,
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
            Kind::Wiki => "wiki",
            Kind::Memory => "memory",
            Kind::Job => "job",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [Kind::Task, Kind::Meeting, Kind::Wiki, Kind::Memory, Kind::Job]
            .into_iter()
            .find(|k| k.name() == name)
    }
}

// Recently opened keys ("<kind>:<profile>:<id>") read back from the current rows, so the state is live; gone rows
// drop out.
pub fn opened_hits(keys: &[String], data: &Data, now: i64) -> Vec<(Kind, Hit)> {
    let mine = |rows: Vec<&Row>, profile: &str, id: &str| {
        rows.into_iter()
            .find(|r| text(r, "profile") == profile && text(r, "id") == id)
            .cloned()
    };
    keys.iter()
        .filter_map(|k| {
            let mut parts = k.splitn(3, ':');
            let (kind, profile, id) = (parts.next()?, parts.next()?, parts.next()?);
            let base = || Hit {
                id: id.into(),
                profile: profile.into(),
                ..Hit::default()
            };
            match kind {
                "task" => {
                    let r = mine(data.items.iter().filter(|r| is_task(r)).collect(), profile, id)?;
                    Some((
                        Kind::Task,
                        Hit {
                            page: None,
                            ..task_hit(&r, "", now)
                        },
                    ))
                }
                "meeting" => {
                    let m = mine(live(data.meetings).collect(), profile, id)?;
                    Some((
                        Kind::Meeting,
                        Hit {
                            title: meeting_title(&m),
                            snippet: "Meeting".into(),
                            when: starts(&m).map(day_label),
                            ..base()
                        },
                    ))
                }
                "wiki" => {
                    let p = mine(live(data.pages).collect(), profile, id)?;
                    Some((
                        Kind::Wiki,
                        Hit {
                            title: page_title(&p),
                            snippet: "Wiki".into(),
                            page: Some(id.into()),
                            ..base()
                        },
                    ))
                }
                "job" => {
                    let j = mine(live(data.jobs).collect(), profile, id)?;
                    Some((
                        Kind::Job,
                        Hit {
                            title: job_name(&j),
                            snippet: "Job".into(),
                            ..base()
                        },
                    ))
                }
                _ => None,
            }
        })
        .collect()
}

// A hit's meta line: profile when both show, state, when, snippet, joined by " · ".
pub fn hit_meta(h: &Hit, all: bool) -> String {
    let profile = if h.profile == "work" { "Work" } else { "Personal" };
    [
        all.then_some(profile),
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
    pub opened: Vec<String>,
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
    let strings = |k: &str| -> Vec<String> {
        v[k].as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .take(RECENT_CAP)
                    .collect()
            })
            .unwrap_or_default()
    };
    Recent {
        queries: strings("queries"),
        opened: strings("opened"),
    }
}

pub fn render_recent(r: &Recent) -> String {
    serde_json::json!({ "queries": r.queries, "opened": r.opened }).to_string()
}
