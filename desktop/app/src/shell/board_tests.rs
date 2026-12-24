// The page of a task on the Board, in the window.
use std::time::Duration;

use gpui_kit::{Entity, Modifiers, TestAppContext, VisualTestContext};
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::Shell;
use super::open_file_tests::{go, state, window};
use crate::hub::board;
use crate::sidebar::Page;

const LINK: &str = "![Order](sketch:refunds/order)";

// The window on the Board, with one task per title.
fn on_board<'a>(titles: &[&str], cx: &'a mut TestAppContext) -> (Entity<Shell>, &'a mut VisualTestContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| board::init(cx));
    go(&shell, Page::Board, cx);
    for title in titles {
        new_task(&shell, cx);
        cx.simulate_input(title);
        click("task-create", cx);
    }
    (shell, cx)
}

fn new_task(shell: &Entity<Shell>, cx: &mut VisualTestContext) {
    let board = shell.read_with(cx, |s, _| s.board.clone());
    cx.update(|window, cx| board.update(cx, |b, cx| b.new_task("ideas", window, cx)));
    cx.run_until_parked();
}

fn click(what: &'static str, cx: &mut VisualTestContext) {
    let at = cx.debug_bounds(what).expect(what).center();
    cx.simulate_click(at, Modifiers::default());
    cx.run_until_parked();
}

fn press(keys: &str, cx: &mut VisualTestContext) {
    cx.simulate_keystrokes(keys);
    cx.run_until_parked();
}

fn cards(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> Vec<Row> {
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    hub.read_with(cx, |h, _| h.rows("items").to_vec())
}

fn open(shell: &Entity<Shell>, title: &str, cx: &mut VisualTestContext) {
    let all = cards(shell, cx);
    let row = all.iter().find(|r| text(r, "title") == title).expect("the task");
    let (board, id) = (shell.read_with(cx, |s, _| s.board.clone()), text(row, "id").to_owned());
    cx.update(|window, cx| board.update(cx, |b, cx| b.open(&id, window, cx)));
    cx.run_until_parked();
}

fn task(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> Value {
    state(shell, cx)["board"]["task"].clone()
}

#[gpui_kit::test]
fn a_task_is_saved_while_it_is_typed_and_keeps_it(cx: &mut TestAppContext) {
    let (shell, cx) = on_board(&["Print labels"], cx);
    open(&shell, "Print labels", cx);
    click("task-title", cx);
    press("end", cx);
    cx.simulate_input(" on the phone");
    // Enter goes on to the description.
    press("enter", cx);
    cx.simulate_input("From the list of prices");
    // Nothing was left or closed: the clock alone saves it.
    cx.executor().advance_clock(Duration::from_secs(1));
    cx.run_until_parked();
    let row = cards(&shell, cx).remove(0);
    assert_eq!(text(&row, "title"), "Print labels on the phone");
    assert_eq!(text(&row, "text"), "From the list of prices");
    // Typed and closed at once.
    cx.simulate_input(", one each");
    press("escape escape", cx);
    assert_eq!(task(&shell, cx), Value::Null);
    open(&shell, "Print labels on the phone", cx);
    assert_eq!(task(&shell, cx)["text"], "From the list of prices, one each");
}

#[gpui_kit::test]
fn a_new_task_keeps_what_was_typed_until_it_is_made(cx: &mut TestAppContext) {
    let (shell, cx) = on_board(&[], cx);
    new_task(&shell, cx);
    cx.simulate_input("Read the opening hours");
    press("enter", cx);
    cx.simulate_input("Every shop has its own");
    click("task-board", cx);
    assert_eq!(cards(&shell, cx).len(), 0);
    new_task(&shell, cx);
    let kept = task(&shell, cx);
    assert_eq!(
        (&kept["title"], &kept["text"]),
        (&json!("Read the opening hours"), &json!("Every shop has its own"))
    );
    click("task-create", cx);
    let row = cards(&shell, cx).remove(0);
    assert_eq!((text(&row, "board"), text(&row, "status")), ("ideas", "card"));
    assert_eq!(text(&row, "text"), "Every shop has its own");
    // The next one starts empty.
    new_task(&shell, cx);
    assert_eq!(task(&shell, cx)["title"], "");
}

#[gpui_kit::test]
fn the_text_around_a_sketch_is_kept(cx: &mut TestAppContext) {
    let (shell, cx) = on_board(&["Refunds"], cx);
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    let row = cards(&shell, cx).remove(0);
    let was = format!("Before\n{LINK}\n![x](https://example.com/x.png)\n\nAfter");
    let patch = json!({ "text": was }).as_object().cloned().unwrap();
    hub.update(cx, |h, cx| h.update(row, patch, cx));
    cx.run_until_parked();
    open(&shell, "Refunds", cx);
    assert_eq!(task(&shell, cx)["sketches"][0]["sketch"], "order");
    press("escape", cx);
    assert_eq!(text(&cards(&shell, cx)[0], "text"), was);
}

#[gpui_kit::test]
fn next_and_previous_walk_the_column(cx: &mut TestAppContext) {
    let (shell, cx) = on_board(&["Second", "First"], cx);
    open(&shell, "First", cx);
    assert_eq!(task(&shell, cx)["place"], json!([1, 2]));
    click("task-next", cx);
    let now = task(&shell, cx);
    assert_eq!((&now["title"], &now["place"]), (&json!("Second"), &json!([2, 2])));
    click("task-previous", cx);
    assert_eq!(task(&shell, cx)["title"], "First");
}

#[gpui_kit::test]
fn the_tasks_are_listed_beside_an_open_one(cx: &mut TestAppContext) {
    let (shell, cx) = on_board(&["Second", "First"], cx);
    assert!(cx.debug_bounds("board-nav-Second").is_none());
    open(&shell, "First", cx);
    click("board-nav-Second", cx);
    assert_eq!(task(&shell, cx)["title"], "Second");
    press("up", cx);
    assert_eq!(task(&shell, cx)["title"], "First");
    // Mordin's pages come back for the asking, and the tasks with the Board.
    let sidebar = shell.read_with(cx, |s, _| s.sidebar.clone());
    click("act-Mordin", cx);
    assert!(cx.debug_bounds("board-nav-Second").is_none());
    click("page-board", cx);
    assert!(cx.debug_bounds("board-nav-Second").is_some());
    // The columns have no list beside them.
    press("escape", cx);
    assert!(cx.debug_bounds("board-nav-Second").is_none());
    assert!(sidebar.read_with(cx, |s, _| s.panel()).is_some());
}
