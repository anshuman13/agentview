// Notes and summary templates, the series audit, and the Markdown a meeting, its decisions or its agenda copy as.
use std::collections::HashMap;
use std::sync::LazyLock;

use hubstore::sync::{Row, num, text};
use jiff::tz::TimeZone;
use regex::Regex;

use super::rules::{Decision, ends, list_of, people_of, series_title, starts};
use crate::hub::rows::{live, meeting_title, shown_title};
use crate::hub::time::local;

pub const NOTES_TEMPLATES: [(&str, &str, &[&str]); 3] = [
    (
        "one_on_one",
        "1:1",
        &["Check-in", "Discussion", "Feedback", "Next steps"],
    ),
    ("standup", "Standup", &["Done", "Planned", "Blockers"]),
    (
        "decision",
        "Decision",
        &["Context", "Options", "Decision", "Owner and date"],
    ),
];

fn notes_template(key: &str) -> Option<&'static (&'static str, &'static str, &'static [&'static str])> {
    NOTES_TEMPLATES.iter().find(|t| t.0 == key)
}

pub fn notes_template_text(key: &str) -> String {
    notes_template(key).map_or_else(String::new, |t| t.2.iter().map(|h| format!("## {h}\n\n")).collect())
}

// The caret in UTF-16 units, as web's `notesTemplateCaret`.
pub fn notes_template_caret(key: &str) -> usize {
    notes_template(key).map_or(0, |t| format!("## {}\n", t.2[0]).encode_utf16().count())
}

pub fn series_key(m: &Row) -> String {
    let title = series_title(text(m, "title"));
    format!(
        "{}:{}",
        text(m, "profile"),
        if title.is_empty() {
            text(m, "id").to_string()
        } else {
            title
        }
    )
}

pub fn notes_template_chips(m: &Row, picks: &HashMap<String, String>) -> Vec<(&'static str, bool)> {
    let picked = picks.get(&series_key(m)).and_then(|p| notes_template(p)).map(|t| t.0);
    let mut order: Vec<&'static str> = picked.into_iter().collect();
    order.extend(NOTES_TEMPLATES.iter().map(|t| t.0).filter(|k| Some(*k) != picked));
    order.into_iter().map(|k| (k, Some(k) == picked)).collect()
}

pub const SUMMARY_TEMPLATES: [(&str, &str, &str); 5] = [
    ("default", "Default", ""),
    (
        "one_on_one",
        "1:1",
        "This was a 1:1. Summarize what we discussed about work, feedback, career and wellbeing, then the commitments each of us made and anything to raise next time.",
    ),
    (
        "standup",
        "Standup",
        "This was a standup. Summarize per person what was done, what is planned and what blocks them, and name the blockers that need follow-up.",
    ),
    (
        "interview",
        "Interview",
        "This was a job interview. Summarize the candidate background, strengths, concerns and notable answers, then the signals for and against hiring and the agreed next step.",
    ),
    (
        "planning",
        "Planning",
        "This was a planning meeting. Summarize the goals, the scope and priorities chosen, owners and dates, open risks and what was deferred.",
    ),
];

static ONE_ON_ONE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b1[:-]1\b|\b1on1\b|\bone[- ]on[- ]one\b").unwrap());
static PAIR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\S\s*/\s*\S").unwrap());
static STANDUP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"stand-?up|\bdaily\b").unwrap());
static PLANNING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"planning|\bplan\b").unwrap());

pub fn template_for(m: &Row, series: &[Row], picks: &HashMap<String, String>) -> &'static str {
    if let Some(t) = picks
        .get(&series_key(m))
        .and_then(|p| SUMMARY_TEMPLATES.iter().find(|t| t.0 == p))
    {
        return t.0;
    }
    let title = text(m, "title").to_lowercase();
    let mut people = people_of(m).len();
    if people == 0 {
        people = series.first().map_or(0, |s| people_of(s).len());
    }
    if ONE_ON_ONE.is_match(&title) || (PAIR.is_match(&title) && people == 2) {
        "one_on_one"
    } else if STANDUP.is_match(&title) {
        "standup"
    } else if title.contains("interview") {
        "interview"
    } else if PLANNING.is_match(&title) {
        "planning"
    } else if people == 2 {
        "one_on_one"
    } else {
        "default"
    }
}

#[derive(Debug, Clone)]
pub struct SeriesValue {
    pub title: String,
    pub latest: Row,
    pub count: usize,
    pub hours: f64,
    pub decisions: usize,
    pub actions: usize,
    pub recent_hours: f64,
    pub quiet: bool,
}

const HOUR: i64 = 3_600_000;
const WEEK: i64 = 7 * 24 * HOUR;

fn midnight(t: i64, tz: &TimeZone) -> bool {
    let z = jiff::Timestamp::from_millisecond(t).map(|s| s.to_zoned(tz.clone()));
    z.is_ok_and(|z| z.hour() == 0 && z.minute() == 0 && z.second() == 0 && z.subsec_nanosecond() == 0)
}

// Recurring series of the last eight weeks with their hours, decisions and my actions; quiet ones (time in the last
// four weeks but nothing decided or taken on) first.
pub fn series_audit(meetings: &[Row], items: &[Row], now: i64, tz: &TimeZone) -> Vec<SeriesValue> {
    let mut mine: HashMap<String, usize> = HashMap::new();
    for r in items {
        if num(r, "deleted") != 0 || text(r, "meeting_id").is_empty() || !matches!(text(r, "status"), "open" | "done") {
            continue;
        }
        *mine
            .entry(format!("{}:{}", text(r, "profile"), text(r, "meeting_id")))
            .or_default() += 1;
    }
    let mut order: Vec<String> = Vec::new();
    let mut rows: HashMap<String, (SeriesValue, usize)> = HashMap::new();
    for m in live(meetings) {
        let (Some(s), Some(e)) = (starts(m), ends(m)) else {
            continue;
        };
        if e <= s || s > now || s < now - 8 * WEEK || (midnight(s, tz) && midnight(e, tz)) {
            continue;
        }
        let title = series_title(text(m, "title"));
        if title.is_empty() {
            continue;
        }
        let k = format!("{}:{title}", text(m, "profile"));
        let (row, recent_value) = rows.entry(k.clone()).or_insert_with(|| {
            order.push(k);
            (
                SeriesValue {
                    title: String::new(),
                    latest: m.clone(),
                    count: 0,
                    hours: 0.0,
                    decisions: 0,
                    actions: 0,
                    recent_hours: 0.0,
                    quiet: false,
                },
                0,
            )
        });
        let hours = ((e.min(now) - s) as f64 / HOUR as f64).min(8.0);
        let decisions = list_of(text(m, "decisions")).len();
        let actions = mine
            .get(&format!("{}:{}", text(m, "profile"), text(m, "id")))
            .copied()
            .unwrap_or(0);
        row.count += 1;
        row.hours += hours;
        row.decisions += decisions;
        row.actions += actions;
        if s >= now - 4 * WEEK {
            row.recent_hours += hours;
            *recent_value += decisions + actions;
        }
        if s >= starts(&row.latest).unwrap_or(0) {
            row.latest = m.clone();
        }
    }
    let mut out: Vec<SeriesValue> = order
        .iter()
        .filter_map(|k| rows.remove(k))
        .filter(|(r, _)| r.count > 1)
        .map(|(mut r, value)| {
            r.title = meeting_title(&r.latest);
            r.quiet = r.recent_hours > 0.0 && value == 0;
            r
        })
        .collect();
    out.sort_by(|a, b| {
        b.quiet
            .cmp(&a.quiet)
            .then_with(|| {
                if a.quiet {
                    b.recent_hours.total_cmp(&a.recent_hours)
                } else {
                    b.hours.total_cmp(&a.hours)
                }
            })
            .then_with(|| a.title.cmp(&b.title))
    });
    out
}

fn date_of(m: &Row) -> String {
    starts(m).map_or_else(String::new, |s| local(s).strftime("%Y-%m-%d").to_string())
}

fn dated(m: &Row, sep: &str, close: &str) -> String {
    let d = date_of(m);
    if d.is_empty() {
        meeting_title(m)
    } else {
        format!("{}{sep}{d}{close}", meeting_title(m))
    }
}

pub fn to_markdown(m: &Row, actions: &[Row]) -> String {
    let people = people_of(m);
    let decisions = list_of(text(m, "decisions"));
    let mut out = vec![format!("# {}", dated(m, " (", ")"))];
    if !people.is_empty() {
        out.push(format!("Attendees: {}", people.join(", ")));
    }
    let summary = text(m, "summary").trim();
    if !summary.is_empty() {
        out.push(format!("## Summary\n\n{summary}"));
    }
    if !decisions.is_empty() {
        let lines: Vec<String> = decisions.iter().map(|d| format!("- {d}")).collect();
        out.push(format!("## Decisions\n\n{}", lines.join("\n")));
    }
    let todo: Vec<String> = actions
        .iter()
        .filter(|a| text(a, "status") == "open")
        .map(|a| format!("- [ ] {}", shown_title(a)))
        .collect();
    if !todo.is_empty() {
        out.push(format!("## Actions\n\n{}", todo.join("\n")));
    }
    out.join("\n\n") + "\n"
}

pub fn decisions_markdown(rows: &[Decision]) -> String {
    let mut groups: Vec<(&Row, Vec<&str>)> = Vec::new();
    for d in rows {
        let k = (text(&d.meeting, "profile"), text(&d.meeting, "id"));
        match groups.iter_mut().find(|g| (text(g.0, "profile"), text(g.0, "id")) == k) {
            Some(g) => g.1.push(&d.text),
            None => groups.push((&d.meeting, vec![&d.text])),
        }
    }
    let parts: Vec<String> = groups
        .iter()
        .map(|(m, texts)| {
            let lines: Vec<String> = texts.iter().map(|t| format!("- {t}")).collect();
            format!("## {}\n\n{}", dated(m, ", ", ""), lines.join("\n"))
        })
        .collect();
    parts.join("\n\n") + "\n"
}

pub fn agenda_markdown(m: &Row, points: &[String], actions: &[String], questions: &[String]) -> String {
    let mut out = vec![format!("# Agenda: {}", dated(m, " (", ")"))];
    let people = people_of(m);
    if !people.is_empty() {
        out.push(format!("Attendees: {}", people.join(", ")));
    }
    for (head, lines) in [
        ("To raise", points),
        ("Open actions", actions),
        ("Open questions", questions),
    ] {
        if !lines.is_empty() {
            let l: Vec<String> = lines.iter().map(|x| format!("- [ ] {x}")).collect();
            out.push(format!("## {head}\n\n{}", l.join("\n")));
        }
    }
    out.join("\n\n") + "\n"
}
