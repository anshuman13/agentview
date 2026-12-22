// The editor gutter's rules: change markers against HEAD as web's `changeRanges` (over `diff::file_diff`), and the current
// line's blame text as web's `inlineLabel`.
use crate::diff::{Mark, file_diff};
use crate::net::GitBlame;

pub const UNCOMMITTED: &str = "0000000000000000000000000000000000000000";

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
    for (mark, _) in file_diff(original, content) {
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

// The next change after a 1-based line, or the previous one before it, around the ends.
pub fn step_change(ranges: &[ChangeRange], line: usize, forward: bool) -> Option<usize> {
    let last = ranges.len().checked_sub(1)?;
    Some(if forward {
        ranges.iter().position(|r| r.from > line).unwrap_or(0)
    } else {
        ranges.iter().rposition(|r| r.to < line).unwrap_or(last)
    })
}

// The HEAD lines of the k-th change.
pub fn old_lines(original: &str, content: &str, k: usize) -> Vec<String> {
    let mut block = 0;
    let mut open = false;
    let mut out = Vec::new();
    for (mark, line) in file_diff(original, content) {
        if mark == Mark::Same {
            block += usize::from(std::mem::take(&mut open));
            continue;
        }
        open = true;
        if block == k && mark == Mark::Del {
            out.push(line.to_owned());
        }
    }
    out
}

// For each line of `content`, its 1-based line in `disk`, or None for a line not on disk.
pub fn disk_lines(disk: &str, content: &str) -> Vec<Option<usize>> {
    let mut out = Vec::new();
    let mut at = 0;
    for (mark, _) in file_diff(disk, content) {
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

// How long ago, in short; times are milliseconds.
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
