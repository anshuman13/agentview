// The explorer's rows, the file switcher's fuzzy match and search's replace, as web's useFileTree, fuzzyMatch and
// shared/text/searchQuery.
use std::collections::{HashMap, HashSet};
use std::ops::Range;

use regex::{Captures, Regex, RegexBuilder};

use crate::format::grouped;
use crate::net::TreeEntry;

#[derive(Debug, Clone, PartialEq)]
pub struct TreeRow {
    pub path: String,
    pub name: String,
    pub dir: bool,
    pub depth: usize,
}

// The rows of the expanded tree, and the expanded folders whose listing is not loaded yet.
pub fn tree_rows(
    dirs: &HashMap<String, Vec<TreeEntry>>,
    expanded: &HashSet<String>,
    show_hidden: bool,
) -> (Vec<TreeRow>, Vec<String>) {
    fn walk(
        p: &str,
        depth: usize,
        a: (&HashMap<String, Vec<TreeEntry>>, &HashSet<String>, bool),
        out: &mut (Vec<TreeRow>, Vec<String>),
    ) {
        let Some(list) = a.0.get(p) else {
            out.1.push(p.to_owned());
            return;
        };
        for e in list.iter().filter(|e| a.2 || !e.hidden) {
            let path = if p.is_empty() {
                e.name.clone()
            } else {
                format!("{p}/{}", e.name)
            };
            out.0.push(TreeRow {
                path: path.clone(),
                name: e.name.clone(),
                dir: e.dir,
                depth,
            });
            if e.dir && a.1.contains(&path) {
                walk(&path, depth + 1, a, out);
            }
        }
    }
    let mut out = (Vec::new(), Vec::new());
    walk("", 0, (dirs, expanded, show_hidden), &mut out);
    out
}

pub fn parent_of(p: &str) -> &str {
    p.rfind('/').map_or("", |i| &p[..i])
}

pub fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_owned()
    } else {
        format!("{dir}/{name}")
    }
}

// `p` after `from` moved to `to`: itself or anything under it; None when unaffected.
pub fn moved_path(p: &str, from: &str, to: &str) -> Option<String> {
    if p == from {
        return Some(to.to_owned());
    }
    p.strip_prefix(from)
        .filter(|rest| rest.starts_with('/'))
        .map(|rest| format!("{to}{rest}"))
}

#[derive(Debug, Clone, PartialEq)]
pub struct Match {
    pub score: f64,
    // Char indexes of the matched letters.
    pub hits: Vec<usize>,
}

fn seq(path: &[char], lower: &[char], needle: &[char], from: usize, back: bool) -> Option<Match> {
    let mut hits = Vec::with_capacity(needle.len());
    let mut at: isize = if back { lower.len() as isize } else { from as isize - 1 };
    for k in 0..needle.len() {
        let ch = if back { needle[needle.len() - 1 - k] } else { needle[k] };
        at = if back {
            if at > from as isize {
                lower[..at as usize]
                    .iter()
                    .rposition(|&c| c == ch)
                    .map_or(-1, |i| i as isize)
            } else {
                -1
            }
        } else {
            let start = (at + 1) as usize;
            lower[start.min(lower.len())..]
                .iter()
                .position(|&c| c == ch)
                .map_or(-1, |i| (start + i) as isize)
        };
        if at < from as isize {
            return None;
        }
        hits.push(at as usize);
    }
    if back {
        hits.reverse();
    }
    let mut score = 0.0;
    for (i, &h) in hits.iter().enumerate() {
        let boundary = h == 0 || "/._- ".contains(path[h - 1]) || (path[h] != lower[h] && path[h - 1] == lower[h - 1]);
        let next = i > 0 && hits[i - 1] + 1 == h;
        score += 1.0 + if next { 2.0 } else { 0.0 } + if boundary { 3.0 } else { 0.0 };
    }
    Some(Match { score, hits })
}

fn find(hay: &[char], needle: &[char], from: usize) -> Option<usize> {
    (from..=hay.len().checked_sub(needle.len())?).find(|&i| hay[i..i + needle.len()] == *needle)
}

fn rfind(hay: &[char], needle: &[char]) -> Option<usize> {
    (0..=hay.len().checked_sub(needle.len())?)
        .rev()
        .find(|&i| hay[i..i + needle.len()] == *needle)
}

// A name that is the typed text up to its ending scores highest, then one that starts with it, then one that holds it, each
// with the shorter name first. After those come the name's letters in order, then the same over the whole path.
pub fn fuzzy_match(path: &str, q: &str) -> Option<Match> {
    let needle: Vec<char> = q.to_lowercase().chars().filter(|c| !c.is_whitespace()).collect();
    if needle.is_empty() {
        return Some(Match {
            score: 0.0,
            hits: vec![],
        });
    }
    let chars: Vec<char> = path.chars().collect();
    let lower: Vec<char> = chars.iter().map(|c| c.to_lowercase().next().unwrap_or(*c)).collect();
    let base = lower.iter().rposition(|&c| c == '/').map_or(0, |i| i + 1);
    let len = chars.len() as f64 / 100.0;
    let range = |s: usize| (s..s + needle.len()).collect::<Vec<_>>();
    if let Some(at) = find(&lower, &needle, base) {
        let name = &lower[base..];
        let ending = name.iter().rposition(|&c| c == '.').filter(|&i| i > 0);
        let score = match at == base {
            true if ending.unwrap_or(name.len()) == needle.len() => 1200.0,
            true => 1100.0,
            false => 1000.0,
        };
        return Some(Match {
            // The path only counts between names of one length.
            score: score - name.len().min(99) as f64 - len / 100.0,
            hits: range(at),
        });
    }
    if let Some(m) = seq(&chars, &lower, &needle, base, false) {
        return Some(Match {
            score: 600.0 + m.score - len,
            hits: m.hits,
        });
    }
    if let Some(at) = rfind(&lower, &needle) {
        return Some(Match {
            score: 400.0 - len,
            hits: range(at),
        });
    }
    seq(&chars, &lower, &needle, 0, true).map(|m| Match {
        score: m.score - len,
        ..m
    })
}

// The best `limit` matches of `q` among `paths`, best first; ties keep the list's order.
pub fn best_matches<'a>(paths: &'a [String], q: &str, limit: usize) -> Vec<(&'a str, Match)> {
    let mut out: Vec<_> = paths
        .iter()
        .filter_map(|p| fuzzy_match(p, q).map(|m| (p.as_str(), m)))
        .collect();
    out.sort_by(|a, b| b.1.score.total_cmp(&a.1.score));
    out.truncate(limit);
    out
}

// How many characters of a hit's line the side panel surely shows, and how many stay before a match further right.
const ROOM: usize = 30;
const BEFORE: usize = 12;

// The part of a hit's line around its first match, and the matches in it as byte ranges. The server's ranges count
// UTF-16 units, as JS does.
pub fn hit_text(line: &str, ranges: &[[usize; 2]]) -> (String, Vec<Range<usize>>) {
    let byte_at = |unit: usize| {
        let mut units = 0;
        let mut chars = line.char_indices();
        chars
            .find(|(_, ch)| {
                let here = units >= unit;
                units += ch.len_utf16();
                here
            })
            .map_or(line.len(), |(b, _)| b)
    };
    let lead = line.len() - line.trim_start().len();
    let found: Vec<Range<usize>> = ranges
        .iter()
        .map(|&[a, b]| byte_at(a)..byte_at(b))
        .filter(|r| r.start >= lead && r.start < r.end)
        .collect();
    let from = match found.first() {
        Some(r) if line[lead..r.end].chars().count() > ROOM => {
            let before = &line[lead..r.start];
            let near = before.char_indices().rev().nth(BEFORE - 1).map_or(0, |(b, _)| b);
            // From the start of a word when one starts there.
            let word = before[near..].find(' ').map_or(near, |b| near + b + 1);
            lead + if word < before.len() { word } else { near }
        }
        _ => lead,
    };
    let dots = if from > lead { "…" } else { "" };
    let shift = |b: usize| b - from + dots.len();
    let found = found.iter().map(|r| shift(r.start)..shift(r.end)).collect();
    (format!("{dots}{}", &line[from..]), found)
}

pub struct SearchInput<'a> {
    pub q: &'a str,
    pub case: bool,
    pub word: bool,
    pub regex: bool,
}

// As shared/text/searchQuery.ts, so both find the same places: JS ends a word at a letter outside ASCII, and its dot
// stops at a carriage return.
pub fn search_regex(s: &SearchInput) -> Result<Regex, String> {
    let body = if s.regex { s.q.to_owned() } else { regex::escape(s.q) };
    let source = if s.word {
        format!(r"(?-u:\b)(?:{body})(?-u:\b)")
    } else {
        body
    };
    RegexBuilder::new(&source)
        .case_insensitive(!s.case)
        .crlf(true)
        .build()
        .map_err(|e| e.to_string())
}

// The replacement for one match: the text itself, or with JS's $$, $&, $`, $', $1 and $<name> in regex mode.
fn replacement(re: &Regex, m: &Captures, text: &str, by: &str, regex: bool) -> String {
    if !regex {
        return by.to_owned();
    }
    let whole = m.get(0).expect("match");
    let group = |n: usize| (n >= 1 && n < m.len()).then(|| m.get(n).map_or("", |g| g.as_str()));
    let mut out = String::new();
    let mut rest = by;
    while let Some(i) = rest.find('$') {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 1..];
        let mut chars = tail.chars();
        let used = match chars.next() {
            Some('$') => Some(("$".to_owned(), 1)),
            Some('&') => Some((whole.as_str().to_owned(), 1)),
            Some('`') => Some((text[..whole.start()].to_owned(), 1)),
            Some('\'') => Some((text[whole.end()..].to_owned(), 1)),
            Some(d) if d.is_ascii_digit() => {
                let two: String = tail.chars().take(2).take_while(char::is_ascii_digit).collect();
                if let Some(g) = two.parse().ok().and_then(group).filter(|_| two.len() == 2) {
                    Some((g.to_owned(), 2))
                } else {
                    group(d.to_digit(10).unwrap_or(0) as usize).map(|g| (g.to_owned(), 1))
                }
            }
            Some('<') => tail.find('>').and_then(|end| {
                let name = &tail[1..end];
                let named = re.capture_names().any(|n| n.is_some());
                named.then(|| (m.name(name).map_or("", |g| g.as_str()).to_owned(), end + 1))
            }),
            _ => None,
        };
        match used {
            Some((s, n)) => {
                out.push_str(&s);
                rest = &tail[n..];
            }
            None => {
                out.push('$');
                rest = tail;
            }
        }
    }
    out.push_str(rest);
    out
}

// Why a replace or its Undo left a file alone.
pub const CHANGED: &str = "changed on disk";
pub const NOT_SAVED: &str = "not saved yet";
pub const NOT_FOUND: &str = "not all its places were found again";

// A file a replace wrote, with its text before and after.
pub struct Written {
    pub path: String,
    pub before: String,
    pub after: String,
}

pub fn places_text(n: usize) -> String {
    format!("{} {}", grouped(n), if n == 1 { "place" } else { "places" })
}

// What a replace says when it is done.
pub fn replaced(places: usize, files: usize, removes: bool) -> String {
    let what = if removes { "removed from" } else { "replaced in" };
    format!("{} {what} {}", places_text(places), files_text(files))
}

pub fn files_text(n: usize) -> String {
    format!("{} {}", grouped(n), if n == 1 { "file" } else { "files" })
}

// What it says after Stop, with the files it went through.
pub fn stopped(files: usize) -> String {
    match files {
        0 => "Stopped. All files are as they were.".into(),
        n => format!("Stopped after {}. The others are as they were.", files_text(n)),
    }
}

// The text with every non-empty match on the given 1-based lines replaced, and how many those are. Each line is matched
// by itself, as the search does.
pub fn replace_lines(text: &str, re: &Regex, by: &str, regex: bool, lines: &[usize]) -> (String, usize) {
    let on: HashSet<usize> = lines.iter().copied().collect();
    let mut out = String::with_capacity(text.len());
    let mut places = 0;
    for (i, row) in text.split_inclusive('\n').enumerate() {
        let mut from = 0;
        if on.contains(&(i + 1)) {
            let line = row.strip_suffix('\n').unwrap_or(row);
            for m in re.captures_iter(line) {
                let whole = m.get(0).expect("match");
                if whole.is_empty() {
                    continue;
                }
                out.push_str(&line[from..whole.start()]);
                out.push_str(&replacement(re, &m, line, by, regex));
                from = whole.end();
                places += 1;
            }
        }
        out.push_str(&row[from..]);
    }
    (out, places)
}
