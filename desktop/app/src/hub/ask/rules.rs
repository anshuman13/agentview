// The hub Ask bar rules, the profile a question belongs to, the text it sends, what counts as a question
// and the canned questions.
use std::collections::HashSet;
use std::sync::LazyLock;

use hubstore::sync::{Row, num, text};
use regex::Regex;

use crate::hub::meetings::rules::{others_of, starts};
use crate::hub::rows::{deleted, live, meeting_title, shown_title};
use crate::time::{at_hour, at_time, clock, local, week_day};

const DAY: i64 = 86_400_000;

static ASK_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(what|when|who|whom|why|how|which|where|did|does|is|are|was|were|can|could|should|will|would|summari[sz]e|explain|compare|look up|search|list|show|tell)\b").unwrap()
});
static PERSONAL_WORDS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(trip|travel|train|flight|fly|eurostar|hotel|airbnb|holiday|vacation|ferie|reise|museum|tickets?|restaurant|dinner|birthday|family|kids|weekend|booking|upgrade|plants?|garden|groceries|dentist|doctor|gym)\b").unwrap()
});
static WORK_WORDS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(slack|linear|jira|pr|pull request|oncall|on-call|standup|sprint|deploy|incident|ticket|review|roadmap|okr|team|colleague|1:1)\b").unwrap()
});

pub fn is_question(t: &str) -> bool {
    t.trim_end().ends_with('?') || ASK_RE.is_match(t.trim())
}

fn words(t: &str) -> HashSet<String> {
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 4)
        .map(str::to_string)
        .collect()
}

// Personal or work from travel/family or work words in the question and the titles of meetings from yesterday to
// a week ahead it shares words with; a tie keeps `fallback`.
pub fn guess_profile(question: &str, meetings: &[Row], fallback: &str, now: i64) -> String {
    let q = words(question);
    let near: Vec<&Row> = live(meetings)
        .filter(|m| starts(m).is_some_and(|s| s > now - DAY && s < now + 7 * DAY))
        .collect();
    let hits = |p: &str| {
        near.iter()
            .filter(|m| text(m, "profile") == p && words(text(m, "title")).iter().any(|w| q.contains(w)))
            .count()
    };
    let personal = if PERSONAL_WORDS.is_match(question) { 2 } else { 0 } + hits("personal");
    let work = if WORK_WORDS.is_match(question) { 2 } else { 0 } + hits("work");
    match personal.cmp(&work) {
        std::cmp::Ordering::Greater => "personal".into(),
        std::cmp::Ordering::Less => "work".into(),
        std::cmp::Ordering::Equal => fallback.into(),
    }
}

fn line(r: &Row) -> String {
    let source = text(r, "source");
    let bits: Vec<String> = [
        (!source.is_empty() && source != "capture").then(|| source.to_string()),
        at_time(r.get("at")).map(|at| format!("due {}", local(at).strftime("%a %H:%M"))),
        Some(text(r, "source_url").to_string()).filter(|u| !u.is_empty()),
    ]
    .into_iter()
    .flatten()
    .collect();
    let extra = if bits.is_empty() {
        String::new()
    } else {
        format!(" ({})", bits.join(", "))
    };
    format!("- [{}] {}{extra}", text(r, "profile"), shown_title(r))
}

// What other people said they would do in the last two weeks of meetings.
fn others_text(meetings: &[Row], now: i64) -> Vec<String> {
    live(meetings)
        .filter(|m| starts(m).is_some_and(|s| s > now - 14 * DAY && s < now))
        .flat_map(|m| {
            let (day, title) = (week_day(starts(m).unwrap_or(0), now), meeting_title(m));
            others_of(m)
                .into_iter()
                .map(move |(who, what)| format!("- {day} \"{title}\": {who}: {what}"))
        })
        .take(80)
        .collect()
}

// My personal meetings from the start of today to the end of the third day after.
fn plans_text(meetings: &[Row], now: i64) -> String {
    let (from, to) = (at_hour(now, 0, 0), at_hour(now, 4, 0));
    let mut plans: Vec<&Row> = live(meetings)
        .filter(|m| text(m, "profile") == "personal" && starts(m).is_some_and(|s| s >= from && s < to))
        .collect();
    plans.sort_by_key(|m| starts(m));
    let lines: Vec<String> = plans
        .iter()
        .take(30)
        .map(|m| {
            let s = starts(m).unwrap_or(0);
            format!("- {} {} {}", week_day(s, now), clock(s), meeting_title(m))
        })
        .collect();
    let body = if lines.is_empty() {
        "No personal meetings in the next 3 days.".to_string()
    } else {
        lines.join("\n")
    };
    format!("\nMy personal meetings, today and the next 3 days:\n{body}")
}

const WORK_TAIL: &str = "\nUse my Slack, Calendar, Gmail and Linear connectors when the question needs them. They are my work accounts: if the question is about my private life (travel, family, personal bookings), do not search them and reply in one line that it belongs in Personal.";
const PERSONAL_TAIL: &str = "\nRead these events in Calendar for location and notes. Then use Calendar, Gmail and web search to suggest concrete alternatives near where I am, each with opening hours and travel time. Change the calendar only after I confirm.";

// The question with my open items, what others took on (work) or my plans (personal), and how to use the connectors.
pub fn ask_text(question: &str, profile: &str, items: &[Row], meetings: &[Row], now: i64) -> String {
    let open: Vec<String> = items
        .iter()
        .filter(|r| !deleted(r) && text(r, "status") == "open" && text(r, "profile") == profile)
        .take(60)
        .map(line)
        .collect();
    let personal = profile == "personal";
    let others = if personal {
        Vec::new()
    } else {
        others_text(meetings, now)
    };
    let mut parts = vec![question.to_string()];
    if !open.is_empty() {
        parts.push(format!("\nMy open items in Mordin:\n{}", open.join("\n")));
    }
    if !others.is_empty() {
        parts.push(format!(
            "\nWhat others took on in recent meetings:\n{}",
            others.join("\n")
        ));
    }
    if personal {
        parts.push(plans_text(meetings, now));
        parts.push(PERSONAL_TAIL.into());
    } else {
        parts.push(WORK_TAIL.into());
    }
    parts.join("\n")
}

pub struct Recipe {
    pub label: &'static str,
    pub text: String,
    pub profile: Option<String>,
}

// One chip: prep when a meeting starts within the hour, the weekly update on Thursday and Friday afternoons,
// otherwise the time-of-day ask.
pub fn recipe(meetings: &[Row], now: i64) -> Recipe {
    let next = live(meetings)
        .filter(|m| starts(m).is_some_and(|s| s > now))
        .min_by_key(|m| num(m, "starts_at"));
    if let Some(m) = next.filter(|m| starts(m).is_some_and(|s| s - now < 3_600_000)) {
        let at = clock(starts(m).unwrap_or(now));
        return Recipe {
            label: "Prep next meeting",
            text: format!(
                "Prepare me for \"{}\" at {at}: who is in it, related Slack threads, Linear issues and docs, and what is still open from the last time we met.",
                meeting_title(m)
            ),
            profile: Some(text(m, "profile").to_string()),
        };
    }
    let z = local(now);
    let (day, h) = (z.weekday().to_sunday_zero_offset(), z.hour());
    let (label, text) = if (day == 4 || day == 5) && h >= 12 {
        (
            "Draft my weekly update",
            "Draft my weekly update from what I got done this week and the meetings I was in: done, in progress, next. Short bullets.",
        )
    } else if h < 12 {
        (
            "Suggest an order for today",
            "Suggest an order for today. Use my calendar for today and my open items, give each a time and point out conflicts.",
        )
    } else if h < 17 {
        (
            "What's next",
            "What should I do next? Use my calendar and my open items.",
        )
    } else {
        (
            "Wrap up my day",
            "Wrap up my day: what got done, what is still open, suggested meeting actions I have not confirmed, and my first meeting tomorrow.",
        )
    };
    Recipe {
        label,
        text: text.into(),
        profile: None,
    }
}
