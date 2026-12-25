use serde::Deserialize;
use serde_json::Value;

use super::rules::{
    Cell, DiffKind, Line, Mark, StatTone, acting_rows, diff_kinds, file_diff, folded, inline_changed, inline_rows,
    is_unified_diff, patch_rows, revert_block, split_changed, split_diff, split_rows, stat_change,
};

fn fixture<T: for<'de> Deserialize<'de>>(name: &str) -> T {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn split_diff_matches_the_shared_fixture() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        diff: String,
        expected: serde_json::Map<String, Value>,
    }
    for c in fixture::<Vec<Case>>("split-diff") {
        // serde_json's map sorts its keys, so the files compare in path order.
        let mut want: Vec<(String, String)> = c
            .expected
            .into_iter()
            .map(|(k, v)| (k, v.as_str().unwrap().to_owned()))
            .collect();
        let mut got = split_diff(&c.diff);
        got.sort();
        want.sort();
        assert_eq!(got, want, "{}", c.name);
    }
}

#[test]
fn diff_lines_match_the_shared_fixture() {
    #[derive(Deserialize)]
    struct Case {
        text: String,
        diff: bool,
        kinds: Vec<DiffKind>,
    }
    for c in fixture::<Vec<Case>>("diff-lines") {
        assert_eq!(is_unified_diff(&c.text), c.diff, "{}", c.text);
        assert_eq!(diff_kinds(&c.text), c.kinds, "{}", c.text);
    }
}

#[test]
fn revert_block_matches_the_shared_fixture() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        original: String,
        content: String,
        block: usize,
        expected: String,
    }
    for c in fixture::<Vec<Case>>("revert-block") {
        assert_eq!(revert_block(&c.original, &c.content, c.block), c.expected, "{}", c.name);
    }
}

#[test]
fn stat_change_matches_the_shared_fixture() {
    #[derive(Deserialize)]
    struct Case {
        value: f64,
        base: Option<f64>,
        text: String,
        tone: StatTone,
    }
    #[derive(Deserialize)]
    struct File {
        cases: Vec<Case>,
    }
    for c in fixture::<File>("stat-change").cases {
        assert_eq!(
            stat_change(c.value, c.base),
            (c.text, c.tone),
            "{} {:?}",
            c.value,
            c.base
        );
    }
}

#[test]
fn inline_rows_number_each_side() {
    let rows = inline_rows("a\nb\nc", "a\nB\nc\nd");
    let got: Vec<(Mark, Option<usize>, Option<usize>)> = rows.iter().map(|r| (r.mark, r.old, r.new)).collect();
    assert_eq!(
        got,
        [
            (Mark::Same, Some(1), Some(1)),
            (Mark::Del, Some(2), None),
            (Mark::Add, None, Some(2)),
            (Mark::Same, Some(3), Some(3)),
            (Mark::Add, None, Some(4)),
        ]
    );
}

#[test]
fn split_rows_pair_removed_and_added_lines() {
    let cell = |n: usize, t: &str, changed: bool| -> Cell { Some((n, t.into(), changed)) };
    assert_eq!(
        split_rows("a\nb\nc\nz", "a\nB\nz"),
        [
            (cell(1, "a", false), cell(1, "a", false)),
            (cell(2, "b", true), cell(2, "B", true)),
            (cell(3, "c", true), None),
            (cell(4, "z", false), cell(3, "z", false)),
        ]
    );
}

#[test]
fn stage_block_stages_one_block_alone() {
    use super::{index_block, stage_block};
    let index = "a\nb\nc\nd\ne\nf\ng\n";
    let work = "A\nb\nc\nd\nf\nnew\ng\nh\n";
    assert_eq!(stage_block(index, work, 0), "A\nb\nc\nd\ne\nf\ng\n");
    assert_eq!(stage_block(index, work, 1), "a\nb\nc\nd\nf\ng\n");
    assert_eq!(stage_block(index, work, 2), "a\nb\nc\nd\ne\nf\nnew\ng\n");
    assert_eq!(stage_block(index, work, 3), "a\nb\nc\nd\ne\nf\ng\nh\n");
    let staged = stage_block(index, work, 0);
    assert_eq!(index_block(index, index, work, 2), Some(2));
    assert_eq!(index_block(index, &staged, work, 0), None);
    assert_eq!(index_block(index, &staged, work, 1), Some(0));
    assert_eq!(index_block(index, &staged, work, 3), Some(2));
}

#[test]
fn staged_block_finds_the_staged_part_of_a_change() {
    use super::{stage_block, staged_block};
    let head = "a\nb\nc\nd\ne\nf\ng\n";
    let work = "A\nb\nc\nd\nf\nnew\ng\nh\n";
    let both = stage_block(&stage_block(head, work, 0), work, 1);
    assert_eq!(staged_block(head, head, work, 0), None);
    assert_eq!(staged_block(head, &both, work, 0), Some(0));
    assert_eq!(staged_block(head, &both, work, 1), None);
    assert_eq!(staged_block(head, &both, work, 2), Some(1));
    assert_eq!(staged_block(head, &both, work, 3), None);
    assert_eq!(revert_block(head, &both, 0), stage_block(head, work, 2));
    assert_eq!(revert_block(head, &both, 1), stage_block(head, work, 0));
}

#[test]
fn new_file_has_no_old_blank_line() {
    assert_eq!(file_diff("", "x\n"), vec![(Mark::Add, "x"), (Mark::Add, "")]);
    assert_eq!(file_diff("x\n", ""), vec![(Mark::Del, "x"), (Mark::Del, "")]);
}

#[test]
fn acting_rows_cover_the_whole_block_the_actions_take() {
    let (old, new) = ("a\nb\nc\nd\n", "a\nB\nB2\nc\nD\n");
    let inline = inline_rows(old, new);
    assert_eq!(acting_rows(&inline, inline_changed, None), 1..4);
    assert_eq!(acting_rows(&inline, inline_changed, Some(5)), 5..7);
    // A row that starts no block any more, as after a revert, means the first block.
    assert_eq!(acting_rows(&inline, inline_changed, Some(4)), 1..4);
    assert_eq!(acting_rows(&split_rows(old, new), split_changed, Some(4)), 4..5);
    assert_eq!(acting_rows(&inline_rows(old, old), inline_changed, None), 0..0);
}

// A file of `lines` lines, "line 0" and on, against itself with the lines of `put` replaced, or removed for null.
#[test]
fn a_long_file_shows_only_its_changes() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        lines: usize,
        put: std::collections::HashMap<String, Option<String>>,
        expected: Vec<String>,
    }
    for c in fixture::<Vec<Case>>("long-diff") {
        let old: Vec<String> = (0..c.lines).map(|i| format!("line {i}")).collect();
        let new = old
            .iter()
            .enumerate()
            .filter_map(|(i, l)| match c.put.get(&i.to_string()) {
                Some(put) => put.clone(),
                None => Some(l.clone()),
            });
        let (old, new) = (old.join("\n"), new.collect::<Vec<_>>().join("\n"));
        let changes: Vec<String> = file_diff(&old, &new)
            .into_iter()
            .filter(|(m, _)| *m != Mark::Same)
            .map(|(m, t)| format!("{}{t}", if m == Mark::Add { "+" } else { "-" }))
            .collect();
        assert_eq!(changes, c.expected, "{}", c.name);
    }
}

#[test]
fn unchanged_lines_fold_away_from_the_changes() {
    let old: Vec<String> = (0..30).map(|i| i.to_string()).collect();
    let mut new = old.clone();
    new[10] = "ten".into();
    let rows = inline_rows(&old.join("\n"), &new.join("\n"));
    let lines = folded(&rows, inline_changed, |_| false);
    assert_eq!(lines[0], Line::Fold(0..7));
    assert_eq!(lines[1..9], [7, 8, 9, 10, 11, 12, 13, 14].map(Line::Row));
    assert_eq!(lines[9..], [Line::Fold(15..31)]);
    assert_eq!(
        folded(&rows, inline_changed, |at| at == 0)[..8],
        [0, 1, 2, 3, 4, 5, 6, 7].map(Line::Row)
    );
    let same = inline_rows("a\nb", "a\nb");
    assert_eq!(folded(&same, inline_changed, |_| false), [Line::Row(0), Line::Row(1)]);
}

#[test]
fn a_patch_keeps_the_numbers_of_its_lines() {
    let patch = "@@ -3,2 +3,2 @@ fn a() {\n same\n-old\n+new\n@@ -40 +40,2 @@\n--- a comment\n+x\n+\n\\ No newline at end of file\n";
    let rows: Vec<_> = patch_rows(patch)
        .into_iter()
        .map(|r| r.map(|r| (r.mark, r.old, r.new, r.text)))
        .collect();
    let row = |mark, old, new, text: &str| Some((mark, old, new, text.to_owned()));
    let expected = vec![
        row(Mark::Same, Some(3), Some(3), "same"),
        row(Mark::Del, Some(4), None, "old"),
        row(Mark::Add, None, Some(4), "new"),
        None,
        row(Mark::Del, Some(40), None, "-- a comment"),
        row(Mark::Add, None, Some(40), "x"),
        row(Mark::Add, None, Some(41), ""),
    ];
    assert_eq!(rows, expected);
}

#[test]
fn the_words_that_differ_are_marked_in_both_texts() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        mine: String,
        other: String,
    }
    #[derive(Deserialize)]
    struct Cases {
        words: Vec<Case>,
    }
    fn marked(text: &str, marks: &[std::ops::Range<usize>]) -> String {
        marks.iter().rev().fold(text.to_owned(), |mut s, r| {
            s.insert(r.end, ']');
            s.insert(r.start, '[');
            s
        })
    }
    for c in fixture::<Cases>("two-texts").words {
        let (mine, other) = (c.mine.replace(['[', ']'], ""), c.other.replace(['[', ']'], ""));
        let (a, b) = super::word_marks(&mine, &other);
        assert_eq!((marked(&mine, &a), marked(&other, &b)), (c.mine, c.other), "{}", c.name);
    }
}
