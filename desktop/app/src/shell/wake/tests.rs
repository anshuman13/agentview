use std::cell::Cell;
use std::path::Path;
use std::rc::Rc;
use std::time::{Duration, Instant};

use gpui_kit::{App, AppContext, Entity, TestAppContext};

use super::{Every, Place, SECOND, Scope, Ticking, every, set, showing, ticking, wait};
use crate::sidebar::{Page, View};

const MINUTE: Duration = Duration::from_secs(60);

#[test]
fn a_timer_runs_only_while_its_scope_shows() {
    let t0 = Instant::now();
    let now = t0 + SECOND * 10;
    let at = |visible, active| Place {
        visible,
        active,
        page: Page::Tasks,
        panel: Some(View::Workspace),
        chat: false,
        shown: Some(t0),
    };
    let wait = |p: Place, scope| p.wait(scope, Some(t0), MINUTE, now);
    let left = Some(SECOND * 50);
    let front = at(true, true);
    assert_eq!(wait(front, Scope::Window), left);
    assert_eq!(wait(front, Scope::Page(Page::Tasks)), left);
    assert_eq!(wait(front, Scope::Page(Page::Home)), None);
    assert_eq!(wait(front, Scope::Panel(View::Workspace)), left);
    assert_eq!(wait(front, Scope::Panel(View::Sessions)), None);
    let behind = at(true, false);
    assert_eq!(wait(behind, Scope::Clock), left);
    assert_eq!(wait(behind, Scope::Window), None);
    assert_eq!(wait(behind, Scope::Page(Page::Tasks)), None);
    assert_eq!(wait(at(false, false), Scope::Clock), None);
    assert_eq!(wait(at(false, true), Scope::Window), None);
    // Overdue, never run, and shown again since the last run: at once.
    let now_due = Some(Duration::ZERO);
    assert_eq!(front.wait(Scope::Window, Some(t0), SECOND, now), now_due);
    assert_eq!(front.wait(Scope::Window, None, MINUTE, now), now_due);
    let again = Place {
        shown: Some(now),
        ..behind
    };
    assert_eq!(again.wait(Scope::Window, Some(t0), MINUTE, now), now_due);
    assert_eq!(again.wait(Scope::Page(Page::Home), Some(t0), MINUTE, now), None);
}

#[test]
fn a_chat_is_watched_only_on_screen_in_the_front_window() {
    let watched = |visible, active, chat| {
        let page = if chat { Page::Chat } else { Page::Home };
        let (panel, shown) = (None, None);
        Place {
            visible,
            active,
            page,
            panel,
            chat,
            shown,
        }
        .watches()
    };
    assert!(watched(true, true, true));
    assert!(!watched(true, false, true), "behind another window");
    assert!(!watched(false, true, true), "hidden");
    assert!(!watched(true, true, false), "covered by a page");
}

#[derive(Default)]
struct Owner {
    ran: usize,
    every: Option<Entity<Every>>,
    clocks: Vec<Ticking>,
}

fn front(cx: &mut App) {
    set(cx, |p| (p.visible, p.active) = (true, true));
}

fn pass(cx: &mut TestAppContext, d: Duration) {
    // In steps, as each timer sets the next one when it fires.
    for _ in 0..d.as_secs() {
        cx.executor().advance_clock(SECOND);
        cx.run_until_parked();
    }
}

#[gpui_kit::test]
fn a_poll_stops_out_of_sight_and_catches_up_once(cx: &mut TestAppContext) {
    let owner = cx.new(|cx| Owner {
        every: Some(every(MINUTE, Scope::Page(Page::Board), cx, |o: &mut Owner, _| {
            o.ran += 1
        })),
        ..Owner::default()
    });
    let ran = |cx: &mut TestAppContext| {
        cx.run_until_parked();
        owner.read_with(cx, |o, _| o.ran)
    };
    cx.update(front);
    assert_eq!(ran(cx), 0);
    cx.update(|cx| showing(Page::Board, None, cx));
    assert_eq!(ran(cx), 1);
    pass(cx, MINUTE * 2);
    assert_eq!(ran(cx), 3);
    // Behind another window, then hidden: nothing, and once when it shows.
    cx.update(|cx| set(cx, |p| p.active = false));
    pass(cx, MINUTE * 5);
    assert_eq!(ran(cx), 3);
    cx.update(|cx| set(cx, |p| p.visible = false));
    pass(cx, MINUTE * 5);
    assert_eq!(ran(cx), 3);
    cx.update(|cx| set(cx, |p| p.visible = true));
    assert_eq!(ran(cx), 4);
    pass(cx, MINUTE * 2);
    assert_eq!(ran(cx), 4);
    cx.update(front);
    assert_eq!(ran(cx), 5);
    // Another page, and back within the period.
    cx.update(|cx| showing(Page::Home, None, cx));
    cx.update(|cx| showing(Page::Board, None, cx));
    assert_eq!(ran(cx), 5);
    owner.update(cx, |o, cx| o.every.as_ref().unwrap().update(cx, |e, cx| e.due(cx)));
    assert_eq!(ran(cx), 6);
    owner.update(cx, |o, _| o.every = None);
    pass(cx, MINUTE * 2);
    assert_eq!(ran(cx), 6);
}

#[gpui_kit::test]
fn all_clocks_share_one_tick(cx: &mut TestAppContext) {
    cx.update(front);
    let owner = cx.new(|cx| {
        let clocks = (0..2).map(|_| ticking(cx, |o: &mut Owner, _| o.ran += 1)).collect();
        Owner {
            clocks,
            ..Owner::default()
        }
    });
    cx.run_until_parked();
    let from = owner.read_with(cx, |o, _| o.ran);
    let ticker = cx.update(|cx| cx.global::<super::Wake>().ticker.clone());
    pass(cx, SECOND * 5);
    assert_eq!(owner.read_with(cx, |o, _| o.ran), from + 10);
    owner.read_with(cx, |o, _| {
        assert!(o.clocks.iter().all(|c| c._ticker.entity_id() == ticker.entity_id()));
    });
    owner.update(cx, |o, _| o.clocks.clear());
    cx.run_until_parked();
    assert!(ticker.upgrade().is_none(), "the tick goes on with no clock");
}

#[gpui_kit::test]
fn asking_again_waits_for_the_page(cx: &mut TestAppContext) {
    cx.update(front);
    let done = Rc::new(Cell::new(false));
    let set_done = done.clone();
    cx.spawn(async move |mut cx| {
        wait(SECOND * 5, Scope::Page(Page::Travel), &mut cx).await;
        set_done.set(true);
    })
    .detach();
    pass(cx, MINUTE);
    assert!(!done.get());
    cx.update(|cx| showing(Page::Travel, None, cx));
    cx.run_until_parked();
    assert!(done.get());
}

fn indent(line: &str) -> usize {
    line.len() - line.trim_start().len()
}

// What `src` has that wakes the app again and again.
fn repeats(src: &str) -> Vec<String> {
    let code: Vec<&str> = src
        .lines()
        .take_while(|l| l.trim() != "#[cfg(test)]")
        .filter(|l| !l.trim_start().starts_with("//") && !l.trim().is_empty())
        .collect();
    let mut out = Vec::new();
    for (i, line) in code.iter().enumerate() {
        if [
            "request_animation_frame(",
            ".with_animation(",
            ".repeat()",
            "Spinner::new",
            "Skeleton::new",
        ]
        .iter()
        .any(|a| line.contains(a))
        {
            out.push(line.trim().to_owned());
        }
        if !line.contains(".timer(") {
            continue;
        }
        // The blocks around the timer, up to its function: a loop, or a call of that function after the timer.
        let mut depth = indent(line);
        for (j, above) in code[..i].iter().enumerate().rev() {
            if indent(above) >= depth {
                continue;
            }
            depth = indent(above);
            let t = above.trim_start();
            let looped = ["loop {", "while ", "for "].iter().any(|l| t.starts_with(l));
            let name = t
                .split_once("fn ")
                .map(|(_, n)| n.split(['(', '<']).next().unwrap_or_default());
            let again = name.is_some_and(|n| {
                code[j + 1..]
                    .iter()
                    .take_while(|l| indent(l) > depth || !l.trim_start().starts_with('}'))
                    .skip(i - j)
                    .any(|l| l.contains(&format!(".{n}(")))
            });
            if looped || again {
                out.push(line.trim().to_owned());
            }
            if looped || name.is_some() {
                break;
            }
        }
    }
    out
}

fn sources(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    for f in std::fs::read_dir(dir).unwrap() {
        let p = f.unwrap().path();
        if p.is_dir() {
            sources(&p, out);
        } else if p.extension().is_some_and(|e| e == "rs") && p.file_name().is_some_and(|n| n != "tests.rs") {
            out.push(p);
        }
    }
}

#[test]
fn only_this_module_repeats() {
    let looped = "fn poll() {\n    loop {\n        cx.background_executor()\n            .timer(D)\n            .await;\n    }\n}";
    let again = "    fn load(&mut self) {\n        cx.spawn(async {\n            x.timer(D).await;\n            t.load(cx);\n        });\n    }";
    let once = "    fn save(&mut self) {\n        x.timer(D).await;\n        t.write();\n    }\n    fn other(&mut self) {\n        t.save(cx);\n    }";
    assert_eq!(repeats(looped).len(), 1);
    assert_eq!(repeats(again).len(), 1);
    assert_eq!(repeats(once), Vec::<String>::new());
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    sources(&src, &mut files);
    assert!(files.len() > 50);
    let found: Vec<String> = files
        .iter()
        .filter(|p| !p.ends_with("shell/wake.rs"))
        .flat_map(|p| {
            let at = p.strip_prefix(&src).unwrap().display().to_string();
            repeats(&std::fs::read_to_string(p).unwrap())
                .into_iter()
                .map(move |l| format!("{at}: {l}"))
        })
        .collect();
    assert!(
        found.is_empty(),
        "repeat through shell/wake.rs instead:\n{}",
        found.join("\n")
    );
}
