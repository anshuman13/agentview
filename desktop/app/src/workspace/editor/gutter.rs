// The editor gutter's rules: change markers against HEAD as web's `changeRanges` (over `fileDiff` from
// `shared/text/lineDiff.ts`), and the current line's blame text as web's `inlineLabel`.
use crate::net::GitBlame;

pub const UNCOMMITTED: &str = "0000000000000000000000000000000000000000";

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Mark {
    Same,
    Del,
    Add,
}

// `lineDiff` takes joined text, so a lone empty line counts as no lines, as it does there.
fn lines_of<'b, 'a>(s: &'b [&'a str]) -> &'b [&'a str] {
    if s.len() == 1 && s[0].is_empty() { &[] } else { s }
}

fn line_diff(x: &[&str], y: &[&str]) -> Vec<Mark> {
    let (n, m) = (x.len(), y.len());
    if n * m > 250_000 {
        return [vec![Mark::Del; n], vec![Mark::Add; m]].concat();
    }
    let w = m + 1;
    let mut l = vec![0u32; (n + 1) * w];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            l[i * w + j] = if x[i] == y[j] {
                l[(i + 1) * w + j + 1] + 1
            } else {
                l[(i + 1) * w + j].max(l[i * w + j + 1])
            };
        }
    }
    let mut out = Vec::with_capacity(n + m);
    let (mut i, mut j) = (0, 0);
    while i < n || j < m {
        if i < n && j < m && x[i] == y[j] {
            out.push(Mark::Same);
            i += 1;
            j += 1;
        } else if i < n && (j == m || l[(i + 1) * w + j] >= l[i * w + j + 1]) {
            out.push(Mark::Del);
            i += 1;
        } else {
            out.push(Mark::Add);
            j += 1;
        }
    }
    out
}

pub fn file_diff(original: &str, content: &str) -> Vec<Mark> {
    let a: Vec<&str> = original.split('\n').collect();
    let b: Vec<&str> = content.split('\n').collect();
    let mut head = 0;
    while head < a.len() && head < b.len() && a[head] == b[head] {
        head += 1;
    }
    let mut tail = 0;
    while tail < a.len() - head && tail < b.len() - head && a[a.len() - 1 - tail] == b[b.len() - 1 - tail] {
        tail += 1;
    }
    let mut out = vec![Mark::Same; head];
    if head < a.len() - tail || head < b.len() - tail {
        out.extend(line_diff(
            lines_of(&a[head..a.len() - tail]),
            lines_of(&b[head..b.len() - tail]),
        ));
    }
    out.extend(vec![Mark::Same; tail]);
    out
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ChangeKind {
    Add,
    Modify,
    Delete,
}

// A change against HEAD in the editor's lines (1-based, inclusive). A deletion sits on the line above the removed
// lines, or on line 1 with `top` when they were at the start.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ChangeRange {
    pub kind: ChangeKind,
    pub from: usize,
    pub to: usize,
    pub top: bool,
}

pub fn change_ranges(original: &str, content: &str) -> Vec<ChangeRange> {
    let mut out = Vec::new();
    let mut line = 0;
    // The open block: first line, added lines, removed lines.
    let mut open: Option<(usize, usize, usize)> = None;
    let close = |open: &mut Option<(usize, usize, usize)>, out: &mut Vec<ChangeRange>| {
        let Some((start, added, old)) = open.take() else {
            return;
        };
        out.push(if added == 0 {
            let at = start.saturating_sub(1).max(1);
            ChangeRange {
                kind: ChangeKind::Delete,
                from: at,
                to: at,
                top: start == 1,
            }
        } else {
            let kind = if old > 0 { ChangeKind::Modify } else { ChangeKind::Add };
            ChangeRange {
                kind,
                from: start,
                to: start + added - 1,
                top: false,
            }
        });
    };
    for mark in file_diff(original, content) {
        if mark == Mark::Same {
            close(&mut open, &mut out);
            line += 1;
            continue;
        }
        let o = open.get_or_insert((line + 1, 0, 0));
        if mark == Mark::Add {
            o.1 += 1;
            line += 1;
        } else {
            o.2 += 1;
        }
    }
    close(&mut open, &mut out);
    out
}

// For each line of `content`, its 1-based line in `disk`, or None for a line not on disk.
pub fn disk_lines(disk: &str, content: &str) -> Vec<Option<usize>> {
    let mut out = Vec::new();
    let mut at = 0;
    for mark in file_diff(disk, content) {
        match mark {
            Mark::Same => {
                at += 1;
                out.push(Some(at));
            }
            Mark::Del => at += 1,
            Mark::Add => out.push(None),
        }
    }
    out
}

pub fn line_hash(blame: &GitBlame, line: usize) -> &str {
    blame
        .hunks
        .iter()
        .find(|h| line >= h.start && line < h.start + h.count)
        .map_or(UNCOMMITTED, |h| h.hash.as_str())
}

// As web's `age` in `GraphRow.tsx`; times are milliseconds.
pub fn age(at: f64, now: f64) -> String {
    let m = ((now - at) / 60_000.0).floor().max(0.0) as u64;
    if m < 60 {
        return if m < 1 { "now".into() } else { format!("{m}m") };
    }
    let h = m / 60;
    if h < 24 {
        return format!("{h}h");
    }
    let d = h / 24;
    match d {
        0..30 => format!("{d}d"),
        30..365 => format!("{}mo", d / 30),
        _ => format!("{}y", d / 365),
    }
}

pub fn inline_label(hash: &str, blame: &GitBlame, now: f64) -> String {
    match blame.commits.get(hash) {
        Some(c) if hash != UNCOMMITTED => {
            let me = blame
                .me
                .as_deref()
                .is_some_and(|m| !m.is_empty() && c.email.eq_ignore_ascii_case(m));
            let who = if me { "you" } else { &c.author };
            format!("{who}, {} · {}", age(c.at, now), c.subject)
        }
        _ => "Not committed yet".into(),
    }
}
