// The framed document a sketch shows, its title, search and rename rules, and the groups of the list.
use std::sync::LazyLock;

use regex::Regex;

use crate::net::SketchFile;
use crate::time::{at_hour, day_start, local};

const GUARD: &str = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\"><base target=\"_blank\">";

// The list shows a search box once it holds more than this many sketches.
pub const SEARCH_MIN: usize = 6;
const MAX_SKETCH: usize = 1_000_000;

static META: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>"#).unwrap());
static EQUIV: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bhttp-equiv\b").unwrap());
static TARGET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)([\s/"'])target\s*="#).unwrap());
static DOCTYPE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\s*<!doctype[^>]*>").unwrap());
static PATH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(^|/)\.(mekk|agentview|claude)/sketches/[^/]+\.html$").unwrap());

static TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<title\b[^>]*>([^<]*)</title>").unwrap());
static BODY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<(?:body|svg)\b").unwrap());

pub fn is_sketch_path(path: &str) -> bool {
    PATH.is_match(path)
}

// Our own html and head come first so the policy covers the file; http-equiv metas go and targets are renamed.
// state: what a design of a build shows (`html[data-state]`). The first html tag wins, so it holds over the file's own.
pub fn sketch_doc(html: &str, theme: &str, state: Option<&str>) -> String {
    let clean = META.replace_all(html, |c: &regex::Captures| {
        if EQUIV.is_match(&c[0]) {
            String::new()
        } else {
            c[0].to_string()
        }
    });
    let clean = TARGET.replace_all(&clean, "${1}data-target=");
    let doctype = DOCTYPE.find(&clean).map_or("", |m| m.as_str());
    let state = state.map_or(String::new(), |s| format!(" data-state=\"{s}\""));
    format!(
        "{doctype}<html data-theme=\"{theme}\"{state}><head>{GUARD}</head>{}",
        &clean[doctype.len()..]
    )
}

// Why a read sketch cannot be shown: "gone" (also a file that is not text), "large", or None when it can.
pub fn sketch_problem(length: usize, mtime: Option<f64>, binary: bool) -> Option<&'static str> {
    if binary || mtime == Some(0.) {
        Some("gone")
    } else {
        (length > MAX_SKETCH).then_some("large")
    }
}

pub fn sketch_title(name: &str) -> &str {
    name.strip_suffix(".html").unwrap_or(name)
}

// The title of the page, or the name of its file when it has none. An icon in the page can have a title too.
pub fn sketch_heading(html: &str, path: &str) -> String {
    let head = &html[..BODY.find(html).map_or(html.len(), |m| m.start())];
    let title = TITLE.captures(head).map_or("", |c| c.get(1).map_or("", |m| m.as_str()));
    let plain = title
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&");
    let words: Vec<&str> = plain.split_whitespace().collect();
    if words.is_empty() {
        sketch_title(path.rsplit('/').next().unwrap_or(path)).to_owned()
    } else {
        words.join(" ")
    }
}

fn spaced(s: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for ch in s.chars() {
        if ch == '-' || ch == '_' {
            if !dash {
                out.push(' ');
            }
            dash = true;
        } else {
            out.push(ch);
            dash = false;
        }
    }
    out
}

// Every word of the query is in the title, dashes and underscores read as spaces.
pub fn sketch_matches(name: &str, query: &str) -> bool {
    let title = spaced(&sketch_title(name).to_lowercase());
    query
        .to_lowercase()
        .split_whitespace()
        .all(|w| title.contains(&spaced(w)))
}

// The list by when each changed last, in its own order; the week begins on Monday.
pub fn by_age(list: Vec<SketchFile>, now: i64) -> Vec<(&'static str, Vec<SketchFile>)> {
    let since_monday = i64::from(local(now).weekday().to_monday_zero_offset());
    let (today, monday) = (day_start(now), at_hour(now, -since_monday, 0));
    let (this_week, earlier): (Vec<_>, Vec<_>) = list.into_iter().partition(|f| f.mtime >= monday as f64);
    let (new, this_week): (Vec<_>, Vec<_>) = this_week.into_iter().partition(|f| f.mtime >= today as f64);
    [("Today", new), ("This week", this_week), ("Earlier", earlier)]
        .into_iter()
        .filter(|(_, files)| !files.is_empty())
        .collect()
}

pub fn sketch_rename(input: &str) -> Option<String> {
    let title = sketch_title(input.trim()).trim();
    (!title.is_empty() && !title.starts_with('.') && !title.contains(['/', '\\', '\0']))
        .then(|| format!("{title}.html"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn cases(name: &str) -> Vec<Value> {
        let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
        let v: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let list = v.as_array().unwrap().clone();
        assert!(!list.is_empty(), "{name}");
        list
    }

    fn s(v: &Value) -> &str {
        v.as_str().unwrap_or("")
    }

    #[test]
    fn doc_cases() {
        for c in cases("sketch-doc") {
            assert_eq!(
                sketch_doc(s(&c["html"]), s(&c["theme"]), None),
                s(&c["doc"]),
                "{}",
                c["name"]
            );
        }
    }

    #[test]
    fn a_state_goes_before_the_files_own() {
        let doc = sketch_doc(
            "<!doctype html><html data-state=\"filled\"><p>x</p>",
            "dark",
            Some("empty"),
        );
        assert_eq!(
            doc,
            format!(
                "<!doctype html><html data-theme=\"dark\" data-state=\"empty\"><head>{GUARD}</head><html data-state=\"filled\"><p>x</p>"
            )
        );
    }

    #[test]
    fn path_cases() {
        for c in cases("sketch-path") {
            assert_eq!(
                is_sketch_path(s(&c["path"])),
                c["sketch"].as_bool().unwrap(),
                "{}",
                c["name"]
            );
        }
    }

    #[test]
    fn heading_cases() {
        for c in cases("sketch-title") {
            assert_eq!(
                sketch_heading(s(&c["html"]), s(&c["path"])),
                s(&c["title"]),
                "{}",
                c["name"]
            );
        }
    }

    #[test]
    fn problem_cases() {
        for c in cases("sketch-problem") {
            let length = c["length"].as_u64().unwrap() as usize;
            let got = sketch_problem(length, c["mtime"].as_f64(), c["binary"].as_bool().unwrap());
            assert_eq!(got, c["problem"].as_str(), "{}", c["name"]);
        }
    }

    #[test]
    fn filter_cases() {
        for c in cases("sketch-filter") {
            let shown: Vec<&str> = c["names"]
                .as_array()
                .unwrap()
                .iter()
                .map(s)
                .filter(|n| sketch_matches(n, s(&c["query"])))
                .collect();
            let want: Vec<&str> = c["shown"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(shown, want, "{}", c["name"]);
        }
    }

    #[test]
    fn a_sketch_is_grouped_by_its_day() {
        let at = |s: &str| crate::time::parse(s).unwrap();
        let file = |day: &str| SketchFile {
            name: day.into(),
            path: day.into(),
            mtime: at(&format!("{day}T10:00:00")) as f64,
        };
        // 24 Dec 2026 is a Thursday.
        let days = ["2026-12-24", "2026-12-23", "2026-12-21", "2026-12-20", "2026-01-02"];
        let groups = |now: &str| -> Vec<(&str, usize)> {
            let got = by_age(days.map(file).into(), at(now));
            got.iter().map(|(label, files)| (*label, files.len())).collect()
        };
        assert_eq!(
            groups("2026-12-24T18:00:00"),
            [("Today", 1), ("This week", 2), ("Earlier", 2)]
        );
        // On a Monday nothing is left of the week but today.
        assert_eq!(groups("2026-12-28T09:00:00"), [("Earlier", 5)]);
    }

    #[test]
    fn rename_cases() {
        for c in cases("sketch-rename") {
            assert_eq!(
                sketch_rename(s(&c["input"])).as_deref(),
                c["file"].as_str(),
                "{}",
                c["name"]
            );
        }
    }
}
