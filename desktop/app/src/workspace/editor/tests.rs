use super::drafts::{ChatEditor, Draft, HotExit};
use super::{Tabs, code_lang, grammar, parse_go_to};

#[test]
fn code_lang_matches_the_shared_fixture() {
    let path = format!("{}/../../shared/fixtures/code-langs.json", env!("CARGO_MANIFEST_DIR"));
    let cases: Vec<(String, Option<String>)> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    for (input, want) in cases {
        assert_eq!(code_lang(&input), want.as_deref(), "{input}");
    }
}

#[test]
fn every_language_web_highlights_has_a_grammar_or_stays_plain() {
    for id in [
        "ts", "tsx", "js", "py", "rs", "go", "md", "yaml", "css", "makefile", "sh",
    ] {
        assert_ne!(grammar(Some(id)), "text", "{id}");
    }
    assert_eq!(grammar(Some("dockerfile")), "text");
    assert_eq!(grammar(None), "text");
}

#[test]
fn go_to_takes_line_or_line_and_column_inside_the_file() {
    assert_eq!(parse_go_to("12", 100), Some((12, 1)));
    assert_eq!(parse_go_to(" :7:3 ", 100), Some((7, 3)));
    assert_eq!(parse_go_to("7,0", 100), Some((7, 1)));
    assert_eq!(parse_go_to("500", 100), Some((100, 1)));
    assert_eq!(parse_go_to("0", 100), Some((1, 1)));
    assert_eq!(parse_go_to("abc", 100), None);
    assert_eq!(parse_go_to("", 100), None);
}

#[test]
fn tabs_open_after_the_shown_one_and_close_to_a_neighbour() {
    let mut t = Tabs::default();
    t.open("a");
    t.open("b");
    t.active = Some(0);
    t.open("c");
    assert_eq!(t.files, ["a", "c", "b"]);
    assert_eq!(t.shown(), Some("c"));
    t.open("b");
    assert_eq!(t.active, Some(2));
    t.close("b");
    assert_eq!(t.shown(), Some("c"));
    t.active = Some(0);
    t.close("a");
    assert_eq!(t.shown(), Some("c"));
    t.close("c");
    assert_eq!(t.active, None);
}

#[test]
fn hot_exit_keeps_twenty_chats_and_drops_empty_ones() {
    let mut hot = HotExit::default();
    let state = |path: &str| ChatEditor {
        groups: vec![(vec![path.to_owned()], Some(0))],
        ..Default::default()
    };
    for i in 0..25u64 {
        hot.put(&format!("c{i}"), state("a.ts"), i);
    }
    assert_eq!(hot.chats.len(), 20);
    assert!(!hot.chats.contains_key("c4") && hot.chats.contains_key("c5"));
    hot.put("c5", ChatEditor::default(), 30);
    assert!(!hot.chats.contains_key("c5"));
    let mut s = state("b.ts");
    s.drafts.insert(
        "b.ts".into(),
        Draft {
            text: "x".into(),
            mtime: Some(1.5),
        },
    );
    hot.put("c9", s, 31);
    let back: HotExit = serde_json::from_str(&serde_json::to_string(&hot).unwrap()).unwrap();
    assert_eq!(back, hot);
}

#[test]
fn word_start_finds_the_identifier_before_the_caret() {
    use super::language::word_start;
    assert_eq!(word_start("const a = foo.ba"), 14);
    assert_eq!(word_start("x.$el"), 2);
    assert_eq!(word_start("call("), 5);
    assert_eq!(word_start("ünï"), 0);
}

#[test]
fn char_col_counts_utf16_units_as_chars() {
    use super::language::char_col;
    assert_eq!(char_col("abc", 1), 0);
    assert_eq!(char_col("abc", 3), 2);
    assert_eq!(char_col("😀x", 3), 1);
    assert_eq!(char_col("ab", 9), 2);
}

#[test]
fn definition_paths_round_trip_through_uris() {
    use super::language::{path_uri, uri_path};
    for p in ["web/src/a b.ts", "server/ñ/x.py", "../lib/lib.d.ts"] {
        assert_eq!(uri_path(&path_uri(p).unwrap()).as_deref(), Some(p));
    }
}

#[test]
fn completion_replaces_the_typed_word_and_skips_snippet_bodies() {
    use super::language::completion_item;
    use crate::net::TsCompletion;
    use lsp_types::{CompletionTextEdit, Position, Range};
    let range = Range::new(Position::new(0, 4), Position::new(0, 6));
    let c = |insert: Option<&str>, snippet| TsCompletion {
        name: "foo".into(),
        kind: "method".into(),
        sort: "11".into(),
        insert: insert.map(str::to_owned),
        snippet,
    };
    let edit = |item: lsp_types::CompletionItem| match item.text_edit {
        Some(CompletionTextEdit::Edit(e)) => (e.range, e.new_text),
        _ => panic!("no edit"),
    };
    assert_eq!(
        edit(completion_item(&c(Some("this.foo"), false), range)),
        (range, "this.foo".into())
    );
    assert_eq!(
        edit(completion_item(&c(Some("foo($1)"), true), range)),
        (range, "foo".into())
    );
}
