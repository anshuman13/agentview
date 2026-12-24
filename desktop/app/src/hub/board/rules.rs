// Port of `shared/board/board.ts` and the reading of cards from hub rows: columns, tokens, projects,
// card order and drops.
use hubstore::sync::{Row, num, parse_times, text};
use serde_json::{Value, json};

use crate::sidebar::hue_index;

// The stored values, in order. A new card lands in the first.
pub const COLUMNS: [&str; 4] = ["ideas", "planned", "building", "done"];
pub const FIRST_COLUMN: &str = COLUMNS[0];
pub const CARD: &str = "card";
pub const VIEW_ID: &str = "board-view";

pub fn column_label(col: &str) -> &'static str {
    match col {
        "planned" => "Backlog",
        "building" => "In progress",
        "done" => "Done",
        _ => "Unrefined backlog",
    }
}

// None for a card dropped before Delete replaced that column: the Board does not show it.
pub fn column_of(board: Option<&str>) -> Option<&'static str> {
    match board {
        Some("dropped") => None,
        Some("check") => Some("building"),
        _ => Some(COLUMNS.into_iter().find(|c| Some(*c) == board).unwrap_or(FIRST_COLUMN)),
    }
}

// `None` for text that is not a count, `Some(None)` for blank.
pub fn parse_tokens(t: &str) -> Option<Option<i64>> {
    let t = t.trim();
    if t.is_empty() {
        return Some(None);
    }
    let (n, scale) = match t.chars().last()? {
        'k' | 'K' => (&t[..t.len() - 1], 1e3),
        'm' | 'M' => (&t[..t.len() - 1], 1e6),
        _ => (t, 1.0),
    };
    let n = n.trim_end();
    let ok = !n.is_empty()
        && n.chars().all(|c| c.is_ascii_digit() || c == '.')
        && n.matches('.').count() <= 1
        && !n.starts_with('.')
        && !n.ends_with('.');
    if !ok {
        return None;
    }
    Some(Some((n.parse::<f64>().ok()? * scale).round() as i64))
}

fn short(n: f64) -> String {
    if n < 10.0 {
        let r = (n * 10.0).round() / 10.0;
        if r.fract() == 0.0 {
            format!("{}", r as i64)
        } else {
            format!("{r}")
        }
    } else {
        format!("{}", n.round() as i64)
    }
}

pub fn format_tokens(n: f64) -> String {
    if n < 1000.0 {
        format!("{}", n.round() as i64)
    } else if n < 999_500.0 {
        format!("{}k", short(n / 1e3))
    } else {
        format!("{}M", short(n / 1e6))
    }
}

pub struct Chip {
    pub text: String,
    pub over: bool,
}

pub fn token_chip(used: Option<f64>, est: Option<f64>) -> Option<Chip> {
    let (u, e) = (used.unwrap_or(0.0), est.unwrap_or(0.0));
    if u == 0.0 && e == 0.0 {
        return None;
    }
    Some(if e != 0.0 {
        Chip {
            text: format!("{} / {}", format_tokens(u), format_tokens(e)),
            over: u > e,
        }
    } else {
        Chip {
            text: format_tokens(u),
            over: false,
        }
    })
}

pub fn project_of(group: Option<&str>) -> Option<String> {
    group.map(str::trim).filter(|g| !g.is_empty()).map(str::to_string)
}

// A project exists while a card on the Board has it.
pub fn projects(cards: &[Card]) -> Vec<String> {
    let mut names: Vec<String> = cards.iter().filter_map(|c| c.project.clone()).collect();
    names.sort_by_cached_key(|n| (n.to_lowercase(), n.clone()));
    names.dedup();
    names
}

// The hues that both apps have.
const PROJECT_HUES: [&str; 7] = ["blue", "violet", "teal", "amber", "magenta", "green", "orange"];

// The colour of a project's dot.
pub fn project_hue(name: &str) -> &'static str {
    PROJECT_HUES[hue_index(name, PROJECT_HUES.len() as i32)]
}

// The remembered project. A view saved before the projects has other fields, which are left out.
pub fn read_view(t: Option<&str>) -> Option<String> {
    let view = serde_json::from_str::<Value>(t?).ok()?;
    project_of(view.get("project")?.as_str())
}

pub fn view_json(project: Option<&str>) -> Value {
    json!({ "project": project })
}

// The project to filter by: a remembered one that no card has any more shows all.
pub fn shown_project(cards: &[Card], saved: Option<String>) -> Option<String> {
    saved.filter(|p| cards.iter().any(|c| c.project.as_ref() == Some(p)))
}

// A card as the board reads it.
#[derive(Clone, Debug, PartialEq)]
pub struct Card {
    pub id: String,
    pub row: Row,
    pub title: String,
    pub board: Option<String>,
    pub column: &'static str,
    pub board_order: Option<f64>,
    pub priority: Option<f64>,
    pub project: Option<String>,
    pub repo: Option<String>,
    pub est: Option<f64>,
    pub spec: Option<String>,
    pub chats: Vec<String>,
    pub made: i64,
}

fn float(r: &Row, k: &str) -> Option<f64> {
    r.get(k).and_then(Value::as_f64)
}

fn opt_text(r: &Row, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(str::to_string)
}

pub fn card_chats(chats: &str) -> Vec<String> {
    chats.split_whitespace().map(str::to_string).collect()
}

pub fn to_card(r: &Row) -> Option<Card> {
    let board = opt_text(r, "board");
    let made = parse_times(r.get("field_times")).get("source").copied();
    Some(Card {
        id: text(r, "id").to_string(),
        row: r.clone(),
        title: text(r, "title").to_string(),
        column: column_of(board.as_deref())?,
        board,
        board_order: float(r, "board_order"),
        priority: float(r, "priority"),
        project: project_of(r.get("group_name").and_then(Value::as_str)),
        repo: opt_text(r, "repo"),
        est: float(r, "est_tokens"),
        spec: opt_text(r, "spec"),
        chats: card_chats(text(r, "chats")),
        made: made.unwrap_or_else(|| num(r, "updated_at")),
    })
}

pub fn sort_cards(cards: &mut [Card]) {
    cards.sort_by(|a, b| {
        let (x, y) = (a.board_order.unwrap_or(0.0), b.board_order.unwrap_or(0.0));
        x.total_cmp(&y).then(a.made.cmp(&b.made))
    });
}

// The board_order of a card dropped at `index` among the others of its new column.
pub fn drop_order(others: &[Card], index: usize) -> f64 {
    let mut orders: Vec<f64> = others.iter().map(|c| c.board_order.unwrap_or(0.0)).collect();
    orders.sort_by(f64::total_cmp);
    let (Some(first), Some(last)) = (orders.first(), orders.last()) else {
        return 0.0;
    };
    match index {
        0 => first - 1.0,
        at if at >= orders.len() => last + 1.0,
        at => (orders[at - 1] + orders[at]) / 2.0,
    }
}

// Each column's shown cards in order.
pub fn view_cards(cards: &[Card], project: Option<&str>) -> Vec<(&'static str, Vec<Card>)> {
    let shown = |c: &&Card| project.is_none() || c.project.as_deref() == project;
    let column = |col: &'static str| {
        let mut cards: Vec<Card> = cards
            .iter()
            .filter(|c| c.column == col)
            .filter(shown)
            .cloned()
            .collect();
        sort_cards(&mut cards);
        (col, cards)
    };
    COLUMNS.into_iter().map(column).collect()
}

pub fn repo_name(repo: &str) -> String {
    let t = repo.trim_end_matches('/');
    t.rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(repo)
        .to_string()
}

pub fn moved_text(col: &str) -> String {
    format!("Moved to {}", column_label(col))
}

// A card's used tokens from the server's `/api/board` answer.
pub fn token_total(t: Option<&Value>) -> f64 {
    let Some(t) = t else { return 0.0 };
    ["input", "output", "cacheWrite", "cacheRead"]
        .iter()
        .map(|k| t.get(*k).and_then(Value::as_f64).unwrap_or(0.0))
        .sum()
}

// How the arrows walk the shown cards.
pub struct Grid<'a> {
    columns: &'a [(&'static str, Vec<Card>)],
}

impl<'a> Grid<'a> {
    pub fn new(columns: &'a [(&'static str, Vec<Card>)]) -> Self {
        Self { columns }
    }

    // The card's column and its place there.
    fn find(&self, id: &str) -> Option<(usize, usize)> {
        let place = |cards: &[Card]| cards.iter().position(|c| c.id == id);
        self.columns
            .iter()
            .enumerate()
            .find_map(|(i, (_, cards))| place(cards).map(|at| (i, at)))
    }

    pub fn has(&self, id: &str) -> bool {
        self.find(id).is_some()
    }

    pub fn first(&self) -> Option<&'a str> {
        self.columns
            .iter()
            .find_map(|(_, cards)| cards.first())
            .map(|c| c.id.as_str())
    }

    pub fn next(&self, id: &str, dx: i32, dy: i32) -> Option<&'a str> {
        let (column, at) = self.find(id)?;
        if dy != 0 {
            let to = at.checked_add_signed(dy as isize)?;
            return self.columns[column].1.get(to).map(|c| c.id.as_str());
        }
        let mut to = column.checked_add_signed(dx as isize)?;
        while let Some((_, cards)) = self.columns.get(to) {
            if let Some(c) = cards.get(at).or(cards.last()) {
                return Some(&c.id);
            }
            to = to.checked_add_signed(dx as isize)?;
        }
        None
    }

    // Where the card goes: the column and its place among that column's other cards.
    pub fn drop_at(&self, id: &str, dx: i32, dy: i32) -> Option<(&'a Card, &'static str, usize)> {
        let (column, at) = self.find(id)?;
        let (name, cards) = self.columns.get(column.checked_add_signed(dx as isize)?)?;
        let others = cards.iter().filter(|c| c.id != id).count();
        let index = at.checked_add_signed(dy as isize)?;
        if dy > 0 && index > others {
            return None;
        }
        Some((&self.columns[column].1[at], *name, index.min(others)))
    }
}
