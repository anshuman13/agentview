// Ports of `shared/wiki` (claim age, matching, edits, replace targets) and `shared/build/proposalSource.ts`.
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use hubstore::sync::{Row, num, text};
use regex::Regex;

use crate::hub::rows::deleted;

pub const DAY: i64 = 86_400_000;
pub const RETIRE_AFTER: i64 = 90 * DAY;
pub const USED_WITHIN: i64 = 30 * DAY;
const SIMILAR: f64 = 0.6;

const STOP: [&str; 27] = [
    "about", "after", "also", "from", "have", "into", "just", "more", "next", "only", "over", "should", "some", "than",
    "that", "their", "them", "then", "there", "they", "this", "until", "week", "when", "will", "with", "would",
];

static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}]{4,}").unwrap());

pub fn state(f: &Row) -> Option<&str> {
    f.get("state").and_then(|v| v.as_str())
}

// A non-empty string field, as JS treats a null or empty link.
pub fn link<'a>(r: &'a Row, k: &str) -> Option<&'a str> {
    Some(text(r, k)).filter(|s| !s.is_empty())
}

// Live, last dated over RETIRE_AFTER ago and not used lately: the app asks if it is still true.
pub fn past_age(f: &Row, now: i64) -> bool {
    let (at, used) = (num(f, "at"), num(f, "used_at"));
    !matches!(state(f), Some("retired" | "proposed"))
        && at > 0
        && now - at > RETIRE_AFTER
        && !(used > 0 && now - used <= USED_WITHIN)
}

// Retired, or past the age on a page. A memory never gets old by age.
pub fn is_old(f: &Row, now: i64) -> bool {
    state(f) == Some("retired") || (link(f, "page_id").is_some() && past_age(f, now))
}

pub fn key_words(t: &str) -> HashSet<String> {
    let lower = t.to_lowercase();
    WORD.find_iter(&lower)
        .map(|m| m.as_str())
        .filter(|w| !STOP.contains(w))
        .map(str::to_string)
        .collect()
}

pub fn title_words(t: &str) -> Vec<String> {
    t.to_lowercase().split_whitespace().map(str::to_string).collect()
}

pub struct DecisionKey {
    pub words: HashSet<String>,
    pub hay: String,
}

pub fn decision_key(text: &str, meeting_title: &str) -> DecisionKey {
    DecisionKey {
        words: key_words(text),
        hay: format!("{meeting_title} {text}").to_lowercase(),
    }
}

pub fn may_change(d: &DecisionKey, claim: &HashSet<String>, title: &[String]) -> bool {
    !title.is_empty()
        && title.iter().all(|w| d.hay.contains(w.as_str()))
        && d.words.iter().filter(|w| claim.contains(*w)).take(2).count() >= 2
}

// Claims by the key words in them, to find the one a text repeats without reading every claim again.
pub struct ClaimIndex<T> {
    // Each claim with how many key words it has.
    claims: Vec<(T, usize)>,
    by_word: HashMap<String, Vec<usize>>,
}

impl<T> ClaimIndex<T> {
    pub fn new<'a>(claims: impl Iterator<Item = (T, &'a str)>) -> Self {
        let mut index = Self {
            claims: Vec::new(),
            by_word: HashMap::new(),
        };
        for (claim, text) in claims {
            let words = key_words(text);
            let i = index.claims.len();
            index.claims.push((claim, words.len()));
            for w in words {
                index.by_word.entry(w).or_default().push(i);
            }
        }
        index
    }

    // The claim whose key words overlap the text's most, at 60% or more of the shorter list; the first wins a tie.
    pub fn similar(&self, text: &str) -> Option<&T> {
        let words = key_words(text);
        let mut shared = vec![0usize; self.claims.len()];
        for i in words.iter().filter_map(|w| self.by_word.get(w)).flatten() {
            shared[*i] += 1;
        }
        let mut best = None;
        let mut top = SIMILAR;
        for ((claim, len), n) in self.claims.iter().zip(shared) {
            if n == 0 {
                continue;
            }
            let score = n as f64 / words.len().min(*len) as f64;
            if score >= top && (best.is_none() || score > top) {
                best = Some(claim);
                top = score;
            }
        }
        best
    }
}

pub fn edited_claim_text(old: Option<&str>, next: &str) -> Option<String> {
    let t = next.trim();
    (!t.is_empty() && Some(t) != old).then(|| t.to_string())
}

// The live claim at the end of `id`'s superseded chain in `profile`; None for a loop or a claim that is not live.
pub fn replace_target<'a>(facts: &'a [Row], id: &str, profile: &str) -> Option<&'a str> {
    let alive = |at: &str| {
        facts.iter().find(|x| {
            text(x, "id") == at
                && text(x, "profile") == profile
                && !deleted(x)
                && matches!(state(x), None | Some("live"))
        })
    };
    let mut seen: HashSet<&str> = HashSet::new();
    let mut f = alive(id);
    while let Some(cur) = f {
        let cid = text(cur, "id");
        if !seen.insert(cid) {
            return None;
        }
        match link(cur, "superseded_by").and_then(alive) {
            Some(next) => f = Some(next),
            None => return Some(cid),
        }
    }
    None
}

pub fn proposal_source(f: &Row) -> Option<&'static str> {
    let id = text(f, "id");
    if id.starts_with("learn:") || id.starts_with("said:") {
        return Some("Chat learning");
    }
    if id.starts_with("upd:") {
        return Some("Decision update");
    }
    let by = text(f, "added_by");
    Some(match by {
        "" => return None,
        b if b.starts_with("faq:") => "Slack FAQ",
        "corrections" => "Draft edits",
        "voice" => "Your voice",
        "people" => "People",
        "you" => "You",
        b if b.starts_with("slack:") => "Slack",
        b if b.starts_with("pr:") => "Pull request",
        _ => "Agent proposal",
    })
}

// The chat id of a claim a chat added.
pub fn chat_of(f: &Row) -> Option<&str> {
    let by = text(f, "added_by");
    ["claude:", "openrouter:", "codex:"]
        .iter()
        .find_map(|p| by.strip_prefix(p))
        .filter(|s| !s.is_empty())
}
