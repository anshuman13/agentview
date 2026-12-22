// Port of `shared/board/board.ts` and the reading of cards from hub rows: columns, tokens, the
// saved view, card order, drops and the period and repo filters.
use std::collections::HashMap;

use hubstore::sync::{Row, num, parse_times, text};
use serde_json::{Value, json};

use crate::hub::time::{at_hour, local};

pub const COLUMNS: [&str; 6] = ["ideas", "planned", "building", "check", "done", "dropped"];
pub const CARD: &str = "card";
pub const VIEW_ID: &str = "board-view";
pub const FIELDS: [&str; 7] = ["repo", "priority", "spec", "tokens", "pr", "tags", "created"];
pub const ORDERS: [&str; 3] = ["manual", "priority", "newest"];
pub const PERIODS: [&str; 3] = ["week", "month", "all"];

pub fn column_label(col: &str) -> &'static str {
    match col {
        "planned" => "Planned",
        "building" => "Building",
        "check" => "Check",
        "done" => "Done",
        "dropped" => "Dropped",
        _ => "Ideas",
    }
}

pub fn column_of(board: Option<&str>) -> &'static str {
    COLUMNS.iter().copied().find(|c| Some(*c) == board).unwrap_or("ideas")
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

pub fn wip(count: usize, limit: Option<i64>) -> Option<Chip> {
    limit.filter(|l| *l > 0).map(|l| Chip {
        text: format!("{count} of {l}"),
        over: count as i64 > l,
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct BoardView {
    pub layout: String,
    pub rows: String,
    pub order: String,
    pub period: String,
    pub fields: Vec<String>,
    pub hidden: Vec<String>,
    pub limits: Vec<(String, i64)>,
    pub repo: Option<String>,
}

impl Default for BoardView {
    fn default() -> Self {
        read_view(None)
    }
}

impl BoardView {
    pub fn limit(&self, col: &str) -> Option<i64> {
        self.limits.iter().find(|(c, _)| c == col).map(|l| l.1)
    }

    // Lanes are drawn in the board layout only.
    pub fn has_lanes(&self) -> bool {
        self.rows == "repo" && self.layout != "list"
    }

    pub fn to_json(&self) -> Value {
        let limits: serde_json::Map<String, Value> = self.limits.iter().map(|(c, n)| (c.clone(), json!(n))).collect();
        json!({
            "layout": self.layout, "rows": self.rows, "order": self.order, "period": self.period,
            "fields": self.fields, "hidden": self.hidden, "limits": limits, "repo": self.repo,
        })
    }
}

fn pick(v: Option<&Value>, all: &[&str], or: &str) -> String {
    v.and_then(Value::as_str)
        .filter(|s| all.contains(s))
        .unwrap_or(or)
        .to_string()
}

fn list(v: Option<&Value>, all: &[&str], or: &[&str]) -> Vec<String> {
    match v.and_then(Value::as_array) {
        Some(a) => all
            .iter()
            .filter(|x| a.iter().any(|y| y.as_str() == Some(**x)))
            .map(|x| x.to_string())
            .collect(),
        None => or.iter().map(|x| x.to_string()).collect(),
    }
}

pub fn read_view(t: Option<&str>) -> BoardView {
    let o = serde_json::from_str::<Value>(t.unwrap_or("{}"))
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let defaults = json!({ "building": 2, "check": 5 });
    let raw = o.get("limits").filter(|v| v.is_object()).unwrap_or(&defaults);
    let limits = COLUMNS
        .iter()
        .filter_map(|c| {
            let n = raw.get(*c)?;
            let whole = n
                .as_i64()
                .or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64))?;
            (whole > 0).then(|| (c.to_string(), whole))
        })
        .collect();
    BoardView {
        layout: pick(o.get("layout"), &["board", "list"], "board"),
        rows: pick(o.get("rows"), &["none", "repo"], "none"),
        order: pick(o.get("order"), &ORDERS, "manual"),
        period: pick(o.get("period"), &PERIODS, "week"),
        fields: list(o.get("fields"), &FIELDS, &["repo", "spec", "tokens", "pr"]),
        hidden: list(o.get("hidden"), &COLUMNS, &["dropped"]),
        limits,
        repo: o
            .get("repo")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    }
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
    pub repo: Option<String>,
    pub est: Option<f64>,
    pub spec: Option<String>,
    pub chats: Vec<String>,
    pub made: i64,
    pub entered: i64,
    pub updated: i64,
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

pub fn to_card(r: &Row) -> Card {
    let times = parse_times(r.get("field_times"));
    let updated = num(r, "updated_at");
    let made = times.get("source").copied().unwrap_or(updated);
    let board = opt_text(r, "board");
    Card {
        id: text(r, "id").to_string(),
        row: r.clone(),
        title: text(r, "title").to_string(),
        column: column_of(board.as_deref()),
        board,
        board_order: float(r, "board_order"),
        priority: float(r, "priority"),
        repo: opt_text(r, "repo"),
        est: float(r, "est_tokens"),
        spec: opt_text(r, "spec"),
        chats: card_chats(text(r, "chats")),
        made,
        entered: times.get("board").copied().unwrap_or(made),
        updated,
    }
}

fn manual(a: &Card, b: &Card) -> std::cmp::Ordering {
    a.board_order
        .unwrap_or(0.0)
        .total_cmp(&b.board_order.unwrap_or(0.0))
        .then(a.made.cmp(&b.made))
}

pub fn sort_cards(cards: &mut [Card], order: &str) {
    match order {
        "priority" => cards.sort_by(|a, b| {
            b.priority
                .unwrap_or(0.0)
                .total_cmp(&a.priority.unwrap_or(0.0))
                .then_with(|| manual(a, b))
        }),
        "newest" => cards.sort_by_key(|a| std::cmp::Reverse(a.made)),
        _ => cards.sort_by(manual),
    }
}

// The board_order a card dropped at `index` among `others` gets.
pub fn drop_order(others: &[Card], index: usize, order: &str, moving: &Card, to: &str) -> f64 {
    let mut sorted = others.to_vec();
    sort_cards(&mut sorted, "manual");
    let manual: Vec<f64> = sorted.iter().map(|c| c.board_order.unwrap_or(0.0)).collect();
    let last = manual.last().copied().unwrap_or(0.0);
    if order != "manual" {
        return match moving.board_order {
            Some(o) if column_of(moving.board.as_deref()) == to => o,
            _ => last + 1.0,
        };
    }
    if manual.is_empty() {
        return 0.0;
    }
    let at = index.min(manual.len());
    if at == 0 {
        manual[0] - 1.0
    } else if at == manual.len() {
        last + 1.0
    } else {
        (manual[at - 1] + manual[at]) / 2.0
    }
}

pub fn period_start(period: &str, now: i64) -> i64 {
    let back = match period {
        "all" => return 0,
        "month" => i64::from(local(now).day()) - 1,
        _ => i64::from(local(now).weekday().to_monday_zero_offset()),
    };
    at_hour(now, -back, 0)
}

pub struct ViewCards {
    pub columns: HashMap<&'static str, Vec<Card>>,
    pub hidden: usize,
}

pub fn view_cards(cards: &[Card], order: &str, repo: Option<&str>, since: i64) -> ViewCards {
    let mut columns: HashMap<&'static str, Vec<Card>> = COLUMNS.iter().map(|c| (*c, Vec::new())).collect();
    let mut hidden = 0;
    for c in cards {
        let out = repo.is_some_and(|r| c.repo.as_deref() != Some(r)) || (c.column == "done" && c.entered < since);
        if out {
            hidden += 1;
        } else if let Some(col) = columns.get_mut(c.column) {
            col.push(c.clone());
        }
    }
    for col in columns.values_mut() {
        sort_cards(col, order);
    }
    ViewCards { columns, hidden }
}

pub fn lanes(cards: &[Card]) -> Vec<Option<String>> {
    let mut newest: HashMap<&str, i64> = HashMap::new();
    let mut none = false;
    for c in cards {
        match c.repo.as_deref().filter(|r| !r.is_empty()) {
            None => none = true,
            Some(r) => {
                let n = newest.entry(r).or_insert(0);
                *n = (*n).max(c.updated);
            }
        }
    }
    let mut repos: Vec<(&str, i64)> = newest.into_iter().collect();
    repos.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
    let mut out: Vec<Option<String>> = repos.into_iter().map(|(r, _)| Some(r.to_string())).collect();
    if none {
        out.push(None);
    }
    out
}

pub fn repo_name(repo: &str) -> String {
    let t = repo.trim_end_matches('/');
    t.rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(repo)
        .to_string()
}

// What the board leaves out: "Check, Dropped and 2 cards hidden". An empty Dropped column is no loss, but any other
// hidden column is named, since this line is the way back to it.
pub fn hidden_line(columns: &[String], cards: &[Card], left_out: usize) -> Option<String> {
    let mut parts: Vec<String> = columns
        .iter()
        .filter(|col| *col != "dropped" || cards.iter().any(|c| c.column == "dropped"))
        .map(|col| column_label(col).to_string())
        .collect();
    if left_out > 0 {
        parts.push(format!("{left_out} {}", if left_out == 1 { "card" } else { "cards" }));
    }
    let last = parts.pop()?;
    Some(if parts.is_empty() {
        format!("{last} hidden")
    } else {
        format!("{} and {last} hidden", parts.join(", "))
    })
}

pub fn moved_text(col: &str, count: usize, limit: Option<i64>) -> String {
    let tail = limit.map_or(String::new(), |l| format!(", {count} of {l}"));
    format!("Moved to {}{tail}", column_label(col))
}

// A card's used tokens from the server's `/api/board` answer.
pub fn token_total(t: Option<&Value>) -> f64 {
    let Some(t) = t else { return 0.0 };
    ["input", "output", "cacheWrite", "cacheRead"]
        .iter()
        .map(|k| t.get(*k).and_then(Value::as_f64).unwrap_or(0.0))
        .sum()
}

// How the arrows walk the shown cards. With lanes a column is a stack of its lanes' cards, as drawn, and left and right
// stay in the lane.
pub struct Grid<'a> {
    columns: &'a [(&'static str, Vec<Card>)],
    lanes: Option<Vec<Option<String>>>,
}

impl<'a> Grid<'a> {
    pub fn new(columns: &'a [(&'static str, Vec<Card>)], by_lane: bool) -> Self {
        let lanes = by_lane.then(|| {
            let all: Vec<Card> = columns.iter().flat_map(|c| c.1.iter().cloned()).collect();
            lanes(&all)
        });
        Self { columns, lanes }
    }

    fn mates(&self, column: usize, card: &Card) -> Vec<&'a Card> {
        let cards = self.columns[column].1.iter();
        cards.filter(|c| self.lanes.is_none() || c.repo == card.repo).collect()
    }

    fn drawn(&self, column: usize) -> Vec<&'a Card> {
        let cards = &self.columns[column].1;
        match &self.lanes {
            None => cards.iter().collect(),
            Some(lanes) => lanes
                .iter()
                .flat_map(|lane| cards.iter().filter(move |c| c.repo == *lane))
                .collect(),
        }
    }

    fn find(&self, id: &str) -> Option<(usize, &'a Card)> {
        self.columns
            .iter()
            .enumerate()
            .find_map(|(i, c)| c.1.iter().find(|c| c.id == id).map(|c| (i, c)))
    }

    pub fn has(&self, id: &str) -> bool {
        self.find(id).is_some()
    }

    pub fn first(&self) -> Option<&'a str> {
        (0..self.columns.len()).find_map(|i| self.drawn(i).first().map(|c| c.id.as_str()))
    }

    pub fn next(&self, id: &str, dx: i32, dy: i32) -> Option<&'a str> {
        let (column, card) = self.find(id)?;
        let place = |cards: &[&Card]| cards.iter().position(|c| c.id == id);
        if dy != 0 {
            let cards = self.drawn(column);
            let to = place(&cards)?.checked_add_signed(dy as isize)?;
            return cards.get(to).map(|c| c.id.as_str());
        }
        let at = place(&self.mates(column, card))?;
        let mut to = column.checked_add_signed(dx as isize)?;
        while to < self.columns.len() {
            let cards = self.mates(to, card);
            if let Some(c) = cards.get(at).or(cards.last()) {
                return Some(&c.id);
            }
            to = to.checked_add_signed(dx as isize)?;
        }
        None
    }

    // Where the card goes: the column and its place among that column's other cards.
    pub fn drop_at(&self, id: &str, dx: i32, dy: i32) -> Option<(&'a Card, &'static str, usize)> {
        let (column, card) = self.find(id)?;
        let at = self.mates(column, card).iter().position(|c| c.id == id)?;
        let to = column.checked_add_signed(dx as isize)?;
        let (name, cards) = self.columns.get(to)?;
        let rest: Vec<&Card> = cards.iter().filter(|c| c.id != id).collect();
        let mates: Vec<&Card> = self.mates(to, card).into_iter().filter(|c| c.id != id).collect();
        let place = |c: &Card| rest.iter().position(|r| r.id == c.id);
        let index = if dy > 0 {
            place(mates.get(at)?)? + 1
        } else {
            match mates.get(at.checked_add_signed(dy as isize)?) {
                Some(c) => place(c)?,
                None => mates.last().and_then(|c| place(c)).map_or(rest.len(), |i| i + 1),
            }
        };
        Some((card, name, index))
    }
}
