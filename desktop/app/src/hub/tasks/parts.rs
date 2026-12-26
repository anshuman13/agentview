// A task's title and notes as the page shows them: the title without its estimate, and the notes without the repeat rule,
// the steps and what the done check wrote, which have their own rows. What is typed goes back into the full text with nothing else changed.
use std::borrow::Cow;

use hubstore::sync::{Row, text};

use super::repeat::is_repeat;
use super::rules::{check_items, is_done_check};
use crate::format::plural;
use crate::hub::plan::{estimate_min, minutes_text, split_estimate};
use crate::hub::rows::shown_title;

pub fn plain_title(title: &str) -> String {
    split_estimate(title).0
}

// The title in the list, the week and under the pointer.
pub fn task_title(r: &Row) -> String {
    let plain = plain_title(text(r, "title").trim());
    if plain.is_empty() { shown_title(r) } else { plain }
}

// The typed title with the estimate `title` had, unless one was typed.
pub fn join_title(title: &str, typed: &str) -> String {
    let typed = typed.trim().replace('\n', " ");
    if estimate_min(&typed).is_some() {
        return typed;
    }
    format!("{typed} {}", split_estimate(title).1).trim().to_string()
}

pub fn with_minutes(title: &str, minutes: Option<i64>) -> String {
    let plain = plain_title(title);
    match minutes {
        Some(m) => format!("{plain} ~{}", minutes_text(m)).trim().to_string(),
        None => plain,
    }
}

// The lengths a task can get, in minutes.
pub const LENGTHS: [i64; 5] = [15, 30, 60, 120, 240];

// "1 hour" or "Half a day", as the page says how long a task takes.
pub fn length_words(minutes: i64) -> String {
    let (h, m) = (minutes / 60, minutes % 60);
    match (h, m) {
        (4, 0) => "Half a day".into(),
        (0, _) => plural(m as usize, "minute"),
        (_, 0) => plural(h as usize, "hour"),
        _ => format!("{} {}", plural(h as usize, "hour"), plural(m as usize, "minute")),
    }
}

struct Line<'a> {
    body: &'a str,
    // Its line break, empty on a last line without one.
    end: &'a str,
    shown: bool,
}

fn blank(s: &str) -> bool {
    s.trim().is_empty()
}

fn is_step(line: &str) -> bool {
    !check_items(line).is_empty()
}

// How many lines the repeat rule takes at the top, with the blank ones over it.
fn rule_lines(notes: &str) -> usize {
    if is_repeat(notes) {
        notes.lines().take_while(|l| blank(l)).count() + 1
    } else {
        0
    }
}

// The notes' lines. Blank ones show only between text, and only the first of them where steps stood between.
fn lines(notes: &str) -> Vec<Line<'_>> {
    let rule = rule_lines(notes);
    let mut out: Vec<Line> = Vec::new();
    for (i, l) in notes.split_inclusive('\n').enumerate() {
        let body = l.strip_suffix('\n').map_or(l, |b| b.strip_suffix('\r').unwrap_or(b));
        out.push(Line {
            body,
            end: &l[body.len()..],
            shown: i >= rule && !blank(body) && !is_step(body) && !is_done_check(body),
        });
    }
    let texts: Vec<usize> = (0..out.len()).filter(|i| out[*i].shown).collect();
    for pair in texts.windows(2) {
        let gap = pair[0] + 1..pair[1];
        let blanks: Vec<usize> = gap.clone().filter(|i| blank(out[*i].body)).collect();
        let shown = if blanks.len() == gap.len() { blanks.len() } else { 1 };
        for i in blanks.into_iter().take(shown) {
            out[i].shown = true;
        }
    }
    out
}

// A note from before the assistant was called Mordin, with its new name.
fn renamed(line: &str) -> Cow<'_, str> {
    line.strip_prefix("Closed by Codex")
        .map_or(Cow::Borrowed(line), |rest| format!("Closed by Mordin{rest}").into())
}

// The notes without the repeat rule and the steps.
pub fn note_of(notes: &str) -> String {
    let shown = lines(notes).into_iter().filter(|l| l.shown).map(|l| renamed(l.body));
    shown.collect::<Vec<_>>().join("\n")
}

// Whether typed text holds a rule or a step, which leave the field once it is saved.
pub fn has_parts(typed: &str) -> bool {
    is_repeat(typed) || is_step(typed)
}

// For each old line the typed line it is now, if it is still there: the longest run of lines both have, in order.
fn matched(old: &[&str], new: &[&str]) -> Vec<Option<usize>> {
    let head = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let (mid_old, mid_new) = (&old[head..], &new[head..]);
    let tail = mid_old.iter().rev().zip(mid_new.iter().rev());
    let tail = tail.take_while(|(a, b)| a == b).count();
    let (n, m) = (mid_old.len() - tail, mid_new.len() - tail);
    // The length of the longest run from each pair of lines on.
    let mut run = vec![vec![0_usize; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            run[i][j] = if mid_old[i] == mid_new[j] {
                run[i + 1][j + 1] + 1
            } else {
                run[i + 1][j].max(run[i][j + 1])
            };
        }
    }
    let mut out: Vec<Option<usize>> = (0..old.len())
        .map(|i| (i < head || i >= head + n).then(|| if i < head { i } else { i + new.len() - old.len() }))
        .collect();
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if mid_old[i] == mid_new[j] {
            out[head + i] = Some(head + j);
            i += 1;
            j += 1;
        } else if run[i + 1][j] >= run[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

// How many of the typed lines stand before a line that is not shown, which had `k` shown lines before it.
fn place(k: usize, at: &[Option<usize>], typed: usize) -> usize {
    if k == at.len() {
        return typed;
    }
    if let Some(next) = at[k] {
        return next;
    }
    let last = at[..k].iter().rposition(Option::is_some);
    let (gone, from) = last.map_or((k, 0), |i| (k - i - 1, at[i].map_or(0, |n| n + 1)));
    let to = at[k..].iter().flatten().next().copied().unwrap_or(typed);
    (from + gone).min(to)
}

// `notes` with `typed` in place of what `note_of` shows. All other lines stay as they are and in their order; text typed
// right where steps stand goes before them.
pub fn join_note(notes: &str, typed: &str) -> String {
    let all = lines(notes);
    let old: Vec<&Line> = all.iter().filter(|l| l.shown).collect();
    let typed: Vec<&str> = typed.lines().collect();
    let first = typed.iter().position(|l| !blank(l));
    let last = typed.iter().rposition(|l| !blank(l));
    let new = first.zip(last).map_or(&[][..], |(a, b)| &typed[a..=b]);
    let shown: Vec<Cow<str>> = old.iter().map(|l| renamed(l.body)).collect();
    let bodies: Vec<&str> = shown.iter().map(AsRef::as_ref).collect();
    if bodies == new {
        return notes.to_string();
    }
    let at = matched(&bodies, new);
    let mut ends = vec![""; new.len()];
    for (l, n) in old.iter().zip(&at) {
        if let Some(n) = n {
            ends[*n] = l.end;
        }
    }

    let rule = rule_lines(notes);
    let mut before = 0;
    let mut kept: Vec<(usize, &Line)> = Vec::new();
    for (i, l) in all.iter().enumerate() {
        if l.shown {
            before += 1;
        } else {
            kept.push((if i < rule { 0 } else { place(before, &at, new.len()) }, l));
        }
    }
    let mut kept = kept.into_iter().peekable();
    let mut out: Vec<(&str, &str)> = Vec::new();
    for i in 0..=new.len() {
        while let Some((_, l)) = kept.next_if(|(n, _)| *n == i) {
            out.push((l.body, l.end));
        }
        if i < new.len() {
            out.push((new[i], ends[i]));
        }
    }
    if out.iter().all(|(body, _)| blank(body)) {
        return String::new();
    }
    let line_break = if notes.contains("\r\n") { "\r\n" } else { "\n" };
    let count = out.len();
    let mut text = String::new();
    for (i, (body, end)) in out.into_iter().enumerate() {
        text.push_str(body);
        if i + 1 < count || notes.ends_with('\n') {
            text.push_str(if end.is_empty() { line_break } else { end });
        }
    }
    text
}

// What the sheet wrote to one text of its row, until the row is read back with it.
#[derive(Default)]
pub struct Sent {
    // The row's text before the first of the writes.
    from: String,
    // Oldest first.
    texts: Vec<String>,
}

impl Sent {
    // The newest text: the last one written, unless the row has one from elsewhere.
    pub fn now(&self, row: &str) -> String {
        match self.texts.last() {
            Some(last) if self.from == row || self.texts.iter().any(|t| t == row) => last.clone(),
            _ => row.to_string(),
        }
    }

    pub fn put(&mut self, row: &str, new: String) {
        let now = self.now(row);
        if now == new {
            return;
        }
        if self.texts.last() != Some(&now) {
            self.texts.clear();
            row.clone_into(&mut self.from);
        }
        self.texts.push(new);
    }

    pub fn settle(&mut self, row: &str) {
        if self.now(row) == row {
            self.texts.clear();
        }
    }

    pub fn waiting(&self) -> bool {
        !self.texts.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_note_and_its_steps_join_to_the_same_bytes() {
        for (notes, note) in [
            (
                "Before\n\n- [x] a\nBetween\n  - [X] b\n\n* [ ] c\n\nAfter\n",
                "Before\n\nBetween\n\nAfter",
            ),
            ("Before\r\n\r\n- [ ] a\r\n\r\nAfter\r\n- [x] b", "Before\n\nAfter"),
            ("\n\nRepeats: every day 09:00\n\nOne\n\n\nTwo\n\n", "One\n\n\nTwo"),
            ("- [ ] a\n- [x] b\n", ""),
            ("Only text", "Only text"),
            ("", ""),
        ] {
            assert_eq!(note_of(notes), note);
            assert_eq!(join_note(notes, note), notes);
        }
    }

    #[test]
    fn typed_text_leaves_every_other_line_in_its_place() {
        let notes = "Repeats: every day 09:00\nBefore\n\n- [x] a\nBetween\n  - [X] b\n\nAfter\n";
        assert_eq!(note_of(notes), "Before\n\nBetween\n\nAfter");
        for (typed, out) in [
            (
                "Before\n\nChanged\n\nAfter",
                "Repeats: every day 09:00\nBefore\n\n- [x] a\nChanged\n  - [X] b\n\nAfter\n",
            ),
            (
                "New\nBefore\n\nBetween\n\nAfter\nLast",
                "Repeats: every day 09:00\nNew\nBefore\n\n- [x] a\nBetween\n  - [X] b\n\nAfter\nLast\n",
            ),
            ("", "Repeats: every day 09:00\n- [x] a\n  - [X] b\n"),
        ] {
            assert_eq!(join_note(notes, typed), out);
        }
        for (notes, typed, out) in [
            (
                "A\r\n\r\n- [ ] a\r\n- [ ] b",
                "A\nB",
                "A\r\nB\r\n\r\n- [ ] a\r\n- [ ] b",
            ),
            ("- [ ] a", "A", "A\n- [ ] a"),
            ("- [ ] a\nAfter", "After\nLast", "- [ ] a\nAfter\nLast"),
            ("Text\n", "", ""),
            ("A", "A\n- [ ] typed\n", "A\n- [ ] typed"),
        ] {
            assert_eq!(join_note(notes, typed), out);
        }
    }

    #[test]
    fn a_title_keeps_its_estimate() {
        assert_eq!(plain_title("Write the plan ~2h"), "Write the plan");
        assert_eq!(plain_title("Deck (~1h 15m) for Ada"), "Deck for Ada");
        assert_eq!(plain_title("Buy  milk"), "Buy  milk");
        assert_eq!(join_title("Write the plan ~2h", "Write a plan\n"), "Write a plan ~2h");
        assert_eq!(
            join_title("Write the plan ~2h", "Write a plan ~30m"),
            "Write a plan ~30m"
        );
        assert_eq!(join_title("Write the plan", "Write a plan"), "Write a plan");
        assert_eq!(with_minutes("Write the plan ~2h", Some(75)), "Write the plan ~1h15");
        assert_eq!(estimate_min("Write the plan ~1h15"), Some(75));
        assert_eq!(with_minutes("Write the plan ~2h", None), "Write the plan");
    }

    #[test]
    fn the_newest_text_shows_until_the_row_has_it() {
        let mut s = Sent::default();
        s.put("a", "b".into());
        s.put("a", "c".into());
        s.settle("b");
        assert_eq!(s.now("b"), "c");
        // Another device wrote in between.
        assert_eq!(s.now("theirs"), "theirs");
        s.settle("c");
        assert!(!s.waiting());
        assert_eq!(s.now("later"), "later");
    }
}
