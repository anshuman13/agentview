use gpui_kit::KeyContext;
use serde_json::{Value, json};

use super::rules::{
    Card, Grid, column_of, drop_order, format_tokens, hidden_line, lanes, parse_tokens, read_view, sort_cards,
    token_chip, view_cards, wip,
};

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../shared/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

// A fixture card over the web test's defaults.
fn card(v: &Value) -> Card {
    let board = v["board"].as_str().map(str::to_string);
    Card {
        id: v["id"].as_str().unwrap().to_string(),
        row: Default::default(),
        title: String::new(),
        column: column_of(board.as_deref()),
        board,
        board_order: v["board_order"].as_f64(),
        priority: v["priority"].as_f64(),
        repo: v["repo"].as_str().map(str::to_string),
        est: None,
        spec: None,
        chats: Vec::new(),
        made: v["made"].as_i64().unwrap_or(0),
        entered: v["entered"].as_i64().unwrap_or(0),
        updated: v["updated"].as_i64().unwrap_or(0),
    }
}

fn cards(v: &Value) -> Vec<Card> {
    list(v).iter().map(card).collect()
}

fn ids(cards: &[Card]) -> Value {
    json!(cards.iter().map(|c| c.id.clone()).collect::<Vec<_>>())
}

#[test]
fn board_tokens() {
    let f = fixture("board-tokens");
    for c in list(&f["parse"]) {
        let want = match &c["value"] {
            Value::String(_) => None,
            v => Some(v.as_i64()),
        };
        assert_eq!(parse_tokens(c["text"].as_str().unwrap()), want, "{}", c["text"]);
    }
    for c in list(&f["format"]) {
        assert_eq!(format_tokens(c["n"].as_f64().unwrap()), c["text"].as_str().unwrap());
    }
    for c in list(&f["chip"]) {
        let got = token_chip(c["used"].as_f64(), c["est"].as_f64()).map(|x| json!({ "text": x.text, "over": x.over }));
        assert_eq!(got.unwrap_or(Value::Null), c["chip"], "{}", c["name"]);
    }
}

#[test]
fn board_moves() {
    let f = fixture("board-moves");
    for c in list(&f["sort"]) {
        let mut cs = cards(&c["cards"]);
        sort_cards(&mut cs, c["order"].as_str().unwrap());
        assert_eq!(ids(&cs), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["drop"]) {
        let got = drop_order(
            &cards(&c["others"]),
            c["index"].as_u64().unwrap() as usize,
            c["order"].as_str().unwrap(),
            &card(&c["moving"]),
            c["to"].as_str().unwrap(),
        );
        assert_eq!(got, c["expected"].as_f64().unwrap(), "{}", c["name"]);
    }
}

#[test]
fn board_view() {
    let f = fixture("board-view");
    for c in list(&f["read"]) {
        assert_eq!(read_view(c["text"].as_str()).to_json(), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["cards"]) {
        let v = view_cards(
            &cards(&c["cards"]),
            c["order"].as_str().unwrap(),
            c["repo"].as_str(),
            c["since"].as_i64().unwrap(),
        );
        for (col, want) in c["columns"].as_object().unwrap() {
            assert_eq!(ids(&v.columns[col.as_str()]), *want, "{} {col}", c["name"]);
        }
        assert_eq!(json!(v.hidden), c["hidden"], "{}", c["name"]);
    }
    for c in list(&f["lanes"]) {
        assert_eq!(json!(lanes(&cards(&c["cards"]))), c["expected"], "{}", c["name"]);
    }
    for c in list(&f["wip"]) {
        let got = wip(c["count"].as_u64().unwrap() as usize, c["limit"].as_i64())
            .map(|x| json!({ "text": x.text, "over": x.over }));
        assert_eq!(got.unwrap_or(Value::Null), c["expected"]);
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
fn the_arrows_stay_in_a_lane() {
    let col = |name: &'static str, cs: &[(&str, &str)]| {
        let cs = cs
            .iter()
            .map(|(id, repo)| card(&json!({ "id": id, "repo": repo, "board": name })));
        (name, cs.collect::<Vec<_>>())
    };
    let cols = [
        col("ideas", &[("a1", "a"), ("b1", "b"), ("a2", "a"), ("b2", "b")]),
        col("planned", &[("b3", "b")]),
        col("building", &[("b4", "b"), ("a3", "a"), ("b5", "b")]),
    ];
    let lanes = Grid::new(&cols, true);
    assert_eq!(lanes.first(), Some("a1"));
    assert_eq!(lanes.next("a1", 0, 1), Some("a2"));
    assert_eq!(lanes.next("a2", 0, 1), Some("b1"));
    assert_eq!(lanes.next("a1", 0, -1), None);
    assert_eq!(lanes.next("a2", 1, 0), Some("a3"));
    assert_eq!(lanes.next("b2", 1, 0), Some("b3"));
    let at = |g: &Grid, id: &str, dx, dy| g.drop_at(id, dx, dy).map(|(_, to, i)| (to, i));
    assert_eq!(at(&lanes, "a1", 0, 1), Some(("ideas", 2)));
    assert_eq!(at(&lanes, "b2", 0, -1), Some(("ideas", 1)));
    assert_eq!(at(&lanes, "a2", 0, 1), None);
    assert_eq!(at(&lanes, "a1", 1, 0), Some(("planned", 1)));
    assert_eq!(at(&lanes, "b3", 1, 0), Some(("building", 0)));

    let plain = Grid::new(&cols, false);
    assert_eq!(plain.next("a1", 0, 1), Some("b1"));
    assert_eq!(plain.next("b2", 1, 0), Some("b3"));
    assert_eq!(at(&plain, "a1", 0, 1), Some(("ideas", 1)));
    assert_eq!(at(&plain, "a2", 0, -1), Some(("ideas", 1)));
    assert_eq!(at(&plain, "b2", 1, 0), Some(("planned", 1)));
}

#[test]
fn a_hidden_column_can_always_be_brought_back() {
    let dropped = [card(&json!({ "id": "a", "board": "dropped" }))];
    let line = |cols: &[&str], cards: &[Card], n| {
        let cols: Vec<String> = cols.iter().map(|c| c.to_string()).collect();
        hidden_line(&cols, cards, n)
    };
    assert_eq!(line(&["dropped"], &[], 0), None);
    assert_eq!(line(&["dropped"], &dropped, 0).as_deref(), Some("Dropped hidden"));
    assert_eq!(line(&["check", "dropped"], &[], 0).as_deref(), Some("Check hidden"));
    assert_eq!(line(&[], &dropped, 1).as_deref(), Some("1 card hidden"));
    assert_eq!(
        line(&["check", "dropped"], &dropped, 2).as_deref(),
        Some("Check, Dropped and 2 cards hidden")
    );
}
