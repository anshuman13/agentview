// Diff rules: line diffs, reverting a block, telling a unified diff apart, the +/- counts, and the rows of the inline and split diff views.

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

fn line_diff<'a>(x: &[&'a str], y: &[&'a str]) -> Vec<(Mark, &'a str)> {
    let (n, m) = (x.len(), y.len());
    if n * m > 250_000 {
        return x
            .iter()
            .map(|l| (Mark::Del, *l))
            .chain(y.iter().map(|l| (Mark::Add, *l)))
            .collect();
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
            out.push((Mark::Same, x[i]));
            i += 1;
            j += 1;
        } else if i < n && (j == m || l[(i + 1) * w + j] >= l[i * w + j + 1]) {
            out.push((Mark::Del, x[i]));
            i += 1;
        } else {
            out.push((Mark::Add, y[j]));
            j += 1;
        }
    }
    out
}

pub fn file_diff<'a>(original: &'a str, content: &'a str) -> Vec<(Mark, &'a str)> {
    // An empty side is a new or deleted file: no lines, not one blank line.
    let split = |t: &'a str| {
        if t.is_empty() {
            Vec::new()
        } else {
            t.split('\n').collect::<Vec<_>>()
        }
    };
    let (a, b) = (split(original), split(content));
    let mut head = 0;
    while head < a.len() && head < b.len() && a[head] == b[head] {
        head += 1;
    }
    let mut tail = 0;
    while tail < a.len() - head && tail < b.len() - head && a[a.len() - 1 - tail] == b[b.len() - 1 - tail] {
        tail += 1;
    }
    let mut out: Vec<(Mark, &str)> = a[..head].iter().map(|l| (Mark::Same, *l)).collect();
    if head < a.len() - tail || head < b.len() - tail {
        out.extend(line_diff(
            lines_of(&a[head..a.len() - tail]),
            lines_of(&b[head..b.len() - tail]),
        ));
    }
    out.extend(a[a.len() - tail..].iter().map(|l| (Mark::Same, *l)));
    out
}

// The content with its k-th change block (0-based) put back as in the original.
pub fn revert_block(original: &str, content: &str, k: usize) -> String {
    let mut out = Vec::new();
    let mut block: Option<usize> = None;
    let mut in_block = false;
    for (mark, text) in file_diff(original, content) {
        if mark == Mark::Same {
            in_block = false;
            out.push(text);
            continue;
        }
        if !in_block {
            block = Some(block.map_or(0, |b| b + 1));
            in_block = true;
        }
        if mark == (if block == Some(k) { Mark::Del } else { Mark::Add }) {
            out.push(text);
        }
    }
    out.join("\n")
}

#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffKind {
    Add,
    Del,
    Meta,
    Plain,
}

fn is_meta(l: &str) -> bool {
    [
        "diff ",
        "index ",
        "@@",
        "new file",
        "deleted file",
        "similarity ",
        "rename ",
        "old mode",
        "new mode",
        "Binary files",
    ]
    .iter()
    .any(|p| l.starts_with(p))
}

pub fn is_unified_diff(text: &str) -> bool {
    let mut lines = text.trim_start().splitn(3, '\n');
    let first = lines.next().unwrap_or_default();
    let second = lines.next().unwrap_or_default();
    first.starts_with("diff --git ")
        || first.starts_with("@@ ")
        || (first.starts_with("--- ") && second.starts_with("+++ "))
}

pub fn diff_kinds(text: &str) -> Vec<DiffKind> {
    let lines: Vec<&str> = text.split('\n').collect();
    let at = |i: Option<usize>| i.and_then(|i| lines.get(i)).copied().unwrap_or_default();
    lines
        .iter()
        .enumerate()
        .map(|(i, l)| {
            if is_meta(l)
                || (l.starts_with("--- ") && at(Some(i + 1)).starts_with("+++ "))
                || (l.starts_with("+++ ") && at(i.checked_sub(1)).starts_with("--- "))
            {
                DiffKind::Meta
            } else if l.starts_with('+') {
                DiffKind::Add
            } else if l.starts_with('-') {
                DiffKind::Del
            } else {
                DiffKind::Plain
            }
        })
        .collect()
}

// A multi-file `git diff` as each file's new path and its hunks from the first `@@` on (empty without a hunk).
pub fn split_diff(diff: &str) -> Vec<(String, String)> {
    let mut starts: Vec<usize> = diff.match_indices("\ndiff --git ").map(|(i, _)| i + 1).collect();
    if diff.starts_with("diff --git ") {
        starts.insert(0, 0);
    }
    let mut out: Vec<(String, String)> = Vec::new();
    for (n, &s) in starts.iter().enumerate() {
        let part = &diff[s..starts.get(n + 1).copied().unwrap_or(diff.len())];
        let head = part.lines().next().unwrap_or_default();
        let Some(path) = head
            .strip_prefix("diff --git a/")
            .and_then(|h| h.rfind(" b/").map(|i| &h[i + 3..]))
        else {
            continue;
        };
        let patch = part.find("\n@@").map_or("", |i| &part[i + 1..]).to_owned();
        match out.iter_mut().find(|(p, _)| p == path) {
            Some(f) => f.1 = patch,
            None => out.push((path.to_owned(), patch)),
        }
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StatTone {
    Gain,
    Loss,
    Flat,
    None,
}

// The signed percent change of `value` from `base`, to one decimal.
pub fn stat_change(value: f64, base: Option<f64>) -> (String, StatTone) {
    let Some(base) = base.filter(|b| *b != 0.0 && b.is_finite() && value.is_finite()) else {
        return (String::new(), StatTone::None);
    };
    let tenths = ((value - base) * 1000.0 / base.abs() + 0.5).floor();
    if tenths == 0.0 {
        return ("0.0%".into(), StatTone::Flat);
    }
    let sign = if tenths > 0.0 { '+' } else { '-' };
    let tone = if tenths > 0.0 { StatTone::Gain } else { StatTone::Loss };
    (format!("{sign}{:.1}%", tenths.abs() / 10.0), tone)
}

// One line of the inline view, with its 1-based line on each side.
#[derive(Debug, Clone, PartialEq)]
pub struct InlineRow {
    pub mark: Mark,
    pub old: Option<usize>,
    pub new: Option<usize>,
    pub text: String,
}

pub fn inline_rows(original: &str, content: &str) -> Vec<InlineRow> {
    let (mut old, mut new) = (0, 0);
    file_diff(original, content)
        .into_iter()
        .map(|(mark, text)| {
            let o = (mark != Mark::Add).then(|| {
                old += 1;
                old
            });
            let n = (mark != Mark::Del).then(|| {
                new += 1;
                new
            });
            InlineRow {
                mark,
                old: o,
                new: n,
                text: text.to_owned(),
            }
        })
        .collect()
}

// One side of a split row: 1-based line, text, and whether it changed.
pub type Cell = Option<(usize, String, bool)>;

// The split view's rows: unchanged lines side by side, and in a change block the k-th removed line beside the k-th
// added one.
pub fn split_rows(original: &str, content: &str) -> Vec<(Cell, Cell)> {
    let rows = inline_rows(original, content);
    let mut out = Vec::new();
    let mut i = 0;
    while i < rows.len() {
        let r = &rows[i];
        if r.mark == Mark::Same {
            out.push((
                Some((r.old.unwrap_or(0), r.text.clone(), false)),
                Some((r.new.unwrap_or(0), r.text.clone(), false)),
            ));
            i += 1;
            continue;
        }
        let end = rows[i..]
            .iter()
            .position(|r| r.mark == Mark::Same)
            .map_or(rows.len(), |p| i + p);
        let del: Vec<&InlineRow> = rows[i..end].iter().filter(|r| r.mark == Mark::Del).collect();
        let add: Vec<&InlineRow> = rows[i..end].iter().filter(|r| r.mark == Mark::Add).collect();
        for k in 0..del.len().max(add.len()) {
            let cell = |r: Option<&&InlineRow>, line: fn(&InlineRow) -> Option<usize>| {
                r.map(|r| (line(r).unwrap_or(0), r.text.clone(), true))
            };
            out.push((cell(del.get(k), |r| r.old), cell(add.get(k), |r| r.new)));
        }
        i = end;
    }
    out
}

pub fn inline_changed(r: &InlineRow) -> bool {
    r.mark != Mark::Same
}

pub fn split_changed((l, r): &(Cell, Cell)) -> bool {
    [l, r].iter().any(|c| c.as_ref().is_some_and(|c| c.2))
}

// The indexes of the rows that start a change block, for next and previous change.
pub fn block_starts<T>(rows: &[T], changed: impl Fn(&T) -> bool) -> Vec<usize> {
    (0..rows.len())
        .filter(|&i| changed(&rows[i]) && (i == 0 || !changed(&rows[i - 1])))
        .collect()
}

// The block Stage, Unstage and Revert take: the one that starts at row `at`, else the first.
pub fn acting_block(starts: &[usize], at: Option<usize>) -> usize {
    at.and_then(|row| starts.iter().position(|&s| s == row)).unwrap_or(0)
}

// That block's rows, empty when nothing changed.
pub fn acting_rows<T>(rows: &[T], changed: impl Fn(&T) -> bool, at: Option<usize>) -> std::ops::Range<usize> {
    let starts = block_starts(rows, &changed);
    let Some(&start) = starts.get(acting_block(&starts, at)) else {
        return 0..0;
    };
    let len = rows[start..].iter().take_while(|r| changed(r)).count();
    start..start + len
}
