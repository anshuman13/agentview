// Notes and summary templates, and the Markdown a meeting, its decisions or its agenda copy as.
use std::collections::HashMap;
use std::sync::LazyLock;

use hubstore::sync::{Row, text};
use regex::Regex;

use super::rules::{Decision, list_of, people_of, series_title, starts};
use crate::hub::rows::meeting_title;
use crate::hub::tasks::parts::task_title;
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
        .map(|a| format!("- [ ] {}", task_title(a)))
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
