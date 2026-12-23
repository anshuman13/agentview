// The design of a build beside its chat, in the window: what opens it, the choice, and the line that brings it back.
use gpui_kit::{Entity, Modifiers, TestAppContext, VisualTestContext};
use serde_json::{Value, json};

use super::Shell;
use super::needs_tests::tell;
use super::open_file_tests::{go, state, window};
use crate::sidebar::Page;

fn design(shell: &Entity<Shell>, more: Value, cx: &mut VisualTestContext) {
    let version = |n: u32| json!({ "version": n, "at": n, "summary": "A list", "states": ["filled", "empty"], "file": format!("work-v{n}.html") });
    let mut d = json!({ "run": "r1", "slug": "work", "title": "Work page", "at": 1, "step": "design", "path": "design",
        "reason": "1 new screen", "shown": { "screen": "work", "version": 2 }, "screens": [{
            "id": "work", "name": "Work", "app": "desktop", "change": "new", "why": "", "designed": true,
            "versions": [version(1), version(2)], "notes": [] }] });
    d.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    let step = shell.read_with(cx, |s, cx| s.transcript.read(cx).design.clone());
    step.update(cx, |s, cx| s.took(Ok(serde_json::from_value(d).unwrap()), cx));
    cx.run_until_parked();
}

fn click(selector: &'static str, cx: &mut VisualTestContext) {
    let at = cx.debug_bounds(selector).expect(selector).center();
    cx.simulate_click(at, Modifiers::default());
    cx.run_until_parked();
}

// The build has no spec yet.
fn build(shell: &Entity<Shell>, why: &str, cx: &mut VisualTestContext) {
    let run = json!({ "id": "r1", "kind": "build", "chatId": "c1", "state": "paused", "why": why, "phase": "design",
        "design": { "slug": "work", "path": "design", "at": 1 } });
    tell(shell, &json!({ "type": "runs", "runs": [run] }), cx);
}

#[gpui_kit::test]
fn the_choice_opens_beside_the_chat_and_takes_another_path(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    assert_eq!(state(&shell, cx)["buildDesign"], Value::Null);
    build(&shell, "Choose how to start: design first", cx);
    design(&shell, json!({ "step": "choose", "shown": null }), cx);
    let s = state(&shell, cx)["buildDesign"].clone();
    assert_eq!((&s["body"], &s["path"]), (&json!("choose"), &json!("design")));
    // A path is fixed until you ask to change it.
    click("design-path-none", cx);
    assert_eq!(state(&shell, cx)["buildDesign"]["path"], "design");
    click("design-change", cx);
    click("design-path-none", cx);
    assert_eq!(state(&shell, cx)["buildDesign"]["path"], "none");
}

#[gpui_kit::test]
fn a_closed_design_leaves_a_line_that_opens_it(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    build(&shell, "Look at the design", cx);
    design(&shell, json!({}), cx);
    let s = state(&shell, cx);
    assert_eq!(s["buildDesign"]["body"], json!(["version", 2, null]));
    assert_eq!(
        (&s["buildDesign"]["takesBox"], &s["above"]["design"]),
        (&json!(true), &Value::Null)
    );
    let step = shell.read_with(cx, |s, cx| s.transcript.read(cx).design.clone());
    step.update(cx, |s, cx| s.open(false, cx));
    cx.run_until_parked();
    let s = state(&shell, cx);
    assert_eq!(s["buildDesign"]["open"], false);
    assert_eq!(s["above"]["design"], "Work page · Look at the design");
    // Beside the editor there is no room for it, so its line leads to the chat's page.
    go(&shell, Page::Files, cx);
    click("design-line", cx);
    let s = state(&shell, cx);
    assert_eq!((&s["page"], &s["buildDesign"]["open"]), (&json!("chat"), &json!(true)));
    assert_eq!(s["above"]["design"], Value::Null);
}

#[gpui_kit::test]
fn a_picked_screen_stays_when_the_server_shows_another(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    build(&shell, "Look at the design", cx);
    let version =
        |n: u32| json!({ "version": n, "at": n, "summary": "", "states": ["filled"], "file": format!("v{n}.html") });
    let screen = |id: &str, name: &str| {
        json!({ "id": id, "name": name, "app": "desktop", "change": "new", "why": "", "designed": true,
            "versions": [version(1), version(2)], "notes": [] })
    };
    let screens = json!([screen("work", "Work"), screen("hub", "Hub")]);
    design(&shell, json!({ "screens": screens }), cx);
    click("design-tab-hub", cx);
    let shown = json!({ "screen": "work", "version": 1 });
    let drawing = json!([{ "screen": "hub", "version": 3 }]);
    design(
        &shell,
        json!({ "screens": screens, "shown": shown, "drawing": drawing }),
        cx,
    );
    let s = state(&shell, cx)["buildDesign"].clone();
    assert_eq!(
        (&s["screen"], &s["body"]),
        (&json!("Hub"), &json!(["version", 2, null]))
    );
}

#[gpui_kit::test]
fn a_turn_that_draws_nothing_leaves_approve_open(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    build(&shell, "Look at the design", cx);
    design(&shell, json!({}), cx);
    let run = json!({ "id": "r1", "kind": "build", "chatId": "c1", "state": "running", "why": "", "phase": "design",
        "design": { "slug": "work", "path": "design", "at": 1 } });
    tell(&shell, &json!({ "type": "runs", "runs": [run] }), cx);
    let s = state(&shell, cx)["buildDesign"].clone();
    assert_eq!((&s["approves"], &s["takesBox"]), (&json!(true), &json!(false)));
}
