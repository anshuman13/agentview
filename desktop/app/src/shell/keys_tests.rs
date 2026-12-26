// The keys and clicks that lead to a chat, a page or a search, in the window.
use gpui_kit::{Entity, Focusable, KeyContext, Keystroke, Modifiers, TestAppContext, VisualTestContext, px, size};
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::needs_tests::{live, saved, tell};
use super::open_file_tests::{go, state, window};
use super::{OpenPalette, Shell, bindings, repeat};
use crate::hub::home::{OpenMeeting, OpenTask, Ticked};
use crate::hub::rows::key;
use crate::hub::undo::Change;
use crate::hub::wiki::rules::new_fact;
use crate::hub::{meetings, memory, tasks};
use crate::protocol::ClientMessage;
use crate::settings::prefs::Prefs;
use crate::sidebar::Page;
// How long a new card rests in Tilework.
const REST: std::time::Duration = std::time::Duration::from_millis(500);

fn page(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> Value {
    state(shell, cx)["page"].clone()
}

// Adds a task for tomorrow for each line and gives them back as rows.
fn add_tasks(lines: &[&str], shell: &Entity<Shell>, cx: &mut VisualTestContext) -> Vec<Row> {
    let (hub, tasks) = shell.read_with(cx, |s, _| (s.hub.clone(), s.tasks.clone()));
    for line in lines {
        let deed = tasks.read_with(cx, |t, cx| t.new_task(&format!("{line} tomorrow"), cx));
        hub.update(cx, |h, cx| h.apply(&deed.changes, cx));
        cx.run_until_parked();
    }
    let rows = hub.read_with(cx, |h, _| h.rows("items").to_vec());
    let named = |line: &&str| rows.iter().find(|r| text(r, "title") == *line).cloned();
    lines.iter().map(|line| named(line).expect("the task")).collect()
}

// How the task of `row` stands now.
fn status(row: &Row, shell: &Entity<Shell>, cx: &mut VisualTestContext) -> String {
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    hub.read_with(cx, |h, _| {
        let now = h.rows("items").iter().find(|r| key(r) == key(row));
        now.map_or_else(String::new, |r| text(r, "status").to_string())
    })
}

// The chats the key opened in a row.
fn walk(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> Value {
    state(shell, cx)["sessions"]["walk"].clone()
}

#[gpui_kit::test]
fn next_opens_each_chat_that_needs_you(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    saved(&shell, json!([]), cx);
    go(&shell, Page::Home, cx);
    cx.simulate_keystrokes("cmd-shift-n");
    assert_eq!(page(&shell, cx), "home");
    let chats = json!([
        { "id": "c2", "sessionId": "s2", "pending": 1, "lastActive": 2 },
        { "id": "c3", "sessionId": "s3", "pending": 1, "lastActive": 3 },
        { "id": "c4", "sessionId": "s4", "running": true, "lastActive": 1 },
    ]);
    live(&shell, &chats, cx);
    cx.simulate_keystrokes("cmd-shift-n");
    assert_eq!(page(&shell, cx), "chat");
    assert_eq!(walk(&shell, cx), json!(["s2"]));
    cx.simulate_keystrokes("cmd-shift-n");
    assert_eq!(walk(&shell, cx), json!(["s2", "s3"]));
    let at = cx.debug_bounds("status-needs").expect("the count").center();
    cx.simulate_click(at, Modifiers::default());
    assert_eq!(page(&shell, cx), "needs");
}

#[gpui_kit::test]
fn the_palette_finds_pages_and_chats_and_ends_in_the_full_search(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    saved(
        &shell,
        json!([{ "sessionId": "s9", "title": "Old plan", "cwd": "/tmp/repo" }]),
        cx,
    );
    let mut rows = |query: &str| -> Vec<String> {
        cx.simulate_keystrokes("cmd-k");
        cx.simulate_input(query);
        cx.run_until_parked();
        serde_json::from_value(state(&shell, cx)["palette"]["rows"].clone()).unwrap()
    };
    assert_eq!(rows("mcp servers")[0], "MCP servers");
    assert_eq!(rows("design system")[0], "Design system");
    assert_eq!(rows("slack summary")[0], "Slack summary");
    assert_eq!(
        rows("old plan"),
        ["Old plan", "Search everything for “old plan”", "Add task: old plan"]
    );
    assert_eq!(rows("zzqx"), ["Search everything for “zzqx”", "Add task: zzqx"]);
    cx.simulate_keystrokes("enter");
    cx.run_until_parked();
    let now = state(&shell, cx);
    assert_eq!(now["page"], "hub-search");
    assert_eq!(now["hubSearch"]["query"], "zzqx");
    assert_eq!(now["palette"]["recent"], json!([]));
}

#[gpui_kit::test]
fn the_palette_adds_a_task_and_stays_on_the_page(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    go(&shell, Page::Finance, cx);
    cx.simulate_keystrokes("cmd-k");
    cx.simulate_input("Call Ann tomorrow 10 #home");
    cx.simulate_keystrokes("down enter");
    cx.run_until_parked();
    assert_eq!(page(&shell, cx), "finance");
    let said = state(&shell, cx)["note"].clone();
    assert_eq!(said, "Added for tomorrow 10:00");
    cx.simulate_keystrokes("cmd-k");
    cx.simulate_input("add task");
    cx.simulate_keystrokes("enter");
    cx.run_until_parked();
    cx.simulate_input("Pay rent");
    let now = state(&shell, cx);
    assert_eq!(
        (&now["page"], &now["tasks"]["typed"]),
        (&json!("tasks"), &json!("Pay rent"))
    );
    // Its words are kept when the page is left, and a task that is added takes them away.
    go(&shell, Page::Finance, cx);
    assert_eq!(state(&shell, cx)["note"], "Your words are kept");
    let (hub, tasks) = shell.read_with(cx, |s, _| (s.hub.clone(), s.tasks.clone()));
    for typed in ["Pay rent", ""] {
        go(&shell, Page::Tasks, cx);
        cx.update(|window, cx| tasks.update(cx, |t, cx| t.open_add(window, cx)));
        cx.run_until_parked();
        assert_eq!(state(&shell, cx)["tasks"]["typed"], typed);
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
    }
    let titles = hub.read_with(cx, |h, _| {
        h.rows("items")
            .iter()
            .map(|r| text(r, "title").to_owned())
            .collect::<Vec<_>>()
    });
    assert_eq!(titles.iter().filter(|t| *t == "Pay rent").count(), 1);
}

#[gpui_kit::test]
fn a_new_chat_starts_with_the_composer(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    go(&shell, Page::Home, cx);
    cx.simulate_keystrokes("cmd-n");
    cx.run_until_parked();
    assert_eq!(page(&shell, cx), "chat");
    cx.simulate_input("Hello");
    assert_eq!(state(&shell, cx)["composer"], "Hello");
}

// Enter on a chat of Home left the keys on the row that was gone, so what was typed went nowhere.
#[gpui_kit::test]
fn an_opened_chat_takes_what_is_typed(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    go(&shell, Page::Home, cx);
    go(&shell, Page::Chat, cx);
    cx.simulate_input("Hello");
    assert_eq!(state(&shell, cx)["composer"], "Hello");
}

// Closing the terminal left the keys nowhere.
#[gpui_kit::test]
fn closing_the_terminal_gives_the_keys_back(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    for (from, text) in [(Page::Home, "One"), (Page::Chat, "OneTwo")] {
        go(&shell, from, cx);
        cx.simulate_keystrokes("cmd-j");
        cx.run_until_parked();
        cx.simulate_input("ls");
        cx.simulate_keystrokes("cmd-j");
        cx.run_until_parked();
        cx.simulate_input(text.trim_start_matches("One").get(..3).unwrap_or("One"));
        assert_eq!(state(&shell, cx)["composer"], text);
    }
}

#[test]
fn the_terminal_keeps_its_clear_key() {
    let bindings = bindings();
    let palette = |context: &[&str]| {
        let at: Vec<KeyContext> = context.iter().map(|n| KeyContext::parse(n).unwrap()).collect();
        bindings
            .iter()
            .filter(|b| b.action().partial_eq(&OpenPalette) && b.keystrokes()[0].inner().key == "k")
            .any(|b| b.predicate().is_none_or(|p| p.depth_of(&at).is_some()))
    };
    assert!(palette(&["Sidebar"]));
    assert!(palette(&["Composer", "Input"]));
    assert!(!palette(&["Terminal"]));
}

// It opened Settings on the group last shown, so with Settings open a click did nothing.
#[gpui_kit::test]
fn the_state_opens_the_list_of_macs_without_a_connection(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    go(&shell, Page::Settings, cx);
    assert_eq!(state(&shell, cx)["settings"]["group"], "Appearance");
    let at = cx.debug_bounds("status-macs").expect("the button").center();
    cx.simulate_click(at, Modifiers::default());
    cx.run_until_parked();
    assert_eq!(page(&shell, cx), "settings");
    assert_eq!(state(&shell, cx)["settings"]["group"], "Macs");
}

#[gpui_kit::test]
fn the_side_list_closes_on_a_page_of_its_own_and_comes_back(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let width = |cx: &mut VisualTestContext| shell.read_with(cx, |s, cx| s.sidebar.read(cx).width(px(1440.)));
    go(&shell, Page::Home, cx);
    let open = width(cx);
    go(&shell, Page::Finance, cx);
    assert!(width(cx) < open);
    go(&shell, Page::Tasks, cx);
    assert_eq!(width(cx), open);
}

#[gpui_kit::test]
fn a_closed_mordin_list_stays_closed_until_you_open_it(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    let click = |what: &'static str, cx: &mut VisualTestContext| {
        let at = cx.debug_bounds(what).expect(what).center();
        cx.simulate_click(at, Modifiers::default());
        cx.run_until_parked();
    };
    let width = |cx: &mut VisualTestContext| shell.read_with(cx, |s, cx| s.sidebar.read(cx).width(px(1440.)));
    go(&shell, Page::Home, cx);
    let open = width(cx);
    click("mordin-close", cx);
    let closed = width(cx);
    assert!(closed < open);
    assert!(cx.update(|_, cx| Prefs::of(cx).mordin_closed));
    // The Explorer opens its own list and leaves this one as it was.
    go(&shell, Page::Files, cx);
    assert_eq!(width(cx), open);
    click("act-Mordin", cx);
    assert_eq!((page(&shell, cx), width(cx)), ("home".into(), closed));
    click("act-Mordin", cx);
    assert_eq!(width(cx), open);
    cx.simulate_keystrokes("cmd-b");
    cx.run_until_parked();
    assert_eq!(width(cx), closed);
}

// Beside the chat, the search key of a page went to the chat.
#[gpui_kit::test]
fn find_goes_to_the_side_that_has_the_keys(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    go(&shell, Page::Settings, cx);
    cx.simulate_keystrokes("cmd-f");
    cx.run_until_parked();
    let find = shell.read_with(cx, |s, cx| s.settings.read(cx).find.clone());
    assert!(cx.update(|window, cx| find.focus_handle(cx).is_focused(window)));
    cx.simulate_keystrokes("cmd-shift-space");
    cx.run_until_parked();
    assert_eq!(page(&shell, cx), "settings");
    cx.simulate_input("Hello");
    assert_eq!(state(&shell, cx)["composer"], "Hello");
    cx.simulate_keystrokes("cmd-f");
    cx.run_until_parked();
    assert!(!cx.update(|window, cx| find.focus_handle(cx).is_focused(window)));
}

// Sessions swapped only the list: the page stayed, and its icon was selected beside the one of Sessions.
#[gpui_kit::test]
fn an_icon_shows_its_page_and_is_the_only_one_selected(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    let click = |icon: &'static str, cx: &mut VisualTestContext| {
        let at = cx.debug_bounds(icon).expect(icon).center();
        cx.simulate_click(at, Modifiers::default());
        cx.run_until_parked();
        let s = state(&shell, cx);
        (s["page"].clone(), s["sessions"]["icon"].clone())
    };
    let is = |page: &str, icon: &str| (json!(page), json!(icon));
    for (icon, name) in [
        ("act-GitHub pull requests", "github"),
        ("act-memory", "memory"),
        ("act-finance", "finance"),
        ("act-usage", "usage"),
        ("act-settings", "settings"),
    ] {
        assert_eq!(click(icon, cx), is(name, name));
        assert_eq!(click("act-Sessions", cx), is("chat", "sessions"), "after {name}");
    }
    assert_eq!(click("act-Mordin", cx), is("home", "mordin"));
    assert_eq!(click("act-Sessions", cx), is("chat", "sessions"));
    // The editor stays beside the list.
    assert_eq!(click("act-Explorer", cx), is("files", "files"));
    assert_eq!(click("act-Sessions", cx), is("files", "sessions"));
    // A second click closes the list.
    assert_eq!(click("act-Sessions", cx), (json!("files"), Value::Null));
    // A chat opened from Home keeps the Mordin list, and its icon leads back.
    click("act-Mordin", cx);
    let sidebar = shell.read_with(cx, |s, _| s.sidebar.clone());
    sidebar.update(cx, |b, cx| b.open_chat("c1", cx));
    cx.run_until_parked();
    assert_eq!(click("act-Mordin", cx), is("home", "mordin"));
}

#[gpui_kit::test]
fn back_and_forward_step_through_pages_and_items(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    go(&shell, Page::Home, cx);
    go(&shell, Page::Settings, cx);
    let settings = shell.read_with(cx, |s, _| s.settings.clone());
    cx.update(|window, cx| settings.update(cx, |p, cx| p.open("Editor", window, cx)));
    cx.run_until_parked();
    let mut at = |keys: &str| {
        cx.simulate_keystrokes(keys);
        cx.run_until_parked();
        let s = state(&shell, cx);
        (s["page"].clone(), s["settings"]["group"].clone())
    };
    assert_eq!(at("cmd-["), (json!("settings"), json!("Appearance")));
    assert_eq!(at("cmd-[").0, "home");
    assert_eq!(at("cmd-[").0, "chat");
    assert_eq!(at("cmd-[").0, "chat");
    assert_eq!(at("cmd-]").0, "home");
    assert_eq!(at("cmd-]"), (json!("settings"), json!("Appearance")));
    assert_eq!(at("cmd-]"), (json!("settings"), json!("Editor")));
}

// It went to the list of Meetings, where the user had not been.
#[gpui_kit::test]
fn escape_from_a_meeting_opened_on_home_shows_home(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        meetings::init(cx);
    });
    go(&shell, Page::Home, cx);
    let home = shell.read_with(cx, |s, _| s.home.clone());
    home.update(cx, |_, cx| cx.emit(OpenMeeting("work:m1".into())));
    cx.run_until_parked();
    assert_eq!(page(&shell, cx), "meetings");
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    assert_eq!(page(&shell, cx), "home");
}

// The cursor went on to the next task, so a second press ticked that one while the page showed the first.
#[gpui_kit::test]
fn a_second_d_opens_the_task_of_the_page_again(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        tasks::init(cx);
    });
    let rows = add_tasks(&["Buy milk", "Buy tea"], &shell, cx);
    go(&shell, Page::Home, cx);
    for (shown, other) in [(0, 1), (1, 0)] {
        let home = shell.read_with(cx, |s, _| s.home.clone());
        home.update(cx, |_, cx| cx.emit(OpenTask(rows[shown].clone())));
        cx.run_until_parked();
        for want in ["done", "open"] {
            cx.simulate_keystrokes("d");
            cx.run_until_parked();
            assert_eq!(status(&rows[shown], &shell, cx), want);
            assert_eq!(status(&rows[other], &shell, cx), "open");
            assert_eq!(state(&shell, cx)["tasks"]["task"]["key"], key(&rows[shown]));
        }
        go(&shell, Page::Home, cx);
    }
}

// Enter put the caret in the title, so a `d` meant as Done was typed there and saved.
#[gpui_kit::test]
fn a_key_on_an_opened_task_never_lands_in_the_title(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        tasks::init(cx);
    });
    let task = add_tasks(&["Buy milk"], &shell, cx).remove(0);
    go(&shell, Page::Tasks, cx);
    let title = |cx: &mut VisualTestContext| state(&shell, cx)["tasks"]["task"]["title"].clone();
    for width in [1440., 900.] {
        cx.simulate_resize(size(px(width), px(700.)));
        cx.run_until_parked();
        cx.simulate_keystrokes("down enter d");
        cx.run_until_parked();
        assert_eq!(title(cx), "Buy milk", "{width}");
        assert_eq!(status(&task, &shell, cx), "done", "{width}");
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(status(&task, &shell, cx), "open", "{width}");
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        assert_eq!(title(cx), Value::Null, "{width}");
    }
    cx.simulate_keystrokes("enter enter");
    cx.simulate_input(" and tea");
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    assert_eq!(title(cx), "Buy milk and tea");
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    assert_eq!(title(cx), Value::Null);
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    let now = hub.read_with(cx, |h, _| {
        h.rows("items").iter().find(|r| key(r) == key(&task)).cloned()
    });
    assert_eq!(
        now.map(|r| text(&r, "title").to_string()).as_deref(),
        Some("Buy milk and tea")
    );
}

#[gpui_kit::test]
fn s_and_enter_move_a_task_to_tomorrow(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        tasks::init(cx);
    });
    let task = add_tasks(&["Buy milk"], &shell, cx).remove(0);
    let due = |cx: &mut VisualTestContext| {
        let hub = shell.read_with(cx, |s, _| s.hub.clone());
        hub.read_with(cx, |h, _| {
            let row = h.rows("items").iter().find(|r| key(r) == key(&task)).cloned();
            row.and_then(|r| crate::time::at_time(r.get("at")))
        })
    };
    let before = due(cx);
    go(&shell, Page::Tasks, cx);
    // In the list, then on the page of the task.
    for open in ["down", "down enter"] {
        cx.simulate_keystrokes(open);
        cx.simulate_keystrokes("s");
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        assert_eq!(
            due(cx),
            Some(crate::time::at_hour(crate::time::now_ms(), 1, 9)),
            "{open}"
        );
        assert_eq!(state(&shell, cx)["tasks"]["note"], "Moved to tomorrow", "{open}");
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(due(cx), before, "{open}");
    }
    // The calendar gives the keys back to the page.
    cx.simulate_keystrokes("s down down enter");
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["tasks"]["date"], true);
    cx.simulate_keystrokes("right down enter");
    cx.run_until_parked();
    assert_eq!(due(cx), Some(crate::time::at_hour(crate::time::now_ms(), 7, 9)));
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["tasks"]["task"], Value::Null);
}

#[gpui_kit::test]
fn cmd_z_takes_back_the_last_action_but_not_from_a_field(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        tasks::init(cx);
    });
    let task = add_tasks(&["Buy milk"], &shell, cx).remove(0);
    go(&shell, Page::Tasks, cx);
    cx.simulate_keystrokes("down d");
    cx.run_until_parked();
    assert_eq!(status(&task, &shell, cx), "done");
    cx.simulate_keystrokes("/");
    cx.run_until_parked();
    cx.simulate_input("t");
    cx.simulate_keystrokes("cmd-z");
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["tasks"]["query"], "");
    // Nothing is left to undo in the field, and the task still stays.
    cx.simulate_keystrokes("cmd-z");
    cx.run_until_parked();
    assert_eq!(status(&task, &shell, cx), "done");
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    cx.simulate_keystrokes("cmd-z");
    cx.run_until_parked();
    assert_eq!(status(&task, &shell, cx), "open");
    assert_eq!(state(&shell, cx)["tasks"]["note"], Value::Null);
    // The window's own note.
    let tea = add_tasks(&["Buy tea"], &shell, cx).remove(0);
    let deed = tasks::actions::done(&tea, &[], 0);
    let (home, hub) = shell.read_with(cx, |s, _| (s.home.clone(), s.hub.clone()));
    go(&shell, Page::Home, cx);
    hub.update(cx, |h, cx| h.apply(&deed.changes, cx));
    home.update(cx, |_, cx| cx.emit(Ticked(deed)));
    cx.run_until_parked();
    assert_eq!(status(&tea, &shell, cx), "done");
    cx.simulate_keystrokes("cmd-z");
    cx.run_until_parked();
    assert_eq!(status(&tea, &shell, cx), "open");
}

#[gpui_kit::test]
fn the_keys_go_through_the_proposals_in_memory(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        memory::init(cx);
    });
    // More than the window shows, newest first.
    let proposal = |i: i64| {
        let row = new_fact(format!("p{i:02}"), &format!("Fact {i}"), None, "work", 1000 - i);
        Change::added("facts", row, json!({}))
    };
    let all: Vec<Change> = (1..=30).map(proposal).collect();
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    hub.update(cx, |h, cx| h.apply(&all, cx));
    go(&shell, Page::Memory, cx);
    cx.simulate_resize(size(px(1200.), px(700.)));
    cx.run_until_parked();
    let press = |keys: &str, cx: &mut VisualTestContext| {
        // No hub answers here, and then the page has no answers.
        hub.update(cx, |h, _| h.unsynced = None);
        cx.simulate_keystrokes(keys);
        cx.run_until_parked();
        let waiting = hub.read_with(cx, |h, _| {
            let rows = h.rows("facts").iter();
            rows.filter(|r| text(r, "state") == "proposed").count()
        });
        (state(&shell, cx)["memory"]["cursor"].clone(), waiting)
    };
    cx.executor().advance_clock(REST);
    // The one on the page, and the one that comes after it.
    assert_eq!(press("a", cx), (Value::Null, 29));
    assert_eq!(state(&shell, cx)["memory"]["asks"], "suggested:work:p02");
    assert_eq!(press("r", cx).1, 29);
    assert_eq!(press("cmd-z", cx).1, 30);
    assert_eq!(state(&shell, cx)["memory"]["asks"], "suggested:work:p01");
    cx.executor().advance_clock(REST);
    // The list, which a search opens.
    assert_eq!(press("/ f a c t", cx), (Value::Null, 30));
    assert_eq!(press("down", cx), (json!("work:p01"), 30));
    assert_eq!(press("up", cx), (json!("work:p01"), 30));
    for _ in 0..29 {
        press("down", cx);
    }
    assert_eq!(press("up", cx), (json!("work:p29"), 30));
    assert_eq!(press("a", cx), (json!("work:p30"), 29));
    // Meant for the one before.
    assert_eq!(press("r", cx), (json!("work:p30"), 29));
    cx.executor().advance_clock(REST);
    // After the last one comes the first.
    assert_eq!(press("r", cx), (json!("work:p01"), 28));
    assert_eq!(press("cmd-z", cx), (json!("work:p30"), 29));
    // In the search field the letters are typed.
    assert_eq!(press("/", cx).1, 29);
    assert_eq!(press("a", cx).1, 29);
    assert_eq!(press("r", cx).1, 29);
    let search = shell.read_with(cx, |s, cx| s.memory.read(cx).search.clone());
    assert_eq!(search.read_with(cx, |i, _| i.value().to_string()), "factar");
}

#[gpui_kit::test]
fn the_marked_line_stays_while_the_chat_grows(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| crate::chat::init(cx));
    let user = |id: &str| json!({ "kind": "user", "id": id, "text": "Go on", "at": 1 });
    let step =
        |id: &str| json!({ "kind": "tool_use", "id": id, "name": "Bash", "input": { "command": "ls" }, "at": 2 });
    let text = |id: &str| json!({ "kind": "assistant", "id": id, "text": "Done", "at": 3 });
    let mut events = vec![
        user("u1"),
        step("t1"),
        text("a1"),
        user("u2"),
        step("t2"),
        text("a2"),
        step("t3"),
    ];
    let show = |events: &[Value], running: bool, cx: &mut VisualTestContext| {
        let session = json!({ "id": "c1", "cwd": "/tmp/repo", "running": running });
        let init = json!({ "type": "init", "state": { "session": session, "events": events, "earlier": 0 } });
        tell(&shell, &init, cx);
    };
    let line = |keys: &str, cx: &mut VisualTestContext| {
        cx.simulate_keystrokes(keys);
        cx.run_until_parked();
        state(&shell, cx)["line"].clone()
    };
    let at = |key: &str, open: bool| json!({ "key": key, "open": open });
    show(&events, true, cx);
    go(&shell, Page::Home, cx);
    go(&shell, Page::Chat, cx);
    assert_eq!(line("alt-up", cx), at("work:t3", false));
    assert_eq!(line("alt-up", cx), at("work:u2", false));
    assert_eq!(line("enter", cx), at("work:u2", true));
    assert_eq!(line("alt-down", cx), at("t2", false));
    assert_eq!(line("space", cx), at("t2", true));
    // A new prompt makes the runs of the turn one fold.
    assert_eq!(line("alt-down", cx), at("work:t3", false));
    events.extend([text("a3"), user("u3")]);
    show(&events, true, cx);
    assert_eq!(line("", cx)["key"], "work:u2");
    // Older messages came in over it.
    events.splice(0..0, [user("u0"), step("t0"), text("a0")]);
    show(&events, true, cx);
    assert_eq!(line("", cx)["key"], "work:u2");

    cx.simulate_input("x");
    let now = state(&shell, cx);
    assert_eq!((&now["line"], &now["composer"]), (&Value::Null, &json!("x")));
    assert_ne!(line("alt-up", cx), Value::Null);
    assert_eq!(line("escape", cx), Value::Null);
    assert_eq!(state(&shell, cx)["box"]["focus"], "text");
}

// How many of the messages to the agent are `what`.
fn told(what: fn(&ClientMessage) -> bool, shell: &Entity<Shell>, cx: &mut VisualTestContext) -> usize {
    shell.read_with(cx, |s, cx| s.store.read(cx).sent.iter().filter(|m| what(m)).count())
}

// How often the agent was told to stop.
fn stops(shell: &Entity<Shell>, cx: &mut VisualTestContext) -> usize {
    told(|m| *m == ClientMessage::Interrupt, shell, cx)
}

// The key goes down and macOS repeats it until it is let go. As there, the event of a repeat does not say so.
fn hold(key: &'static str, cx: &mut VisualTestContext) {
    cx.simulate_keystrokes(key);
    let stroke = Keystroke::parse(key).unwrap();
    for _ in 0..5 {
        cx.update(|window, cx| {
            repeat::pretend(true);
            window.dispatch_keystroke(stroke.clone(), cx);
            repeat::pretend(false);
        });
        cx.run_until_parked();
    }
}

#[gpui_kit::test]
fn a_held_escape_closes_one_thing_and_a_new_press_stops_the_agent(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        crate::chat::init(cx);
    });
    let events = json!([
        { "kind": "user", "id": "u1", "text": "Go on", "at": 1 },
        { "kind": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "ls" }, "at": 2 },
    ]);
    let session = json!({ "id": "c1", "cwd": "/tmp/repo", "running": true });
    let init = json!({ "type": "init", "state": { "session": session, "events": events, "earlier": 0 } });
    tell(&shell, &init, cx);
    go(&shell, Page::Home, cx);
    go(&shell, Page::Chat, cx);
    let mut stopped = 0;
    for (opens, what) in [("alt-up", "line"), ("cmd-f", "find")] {
        cx.simulate_keystrokes(opens);
        assert_ne!(state(&shell, cx)[what], Value::Null, "{what}");
        hold("escape", cx);
        assert_eq!(state(&shell, cx)[what], Value::Null, "{what}");
        assert_eq!(stops(&shell, cx), stopped, "held on {what}");
        cx.simulate_keystrokes("escape");
        stopped += 1;
        assert_eq!(stops(&shell, cx), stopped, "pressed after {what}");
    }
    // Held in the box it stops once.
    hold("escape", cx);
    stopped += 1;
    assert_eq!(stops(&shell, cx), stopped, "held in the box");

    // From a line the keys go to the open request.
    let asks = json!({ "id": "p1", "kind": "permission", "toolName": "Bash", "title": "Can it run this command?",
        "input": { "command": "bun install" }, "canAlwaysAllow": true });
    tell(&shell, &json!({ "type": "pending", "request": asks }), cx);
    assert_eq!(state(&shell, cx)["box"]["focus"], Value::Null);
    cx.simulate_keystrokes("cmd-shift-space alt-up");
    assert_ne!(state(&shell, cx)["line"], Value::Null);
    hold("escape", cx);
    assert_eq!(state(&shell, cx)["box"]["focus"], Value::Null);
    assert_eq!(stops(&shell, cx), stopped, "held on a line over a request");
    cx.simulate_keystrokes("escape");
    stopped += 1;
    assert_eq!(stops(&shell, cx), stopped, "pressed on a request");
    hold("escape", cx);
    stopped += 1;
    assert_eq!(stops(&shell, cx), stopped, "held on a request");
}

#[gpui_kit::test]
fn a_held_key_ticks_one_task_and_still_moves_and_types(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        tasks::init(cx);
    });
    let names = ["Buy milk", "Buy tea", "Buy rice", "Buy salt", "Buy bread", "Buy jam"];
    let rows = add_tasks(&names, &shell, cx);
    go(&shell, Page::Tasks, cx);
    let done = |cx: &mut VisualTestContext| rows.iter().filter(|r| status(r, &shell, cx) == "done").count();
    let cursor = |cx: &mut VisualTestContext| state(&shell, cx)["tasks"]["cursor"].clone();
    cx.simulate_keystrokes("down");
    let first = cursor(cx);
    hold("down", cx);
    let last = cursor(cx);
    hold("up", cx);
    assert_eq!(cursor(cx), first);
    assert_ne!(last, first);
    hold("d", cx);
    assert_eq!(done(cx), 1);
    cx.simulate_keystrokes("d");
    assert_eq!(done(cx), 2);
    // The field that `n` opens does not get its repeats.
    hold("n", cx);
    assert_eq!(state(&shell, cx)["tasks"]["typed"], "");
    hold("z", cx);
    assert_eq!(state(&shell, cx)["tasks"]["typed"], "zzzzzz");
    hold("backspace", cx);
    assert_eq!(state(&shell, cx)["tasks"]["typed"], "");
}

#[gpui_kit::test]
fn a_held_key_approves_one_memory(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| {
        cx.bind_keys(bindings());
        memory::init(cx);
    });
    let proposal = |i: i64| {
        let row = new_fact(format!("p{i}"), &format!("Fact {i}"), None, "work", 1000 - i);
        Change::added("facts", row, json!({}))
    };
    let all: Vec<Change> = (1..=8).map(proposal).collect();
    let hub = shell.read_with(cx, |s, _| s.hub.clone());
    hub.update(cx, |h, cx| h.apply(&all, cx));
    go(&shell, Page::Memory, cx);
    let waiting = |cx: &mut VisualTestContext| {
        hub.read_with(cx, |h, _| {
            let rows = h.rows("facts").iter();
            rows.filter(|r| text(r, "state") == "proposed").count()
        })
    };
    for (key, left) in [("a", 7), ("r", 6)] {
        cx.executor().advance_clock(REST);
        hub.update(cx, |h, _| h.unsynced = None);
        hold(key, cx);
        assert_eq!(waiting(cx), left, "held {key}");
    }
}

#[gpui_kit::test]
fn a_held_shift_tab_in_the_box_changes_the_mode_once(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    go(&shell, Page::Home, cx);
    go(&shell, Page::Chat, cx);
    let modes = |cx: &mut VisualTestContext| told(|m| matches!(m, ClientMessage::SetPermissionMode { .. }), &shell, cx);
    hold("shift-tab", cx);
    assert_eq!(modes(cx), 1);
    cx.simulate_keystrokes("shift-tab");
    assert_eq!(modes(cx), 2);
}

#[gpui_kit::test]
fn a_held_enter_takes_the_command_and_a_new_press_sends_it(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    let commands = json!([{ "name": "review", "description": "Reads the changes" }]);
    let session = json!({ "id": "c1", "cwd": "/tmp/repo", "commands": commands });
    let init = json!({ "type": "init", "state": { "session": session, "events": [], "earlier": 0 } });
    tell(&shell, &init, cx);
    go(&shell, Page::Home, cx);
    go(&shell, Page::Chat, cx);
    let prompts = |cx: &mut VisualTestContext| told(|m| matches!(m, ClientMessage::Prompt { .. }), &shell, cx);
    cx.simulate_input("/rev");
    cx.run_until_parked();
    assert_eq!(state(&shell, cx)["box"]["suggestions"]["rows"], json!(["/review"]));
    hold("enter", cx);
    assert_eq!(prompts(cx), 0);
    assert_eq!(state(&shell, cx)["composer"], "/review ");
    // Lines are typed.
    hold("shift-enter", cx);
    assert_eq!(state(&shell, cx)["composer"], "/review \n\n\n\n\n\n");
    assert_eq!(prompts(cx), 0);
    cx.simulate_keystrokes("enter");
    assert_eq!(prompts(cx), 1);
}

#[gpui_kit::test]
fn a_held_enter_adds_lines_to_the_commit_message(cx: &mut TestAppContext) {
    let (shell, cx) = window(cx);
    cx.update(|_, cx| cx.bind_keys(bindings()));
    go(&shell, Page::Changes, cx);
    let message = shell.read_with(cx, |s, cx| s.workspace.read(cx).changes.read(cx).message_box());
    // The box shows once it has a text.
    cx.update(|window, cx| message.update(cx, |m, cx| m.set_value("Fix", window, cx)));
    cx.run_until_parked();
    cx.update(|window, cx| message.update(cx, |m, cx| m.focus(window, cx)));
    hold("enter", cx);
    let typed = state(&shell, cx)["changes"]["message"].clone();
    assert_eq!(typed.as_str().unwrap().matches('\n').count(), 6, "{typed}");
}
