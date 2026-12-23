use std::collections::{HashMap, HashSet};

use super::{
    SearchInput, best_matches, fuzzy_match, hit_text, moved_path, parent_of, replace_lines, search_regex, tree_rows,
    written,
};
use crate::net::TreeEntry;

fn entry(name: &str, dir: bool, hidden: bool) -> TreeEntry {
    TreeEntry {
        name: name.into(),
        dir,
        hidden,
    }
}

#[test]
fn tree_rows_walk_expanded_folders_and_report_missing() {
    let dirs = HashMap::from([
        (
            "".to_string(),
            vec![
                entry("src", true, false),
                entry("lib", true, false),
                entry(".env", false, true),
            ],
        ),
        ("src".to_string(), vec![entry("a.rs", false, false)]),
    ]);
    let expanded = HashSet::from(["src".to_string(), "lib".to_string()]);
    let (rows, missing) = tree_rows(&dirs, &expanded, false);
    let paths: Vec<_> = rows.iter().map(|r| (r.path.as_str(), r.depth)).collect();
    assert_eq!(paths, [("src", 0), ("src/a.rs", 1), ("lib", 0)]);
    assert_eq!(missing, ["lib"]);
    assert_eq!(tree_rows(&dirs, &expanded, true).0.len(), 4);
}

#[test]
fn paths_move_with_their_folder() {
    assert_eq!(parent_of("a/b/c.ts"), "a/b");
    assert_eq!(parent_of("c.ts"), "");
    assert_eq!(moved_path("a/b", "a", "x").as_deref(), Some("x/b"));
    assert_eq!(moved_path("a", "a", "x").as_deref(), Some("x"));
    assert_eq!(moved_path("ab/c", "a", "x"), None);
}

#[test]
fn fuzzy_prefers_the_file_name() {
    let paths: Vec<String> = ["src/store/chats.rs", "app/src/chat/Chat.tsx", "docs/cheats.md"]
        .map(String::from)
        .into();
    let best: Vec<_> = best_matches(&paths, "chat", 3).into_iter().map(|(p, _)| p).collect();
    assert_eq!(best, ["app/src/chat/Chat.tsx", "src/store/chats.rs", "docs/cheats.md"]);
    assert_eq!(
        fuzzy_match("src/store/chats.rs", "chat").map(|m| m.hits),
        Some(vec![10, 11, 12, 13])
    );
    assert_eq!(
        fuzzy_match("docs/cheats.md", "cht").map(|m| m.hits),
        Some(vec![5, 6, 9])
    );
    assert_eq!(fuzzy_match("a/b.rs", "zz"), None);
    assert_eq!(fuzzy_match("a/b.rs", " ").map(|m| m.score), Some(0.0));
}

#[test]
fn the_name_that_is_the_text_comes_first_then_shorter_names() {
    let paths: Vec<String> = [
        "data/stores.csv",
        "a/restore.ts",
        "store-hours.ts",
        "src/session/a-rather-long-folder-name/store.ts",
    ]
    .map(String::from)
    .into();
    let best: Vec<_> = best_matches(&paths, "store", 9).into_iter().map(|(p, _)| p).collect();
    assert_eq!(best, [paths[3].as_str(), &paths[0], &paths[2], &paths[1]]);
}

#[test]
fn a_hit_far_right_shows_the_line_around_it() {
    let shown = |line: &str, ranges: &[[usize; 2]]| {
        let (text, found) = hit_text(line, ranges);
        let marked: Vec<String> = found.into_iter().map(|r| text[r].to_owned()).collect();
        (text, marked)
    };
    let far = "  Wait for the checks, press Deploy, and take the last release back with rollback, or ask.";
    let at = far.find("rollback").unwrap();
    let (text, marked) = shown(far, &[[at, at + 8]]);
    assert_eq!(
        (text.as_str(), marked),
        ("…back with rollback, or ask.", vec!["rollback".into()])
    );
    // Near the start the line stays whole, and one long word is cut inside.
    assert_eq!(
        shown("  let a = 1;", &[[6, 7]]),
        ("let a = 1;".into(), vec!["a".into()])
    );
    let (text, marked) = shown(&format!("{}😀x;x", "é".repeat(40)), &[[42, 43], [44, 45]]);
    assert_eq!(
        (text, marked),
        (format!("…{}😀x;x", "é".repeat(11)), vec!["x".into(), "x".into()])
    );
}

fn replace(text: &str, q: &str, by: &str, regex: bool, lines: Option<&[usize]>) -> String {
    let s = SearchInput {
        q,
        replace: by,
        case: false,
        word: false,
        regex,
    };
    replace_lines(text, &search_regex(&s).unwrap(), by, regex, lines)
}

#[test]
fn replace_follows_js_replacement_rules() {
    assert_eq!(replace("a.b a.b", "a.b", "$&!", false, None), "$&! $&!");
    assert_eq!(
        replace("foo-bar", r"(\w+)-(\w+)", "$2-$1 $$ [$&]", true, None),
        "bar-foo $ [foo-bar]"
    );
    assert_eq!(replace("ab", r"(a)", "$12", true, None), "a2b");
    assert_eq!(replace("ab", r"(a)", "$3", true, None), "$3b");
    assert_eq!(replace("ab", r"(?<x>a)", "<$<x>>", true, None), "<a>b");
    assert_eq!(replace("xay", "a", "[$`|$']", true, None), "x[x|y]y");
}

#[test]
fn replace_only_on_the_listed_lines() {
    let text = "Foo\nfoo\r\nfoo foo\n";
    assert_eq!(replace(text, "foo", "x", false, Some(&[1, 3])), "x\nfoo\r\nx x\n");
    assert_eq!(replace(text, "foo", "x", false, None), "x\nx\r\nx x\n");
}

#[test]
fn whole_word_and_bad_regex() {
    let s = SearchInput {
        q: "a",
        replace: "",
        case: true,
        word: true,
        regex: false,
    };
    assert!(search_regex(&s).unwrap().is_match("x a y"));
    assert!(!search_regex(&s).unwrap().is_match("xay"));
    let bad = SearchInput {
        q: "(",
        regex: true,
        ..s
    };
    assert!(search_regex(&bad).is_err());
}

#[test]
fn a_replace_names_the_files_it_left() {
    assert_eq!(written("Replaced", 1, &[]), "Replaced in 1 file");
    let failed = [
        ("a.ts".to_owned(), "changed on disk".to_owned()),
        ("b.ts".to_owned(), "changed on disk".to_owned()),
    ];
    assert_eq!(
        written("Replaced", 0, &failed),
        "Replaced in 0 files, not in a.ts, b.ts (changed on disk)"
    );
}

#[test]
fn outline_reads_markdown_headings_outside_fences() {
    let s = super::outline::markdown("# A\ntext\n```\n# not\n```\n## B ##\n#nope\n");
    let got: Vec<(&str, usize, usize)> = s.iter().map(|x| (x.name.as_str(), x.line, x.depth)).collect();
    assert_eq!(got, vec![("A", 1, 0), ("B", 6, 1)]);
}

#[test]
fn outline_scans_declarations_with_nesting() {
    let src = "pub struct Foo {\n}\nimpl<T> Bar for Foo where T: X {\n    pub(crate) async fn go(&self) {}\n    let x = 1;\n}\nmacro_rules! m {}\n";
    let s = super::outline::scan(src);
    let got: Vec<(&str, &str, usize, usize)> = s.iter().map(|x| (x.name.as_str(), x.icon, x.line, x.depth)).collect();
    assert_eq!(
        got,
        vec![
            ("Foo", "symbol-structure", 1, 0),
            ("Bar for Foo", "symbol-class", 3, 0),
            ("go", "symbol-method", 4, 1),
            ("m", "symbol-method", 7, 0),
        ]
    );
}
