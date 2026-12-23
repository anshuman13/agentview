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
use serde_json::{Value, json};

use super::Hub;
use super::memo::Memo;
use super::rows::deleted;
use super::undo::{Change, Note};
use crate::held::Field;
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::theme::reveal::Reveal;
use crate::time::now_ms;
use rules::{BoardView, CARD, COLUMNS, Card, Grid, VIEW_ID, column_label, drop_order, read_view, to_card, view_cards};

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
    add: Field<InputState>,
    info: Value,
    asked: bool,
    note: Note,
    _info: Entity<Every>,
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
                    b.add.stash(cx);
                    b.adding = None;
                    cx.notify();
                }
                _ => {}
            }),
        ];
        let info = wake::every(INFO_EVERY, Scope::Page(Page::Board), cx, |b, cx| b.fetch_info(cx));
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
            add: Field::new(add),
            info: json!({}),
            asked: false,
            note: Note::default(),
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

    // Edits a card and says so, with an Undo.
    fn run(&mut self, card: &Card, patch: Value, text: String, cx: &mut Context<Self>) {
        let changes = vec![Change::new("items", &card.row, patch)];
        self.hub.update(cx, |h, cx| h.apply(&changes, cx));
        self.note.say(text, changes);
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
        let patch = json!({ "board": to, "board_order": order });
        if moved {
            let n = cards.iter().filter(|c| c.column == to).count() + 1;
            self.run(card, patch, rules::moved_text(to, n, v.limit(to)), cx);
        } else {
            self.update(&card.row, patch, cx);
        }
    }

    pub fn set_priority(&mut self, card: &Card, p: i64, cx: &mut Context<Self>) {
        let v = if p == 0 { Value::Null } else { json!(p) };
        self.update(&card.row, json!({ "priority": v }), cx);
    }

    pub fn drop_card(&mut self, card: &Card, cx: &mut Context<Self>) {
        let said = format!("Moved to {}", column_label("dropped"));
        self.run(card, json!({ "board": "dropped" }), said, cx);
    }

    pub fn remove(&mut self, card: &Card, cx: &mut Context<Self>) {
        self.sheet = None;
        self.run(card, json!({ "deleted": 1 }), "Card deleted".into(), cx);
    }

    fn close_note(&mut self, undo: bool, cx: &mut Context<Self>) {
        self.note.close(undo, &self.hub, cx);
        cx.notify();
    }

    // What the shown Undo does, for ⌘Z.
    pub fn undo_last(&mut self, cx: &mut Context<Self>) {
        if self.note.can_undo() {
            self.close_note(true, cx);
        }
    }

    pub fn start_add(&mut self, col: &'static str, repo: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        self.adding = Some(col);
        self.add_repo = repo;
        self.reveal.ask();
        if self.view(cx).hidden.iter().any(|h| h == col) {
            self.save_view(|v| v.hidden.retain(|h| h != col), cx);
        }
        self.add.stash(cx);
        let lane = self.add_repo.as_deref().unwrap_or_default();
        self.add.fill(format!("card:new:{col}:{lane}"), "", window, cx);
        self.add.input.update(cx, |i, cx| i.focus(window, cx));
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
        let title = self.add.text(cx).trim().to_string();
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
        self.add.clear(window, cx);
        cx.notify();
    }

    pub fn open(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(card) = self.cards(cx).into_iter().find(|c| c.id == id) else {
            return;
        };
        // The title field is shared, so a typed title is saved before it shows another card's.
        self.save_typed(cx);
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

    // Saves the open card's title and keeps a new card's title that was not added yet.
    pub fn save_typed(&mut self, cx: &mut Context<Self>) {
        self.add.stash(cx);
        self.save_title(cx);
    }

    fn save_title(&mut self, cx: &mut Context<Self>) {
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
            self.add.escape(window, cx);
            self.adding = None;
            self.focus.focus(window, cx);
            cx.notify();
        } else if self.sheet.is_some() {
            self.close_sheet(window, cx);
        } else if self.cursor.take().is_some() {
            cx.notify();
        }
    }

    fn step(&mut self, dx: i32, dy: i32, cx: &mut Context<Self>) {
        // The open card covers the board.
        if self.sheet.is_some() {
            return;
        }
        self.reveal.ask();
        let shown = self.shown(cx);
        let grid = Grid::new(&shown.columns, shown.view.has_lanes());
        let next = match self.cursor.as_deref().filter(|id| grid.has(id)) {
            Some(id) => grid.next(id, dx, dy),
            None => grid.first(),
        };
        if let Some(id) = next {
            self.cursor = Some(id.to_string());
        }
        cx.notify();
    }

    // Alt with an arrow: up and down within the column, left and right to the next shown column at the same place.
    fn shift(&mut self, dx: i32, dy: i32, cx: &mut Context<Self>) {
        self.reveal.ask();
        let shown = self.shown(cx);
        let grid = Grid::new(&shown.columns, shown.view.has_lanes());
        let Some(id) = self.cursor.as_deref() else { return };
        if let Some((card, to, index)) = grid.drop_at(id, dx, dy) {
            let card = card.clone();
            self.move_card(&card, to, index, cx);
        }
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        let top = Top::of(&self.reveal.scroll);
        match &self.sheet {
            Some(id) => Spot::new(&["card", id], top),
            None => Spot::new(&[], top),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        match spot.parts().as_slice() {
            [] if self.sheet.is_some() => self.close_sheet(window, cx),
            [] => {}
            ["card", id] => {
                if self.sheet.as_deref() != Some(*id) {
                    self.open(id, window, cx);
                }
                if self.sheet.as_deref() != Some(*id) {
                    return false;
                }
            }
            _ => return false,
        }
        spot.top.put(&self.reveal.scroll);
        cx.notify();
        true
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
            "typed": self.add.text(cx),
            "note": self.note.text,
        })
    }
}
