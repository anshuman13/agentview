use gpui_kit::{KeyContext, TestAppContext, WindowAppearance, px};
use hubstore::sync::Row;
use serde_json::{Value, json};

use super::body::{Placed, placed};
use super::refine::kept_text;
use super::rules::{
    Card, Grid, State, column_of, drop_order, link_parents, project_list, project_of, projects, read_view,
    shown_project, sort_cards, view_cards, view_json,
};
use super::sketch::{DrawnScreen, PartKind, image_line, read_parts, sketch_line, write_parts};
use super::{Board, OpenTask};
use crate::hub::Hub;
use crate::net::Api;
use crate::shell::wake;
use crate::store::Store;
use crate::theme::Theme;

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

// A fixture card, None when the Board does not show it.
fn card(v: &Value) -> Option<Card> {
    let board = v["board"].as_str().map(str::to_string);
    Some(Card {
        id: v["id"].as_str().unwrap_or_default().to_string(),
        row: Default::default(),
        title: String::new(),
        column: column_of(board.as_deref())?,
        board,
        board_order: v["board_order"].as_f64(),
        project: project_of(v["group_name"].as_str()),
        parent: v["parent"].as_str().map(str::to_string),
        made: v["made"].as_i64().unwrap_or(0),
    })
}

fn cards(v: &Value) -> Vec<Card> {
    link_parents(list(v).iter().filter_map(card).collect())
}

// The rows of projects: their names, or the fields that place them.
fn rows(v: &Value) -> Vec<Row> {
    let all = v.as_array().into_iter().flatten();
    all.map(|r| {
        let made = r["made"].as_i64().unwrap_or(0);
        let title = r.as_str().or(r["title"].as_str());
        let row = json!({ "id": r["id"], "title": title, "board_order": r["board_order"], "updated_at": made });
        row.as_object().cloned().unwrap()
    })
    .collect()
}

fn ids(cards: &[Card]) -> Value {
    json!(cards.iter().map(|c| c.id.clone()).collect::<Vec<_>>())
}

#[test]
fn board_moves() {
    let f = fixture("board-moves");
    for c in list(&f["sort"]) {
        let mut cs = cards(&c["cards"]);
        sort_cards(&mut cs);
        assert_eq!(ids(&cs), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["drop"]) {
        let got = drop_order(&cards(&c["others"]), c["index"].as_u64().unwrap() as usize);
        assert_eq!(got, c["expected"].as_f64().unwrap(), "{}", c["name"]);
    }
}

#[test]
fn board_view() {
    let f = fixture("board-view");
    for c in list(&f["columns"]) {
        assert_eq!(json!(column_of(c["board"].as_str())), c["column"], "{}", c["name"]);
    }
    for c in list(&f["read"]) {
        let got = read_view(c["text"].as_str());
        assert_eq!(view_json(got.as_deref()), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["projects"]) {
        let got = projects(&cards(&c["cards"]), &rows(&c["rows"]));
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["overview"]) {
        let got: Vec<Value> = project_list(&rows(&c["rows"]), &cards(&c["cards"]))
            .iter()
            .map(|p| {
                let state = match p.progress.state {
                    State::Todo => "todo",
                    State::Going => "going",
                    State::Done => "done",
                };
                json!({
                    "name": p.name, "row": p.row.as_ref().map(|r| r["id"].clone()), "done": p.progress.done,
                    "total": p.progress.total, "state": state, "percent": p.progress.percent(),
                })
            })
            .collect();
        assert_eq!(json!(got), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["cards"]) {
        let cs = cards(&c["cards"]);
        let names = projects(&cs, &rows(&c["rows"]));
        let project = shown_project(&names, c["project"].as_str().map(str::to_string));
        for (col, got) in view_cards(&cs, project.as_deref()) {
            assert_eq!(ids(&got), c["columns"][col], "{} {col}", c["name"]);
        }
    }
}

#[test]
fn board_sketch() {
    let f = fixture("board-sketch");
    let word = |v: &Value, key: &str| v[key].as_str().unwrap().to_string();
    let screens: Vec<DrawnScreen> = list(&f["screens"])
        .iter()
        .map(|s| DrawnScreen {
            slug: word(s, "slug"),
            screen: word(s, "screen"),
            name: word(s, "name"),
        })
        .collect();
    for c in list(&f["read"]) {
        let parts = read_parts(&word(c, "text"), &screens);
        let got: Vec<Value> = parts
            .iter()
            .map(|p| match &p.kind {
                PartKind::Text => json!({ "kind": "text", "text": p.text }),
                PartKind::Sketch { name, slug, screen } => {
                    json!({ "kind": "sketch", "text": p.text, "name": name, "slug": slug, "screen": screen })
                }
                PartKind::Image { name, path } => {
                    json!({ "kind": "image", "text": p.text, "name": name, "path": path })
                }
            })
            .collect();
        assert_eq!(json!(got), c["parts"], "{}", c["name"]);
        assert_eq!(write_parts(&parts), word(c, "text"), "{}", c["name"]);
    }
    for c in list(&f["sketchLines"]) {
        let line = sketch_line(&word(c, "name"), &word(c, "slug"), &word(c, "screen"));
        assert_eq!(line, word(c, "line"));
    }
    for c in list(&f["imageLines"]) {
        assert_eq!(image_line(&word(c, "name"), &word(c, "path")), word(c, "line"));
    }
}

#[test]
fn what_a_failed_version_was_asked_is_put_back() {
    for c in list(&fixture("sketch-kept")) {
        let word = |key: &str| c[key].as_str().unwrap();
        assert_eq!(
            kept_text(word("failed"), word("typed")),
            word("expected"),
            "{}",
            c["name"]
        );
    }
}

#[test]
fn a_field_keeps_every_key_but_escape() {
    let field: Vec<KeyContext> = ["Board", "Input"]
        .iter()
        .map(|n| KeyContext::parse(n).unwrap())
        .collect();
    for b in super::bindings() {
        let key = b.keystrokes()[0].inner().key.clone();
        let when = b.predicate().unwrap();
        assert!(when.eval(&field[..1]), "{key} on the board");
        assert_eq!(when.depth_of(&field).is_some(), key == "escape", "{key} in a field");
    }
}

#[test]
fn the_arrows_walk_the_columns() {
    let col = |name: &'static str, ids: &[&str]| {
        let cs = ids.iter().filter_map(|id| card(&json!({ "id": id, "board": name })));
        (name, cs.collect::<Vec<_>>())
    };
    let cols = [
        col("ideas", &["a", "b", "c"]),
        col("planned", &["d"]),
        col("building", &[]),
        col("done", &["e", "f"]),
    ];
    let grid = Grid::new(&cols);
    assert_eq!(grid.first(), Some("a"));
    assert_eq!(grid.next("a", 0, 1), Some("b"));
    assert_eq!(grid.next("a", 0, -1), None);
    assert_eq!(grid.next("c", 1, 0), Some("d"));
    assert_eq!(grid.next("d", 1, 0), Some("e"));
    assert_eq!(grid.next("f", 1, 0), None);
    let at = |id: &str, dx, dy| grid.drop_at(id, dx, dy).map(|(_, to, i)| (to, i));
    assert_eq!(at("a", 0, 1), Some(("ideas", 1)));
    assert_eq!(at("c", 0, -1), Some(("ideas", 1)));
    assert_eq!(at("c", 0, 1), None);
    assert_eq!(at("a", 0, -1), None);
    assert_eq!(at("c", 1, 0), Some(("planned", 1)));
    assert_eq!(at("d", 1, 0), Some(("building", 0)));
    assert_eq!(at("e", 1, 0), None);
}

#[test]
fn a_column_scrolls_into_view_from_either_side() {
    let at = |i, x: f32, view: f32| super::column_x(i, px(x), px(view));
    // Four columns are 1160 wide with the page's sides.
    assert_eq!(at(3, 0., 1200.), px(0.));
    assert_eq!(at(3, 0., 800.), px(-360.));
    assert_eq!(at(0, -360., 800.), px(0.));
    assert_eq!(at(1, -360., 800.), px(-284.));
    assert_eq!(at(2, -360., 800.), px(-360.));
}

#[test]
fn a_link_goes_under_the_line_with_the_caret() {
    for c in list(&fixture("task-line")) {
        let word = |key: &str| c[key].as_str().unwrap();
        let place = |v: &Value| v.as_u64().unwrap() as usize;
        let caret = (place(&c["field"]), place(&c["at"]));
        let expected = Placed {
            text: word("expected").to_owned(),
            caret: (place(&c["caret"][0]), place(&c["caret"][1])),
        };
        assert_eq!(
            placed(word("text"), caret, word("line")),
            Some(expected),
            "{}",
            c["name"]
        );
    }
}

// An upload whose task was left had no text to put its image in, and one of a new task came after it was made.
#[gpui_kit::test]
fn a_left_task_waits_for_its_image(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let dir = std::env::temp_dir().join(format!("agentview-board-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let (hub, store) = cx.update(|cx| {
        gpui_kit::init(cx);
        Theme::follow(WindowAppearance::Dark, cx);
        wake::stand(true, true, cx);
        // A port nothing listens on.
        let api = Api::new("http://127.0.0.1:9");
        (Hub::open(api.clone(), dir.clone(), cx), Store::connect(api, "", cx))
    });
    let (board, cx) = cx.add_window_view(|window, cx| Board::new(hub, &store, &dir, window, cx));
    let page = |b: &Board| b.task.as_ref().map(|OpenTask { page, .. }| page.clone()).unwrap();
    let first = cx.update(|window, cx| {
        board.update(cx, |b, cx| {
            b.new_task("ideas", window, cx);
            let open = page(b);
            open.update(cx, |p, cx| {
                p.title
                    .input
                    .update(cx, |i, cx| i.set_value("Print labels", window, cx));
                p.adding = 1;
                assert!(p.draft(cx).is_none());
            });
            b.close_task(window, cx);
            assert_eq!(b.waiting.len(), 1);
            open
        })
    });
    cx.update(|window, cx| {
        board.update(cx, |b, cx| {
            b.new_task("ideas", window, cx);
            assert_eq!(page(b), first);
            b.close_task(window, cx);
        });
        first.update(cx, |p, cx| {
            p.adding = 0;
            cx.notify();
            assert_eq!(p.draft(cx).unwrap().0, "Print labels");
        });
    });
    cx.run_until_parked();
    board.read_with(cx, |b, _| assert!(b.waiting.is_empty()));
}
