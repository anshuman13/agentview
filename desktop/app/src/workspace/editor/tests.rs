use gpui_kit::{TestAppContext, WindowAppearance};

use super::drafts::{ChatEditor, Draft, HotExit};
use super::{Editor, Tabs, code_lang, grammar, is_doc, parse_go_to, tab_folders};
use crate::net::Api;
use crate::settings::prefs::{self, Prefs};
use crate::theme::Theme;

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
fn tabs_of_one_name_show_the_folders_that_differ() {
    let files = [
        "a/ui/index.ts",
        "b/ui/index.ts",
        "index.ts",
        "mail/index.ts",
        "mail/reset.ts",
    ];
    assert_eq!(tab_folders(&files.map(String::from)), ["a/ui", "b/ui", "", "mail", ""]);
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
    for p in ["app/src/a b.ts", "server/ñ/x.py", "../lib/lib.d.ts"] {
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
        source: None,
        module: None,
        data: None,
        action: false,
    };
    let edit = |item: lsp_types::CompletionItem| match item.text_edit {
        Some(CompletionTextEdit::Edit(e)) => (e.range, e.new_text),
        _ => panic!("no edit"),
    };
    assert_eq!(
        edit(completion_item(&c(Some("this.foo"), false), range, vec![])),
        (range, "this.foo".into())
    );
    assert_eq!(
        edit(completion_item(&c(Some("foo($1)"), true), range, vec![])),
        (range, "foo".into())
    );
}

#[test]
fn completions_keep_the_names_that_fit_the_typed_word() {
    use super::language::matching;
    use crate::net::TsCompletion;
    let names = |typed: &str| -> Vec<String> {
        let items = ["add", "AbortSignal", "iterator", "total", "toString"]
            .map(|name| serde_json::from_value::<TsCompletion>(serde_json::json!({ "name": name })).unwrap());
        matching(&items, typed)
            .into_iter()
            .map(|i| items[i].name.clone())
            .collect()
    };
    assert_eq!(names("tota"), ["total"]);
    assert_eq!(names("to"), ["total", "toString", "iterator"]);
    assert_eq!(names("ab"), ["AbortSignal"]);
    assert_eq!(names("").len(), 5);
    assert!(names("zz").is_empty());
}

#[test]
fn tabs_follow_a_moved_file_or_folder() {
    let mut t = Tabs::default();
    t.open("src/a.md");
    t.open("srcs/b.ts");
    t.open_preview("src/lib/c.ts");
    t.toggle_source("src/a.md");
    t.moved("src", "app");
    assert_eq!(t.files, ["app/a.md", "srcs/b.ts", "app/lib/c.ts"]);
    assert_eq!(t.preview.as_deref(), Some("app/lib/c.ts"));
    assert!(t.shows_source("app/a.md"));
    t.moved("srcs/b.ts", "b.ts");
    assert_eq!(t.files[1], "b.ts");
}

mod gutter_rules {
    use super::super::gutter::{
        ChangeKind, UNCOMMITTED, age, change_ranges, disk_lines, inline_label, line_hash, old_lines, step_change,
    };
    use crate::net::{BlameCommit, BlameHunk, GitBlame};

    const BASE: &str = "a\nb\nc\nd\ne";

    #[test]
    fn a_step_goes_around_and_a_change_has_its_own_old_lines() {
        let text = "x\na\nb\nd\nE";
        let r = change_ranges(BASE, text);
        assert_eq!([0, 1, 5].map(|l| step_change(&r, l, true)), [Some(0), Some(1), Some(0)]);
        assert_eq!([5, 1].map(|l| step_change(&r, l, false)), [Some(1), Some(2)]);
        assert_eq!(step_change(&[], 1, true), None);
        assert_eq!([0, 1, 2].map(|k| old_lines(BASE, text, k).join(",")), ["", "c", "e"]);
    }

    #[test]
    fn change_ranges_mark_adds_deletes_and_modifies() {
        let r = change_ranges(BASE, "x\na\nb\nd\nE");
        let got: Vec<_> = r.iter().map(|r| (r.kind, r.from, r.to, r.top)).collect();
        assert_eq!(
            got,
            [
                (ChangeKind::Add, 1, 1, false),
                (ChangeKind::Delete, 3, 3, false),
                (ChangeKind::Modify, 5, 5, false),
            ]
        );
        assert_eq!(change_ranges(BASE, BASE), []);
        let top = change_ranges(BASE, "b\nc\nd\ne");
        assert_eq!((top[0].kind, top[0].from, top[0].top), (ChangeKind::Delete, 1, true));
    }

    #[test]
    fn disk_lines_skip_unsaved_lines() {
        assert_eq!(disk_lines("a\nb\nc", "a\nnew\nc"), [Some(1), None, Some(3)]);
        assert_eq!(disk_lines("a\nb\nc", "b\nc"), [Some(2), Some(3)]);
    }

    #[test]
    fn inline_label_names_the_author_age_and_subject() {
        let commit = |author: &str, email: &str| BlameCommit {
            author: author.into(),
            email: email.into(),
            at: 0.0,
            subject: "Fix it".into(),
        };
        let blame = GitBlame {
            hunks: vec![
                BlameHunk {
                    hash: "h1".into(),
                    start: 1,
                    count: 2,
                },
                BlameHunk {
                    hash: "h2".into(),
                    start: 3,
                    count: 1,
                },
            ],
            commits: [
                ("h1".into(), commit("Ann", "ann@x")),
                ("h2".into(), commit("Me", "ME@x")),
            ]
            .into(),
            me: Some("me@x".into()),
        };
        let day = 86_400_000.0;
        assert_eq!(line_hash(&blame, 2), "h1");
        assert_eq!(line_hash(&blame, 4), UNCOMMITTED);
        assert_eq!(inline_label("h1", &blame, 3.0 * day), "Ann, 3d · Fix it");
        assert_eq!(inline_label("h2", &blame, 400.0 * day), "you, 1y · Fix it");
        assert_eq!(inline_label(UNCOMMITTED, &blame, 0.0), "Not committed yet");
        assert_eq!(age(0.0, 30_000.0), "now");
        assert_eq!(age(0.0, 45.0 * day), "1mo");
    }
}

#[test]
fn a_preview_open_replaces_the_preview_tab_and_pinning_keeps_it() {
    let mut t = Tabs::default();
    t.open("a.rs");
    assert_eq!(t.open_preview("b.rs"), None);
    assert_eq!(t.files, ["a.rs", "b.rs"]);
    assert_eq!(t.open_preview("c.rs").as_deref(), Some("b.rs"));
    assert_eq!(t.files, ["a.rs", "c.rs"]);
    assert_eq!(t.shown(), Some("c.rs"));
    assert_eq!(t.open_preview("a.rs"), None);
    assert_eq!(t.preview.as_deref(), Some("c.rs"));
    t.pin("c.rs");
    assert_eq!(t.open_preview("d.rs"), None);
    assert_eq!(t.files, ["a.rs", "d.rs", "c.rs"]);
    t.close("d.rs");
    assert_eq!(t.preview, None);
}

#[test]
fn markdown_shows_rendered_until_toggled() {
    let mut t = Tabs::default();
    assert!(is_doc("docs/A.MD") && !is_doc("a.rs"));
    assert!(!t.shows_source("a.md") && t.shows_source("a.rs"));
    t.toggle_source("a.md");
    assert!(t.shows_source("a.md"));
    t.toggle_source("a.md");
    assert!(!t.shows_source("a.md"));
}

#[test]
fn a_draft_survives_a_read_that_failed() {
    let draft = Some(Draft {
        text: "typed".into(),
        mtime: None,
    });
    let doc = |loaded, error: Option<&str>| super::Doc {
        draft: draft.clone(),
        loaded,
        error: error.map(str::to_owned),
        ..Default::default()
    };
    assert!(doc(false, None).unsaved());
    assert!(doc(true, Some("Not connected to the server")).unsaved());
    assert!(!doc(true, None).unsaved());
}

#[test]
fn a_changed_span_leaves_out_what_both_texts_share() {
    use super::changed_span;
    assert_eq!(changed_span("a\nbé\nc", "a\nbè\nc"), (3..5, "è"));
    assert_eq!(changed_span("aa", "aaa"), (2..2, "a"));
    assert_eq!(changed_span("ab", "ab"), (2..2, ""));
}

#[test]
fn the_caret_keeps_its_line_when_the_file_is_read_again() {
    use super::moved_caret;
    let old = "a\nb\nc\nd\ne";
    assert_eq!(moved_caret(old, "x\ny\nz\na\nb\nc\nd\ne", (3, 1)), (6, 1));
    assert_eq!(moved_caret(old, "a\nb\nc\nd\ne\nf", (1, 1)), (1, 1));
    assert_eq!(moved_caret(old, "a\ne", (4, 1)), (1, 1));
    assert_eq!(moved_caret(old, "a\nX\nY\nZ\ne", (2, 0)), (2, 0));
    assert_eq!(moved_caret(old, "a\nX", (3, 1)), (1, 1));
    assert_eq!(moved_caret("a\nlong line\nb", "a\né\nb", (1, 7)), (1, 1));
    assert_eq!(moved_caret(old, "", (4, 1)), (0, 0));
    assert_eq!(moved_caret(old, old, (4, 1)), (4, 1));
}

#[gpui_kit::test]
fn a_chat_reads_the_open_file_and_the_selection(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    cx.update(|cx| {
        gpui_kit::init(cx);
        prefs::apply(Prefs::default(), cx);
        Theme::follow(WindowAppearance::Dark, cx);
    });
    // Nothing listens there, so the file comes from the test.
    let api = Api::new("http://127.0.0.1:9");
    let (editor, cx) = cx.add_window_view(|window, cx| Editor::new(api, std::env::temp_dir(), window, cx));
    cx.update(|window, cx| editor.update(cx, |e, cx| e.open("src/notes.txt", None, window, cx)));
    cx.run_until_parked();
    cx.update(|window, cx| {
        editor.update(cx, |e, cx| {
            let doc = e.docs.get_mut("src/notes.txt").expect("the file");
            (doc.disk, doc.error, doc.loaded) = ("First line\nSecond line".into(), None, true);
            e.show_views(window, cx);
            let view = e.focused_view().expect("the text");
            view.update(cx, |v, cx| v.set_selected_range(11..17, cx));
        });
    });
    let page = editor.read_with(cx, |e, cx| e.page_text(cx));
    assert_eq!(page.name, "Editor, notes.txt");
    assert!(page.text.contains("Open file: src/notes.txt\n"), "{}", page.text);
    assert!(page.text.contains("Selected text: Second\n"), "{}", page.text);
    assert!(!page.text.contains("First line"), "{}", page.text);
}
