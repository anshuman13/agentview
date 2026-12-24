// The planning board over the hub copy's card items: four columns, the project filter kept on this Mac, a card sheet,
// adding cards, a drag or Alt with an arrow to move a card, arrow keys to move the cursor, and the cards' tokens from
// `/api/board`.
pub mod rules;
pub mod sketch;
#[cfg(test)]
mod tests;
mod view;

use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, new_capture, text};
use serde_json::{Value, json};

use super::Hub;
use super::long::LongList;
use super::memo::Memo;
use super::rows::deleted;
use super::undo::{Change, Note};
use crate::held::Field;
use crate::shell::history::{Spot, Top};
use crate::shell::wake::{self, Every, Scope};
use crate::sidebar::Page;
use crate::theme::tokens;
use crate::time::now_ms;
use rules::{CARD, COLUMNS, Card, FIRST_COLUMN, Grid, drop_order, read_view, to_card, view_cards, view_json};

actions!(
    board,
    [Up, Down, Left, Right, MoveUp, MoveDown, MoveLeft, MoveRight, Open, Back]
);

const CONTEXT: &str = "Board";
// The add and title fields are inside the board, so every key but Escape is left to them.
const CARDS_ONLY: &str = "Board && !Input";
const INFO_EVERY: Duration = Duration::from_secs(60);
const FILE: &str = "gpui-board.json";

const COLUMN_W: Pixels = px(276.);
const COLUMN_GAP: Pixels = px(10.);
// A card with a title of one line and a project, with the gap under it.
const CARD_H: Pixels = px(84.);

// A card on its way to another place.
pub struct CardDrag {
    id: String,
    title: String,
}

// How far the columns are scrolled sideways once column `i` is in view, from `x` in a page `view` wide.
fn column_x(i: usize, x: Pixels, view: Pixels) -> Pixels {
    let left = tokens::SPACE_16 + (COLUMN_W + COLUMN_GAP) * i as f32;
    let right = left + COLUMN_W;
    if left - tokens::SPACE_16 < -x {
        tokens::SPACE_16 - left
    } else if right + tokens::SPACE_16 > view - x {
        view - right - tokens::SPACE_16
    } else {
        x
    }
}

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
    // The project the board is filtered by, and all it can be filtered by.
    pub project: Option<String>,
    pub projects: Vec<String>,
    pub cards: Vec<Card>,
    pub columns: Vec<(&'static str, Vec<Card>)>,
}

pub struct Board {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    // The card the keys act on and the one whose sheet is open, by id.
    cursor: Option<String>,
    sheet: Option<String>,
    title: Field<InputState>,
    adding: Option<&'static str>,
    // The columns side by side, and the cards of each.
    scroll: ScrollHandle,
    lists: [LongList; COLUMNS.len()],
    // Where a dragged card would land: the column and the place among its shown cards.
    over: Option<(&'static str, usize)>,
    // The hub's count of reads when the keys moved a card: it is in its new place after the next one.
    moved: Option<u64>,
    // The remembered project and where it is kept.
    saved: Option<String>,
    file: PathBuf,
    shown: Memo<(u64, Option<String>), Shown>,
    add: Field<InputState>,
    info: Value,
    asked: bool,
    note: Note,
    _info: Entity<Every>,
    _subs: Vec<Subscription>,
}

impl Board {
    pub fn new(hub: Entity<Hub>, dir: &Path, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let title = cx.new(|cx| InputState::new(window, cx).placeholder("Task title"));
        let add = cx.new(|cx| InputState::new(window, cx).placeholder("Task title (Enter to add)"));
        let subs = vec![
            cx.observe_in(&hub, window, |b, _, window, cx| {
                // The hub copy opens after the first ask, which then had no cards to ask about.
                if !b.asked {
                    b.fetch_info(cx);
                }
                if let Some(card) = b.sheet_card(cx) {
                    b.title.follow(&card.title, window, cx);
                }
                if b.moved.is_some_and(|rev| rev != b.hub.read(cx).rev) {
                    b.moved = None;
                    b.show_cursor(cx);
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
        let file = dir.join(FILE);
        let info = wake::every(INFO_EVERY, Scope::Page(Page::Board), cx, |b, cx| b.fetch_info(cx));
        Self {
            hub,
            focus: cx.focus_handle(),
            cursor: None,
            sheet: None,
            title: Field::new(title),
            adding: None,
            scroll: ScrollHandle::new(),
            lists: COLUMNS.map(|_| LongList::with_bar(CARD_H)),
            over: None,
            moved: None,
            saved: read_view(std::fs::read_to_string(&file).ok().as_deref()),
            file,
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
        self.shown.get((self.hub.read(cx).rev, self.saved.clone()), || {
            let cards = self.cards(cx);
            let project = rules::shown_project(&cards, self.saved.clone());
            Shown {
                projects: rules::projects(&cards),
                columns: view_cards(&cards, project.as_deref()),
                project,
                cards,
            }
        })
    }

    fn cards(&self, cx: &App) -> Vec<Card> {
        self.hub
            .read(cx)
            .rows("items")
            .iter()
            .filter(|r| text(r, "status") == CARD && !deleted(r))
            .filter_map(to_card)
            .collect()
    }

    fn filter_by(&mut self, project: Option<String>, cx: &mut Context<Self>) {
        if let Err(e) = std::fs::write(&self.file, view_json(project.as_deref()).to_string()) {
            log::warn!("{} not saved: {e}", self.file.display());
        }
        self.saved = project;
        self.lists.iter().for_each(LongList::top);
        cx.notify();
    }

    // Brings the card the keys act on into view, sideways and in its column.
    fn show_cursor(&self, cx: &App) {
        let shown = self.shown(cx);
        let at = self.cursor.as_deref().and_then(|id| Grid::new(&shown.columns).find(id));
        if let Some((column, _)) = at {
            self.lists[column].ask();
            self.show_column(column);
        }
    }

    fn show_column(&self, i: usize) {
        let (at, view) = (self.scroll.offset(), self.scroll.bounds().size.width);
        // Not drawn yet: the page starts at its first column.
        if view > px(0.) {
            self.scroll.set_offset(point(column_x(i, at.x, view), at.y));
        }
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

    // Moves a card to `index` among the other shown cards of column `to`, and says so with an Undo.
    pub fn move_card(&mut self, card: &Card, to: &'static str, index: usize, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let column = shown.columns.iter().filter(|(col, _)| *col == to);
        let others: Vec<Card> = column
            .flat_map(|(_, cards)| cards)
            .filter(|c| c.id != card.id)
            .cloned()
            .collect();
        let order = drop_order(&others, index);
        let moved = to != card.column;
        if !moved && Some(order) == card.board_order {
            return;
        }
        let text = if moved {
            rules::moved_text(to)
        } else {
            format!("Moved within {}", rules::column_label(to))
        };
        self.run(card, json!({ "board": to, "board_order": order }), text, cx);
    }

    fn drop_card(&mut self, drag: &CardDrag, cx: &mut Context<Self>) {
        let Some((to, at)) = self.over.take() else { return };
        cx.notify();
        let shown = self.shown(cx);
        let Some(card) = shown.cards.iter().find(|c| c.id == drag.id) else {
            return;
        };
        let column = shown.columns.iter().filter(|(col, _)| *col == to);
        let from = column.flat_map(|(_, cards)| cards).position(|c| c.id == card.id);
        // The places are counted with the card itself still in its old one.
        let index = at - usize::from(from.is_some_and(|i| i < at));
        if from != Some(index) {
            self.move_card(card, to, index, cx);
        }
    }

    pub fn set_priority(&mut self, card: &Card, p: i64, cx: &mut Context<Self>) {
        let v = if p == 0 { Value::Null } else { json!(p) };
        self.update(&card.row, json!({ "priority": v }), cx);
    }

    pub fn remove(&mut self, card: &Card, cx: &mut Context<Self>) {
        self.sheet = None;
        self.run(card, json!({ "deleted": 1 }), "Task deleted".into(), cx);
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

    pub fn start_add(&mut self, col: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        self.adding = Some(col);
        if let Some(i) = COLUMNS.iter().position(|c| *c == col) {
            self.lists[i].top();
            self.show_column(i);
        }
        self.add.stash(cx);
        self.add.fill(format!("card:new:{col}"), "", window, cx);
        self.add.input.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    // New task in the head.
    fn add_first(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.start_add(FIRST_COLUMN, window, cx);
    }

    // A new card goes on top of its column, in the project the board is filtered by.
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
        let project = self.shown(cx).project.clone();
        let row = new_capture(
            uuid::Uuid::new_v4().to_string(),
            &title,
            CARD,
            "work",
            now_ms(),
            None,
            None,
        );
        let patch = json!({ "board": col, "board_order": first, "group_name": project });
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
        let shown = self.shown(cx);
        let grid = Grid::new(&shown.columns);
        let next = match self.cursor.as_deref().filter(|id| grid.has(id)) {
            Some(id) => grid.next(id, dx, dy),
            None => grid.first(),
        };
        if let Some(id) = next {
            self.cursor = Some(id.to_string());
        }
        self.show_cursor(cx);
        cx.notify();
    }

    // Alt with an arrow: up and down within the column, left and right to the next column at the same place.
    fn shift(&mut self, dx: i32, dy: i32, cx: &mut Context<Self>) {
        let shown = self.shown(cx);
        let grid = Grid::new(&shown.columns);
        let Some(id) = self.cursor.as_deref() else { return };
        if let Some((card, to, index)) = grid.drop_at(id, dx, dy) {
            self.moved = Some(self.hub.read(cx).rev);
            self.move_card(card, to, index, cx);
        }
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        let top = Top::of(&self.scroll);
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
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let shown = self.shown(cx);
        json!({
            "project": shown.project,
            "columns": shown.columns.iter().map(|(c, cs)| json!({
                "column": c, "cards": cs.iter().map(|x| x.title.clone()).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
            "cursor": self.cursor,
            "sheet": self.sheet,
            "title": self.sheet.as_ref().map(|_| self.title.text(cx)),
            "adding": self.adding,
            "typed": self.add.text(cx),
            "note": self.note.text,
        })
    }
}
