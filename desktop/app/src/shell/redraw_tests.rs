// What a frame draws again: the window's parts laid out as the shell does, fed messages, and the renders counted.
use std::time::Duration;

use gpui_kit::prelude::*;
use gpui_kit::{
    AppContext, Context, Entity, IntoElement, Render, ScrollDelta, ScrollEvent, StyleRefinement, Subscription,
    TestAppContext, VisualTestContext, Window, WindowAppearance, div, point, px,
};
use serde_json::{Value, json};

use super::frames::Frames;
use super::open_file_tests::NOWHERE;
use super::statusbar::{self, StatusBar};
use super::titlebar::{self, TitleBar};
use super::wake;
use crate::chat::Transcript;
use crate::net::{Api, StreamEvent};
use crate::protocol::parse_message;
use crate::settings::Settings;
use crate::settings::prefs::{self, Prefs};
use crate::sidebar::Sidebar;
use crate::store::{Changed, Drafts, Store};
use crate::theme::Theme;

struct Root {
    titlebar: Entity<TitleBar>,
    sidebar: Entity<Sidebar>,
    transcript: Entity<Transcript>,
    statusbar: Entity<StatusBar>,
    frames: Frames,
    // How often the store said that something changed.
    words: usize,
    _sub: Subscription,
}

impl Render for Root {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let wide = window.viewport_size().width;
        let side = self.sidebar.read(cx).width(wide);
        let room = wide - side;
        self.transcript.update(cx, |t, _| t.room = room);
        let fixed = || StyleRefinement::default().flex_none();
        let content = div()
            .flex()
            .flex_col()
            .size_full()
            .child(self.titlebar.clone().cached(fixed().w_full().h(titlebar::H)))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .child(self.sidebar.clone().cached(fixed().w(side).h_full()))
                    .child(div().flex_1().min_w_0().h_full().child(self.transcript.clone())),
            )
            .child(self.statusbar.clone().cached(fixed().w_full().h(statusbar::H)));
        self.frames.wrap(content)
    }
}

struct Bench<'a> {
    cx: &'a mut VisualTestContext,
    store: Entity<Store>,
    root: Entity<Root>,
    frames: Frames,
    dir: std::path::PathBuf,
}

impl<'a> Bench<'a> {
    // A running chat with a page of text, at rest.
    fn new(cx: &'a mut TestAppContext) -> Self {
        cx.executor().allow_parking();
        let frames = Frames::default();
        let store = cx.update(|cx| {
            gpui_kit::init(cx);
            prefs::apply(Prefs::default(), cx);
            Theme::follow(WindowAppearance::Dark, cx);
            cx.set_global(frames.clone());
            wake::stand(true, true, cx);
            Store::connect(Api::new(NOWHERE), "", cx)
        });
        let (s, f) = (store.clone(), frames.clone());
        let dir = std::env::temp_dir().join(format!("agentview-redraws-{}", uuid::Uuid::new_v4()));
        let kept = dir.clone();
        let (root, cx) = cx.add_window_view(move |window, cx| {
            let sidebar = cx.new(|cx| Sidebar::new(s.clone(), window, cx));
            let drafts = cx.new(|_| Drafts::open(&dir));
            let transcript = cx.new(|cx| Transcript::new(s.clone(), drafts, window, cx));
            let (build, setup) = (transcript.read(cx).build(), transcript.read(cx).setup.clone());
            let settings = cx.new(|cx| Settings::new(s.read(cx).api(), setup, dir.clone(), window, cx));
            let parts = (sidebar.clone(), build, settings);
            Root {
                words: 0,
                _sub: cx.subscribe(&s, |r: &mut Root, _, _: &Changed, _| r.words += 1),
                titlebar: cx.new(|cx| TitleBar::new(&s, cx)),
                statusbar: cx.new(|cx| StatusBar::new(s.clone(), parts, window, cx)),
                transcript,
                sidebar,
                frames: f,
            }
        });
        let mut bench = Self {
            cx,
            store,
            root,
            frames,
            dir: kept,
        };
        let now = jiff::Timestamp::now().as_millisecond();
        let events: Vec<Value> = (0..40)
            .map(|i| reply(i, "A line of text.\n\nAnother line of text."))
            .collect();
        bench.say(&json!({ "type": "init", "state": {
            "session": {
                "id": "c1", "cwd": "/tmp/repo", "running": true, "turn": { "startedAt": now, "tokens": 0 },
            },
            "events": events, "earlier": 0,
        } }));
        bench.pass(3000);
        bench.frames.take();
        bench
    }

    fn say(&mut self, msg: &Value) {
        let msg = parse_message(&msg.to_string()).expect("message");
        self.store
            .update(self.cx, |s, cx| s.take(StreamEvent::Message(Box::new(msg)), cx));
        self.cx.run_until_parked();
    }

    // Lets the clock run, with the display's frames in between.
    fn pass(&mut self, ms: u64) {
        for _ in 0..ms / 10 {
            self.cx.executor().advance_clock(Duration::from_millis(10));
            self.cx.run_until_parked();
            self.cx.update(|window, cx| window.simulate_next_frame(cx));
            self.cx.run_until_parked();
        }
    }

    // The frames since the last call and how often each view was drawn in them.
    fn drew(&mut self) -> (u64, Value) {
        let v = self.frames.take();
        (v["frames"].as_u64().unwrap(), v["drew"].clone())
    }
}

fn reply(id: usize, text: &str) -> Value {
    json!({ "kind": "assistant", "id": format!("a{id}"), "text": text, "streaming": true, "at": id })
}

fn append(offset: usize, text: &str) -> Value {
    json!({ "type": "append", "id": "a39", "offset": offset, "text": text })
}

const HELD: usize = "A line of text.\n\nAnother line of text.".len();

#[gpui_kit::test]
fn a_tick_draws_only_the_clocks(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    b.pass(5000);
    let (frames, drew) = b.drew();
    assert_eq!(frames, 5);
    assert_eq!(drew, json!({ "working": 5, "statusbar": 5 }));
}

#[gpui_kit::test]
fn an_append_draws_its_row_and_no_other(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    b.say(&append(HELD, " More."));
    let (frames, drew) = b.drew();
    assert!((1..=2).contains(&frames), "{frames} frames");
    assert!(drew["row"].as_u64().is_some_and(|n| n <= 2), "{drew}");
    b.pass(200);
    b.drew();
    // A new line moves the rows above it, and GPUI draws what moved again.
    b.say(&append(HELD + 6, "\n\nA new paragraph."));
    for _ in 0..50 {
        // The scrollbar's fade runs on the real clock.
        std::thread::sleep(Duration::from_millis(8));
        b.cx.update(|window, cx| window.simulate_next_frame(cx));
        b.cx.run_until_parked();
    }
    let (frames, drew) = b.drew();
    assert!((1..=2).contains(&frames), "{frames} frames");
    for other in ["sidebar", "titlebar", "statusbar", "composer"] {
        assert!(drew[other].is_null(), "{drew}");
    }
}

#[gpui_kit::test]
fn a_streamed_reply_draws_ten_times_a_second(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    let mut held = HELD;
    for i in 0..60 {
        let more = if i % 7 == 0 { "\n\nmore" } else { " more" };
        b.say(&append(held, more));
        held += more.len();
        b.pass(50);
    }
    let (frames, drew) = b.drew();
    // Three seconds: ten a second, the three ticks and the first append.
    assert!((25..=34).contains(&frames), "{frames} frames");
    assert!(drew["sidebar"].is_null() && drew["composer"].is_null(), "{drew}");
    b.store.read_with(b.cx, |s, _| assert!(s.chats.at_latest));
}

#[gpui_kit::test]
fn a_window_behind_another_draws_once_a_second(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    b.cx.update(|_, cx| wake::stand(true, false, cx));
    b.pass(1000);
    let from = b.root.read_with(b.cx, |r, _| r.words);
    let mut held = HELD;
    for _ in 0..100 {
        b.say(&append(held, " more"));
        held += 5;
        b.pass(50);
    }
    let words = b.root.read_with(b.cx, |r, _| r.words) - from;
    assert!((4..=6).contains(&words), "{words} redraws for content in 5 s");
}

#[gpui_kit::test]
fn a_hidden_window_draws_nothing_and_catches_up(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    b.cx.update(|_, cx| wake::stand(false, false, cx));
    b.drew();
    b.say(&append(HELD, "\n\nUnseen."));
    b.say(&json!({ "type": "event", "event": reply(40, "Also unseen.") }));
    b.pass(5000);
    assert_eq!(b.drew().0, 0);
    b.cx.update(|_, cx| wake::stand(true, true, cx));
    b.pass(500);
    let (frames, drew) = b.drew();
    assert!((1..=3).contains(&frames), "{frames} frames");
    assert!(drew["row"].as_u64().is_some_and(|n| n >= 2), "{drew}");
    b.root
        .read_with(b.cx, |r, cx| assert_eq!(r.transcript.read(cx).row_count(), 41));
}

#[gpui_kit::test]
fn keys_pick_a_command_and_step_through_prompts(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    let commands = json!([{ "name": "review", "description": "" }, { "name": "rewind", "description": "" }]);
    b.say(&json!({ "type": "session", "session": { "id": "c1", "commands": commands } }));
    b.say(&json!({ "type": "event", "event": { "id": "p1", "kind": "user", "text": "Sent before", "at": 1 } }));
    b.pass(500);
    let composer = b.root.read_with(b.cx, |r, cx| r.transcript.read(cx).composer.clone());
    b.cx.update(|window, cx| composer.update(cx, |c, cx| c.focus(window, cx)));
    b.cx.run_until_parked();
    let mut keys = |keys: &str| {
        b.cx.simulate_keystrokes(keys);
        b.cx.run_until_parked();
        b.cx.update(|window, cx| {
            let c = composer.read(cx);
            (c.text(cx), c.box_state(window, cx)["suggestions"]["picked"].as_u64())
        })
    };
    assert_eq!(keys("/ r e"), ("/re".into(), Some(0)));
    assert_eq!(keys("down"), ("/re".into(), Some(1)));
    assert_eq!(keys("up up"), ("/re".into(), Some(1)));
    assert_eq!(keys("escape"), ("/re".into(), None));
    assert_eq!(keys("v"), ("/rev".into(), Some(0)));
    assert_eq!(keys("tab"), ("/review ".into(), None));
    assert_eq!(keys("cmd-a backspace up"), ("Sent before".into(), None));
    assert_eq!(keys("down"), (String::new(), None));
}

#[gpui_kit::test]
fn a_recalled_command_does_not_stop_the_stepping(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    let commands = json!([{ "name": "review", "description": "" }, { "name": "rewind", "description": "" }]);
    b.say(&json!({ "type": "session", "session": { "id": "c1", "commands": commands } }));
    for (id, text) in [("p1", "Sent before"), ("p2", "/re"), ("p3", "Sent last")] {
        b.say(&json!({ "type": "event", "event": { "id": id, "kind": "user", "text": text, "at": 1 } }));
    }
    b.pass(500);
    let composer = b.root.read_with(b.cx, |r, cx| r.transcript.read(cx).composer.clone());
    b.cx.update(|window, cx| composer.update(cx, |c, cx| c.focus(window, cx)));
    b.cx.run_until_parked();
    let mut keys = |keys: &str| {
        b.cx.simulate_keystrokes(keys);
        b.cx.run_until_parked();
        b.cx.update(|window, cx| {
            let c = composer.read(cx);
            (c.text(cx), c.box_state(window, cx)["suggestions"]["picked"].as_u64())
        })
    };
    assert_eq!(keys("up up"), ("/re".into(), None));
    assert_eq!(keys("up"), ("Sent before".into(), None));
    assert_eq!(keys("down"), ("/re".into(), None));
    assert_eq!(keys("v"), ("/rev".into(), Some(0)));
}

#[gpui_kit::test]
fn tab_goes_from_the_text_to_each_control(cx: &mut TestAppContext) {
    let b = Bench::new(cx);
    let composer = b.root.read_with(b.cx, |r, cx| r.transcript.read(cx).composer.clone());
    let state = |cx: &mut VisualTestContext| cx.update(|window, cx| composer.read(cx).box_state(window, cx));
    b.cx.update(|window, cx| composer.update(cx, |c, cx| c.focus(window, cx)));
    b.cx.run_until_parked();
    assert_eq!(state(b.cx)["focus"], "text");
    for control in ["mode", "model", "attach", "voice", "send"] {
        // The kit's own root, which this window lacks, does it from a control.
        match control {
            "mode" => b.cx.simulate_keystrokes("tab"),
            _ => b.cx.update(|window, cx| window.focus_next(cx)),
        }
        b.cx.run_until_parked();
        assert_eq!(state(b.cx)["focus"], control);
    }
    assert_eq!(composer.read_with(b.cx, |c, cx| c.text(cx)), "");
}

#[gpui_kit::test]
fn the_build_draws_only_for_what_it_shows(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    let started = jiff::Timestamp::now().as_millisecond() - 3_600_000;
    let runs = |progress: &str| {
        json!({ "type": "runs", "runs": [{
            "id": "r1", "kind": "build", "chatId": "c1", "state": "running", "why": "", "phase": "task",
            "spec": "a.md", "specAt": 1.5, "startedAt": started, "progress": progress,
        }] })
    };
    b.say(&runs("0 of 1"));
    let build = b.root.read_with(b.cx, |r, cx| r.transcript.read(cx).build());
    let took = |b: &mut Bench, merged: u32| {
        let got = json!({
            "lanes": [{ "title": "", "tasks": [{ "n": 1, "text": "One", "state": "waiting" }] }],
            "merged": merged, "total": 1,
        });
        build.update(b.cx, |f, cx| f.took(Ok(serde_json::from_value(got).unwrap()), cx));
        b.pass(500);
        b.drew().1
    };
    // Closed, only its line above the box draws.
    let drew = took(&mut b, 0);
    assert!(
        drew["build line"].as_u64() > Some(0) && drew["build"].is_null(),
        "{drew}"
    );
    build.update(b.cx, |f, cx| f.toggle(cx));
    b.say(&append(HELD, " More."));
    b.pass(1000);
    assert!(b.drew().1["build"].as_u64() > Some(0));
    // Open at rest: the ticks and what the chat says do not draw it.
    b.say(&runs("0 of 1"));
    b.say(&append(HELD + 6, " More."));
    b.say(&json!({ "type": "session", "session": { "id": "c1", "context": 5 } }));
    b.pass(3000);
    let (_, drew) = b.drew();
    assert!(drew["build"].is_null() && drew["build line"].is_null(), "{drew}");
    let drew = took(&mut b, 1);
    assert!(drew["build"].as_u64() > Some(0), "{drew}");
}

#[gpui_kit::test]
fn a_question_of_a_build_is_answered_in_one_place(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    b.say(&json!({ "type": "runs", "runs": [{
        "id": "r1", "kind": "build", "chatId": "c1", "state": "paused", "why": "waiting for your approval",
        "phase": "task", "spec": "a.md",
    }] }));
    b.say(&json!({ "type": "pending", "request": {
        "id": "p1", "kind": "permission", "toolName": "Bash", "title": "Can it run this command?", "input": { "command": "ls" },
    } }));
    let build = b.root.read_with(b.cx, |r, cx| r.transcript.read(cx).build());
    let got = json!({
        "lanes": [{ "title": "", "tasks": [{ "n": 1, "text": "One", "state": "blocked", "needs": true }] }],
        "merged": 0, "total": 1,
    });
    build.update(b.cx, |f, cx| f.took(Ok(serde_json::from_value(got).unwrap()), cx));
    b.pass(500);
    // The left edge of Allow, which only one place draws: the chat's column or the list right of it.
    let allow = |b: &mut Bench| b.cx.debug_bounds("ask-Allow").map(|r| f32::from(r.left()));
    let closed = allow(&mut b).expect("in the chat");
    build.update(b.cx, |f, cx| f.toggle(cx));
    b.pass(500);
    let open = allow(&mut b).expect("in the list");
    assert!(open > closed, "{open} {closed}");
    let task = b.cx.debug_bounds("build-task-1").expect("listed").center();
    b.cx.simulate_click(task, gpui_kit::Modifiers::default());
    b.pass(500);
    assert_eq!(allow(&mut b), Some(open), "on a task's page too");
}

#[gpui_kit::test]
fn a_chat_opens_where_it_was_left(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    let show = |b: &mut Bench, id: &str| {
        let events: Vec<Value> = (0..40)
            .map(|i| reply(i, "A line of text.\n\nAnother line of text."))
            .collect();
        b.say(&json!({ "type": "init", "state": {
            "session": { "id": id, "cwd": "/tmp/repo", "running": true }, "events": events, "earlier": 0,
        } }));
        b.pass(500);
    };
    let top = |b: &mut Bench| b.root.read_with(b.cx, |r, cx| r.transcript.read(cx).top(cx));
    assert_eq!(top(&mut b), None);
    b.cx.simulate_event(ScrollEvent {
        position: point(px(900.), px(300.)),
        delta: ScrollDelta::Pixels(point(px(0.), px(700.))),
        ..Default::default()
    });
    b.pass(500);
    let left = top(&mut b);
    assert!(left.is_some());
    show(&mut b, "c2");
    assert_eq!(top(&mut b), None);
    show(&mut b, "c1");
    assert_eq!(top(&mut b), left);
    // The app starts again on the same files.
    let (store, dir) = (b.store.clone(), b.dir.clone());
    std::fs::create_dir(&dir).unwrap();
    let root = b.root.clone();
    b.cx.update(|window, cx| {
        root.read(cx).transcript.clone().update(cx, |t, cx| t.save_place(cx));
        let drafts = cx.new(|_| Drafts::open(&dir));
        let again = cx.new(|cx| Transcript::new(store, drafts, window, cx));
        root.update(cx, |r, cx| {
            r.transcript = again;
            cx.notify();
        });
    });
    b.pass(500);
    assert_eq!(top(&mut b), left);
    std::fs::remove_dir_all(&b.dir).unwrap();
    show(&mut b, "c2");
    assert_eq!(top(&mut b), None);
}

#[gpui_kit::test]
fn a_chat_opens_at_the_reply_that_came_since(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    let long = "A line of text.\n\n".repeat(100);
    let show = |b: &mut Bench, id: &str, text: &str| {
        let ask = json!({ "kind": "user", "id": "u1", "text": "go", "at": 1 });
        let step = json!({ "kind": "tool_use", "id": "s1", "name": "mcp__agentview__set_status",
            "input": { "text": "Working", "done": "Price list" }, "at": 2 });
        let said = json!({ "kind": "assistant", "id": "a1", "text": text, "at": 3 });
        b.say(&json!({ "type": "init", "state": {
            "session": { "id": id, "cwd": "/tmp/repo", "running": false }, "events": [ask, step, said], "earlier": 0,
        } }));
        b.pass(500);
    };
    let top = |b: &mut Bench| b.root.read_with(b.cx, |r, cx| r.transcript.read(cx).top(cx));
    show(&mut b, "c2", &long);
    assert_eq!(top(&mut b), Some(("a1".to_owned(), px(0.))));
    // All of it is on screen, with what was finished under it.
    show(&mut b, "c3", "Done.");
    assert_eq!(top(&mut b), None);
    assert!(b.cx.debug_bounds("all-work").is_some());
}

#[gpui_kit::test]
fn retry_shows_only_on_the_last_failed_turn(cx: &mut TestAppContext) {
    let mut b = Bench::new(cx);
    let retry = |b: &mut Bench| {
        b.root
            .read_with(b.cx, |r, cx| r.transcript.read(cx).retry_on().map(str::to_owned))
    };
    let live = |failed: bool| json!({ "type": "live", "chats": [{ "id": "c1", "failed": failed }] });
    b.say(&json!({ "type": "event", "event": {
        "kind": "result", "id": "r1", "text": "Request failed", "isError": true, "at": 100,
    } }));
    b.say(&json!({ "type": "session", "session": { "id": "c1", "running": false } }));
    b.pass(500);
    // A build that waits to try again is not failed.
    assert_eq!(retry(&mut b), None);
    b.say(&live(true));
    b.pass(500);
    assert_eq!(retry(&mut b).as_deref(), Some("r1"));
    b.say(&json!({ "type": "event", "event": { "kind": "user", "id": "u9", "text": "Again", "at": 101 } }));
    b.pass(500);
    assert_eq!(retry(&mut b), None);
}
