// What the window does when its chat opens a file for the user.
use std::path::Path;

use gpui_kit::{App, Entity, Modifiers, TestAppContext, VisualTestContext, WindowAppearance};
use serde_json::{Value, json};

use super::quick::QuickEntry;
use super::{Shell, bindings, wake};
use crate::net::{Api, StreamEvent};
use crate::protocol::parse_message;
use crate::settings::prefs::{self, Prefs};
use crate::sidebar::Page;
use crate::store::Store;
use crate::theme::Theme;

// A port nothing listens on, so the window never reaches a real server.
pub const NOWHERE: &str = "http://127.0.0.1:9";

// All that a window needs of the app.
pub fn store(dir: &Path, cx: &mut App) -> Entity<Store> {
    gpui_kit::init(cx);
    cx.set_global(crate::held::Unsaved::open(dir));
    prefs::apply(Prefs::load(dir), cx);
    Theme::follow(WindowAppearance::Dark, cx);
    wake::stand(true, true, cx);
    Store::connect(Api::new(NOWHERE), "", cx)
}

pub fn window(cx: &mut TestAppContext) -> (Entity<Shell>, &mut VisualTestContext) {
    cx.executor().allow_parking();
    let dir = std::env::temp_dir().join(format!("agentview-open-file-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let store = cx.update(|cx| store(&dir, cx));
    let (shell, cx) = cx.add_window_view(|window, cx| Shell::new(store, QuickEntry::default(), dir, window, cx));
    say(
        &shell,
        &json!({ "type": "init", "state": {
            "session": { "id": "c1", "cwd": "/tmp/repo" }, "events": [], "earlier": 0,
        } }),
        cx,
    );
    (shell, cx)
}

pub fn say(shell: &Entity<Shell>, msg: &Value, cx: &mut VisualTestContext) {
    let msg = parse_message(&msg.to_string()).expect("message");
    let store = shell.read_with(cx, |s, _| s.store.clone());
    store.update(cx, |s, cx| s.take(StreamEvent::Message(Box::new(msg)), cx));
    cx.run_until_parked();
}

pub fn state(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> Value {
    cx.update(|window, cx| shell.read(cx).state(window, cx))
}

pub fn go(shell: &Entity<Shell>, page: Page, cx: &mut VisualTestContext) {
    let sidebar = shell.read_with(cx, |s, _| s.sidebar.clone());
    sidebar.update(cx, |b, cx| b.open_page(page, cx));
    cx.run_until_parked();
}

#[gpui_kit::test]
fn a_file_the_chat_opens_shows_in_the_editor(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    say(
        &shell,
        &json!({ "type": "open_file", "path": "src/a.ts", "line": 4 }),
        cx,
    );
    let s = state(&shell, cx);
    assert_eq!(
        (s["page"].as_str(), &s["editor"]["openFiles"]),
        (Some("files"), &json!(["src/a.ts"]))
    );
}

#[gpui_kit::test]
fn a_sketch_the_chat_opens_shows_in_sketches(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    say(
        &shell,
        &json!({ "type": "open_file", "path": ".mekk/sketches/login.html" }),
        cx,
    );
    let s = state(&shell, cx);
    assert_eq!(
        (s["page"].as_str(), s["sketches"]["open"].as_str()),
        (Some("sketches"), Some("login.html"))
    );
}

#[gpui_kit::test]
fn a_file_opens_only_for_the_chat_that_is_shown(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let open = json!({ "type": "open_file", "path": "src/a.ts" });
    // Another page is up: the chat works out of sight.
    go(&shell, Page::Tasks, cx);
    say(&shell, &open, cx);
    assert_eq!(state(&shell, cx)["page"], "tasks");
    // From the message box beside the page you asked for it.
    let composer = shell.read_with(cx, |s, cx| s.transcript.read(cx).composer.clone());
    cx.update(|window, cx| composer.update(cx, |b, cx| b.focus(window, cx)));
    say(&shell, &open, cx);
    assert_eq!(state(&shell, cx)["page"], "files");
    // On the way to another chat the message is still the old one's.
    go(&shell, Page::Chat, cx);
    let store = shell.read_with(cx, |s, _| s.store.clone());
    store.update(cx, |s, _| s.chats.open());
    say(&shell, &open, cx);
    assert_eq!(state(&shell, cx)["page"], "chat");
}

#[gpui_kit::test]
fn the_chat_takes_the_room_of_an_editor_with_no_file(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    go(&shell, Page::Files, cx);
    assert_eq!(state(&shell, cx)["chatAlone"], true);
    say(&shell, &json!({ "type": "open_file", "path": "src/a.ts" }), cx);
    assert_eq!(state(&shell, cx)["chatAlone"], false);
    let editor = shell.read_with(cx, |s, cx| s.workspace.read(cx).editor.clone());
    editor.update(cx, |e, cx| e.close("src/a.ts", cx));
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["chatAlone"], true);
}

// They went to the list of sketches, where the user had not been.
#[gpui_kit::test]
fn back_from_a_sketch_shows_the_place_before_it(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        crate::sketches::init(cx);
    });
    let sketch = json!({ "type": "open_file", "path": ".mekk/sketches/login.html" });
    let click = |what: &'static str, cx: &mut VisualTestContext| {
        let at = cx.debug_bounds(what).expect(what).center();
        cx.simulate_click(at, Modifiers::default());
        cx.run_until_parked();
    };
    let shows = |cx: &mut VisualTestContext| {
        let s = state(&shell, cx);
        (s["page"].clone(), s["sketches"]["open"].clone())
    };
    for back in ["sk-back", "escape", "cmd-["] {
        say(&shell, &sketch, cx);
        assert_eq!(shows(cx), (json!("sketches"), json!("login.html")));
        if back == "sk-back" {
            click(back, cx);
        } else {
            cx.simulate_keystrokes(back);
            cx.run_until_parked();
        }
        assert_eq!(shows(cx).0, "chat", "{back}");
    }
    // The icon shows the sketch that was left open, and the list on a second click.
    click("act-sketches", cx);
    assert_eq!(shows(cx), (json!("sketches"), json!("login.html")));
    click("act-sketches", cx);
    assert_eq!(shows(cx), (json!("sketches"), Value::Null));
}
