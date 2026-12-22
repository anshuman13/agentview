// The planning board over the hub copy's card items: columns or a list, lanes by repo, the saved view (layout, rows,
// order, period, hidden columns, limits, repo filter) in one briefs row, a card sheet, adding cards, arrow keys to
// move the cursor and Alt with an arrow to move the card, and the cards' tokens and spec boxes from `/api/board`.
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, new_capture, text};
use serde_json::{Map, Value, json};

use super::memo::Memo;
use super::reveal::Reveal;
use super::rows::deleted;
use super::{Hub, now_ms};
use crate::held::Field;
use rules::{BoardView, CARD, COLUMNS, Card, VIEW_ID, column_label, drop_order, read_view, to_card, view_cards};

actions!(
    board,
    [Up, Down, Left, Right, MoveUp, MoveDown, MoveLeft, MoveRight, Open, Back]
);

const CONTEXT: &str = "Board";
// The add and title fields are inside the board, so every key but Escape is left to them.
const CARDS_ONLY: &str = "Board && !Input";
const INFO_EVERY: Duration = Duration::from_secs(60);

fn bindings() -> Vec<KeyBinding> {
    vec![
        KeyBinding::new("up", Up, Some(CARDS_ONLY)),
        KeyBinding::new("down", Down, Some(CARDS_ONLY)),
        KeyBinding::new("left", Left, Some(CARDS_ONLY)),
        KeyBinding::new("right", Right, Some(CARDS_ONLY)),
        KeyBinding::new("alt-up", MoveUp, Some(CARDS_ONLY)),
        KeyBinding::new("alt-down", MoveDown, Some(CARDS_ONLY)),
        KeyBinding::new("alt-left", MoveLeft, Some(CARDS_ONLY)),
        KeyBinding::new("alt-right", MoveRight, Some(CARDS_ONLY)),
        KeyBinding::new("enter", Open, Some(CARDS_ONLY)),
        KeyBinding::new("escape", Back, Some(CONTEXT)),
    ]
}

pub fn init(cx: &mut App) {
    cx.bind_keys(bindings());
}

// What the board shows, computed once per change of the rows.
pub struct Shown {
    pub view: BoardView,
    pub cards: Vec<Card>,
    pub columns: Vec<(&'static str, Vec<Card>)>,
    // How many cards the period and repo filter leave out.
    pub hidden: usize,
}

pub struct Board {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    // The card the keys act on and the one whose sheet is open, by id.
    cursor: Option<String>,
    sheet: Option<String>,
    title: Field<InputState>,
    adding: Option<&'static str>,
    // The repo a new card gets: the lane it is added in, or the repo filter.
    add_repo: Option<String>,
    reveal: Reveal,
    shown: Memo<(u64, i64), Shown>,
    // The width the page has in the window, set by the shell.
    pub room: Pixels,
    add: Entity<InputState>,
    info: Value,
    asked: bool,
    note: Option<String>,
    undo: Option<(Row, Map<String, Value>)>,
    _info: Task<()>,
    _subs: Vec<Subscription>,
}

impl Board {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let title = cx.new(|cx| InputState::new(window, cx).placeholder("Card title"));
        let add = cx.new(|cx| InputState::new(window, cx).placeholder("Card title (Enter to add)"));
        let subs = vec![
            cx.observe_in(&hub, window, |b, _, window, cx| {
                // The hub copy opens after the first ask, which then had no cards to ask about.
                if !b.asked {
                    b.fetch_info(cx);
                }
                if let Some(card) = b.sheet_card(cx) {
                    b.title.follow(&card.title, window, cx);
                }
                cx.notify();
            }),
            cx.subscribe(&title, |b, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Blur | InputEvent::PressEnter { .. }) {
                    b.save_title(cx);
                }
            }),
            cx.subscribe_in(&add, window, |b, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => b.add_card(window, cx),
                InputEvent::Blur => {
                    b.adding = None;
                    cx.notify();
                }
                _ => {}
            }),
        ];
        let info = cx.spawn(async move |this, cx| {
            loop {
                if this.update(cx, |b, cx| b.fetch_info(cx)).is_err() {
                    break;
                }
                cx.background_executor().timer(INFO_EVERY).await;
            }
        });
        Self {
            hub,
            focus: cx.focus_handle(),
            cursor: None,
            sheet: None,
            title: Field::new(title),
            adding: None,
            add_repo: None,
            reveal: Reveal::default(),
            shown: Memo::default(),
            room: px(0.),
            add,
            info: json!({}),
            asked: false,
            note: None,
            undo: None,
            _info: info,
            _subs: subs,
        }
    }

    pub fn shown(&self, cx: &App) -> Rc<Shown> {
        self.shown.get(self.hub.read(cx).stamp(), || {
            let view = self.view(cx);
            let cards = self.cards(cx);
            let since = rules::period_start(&view.period, now_ms());
            let mut out = view_cards(&cards, &view.order, view.repo.as_deref(), since);
            let columns = COLUMNS
                .iter()
                .filter(|c| !view.hidden.iter().any(|h| h == *c))
                .map(|c| (*c, out.columns.remove(c).unwrap_or_default()))
                .collect();
            Shown {
                view,
                cards,
                columns,
                hidden: out.hidden,
            }
        })
    }

    fn cards(&self, cx: &App) -> Vec<Card> {
        self.hub
            .read(cx)
            .rows("items")
            .iter()
            .filter(|r| text(r, "status") == CARD && !deleted(r))
            .map(to_card)
            .collect()
    }

    fn view_row(&self, cx: &App) -> Option<Row> {
        self.hub
            .read(cx)
            .rows("briefs")
            .iter()
            .find(|b| text(b, "kind") == VIEW_ID && !deleted(b))
            .cloned()
    }

    pub fn view(&self, cx: &App) -> BoardView {
        self.view_row(cx)
            .map_or_else(BoardView::default, |r| read_view(r.get("text").and_then(Value::as_str)))
    }

    // The view lives in one briefs row, so every device and the phone share it.
    fn save_view(&mut self, f: impl FnOnce(&mut BoardView), cx: &mut Context<Self>) {
        let mut v = self.view(cx);
        f(&mut v);
        let row = self.view_row(cx).unwrap_or_else(|| {
            json!({ "id": VIEW_ID, "profile": "work", "version": 0, "updated_at": 0, "deleted": 0,
                "field_times": "{}", "dirty": 0, "kind": VIEW_ID, "text": null, "rows": null,
                "from_at": null, "to_at": null })
            .as_object()
            .cloned()
            .unwrap_or_default()
        });
        let patch = json!({ "kind": VIEW_ID, "text": v.to_json().to_string() });
        let patch = patch.as_object().cloned().unwrap_or_default();
        self.hub.update(cx, |h, cx| h.edit_row("briefs", row, patch, cx));
    }

    fn fetch_info(&mut self, cx: &mut Context<Self>) {
        let asks: Vec<Value> = self
            .cards(cx)
            .iter()
            .map(|c| json!({ "id": c.id, "chats": c.chats, "repo": c.repo, "spec": c.spec }))
            .collect();
        if asks.is_empty() {
            return;
        }
        self.asked = true;
        let api = self.hub.read(cx).api();
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.board_info(Value::Array(asks)) })
                .await;
            match got {
                Ok(info) => {
                    let _ = this.update(cx, |b, cx| {
                        b.info = info;
                        cx.notify();
                    });
                }
                Err(e) => log::warn!("board info failed: {e}"),
            }
        })
        .detach();
    }

    fn say(&mut self, text: String, undo: Option<(Row, Map<String, Value>)>, cx: &mut Context<Self>) {
        self.note = Some(text);
        self.undo = undo;
        cx.notify();
    }

    fn update(&mut self, row: &Row, patch: Value, cx: &mut Context<Self>) {
        let (row, patch) = (row.clone(), patch.as_object().cloned().unwrap_or_default());
        self.hub.update(cx, |h, cx| h.update(row, patch, cx));
    }

    // Moves a card to `index` in column `to`; a move to another column says so with its limit and an Undo.
    pub fn move_card(&mut self, card: &Card, to: &'static str, index: usize, cx: &mut Context<Self>) {
        let v = self.view(cx);
        let cards = self.cards(cx);
        let others: Vec<Card> = cards
            .iter()
            .filter(|c| c.column == to && c.id != card.id && v.repo.as_ref().is_none_or(|r| c.repo.as_ref() == Some(r)))
            .cloned()
            .collect();
        let order = drop_order(&others, index, &v.order, card, to);
        let moved = to != card.column;
        if !moved && Some(order) == card.board_order {
            return;
        }
        let before = json!({ "board": card.row.get("board"), "board_order": card.row.get("board_order") });
        self.update(&card.row, json!({ "board": to, "board_order": order }), cx);
        if moved {
            let n = cards.iter().filter(|c| c.column == to).count() + 1;
            let undo = before.as_object().cloned().unwrap_or_default();
            self.say(
                rules::moved_text(to, n, v.limit(to)),
                Some((card.row.clone(), undo)),
                cx,
            );
        }
    }

    pub fn set_priority(&mut self, card: &Card, p: i64, cx: &mut Context<Self>) {
        let v = if p == 0 { Value::Null } else { json!(p) };
        self.update(&card.row, json!({ "priority": v }), cx);
    }

    pub fn drop_card(&mut self, card: &Card, cx: &mut Context<Self>) {
        let undo = json!({ "board": card.row.get("board") }).as_object().cloned();
        self.update(&card.row, json!({ "board": "dropped" }), cx);
        self.say(
            format!("Moved to {}", column_label("dropped")),
            undo.map(|u| (card.row.clone(), u)),
            cx,
        );
    }

    pub fn remove(&mut self, card: &Card, cx: &mut Context<Self>) {
        self.update(&card.row, json!({ "deleted": 1 }), cx);
        self.sheet = None;
        let undo = json!({ "deleted": 0 }).as_object().cloned();
        self.say("Card deleted".into(), undo.map(|u| (card.row.clone(), u)), cx);
    }

    fn undo_last(&mut self, cx: &mut Context<Self>) {
        if let Some((row, patch)) = self.undo.take() {
            self.update(&row, Value::Object(patch), cx);
        }
        self.note = None;
        cx.notify();
    }

    pub fn start_add(&mut self, col: &'static str, repo: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        self.adding = Some(col);
        self.add_repo = repo;
        self.reveal.ask();
        if self.view(cx).hidden.iter().any(|h| h == col) {
            self.save_view(|v| v.hidden.retain(|h| h != col), cx);
        }
        self.add.update(cx, |i, cx| {
            i.set_value("", window, cx);
            i.focus(window, cx);
        });
        cx.notify();
    }

    // Add card in the head: an idea in the filtered repo, or in the first lane.
    fn add_idea(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let v = self.view(cx);
        let repo = if v.repo.is_none() && v.has_lanes() {
            let shown: Vec<Card> = self.shown(cx).columns.iter().flat_map(|c| c.1.clone()).collect();
            rules::lanes(&shown).into_iter().next().flatten()
        } else {
            v.repo
        };
        self.start_add("ideas", repo, window, cx);
    }

    // A new card goes on top of its column.
    fn add_card(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(col) = self.adding else { return };
        let title = self.add.read(cx).value().trim().to_string();
        if title.is_empty() {
            return;
        }
        let first = self
            .cards(cx)
            .iter()
            .filter(|c| c.column == col)
            .map(|c| c.board_order.unwrap_or(0.0) - 1.0)
            .fold(0.0, f64::min);
        let repo = self.add_repo.clone();
        let row = new_capture(
            uuid::Uuid::new_v4().to_string(),
            &title,
            CARD,
            "work",
            now_ms(),
            None,
            None,
        );
        let patch = json!({ "board": col, "board_order": first, "repo": repo });
        let patch = patch.as_object().cloned().unwrap_or_default();
        self.hub.update(cx, |h, cx| h.capture_with(row, patch, cx));
        self.add.update(cx, |i, cx| i.set_value("", window, cx));
        cx.notify();
    }

    pub fn open(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(card) = self.cards(cx).into_iter().find(|c| c.id == id) else {
            return;
        };
        // The title field is shared, so a typed title is saved before it shows another card's.
        self.save_title(cx);
        self.adding = None;
        self.cursor = Some(id.to_string());
        self.sheet = Some(id.to_string());
        self.title.fill(format!("card:{id}:title"), &card.title, window, cx);
        cx.notify();
    }

    fn settle_title(&mut self, mine: bool, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(card) = self.sheet_card(cx) {
            self.title.settle(&card.title, mine, window, cx);
            self.save_title(cx);
            cx.notify();
        }
    }

    pub fn save_title(&mut self, cx: &mut Context<Self>) {
        let Some(card) = self.sheet_card(cx) else { return };
        if self.title.text(cx).trim().is_empty() {
            return;
        }
        if let Some(t) = self.title.take(&card.title, |t| t.trim().to_string(), cx) {
            self.update(&card.row, json!({ "title": t }), cx);
        }
    }

    pub fn sheet_card(&self, cx: &App) -> Option<Card> {
        let id = self.sheet.as_ref()?;
        self.shown(cx).cards.iter().find(|c| &c.id == id).cloned()
    }

    pub fn close_sheet(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.save_title(cx);
        self.sheet = None;
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn back(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if self.adding.is_some() {
            self.adding = None;
            self.focus.focus(window, cx);
            cx.notify();
        } else if self.sheet.is_some() {
            self.close_sheet(window, cx);
        } else if self.cursor.take().is_some() {
            cx.notify();
        }
    }

    // Where the cursor card is: its column's index among the shown ones and its place in that column.
    fn at_cursor(&self, cols: &[(&'static str, Vec<Card>)]) -> Option<(usize, usize)> {
        let id = self.cursor.as_ref()?;
        cols.iter()
            .enumerate()
            .find_map(|(i, (_, cs))| cs.iter().position(|c| &c.id == id).map(|j| (i, j)))
    }

    fn step(&mut self, dx: i32, dy: i32, cx: &mut Context<Self>) {
        self.reveal.ask();
        let shown = self.shown(cx);
        let cols = &shown.columns;
        let Some((i, j)) = self.at_cursor(cols) else {
            self.cursor = cols.iter().find_map(|(_, cs)| cs.first()).map(|c| c.id.clone());
            cx.notify();
            return;
        };
        if dy != 0 {
            if let Some(c) = cols[i].1.get((j as i32 + dy).max(0) as usize) {
                self.cursor = Some(c.id.clone());
            }
        } else {
            let mut k = i as i32 + dx;
            while k >= 0 && (k as usize) < cols.len() {
                let other = &cols[k as usize].1;
                if !other.is_empty() {
                    self.cursor = Some(other[j.min(other.len() - 1)].id.clone());
                    break;
                }
                k += dx;
            }
        }
        cx.notify();
    }

    // Alt with an arrow: up and down within the column, left and right to the next shown column at the same place.
    fn shift(&mut self, dx: i32, dy: i32, cx: &mut Context<Self>) {
        self.reveal.ask();
        let shown = self.shown(cx);
        let cols = &shown.columns;
        let Some((i, j)) = self.at_cursor(cols) else { return };
        let card = cols[i].1[j].clone();
        if dy != 0 {
            // The index counts the column without the card, so one down is past the next card.
            self.move_card(&card, cols[i].0, (j as i32 + dy).max(0) as usize, cx);
        } else if let Some(k) = i.checked_add_signed(dx as isize)
            && let Some((to, list)) = cols.get(k)
        {
            self.move_card(&card, to, j.min(list.len()), cx);
        }
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let shown = self.shown(cx);
        let (v, cols, hidden) = (&shown.view, &shown.columns, shown.hidden);
        json!({
            "view": v.to_json(),
            "columns": cols.iter().map(|(c, cs)| json!({
                "column": c, "cards": cs.iter().map(|x| x.title.clone()).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
            "hidden": hidden,
            "cursor": self.cursor,
            "sheet": self.sheet,
            "title": self.sheet.as_ref().map(|_| self.title.text(cx)),
            "adding": self.adding,
            "note": self.note,
        })
    }
}
