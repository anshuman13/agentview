// Staging one change block, as web's `stageBlock`, `indexBlock` and `stagedBlock` in `changes/revertBlock.ts`.
use super::rules::{Mark, file_diff};
use crate::workspace::editor::gutter::{ChangeKind, ChangeRange, change_ranges};

// The index text with only the work tree's k-th block (against the index) added.
pub fn stage_block(index: &str, work: &str, k: usize) -> String {
    let mut out = Vec::new();
    let mut block: Option<usize> = None;
    let mut in_block = false;
    for (mark, text) in file_diff(index, work) {
        if mark == Mark::Same {
            in_block = false;
            out.push(text);
            continue;
        }
        if !in_block {
            block = Some(block.map_or(0, |b| b + 1));
            in_block = true;
        }
        if mark == (if block == Some(k) { Mark::Add } else { Mark::Del }) {
            out.push(text);
        }
    }
    out.join("\n")
}

fn overlaps(a: &ChangeRange, b: &ChangeRange) -> bool {
    a.from <= b.to && b.from <= a.to && (a.kind == ChangeKind::Delete) == (b.kind == ChangeKind::Delete)
}

// The index block (index against work) of the k-th change against HEAD; None once it is staged.
pub fn index_block(head: &str, index: &str, work: &str, k: usize) -> Option<usize> {
    let range = *change_ranges(head, work).get(k)?;
    change_ranges(index, work).iter().position(|r| overlaps(r, &range))
}

// Each change block's span of HEAD lines, `[from, to)` 0-based.
fn old_spans(head: &str, text: &str) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut then = 0;
    let mut open = false;
    for (mark, _) in file_diff(head, text) {
        if mark == Mark::Same {
            open = false;
            then += 1;
            continue;
        }
        if !open {
            out.push((then, then));
            open = true;
        }
        if mark == Mark::Del {
            then += 1;
            out.last_mut().unwrap().1 = then;
        }
    }
    out
}

// The staged block (HEAD against index) holding the k-th change against HEAD; None when it is not staged.
pub fn staged_block(head: &str, index: &str, work: &str, k: usize) -> Option<usize> {
    let (from, to) = *old_spans(head, work).get(k)?;
    old_spans(head, index)
        .iter()
        .position(|&(f, t)| f == from || (f < to && from < t))
}
