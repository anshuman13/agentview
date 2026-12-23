// The Library's rules over hub rows: current claims, a page's groups and Older list, what the index says of
// a page, the review list and its decisions, drift and stale claims, search, claim mentions and the Ask text.
use std::collections::{HashMap, HashSet};

use hubstore::sync::{Row, num, parse_times, text};
use serde_json::{Value, json};

use super::claims::{
    ClaimIndex, RETIRE_AFTER, decision_key, is_old, key_words, link, may_change, past_age, proposal_source,
    replace_target, state, title_words,
};
use crate::hub::meetings::rules::{Decision, decision_log};
use crate::hub::rows::{deleted, key, live};
use crate::hub::undo::{Change, obj};
use crate::time::at_time;

pub const UNTITLED: &str = "Untitled";
pub const REJECT_REASONS: [&str; 4] = ["Too narrow", "Wrong", "Already known", "Not useful"];
const SECTION_ORDER: [&str; 4] = ["Teams", "Projects", "People", "Practices"];

pub fn page_title(p: &Row) -> String {
    Some(text(p, "title").trim())
        .filter(|t| !t.is_empty())
        .unwrap_or(UNTITLED)
        .to_string()
}

fn page_key(profile: &str, page: Option<&str>) -> String {
    format!("{profile}:{}", page.unwrap_or("null"))
}

pub fn page_of(f: &Row) -> Option<&str> {
    link(f, "page_id")
}

pub struct Source {
    pub kind: String,
    pub label: String,
    pub url: Option<String>,
}

// "example.com/…/12" for a source that is named by its bare link.
fn source_label(label: &str) -> String {
    let Some((_, rest)) = label
        .split_once("://")
        .filter(|l| !l.0.contains(' ') && !l.1.contains(' '))
    else {
        return label.to_string();
    };
    let rest = rest.split(['?', '#']).next().unwrap_or(rest).trim_end_matches('/');
    match rest.split('/').collect::<Vec<_>>()[..] {
        [host, _, .., last] => format!("{host}/\u{2026}/{last}"),
        _ => rest.to_string(),
    }
}

pub fn sources_of(f: &Row) -> Vec<Source> {
    let Ok(Value::Array(list)) = serde_json::from_str::<Value>(text(f, "sources")) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|s| {
            Some(Source {
                kind: s["kind"].as_str().unwrap_or("doc").to_string(),
                label: source_label(s["label"].as_str()?),
                url: s["url"].as_str().map(str::to_string),
            })
        })
        .collect()
}

pub struct Contest {
    pub by: String,
    pub at: i64,
    pub note: String,
}

pub fn contest_of(f: &Row) -> Option<Contest> {
    let v: Value = serde_json::from_str(text(f, "contested")).ok()?;
    v.is_object().then(|| Contest {
        by: v["by"].as_str().unwrap_or("").to_string(),
        at: v["at"].as_i64().unwrap_or(0),
        note: v["note"].as_str().unwrap_or("").to_string(),
    })
}

pub fn fact_time(f: &Row) -> i64 {
    num(f, "at")
        .max(contest_of(f).map_or(0, |c| c.at))
        .max(num(f, "updated_at"))
}

// Claims nothing live has superseded.
pub fn current_claim(facts: &[Row]) -> impl Fn(&Row) -> bool + use<> {
    let alive: HashSet<String> = live(facts).map(key).collect();
    move |f| link(f, "superseded_by").is_none_or(|s| !alive.contains(&format!("{}:{s}", text(f, "profile"))))
}

pub fn proposals(facts: &[Row]) -> Vec<&Row> {
    let mut out: Vec<&Row> = facts
        .iter()
        .filter(|f| !deleted(f) && state(f) == Some("proposed"))
        .collect();
    out.sort_by_key(|f| -num(f, "at"));
    out
}

// The proposals Review lists. Those without a page are memories, on the Memory page.
pub fn page_proposals(facts: &[Row]) -> Vec<&Row> {
    proposals(facts).into_iter().filter(|f| page_of(f).is_some()).collect()
}

pub struct Claim {
    pub fact: Row,
    pub old: Vec<Row>,
}

pub struct Group {
    pub heading: String,
    pub claims: Vec<Claim>,
}

// A page's current claims by heading, each with the chain it replaced, then its proposals in place; newest first.
pub fn page_claims(facts: &[Row], page: Option<&str>, now: i64) -> Vec<Group> {
    let all: Vec<&Row> = live(facts).collect();
    let current = current_claim(facts);
    let by_key: HashMap<String, &Row> = all.iter().map(|f| (key(f), *f)).collect();
    let mine: Vec<&Row> = all.iter().copied().filter(|f| page_of(f) == page).collect();
    let mut replaced: HashMap<String, Vec<Row>> = HashMap::new();
    for f in &mine {
        if current(f) {
            continue;
        }
        let mut top = *f;
        let mut seen = HashSet::new();
        while !current(top) && seen.insert(key(top)) {
            let next = format!("{}:{}", text(top, "profile"), text(top, "superseded_by"));
            match by_key.get(&next) {
                Some(n) => top = n,
                None => break,
            }
        }
        if current(top) {
            replaced.entry(key(top)).or_default().push((*f).clone());
        }
    }
    let mut groups: Vec<Group> = Vec::new();
    let mut add = |fact: &Row, old: Vec<Row>| {
        let heading = Some(text(fact, "heading")).filter(|h| !h.is_empty()).unwrap_or("Notes");
        let claim = Claim {
            fact: fact.clone(),
            old,
        };
        match groups.iter_mut().find(|g| g.heading == heading) {
            Some(g) => g.claims.push(claim),
            None => groups.push(Group {
                heading: heading.to_string(),
                claims: vec![claim],
            }),
        }
    };
    for f in mine.iter().filter(|f| current(f) && !is_old(f, now)) {
        let mut old = replaced.remove(&key(f)).unwrap_or_default();
        old.sort_by_key(|o| -num(o, "at"));
        add(f, old);
    }
    for f in proposals(facts).into_iter().filter(|f| page_of(f) == page) {
        add(f, Vec::new());
    }
    for g in &mut groups {
        g.claims.sort_by_key(|c| -num(&c.fact, "at"));
    }
    let newest = |g: &Group| g.claims.iter().map(|c| num(&c.fact, "at")).max().unwrap_or(0);
    groups.sort_by_key(|g| -newest(g));
    groups
}

pub fn older_claims(facts: &[Row], page: Option<&str>, now: i64) -> Vec<Row> {
    let current = current_claim(facts);
    let mut out: Vec<Row> = facts
        .iter()
        .filter(|f| {
            !deleted(f)
                && page_of(f) == page
                && (state(f) == Some("retired") || (matches!(state(f), None | Some("live")) && current(f)))
                && is_old(f, now)
        })
        .cloned()
        .collect();
    out.sort_by_key(|f| -num(f, "at"));
    out
}

// The page's live claims past the age: the ones to confirm. A page has them in Older, Memory in place.
pub fn stale_claims(facts: &[Row], page: Option<&str>, now: i64) -> HashSet<String> {
    let current = current_claim(facts);
    live(facts)
        .filter(|f| page_of(f) == page && current(f) && past_age(f, now))
        .map(key)
        .collect()
}

// What a row of the index says of a page.
pub struct PageLine {
    // The newest of its current claims, on one line.
    pub newest: Option<String>,
    // When the page or one of its claims last changed.
    pub changed: i64,
}

// The time of the last edit, leaving out the fields that say nothing new.
fn edited_at(r: &Row, quiet: &[&str]) -> i64 {
    let times = parse_times(r.get("field_times"));
    let said = times.iter().filter(|(k, _)| !quiet.contains(&k.as_str()));
    said.map(|(_, t)| *t).max().unwrap_or_else(|| num(r, "updated_at"))
}

// By page key. A claim that a chat read, or that waits for review, has not changed its page.
pub fn page_lines(pages: &[Row], facts: &[Row]) -> HashMap<String, PageLine> {
    let mut out: HashMap<String, PageLine> = HashMap::new();
    for p in live(pages) {
        let changed = edited_at(p, &["sort"]);
        out.insert(key(p), PageLine { newest: None, changed });
    }
    let current = current_claim(facts);
    let mut newest: HashMap<String, &Row> = HashMap::new();
    for f in facts {
        let decided = matches!(state(f), None | Some("live" | "retired"));
        if deleted(f) || !decided || page_of(f).is_none() {
            continue;
        }
        let k = page_key(text(f, "profile"), page_of(f));
        let Some(line) = out.get_mut(&k) else { continue };
        line.changed = line.changed.max(edited_at(f, &["used_at", "used_count"]));
        if state(f) != Some("retired") && current(f) {
            let top = newest.entry(k).or_insert(f);
            if num(f, "at") > num(top, "at") {
                *top = f;
            }
        }
    }
    for (k, f) in newest {
        if let Some(line) = out.get_mut(&k) {
            line.newest = Some(one_line(text(f, "text")));
        }
    }
    out
}

pub fn one_line(t: &str) -> String {
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

// The `n` pages that changed last; none when the sections hold no more than those.
pub fn recent_pages(pages: &[Row], lines: &HashMap<String, PageLine>, n: usize) -> Vec<Row> {
    let mut list: Vec<&Row> = live(pages).filter(|p| text(p, "section") != "overview").collect();
    if list.len() <= n {
        return Vec::new();
    }
    list.sort_by_key(|p| -lines.get(&key(p)).map_or(0, |l| l.changed));
    list.into_iter().take(n).cloned().collect()
}

// The source that every claim of a group of two or more has, which then stands once under the group.
pub fn shared_source(claims: &[Claim]) -> Option<String> {
    let first = source_labels(&claims.first()?.fact);
    let same = claims.len() > 1 && claims.iter().all(|c| source_labels(&c.fact) == first);
    (same && !first.is_empty()).then_some(first)
}

pub fn source_labels(f: &Row) -> String {
    let labels: Vec<String> = sources_of(f).into_iter().map(|s| s.label).collect();
    labels.join(", ")
}

// The claim that follows `at` once `gone` are decided or skipped: the next one left, and after the last one the first.
pub fn next_claim(order: &[String], at: &str, gone: &[String]) -> Option<String> {
    let i = order.iter().position(|k| k == at).unwrap_or(0);
    let mut round = order[i..].iter().chain(&order[..i]);
    round.find(|k| !gone.contains(k)).cloned()
}

// Where ↑ and ↓ lead: ↓ starts at the first claim, and both stop at the ends.
pub fn step_claim(order: &[String], at: Option<&str>, down: bool) -> Option<String> {
    let i = at.and_then(|k| order.iter().position(|o| o == k));
    let next = match (i, down) {
        (None, true) => 0,
        (None, false) => return None,
        (Some(i), true) => (i + 1).min(order.len() - 1),
        (Some(i), false) => i.saturating_sub(1),
    };
    order.get(next).cloned()
}

pub fn proposed_page_ids(facts: &[Row]) -> HashSet<String> {
    facts
        .iter()
        .filter(|f| !deleted(f) && state(f) == Some("proposed"))
        .filter_map(|f| page_of(f).map(str::to_string))
        .collect()
}

pub fn needs_review(page: &Row, proposed: &HashSet<String>) -> bool {
    state(page) == Some("proposed") || proposed.contains(text(page, "id"))
}

pub fn archived_pages(pages: &[Row]) -> Vec<Row> {
    let mut out: Vec<Row> = pages
        .iter()
        .filter(|p| !deleted(p) && state(p) == Some("retired"))
        .cloned()
        .collect();
    out.sort_by_key(|p| -num(p, "updated_at"));
    out
}

pub fn overview(pages: &[Row]) -> Option<Row> {
    live(pages).find(|p| text(p, "section") == "overview").cloned()
}

// The index's sections: Teams, Projects, People, Practices, then the rest by name; pages by their sort.
pub fn sections(pages: &[Row]) -> Vec<(String, Vec<Row>)> {
    let rest: Vec<&Row> = live(pages).filter(|p| text(p, "section") != "overview").collect();
    let name = |p: &Row| {
        Some(text(p, "section"))
            .filter(|s| !s.is_empty())
            .unwrap_or("Pages")
            .to_string()
    };
    let mut names: Vec<String> = Vec::new();
    for p in &rest {
        let n = name(p);
        if !names.contains(&n) {
            names.push(n);
        }
    }
    let rank = |n: &str| SECTION_ORDER.iter().position(|s| *s == n).unwrap_or(99);
    names.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| a.cmp(b)));
    names
        .into_iter()
        .map(|n| {
            let mut list: Vec<Row> = rest.iter().filter(|p| name(p) == n).map(|p| (*p).clone()).collect();
            list.sort_by(|a, b| sort_of(a).total_cmp(&sort_of(b)));
            (n, list)
        })
        .collect()
}

fn sort_of(p: &Row) -> f64 {
    p.get("sort").and_then(Value::as_f64).unwrap_or(0.0)
}

pub fn next_sort(sections: &[(String, Vec<Row>)]) -> f64 {
    sections
        .iter()
        .find(|s| s.0 == "Pages")
        .map_or(0.0, |s| s.1.iter().map(sort_of).fold(0.0, f64::max))
        + 1.0
}

// The section of the claims whose page is gone.
const GONE: &str = "gone";

#[derive(Debug, PartialEq)]
pub struct ReviewFilter {
    pub key: String,
    pub label: String,
    pub count: usize,
}

pub struct ReviewSection {
    pub key: String,
    pub title: String,
    pub claims: Vec<Row>,
}

pub struct ReviewList {
    pub filters: Vec<ReviewFilter>,
    pub filter: String,
    pub sections: Vec<ReviewSection>,
}

// The Review claims list: chips (All, one per source label, New pages; none at 0), the filter in use (All when the
// asked one has no rows), and the shown claims by page, newest first, those of a page that is gone last.
pub fn review_list(pages: &[Row], facts: &[Row], filter: &str) -> ReviewList {
    let list = page_proposals(facts);
    let alive: HashMap<String, &Row> = pages.iter().filter(|p| !deleted(p)).map(|p| (key(p), p)).collect();
    let page_row = |f: &Row| page_of(f).and_then(|p| alive.get(&format!("{}:{p}", text(f, "profile"))).copied());
    let source_key = |f: &Row| proposal_source(f).map(|s| format!("source:{s}"));
    let is_new = |f: &Row| page_row(f).is_some_and(|p| state(p) == Some("proposed"));
    let mut filters = vec![ReviewFilter {
        key: "all".into(),
        label: "All".into(),
        count: list.len(),
    }];
    for f in &list {
        let Some(k) = source_key(f) else { continue };
        match filters.iter_mut().find(|x| x.key == k) {
            Some(c) => c.count += 1,
            None => filters.push(ReviewFilter {
                key: k,
                label: proposal_source(f).unwrap_or_default().into(),
                count: 1,
            }),
        }
    }
    filters.push(ReviewFilter {
        key: "new".into(),
        label: "New pages".into(),
        count: list.iter().filter(|f| is_new(f)).count(),
    });
    filters.retain(|c| c.key == "all" || c.count > 0);
    let shown = if filters.iter().any(|c| c.key == filter) {
        filter
    } else {
        "all"
    }
    .to_string();
    let matches = |f: &Row| match shown.as_str() {
        "all" => true,
        "new" => is_new(f),
        s => source_key(f).as_deref() == Some(s),
    };
    let mut sections: Vec<ReviewSection> = Vec::new();
    for f in list.into_iter().filter(|f| matches(f)) {
        let page = page_row(f);
        let k = page.map_or_else(|| GONE.to_string(), key);
        match sections.iter_mut().find(|s| s.key == k) {
            Some(s) => s.claims.push(f.clone()),
            None => sections.push(ReviewSection {
                key: k,
                title: page.map_or_else(
                    || "Page not found".to_string(),
                    |p| {
                        let new = if state(p) == Some("proposed") {
                            " (new page)"
                        } else {
                            ""
                        };
                        format!("{}{new}", page_title(p))
                    },
                ),
                claims: vec![f.clone()],
            }),
        }
    }
    sections.sort_by_key(|s| s.key == GONE);
    ReviewList {
        filters,
        filter: shown,
        sections,
    }
}

// The live claim a proposal replaces: the named claim, or the claim that has since superseded it.
pub fn replaced_claim<'a>(fact: &Row, facts: &'a [Row]) -> Option<&'a Row> {
    let profile = text(fact, "profile");
    let id = replace_target(facts, link(fact, "replaces")?, profile)?;
    facts
        .iter()
        .find(|f| text(f, "id") == id && text(f, "profile") == profile)
}

fn undecided() -> Row {
    obj(json!({ "state": "proposed", "decided_at": null, "reject_reason": null }))
}

fn decided(state: &str, at: i64, reason: Option<&str>) -> Row {
    obj(json!({ "state": state, "decided_at": at, "reject_reason": reason }))
}

pub fn approve_changes(fact: &Row, pages: &[Row], facts: &[Row], at: i64) -> Vec<Change> {
    let profile = text(fact, "profile");
    let page = pages.iter().find(|p| {
        page_of(fact) == Some(text(p, "id")) && text(p, "profile") == profile && state(p) == Some("proposed")
    });
    let mut out = vec![Change {
        table: "facts",
        row: fact.clone(),
        patch: decided("live", at, None),
        undo: undecided(),
    }];
    if let Some(p) = page {
        out.push(Change {
            table: "pages",
            row: p.clone(),
            patch: obj(json!({ "state": "live" })),
            undo: obj(json!({ "state": "proposed" })),
        });
    }
    if let Some(old) = replaced_claim(fact, facts) {
        // The memory that takes a pinned one's place is pinned too.
        if num(old, "pinned") > 0 && num(fact, "pinned") == 0 {
            out[0].patch.insert("pinned".into(), json!(at));
            out[0].undo.insert("pinned".into(), Value::Null);
        }
        out.push(Change {
            table: "facts",
            row: old.clone(),
            patch: obj(json!({ "superseded_by": text(fact, "id") })),
            undo: obj(json!({ "superseded_by": null })),
        });
    }
    out
}

// Approves in order, each against the facts as the ones before left them, setting a proposed page live once.
pub fn approve_all_changes(list: &[Row], pages: &[Row], facts: &[Row], at: i64) -> Vec<Change> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut now: Vec<Row> = facts.to_vec();
    for f in list {
        let changes = approve_changes(f, pages, &now, at);
        for r in &mut now {
            if let Some(c) = changes.iter().find(|c| c.table == "facts" && key(&c.row) == key(r)) {
                r.extend(c.patch.clone());
            }
        }
        for c in changes {
            if c.table == "pages" && !seen.insert(key(&c.row)) {
                continue;
            }
            out.push(c);
        }
    }
    out
}

// Rejects the claims, and each proposed page none of whose proposals is left.
pub fn reject_changes(list: &[Row], pages: &[Row], facts: &[Row], reason: Option<&str>, at: i64) -> Vec<Change> {
    let keys: HashSet<String> = list.iter().map(key).collect();
    let fact_page = |f: &Row| page_key(text(f, "profile"), page_of(f));
    let left: HashSet<String> = proposals(facts)
        .into_iter()
        .filter(|f| !keys.contains(&key(f)))
        .map(fact_page)
        .collect();
    let hit: HashSet<String> = list.iter().map(fact_page).collect();
    let mut out: Vec<Change> = list
        .iter()
        .map(|f| Change {
            table: "facts",
            row: f.clone(),
            patch: decided("rejected", at, reason),
            undo: undecided(),
        })
        .collect();
    out.extend(
        pages
            .iter()
            .filter(|p| !deleted(p) && state(p) == Some("proposed") && hit.contains(&key(p)) && !left.contains(&key(p)))
            .map(|p| Change {
                table: "pages",
                row: p.clone(),
                patch: obj(json!({ "state": "rejected" })),
                undo: obj(json!({ "state": "proposed" })),
            }),
    );
    out
}

// For each proposal that names no claim to replace, the current live claim in its profile it repeats.
pub fn similar_live(list: &[&Row], facts: &[Row]) -> HashMap<String, Row> {
    let current = current_claim(facts);
    let mut by_profile: HashMap<&str, Vec<&Row>> = HashMap::new();
    for c in live(facts).filter(|f| current(f)) {
        by_profile.entry(text(c, "profile")).or_default().push(c);
    }
    let indexes: HashMap<&str, ClaimIndex<&Row>> = by_profile
        .into_iter()
        .map(|(p, claims)| (p, ClaimIndex::new(claims.into_iter().map(|c| (c, text(c, "text"))))))
        .collect();
    list.iter()
        .filter(|f| link(f, "replaces").is_none())
        .filter_map(|f| {
            let old = indexes.get(text(f, "profile"))?.similar(text(f, "text"))?;
            Some((key(f), (*old).clone()))
        })
        .collect()
}

// Current page claims that a later decision (last `days` days) may have changed: the decision names the page's
// title and shares two key words with the claim. Claims a pending proposal replaces are left out.
pub fn drift_facts(facts: &[Row], pages: &[Row], meetings: &[Row], now: i64, days: i64) -> Vec<(Row, Decision)> {
    let cutoff = now - days * 86_400_000;
    let decisions: Vec<(Decision, _)> = decision_log(meetings)
        .into_iter()
        .filter(|d| d.at > cutoff && d.at <= now)
        .map(|d| {
            let k = decision_key(&d.text, text(&d.meeting, "title"));
            (d, k)
        })
        .collect();
    let page_words: HashMap<String, Vec<String>> =
        live(pages).map(|p| (key(p), title_words(text(p, "title")))).collect();
    let current = current_claim(facts);
    let pending: HashSet<String> = proposals(facts)
        .into_iter()
        .filter_map(|f| link(f, "replaces").map(|r| format!("{}:{r}", text(f, "profile"))))
        .collect();
    let mut out: Vec<(Row, Decision)> = Vec::new();
    for f in live(facts) {
        let Some(page) = page_of(f) else { continue };
        if !current(f) || pending.contains(&key(f)) {
            continue;
        }
        let Some(title) = page_words
            .get(&format!("{}:{page}", text(f, "profile")))
            .filter(|t| !t.is_empty())
        else {
            continue;
        };
        let words = key_words(text(f, "text"));
        let hit = decisions.iter().find(|(d, k)| {
            text(&d.meeting, "profile") == text(f, "profile") && d.at > fact_time(f) && may_change(k, &words, title)
        });
        if let Some((d, _)) = hit {
            out.push((
                f.clone(),
                Decision {
                    meeting: d.meeting.clone(),
                    text: d.text.clone(),
                    at: d.at,
                },
            ));
        }
    }
    out.sort_by_key(|(_, d)| -d.at);
    out
}

pub(crate) fn query_words(q: &str) -> Vec<String> {
    q.to_lowercase().split_whitespace().map(str::to_string).collect()
}

pub(crate) fn has_all(words: &[String], parts: &[&str]) -> bool {
    let hay = parts.join(" ").to_lowercase();
    !words.is_empty() && words.iter().all(|w| hay.contains(w.as_str()))
}

// Claims past the age, oldest first: memories, and page claims no meeting of the last 90 days mentions the page of.
pub fn stale_facts(facts: &[Row], pages: &[Row], meetings: &[Row], now: i64) -> Vec<Row> {
    let cutoff = now - RETIRE_AFTER;
    let current = current_claim(facts);
    let titles: HashMap<String, &str> = live(pages).map(|p| (key(p), text(p, "title"))).collect();
    let recent: Vec<&Row> = live(meetings)
        .filter(|m| at_time(m.get("starts_at")).unwrap_or(0) > cutoff)
        .collect();
    let mut touched: HashMap<String, bool> = HashMap::new();
    let mut out: Vec<Row> = Vec::new();
    for f in live(facts) {
        if !current(f) || !past_age(f, now) {
            continue;
        }
        let Some(page) = page_of(f) else {
            out.push(f.clone());
            continue;
        };
        let k = format!("{}:{page}", text(f, "profile"));
        let Some(title) = titles.get(&k) else { continue };
        let mentioned = *touched.entry(k).or_insert_with(|| {
            let words = query_words(title);
            recent
                .iter()
                .any(|m| has_all(&words, &[text(m, "title"), text(m, "summary"), text(m, "decisions")]))
        });
        if !mentioned {
            out.push(f.clone());
        }
    }
    out.sort_by_key(|f| num(f, "at"));
    out
}

// Live current claims and retired ones: what the wiki search covers.
pub fn wiki_claims(facts: &[Row]) -> Vec<&Row> {
    let current = current_claim(facts);
    facts
        .iter()
        .filter(|f| {
            !deleted(f) && (state(f) == Some("retired") || (matches!(state(f), None | Some("live")) && current(f)))
        })
        .collect()
}

// All words in the title first, then some, then none; newest first within.
pub(crate) fn rank<'a>(
    rows: Vec<&'a Row>,
    words: &[String],
    title: &str,
    body: impl Fn(&Row) -> String,
) -> Vec<&'a Row> {
    let mut scored: Vec<(usize, i64, &Row)> = rows
        .into_iter()
        .filter_map(|r| {
            let t = text(r, title).to_lowercase();
            let hay = format!("{t} {}", body(r).to_lowercase());
            if !words.iter().all(|w| hay.contains(w.as_str())) {
                return None;
            }
            let in_title = words.iter().filter(|w| t.contains(w.as_str())).count();
            let tier = if in_title == words.len() {
                0
            } else if in_title > 0 {
                1
            } else {
                2
            };
            let at = r
                .get("at")
                .and_then(Value::as_i64)
                .unwrap_or_else(|| num(r, "updated_at"));
            Some((tier, -at, r))
        })
        .collect();
    scored.sort_by_key(|s| (s.0, s.1));
    scored.into_iter().map(|s| s.2).collect()
}

// Pages whose title or summary hold every word, then claims whose text or source labels do.
pub fn search_wiki<'a>(pages: &'a [Row], facts: &'a [Row], query: &str) -> (Vec<&'a Row>, Vec<&'a Row>) {
    let words = query_words(query);
    if words.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let labels = |f: &Row| sources_of(f).into_iter().map(|s| s.label).collect::<Vec<_>>().join(" ");
    let hit_pages: Vec<&Row> = live(pages)
        .filter(|p| has_all(&words, &[text(p, "title"), text(p, "summary")]))
        .collect();
    let hit_claims: Vec<&Row> = wiki_claims(facts)
        .into_iter()
        .filter(|f| has_all(&words, &[text(f, "text"), &labels(f)]))
        .collect();
    (
        rank(hit_pages, &words, "title", |p| text(p, "summary").to_string()),
        rank(hit_claims, &words, "text", labels),
    )
}

pub fn new_page(id: String, title: &str, sort: f64, profile: &str, now: i64) -> Row {
    obj(json!({
        "id": id, "profile": profile, "version": 0, "updated_at": now, "deleted": 0, "dirty": 1,
        "field_times": json!({ "title": now, "section": now, "summary": now, "sort": now }).to_string(),
        "title": title, "section": "Pages", "summary": null, "sort": sort, "state": null,
    }))
}

pub fn new_fact(id: String, text: &str, page: Option<&str>, profile: &str, now: i64) -> Row {
    obj(json!({
        "id": id, "profile": profile, "version": 0, "updated_at": now, "deleted": 0, "dirty": 1,
        "field_times": json!({ "text": now, "page_id": now, "at": now, "state": now, "added_by": now }).to_string(),
        "text": text, "page_id": page, "at": now, "state": "proposed", "added_by": "you",
    }))
}

// A live Memory claim: trimmed, at most 400 characters; None when blank.
pub fn memory_claim(id: String, text: &str, profile: &str, now: i64) -> Option<Row> {
    let body: String = text.trim().chars().take(400).collect();
    if body.is_empty() {
        return None;
    }
    let mut f = new_fact(id, &body, None, profile, now);
    f.insert("state".into(), json!("live"));
    Some(f)
}

// The current live Memory claim of the profile that the remembered text overlaps.
pub fn restated_claim<'a>(text_: &str, facts: &'a [Row], profile: &str) -> Option<&'a Row> {
    let current = current_claim(facts);
    let mine = live(facts).filter(|f| text(f, "profile") == profile && page_of(f).is_none() && current(f));
    ClaimIndex::new(mine.map(|f| (f, text(f, "text"))))
        .similar(text_)
        .copied()
}

pub fn claim_cite(f: &Row, page: &str, date: impl Fn(i64) -> String) -> String {
    let srcs: Vec<String> = sources_of(f).into_iter().map(|s| s.label).collect();
    let at = num(f, "at");
    let tail = if srcs.is_empty() {
        String::new()
    } else if at > 0 {
        format!(" ({}, {})", srcs.join(", "), date(at))
    } else {
        format!(" ({})", srcs.join(", "))
    };
    format!("{page}: {}{tail}", text(f, "text"))
}

// The question plus up to 200 current claims (of one page, or the whole wiki) for an Ask chat.
pub fn wiki_ask_text(question: &str, pages: &[Row], facts: &[Row], page: Option<&str>, now: i64) -> String {
    let titles: HashMap<&str, &str> = pages.iter().map(|p| (text(p, "id"), text(p, "title"))).collect();
    let current = current_claim(facts);
    let mut claims: Vec<&Row> = live(facts)
        .filter(|f| current(f) && !is_old(f, now) && (page.is_none() || page_of(f) == page))
        .collect();
    claims.sort_by_key(|f| -fact_time(f));
    let lines: Vec<String> = claims
        .iter()
        .take(200)
        .map(|f| {
            let title = page_of(f)
                .and_then(|p| titles.get(p).copied())
                .filter(|t| !t.is_empty())
                .unwrap_or("Memory");
            let at = num(f, "at");
            let date = if at > 0 {
                jiff::Timestamp::from_millisecond(at)
                    .map(|t| format!(" {}:", t.strftime("%Y-%m-%d")))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let srcs: Vec<String> = sources_of(f).into_iter().map(|s| s.label).collect();
            let srcs = if srcs.is_empty() {
                String::new()
            } else {
                format!(" ({})", srcs.join(", "))
            };
            let contested = if link(f, "contested").is_some() {
                " (contested)"
            } else {
                ""
            };
            format!("- [{title}]{date} {}{srcs}{contested}", text(f, "text"))
        })
        .collect();
    let head = match page {
        Some(p) => format!("Claims on the wiki page \"{}\"", titles.get(p).copied().unwrap_or("")),
        None => "Claims in my team wiki".to_string(),
    };
    [
        question.to_string(),
        format!("\n{head}:\n{}", lines.join("\n")),
        "\nAnswer from these claims first and name the claims you used; use my Slack, Linear and Calendar connectors when they are not enough.".to_string(),
    ]
    .join("\n")
}

pub struct Mention {
    pub kind: &'static str,
    pub key: String,
    pub title: String,
}

fn is_word(c: Option<char>) -> bool {
    c.is_some_and(char::is_alphanumeric)
}

fn has_phrase(hay: &str, phrase: &str) -> bool {
    let mut from = 0;
    while let Some(i) = hay[from..].find(phrase).map(|i| i + from) {
        let end = i + phrase.len();
        if !is_word(hay[..i].chars().next_back()) && !is_word(hay[end..].chars().next()) {
            return true;
        }
        from = i + hay[i..].chars().next().map_or(1, char::len_utf8);
    }
    false
}

// The open tasks (by due time) and live meetings (newest first) that name a page's title as a whole phrase, with their
// profile and key words.
#[derive(Default)]
pub struct Mentions {
    skip: HashSet<String>,
    found: Vec<(String, HashSet<String>, Mention)>,
}

impl Mentions {
    pub fn new(items: &[Row], meetings: &[Row], title: &str) -> Self {
        let phrase = title.trim().to_lowercase();
        if phrase.chars().count() < 3 {
            return Self::default();
        }
        let mut found = Vec::new();
        let mut add = |r: &Row, kind: &'static str, title: fn(&Row) -> String, parts: &[&str]| {
            let all = parts.join(" ");
            if has_phrase(&all.to_lowercase(), &phrase) {
                let mention = Mention {
                    kind,
                    key: key(r),
                    title: title(r),
                };
                found.push((text(r, "profile").to_string(), key_words(&all), mention));
            }
        };
        let mut tasks: Vec<&Row> = items
            .iter()
            .filter(|r| text(r, "status") == "open" && !deleted(r))
            .collect();
        let due = |r: &Row| {
            (
                at_time(r.get("at")).unwrap_or(i64::MAX),
                r.get("rank").and_then(Value::as_f64).unwrap_or(1e15),
            )
        };
        tasks.sort_by(|a, b| {
            let (x, y) = (due(a), due(b));
            x.0.cmp(&y.0).then(x.1.total_cmp(&y.1))
        });
        for r in tasks {
            add(
                r,
                "task",
                crate::hub::rows::shown_title,
                &[text(r, "title"), text(r, "text")],
            );
        }
        let mut ms: Vec<&Row> = live(meetings).collect();
        ms.sort_by_key(|m| -at_time(m.get("starts_at")).unwrap_or(0));
        for m in ms {
            let parts = ["title", "notes", "summary", "decisions"].map(|k| text(m, k));
            add(m, "meeting", crate::hub::rows::meeting_title, &parts);
        }
        Self {
            skip: key_words(&phrase),
            found,
        }
    }

    // Those of the claim's profile that share a key word with it beyond the title's.
    pub fn of(&self, claim: &Row) -> Vec<&Mention> {
        let words = key_words(text(claim, "text"));
        let profile = text(claim, "profile");
        self.found
            .iter()
            .filter(|(p, found, _)| p == profile && words.iter().any(|w| !self.skip.contains(w) && found.contains(w)))
            .map(|(.., m)| m)
            .collect()
    }
}
