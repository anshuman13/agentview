use std::time::{Duration, Instant};

use gpui_kit::prelude::*;
use gpui_kit::{Entity, TestAppContext, VisualTestContext, WindowAppearance, div};
use serde_json::json;

use super::rules::{
    Kind, SetupRow, SignIn, Step, after_code, due, looked, settings_group, shown, started, where_to_open,
};
use super::{Setup, Signing};
use crate::net::{Api, local};
use crate::shell::frames::Frames;
use crate::shell::wake;
use crate::sidebar::Page;
use crate::theme::Theme;

fn rows() -> Vec<SetupRow> {
    serde_json::from_value(json!([
        { "id": "hub", "state": "ok", "text": "The hub answers" },
        { "id": "codex", "state": "expired", "text": "Codex is signed out",
          "action": { "label": "Sign in", "kind": "signin", "value": "codex" } },
        { "id": "new", "state": "missing", "text": "Something new",
          "action": { "label": "Do it", "kind": "later", "value": "" } },
    ]))
    .unwrap()
}

fn reply(v: serde_json::Value) -> Result<SignIn, String> {
    Ok(serde_json::from_value(v).unwrap())
}

#[test]
fn only_rows_that_are_not_ok_show() {
    let kinds: Vec<Kind> = shown(rows()).into_iter().map(|r| r.action.unwrap().kind).collect();
    assert_eq!(kinds, [Kind::SignIn, Kind::Unknown]);
}

#[test]
fn a_read_waits_for_a_minute() {
    let last = Instant::now();
    assert!(due(None, last));
    assert!(!due(Some(last), last + Duration::from_secs(59)));
    assert!(due(Some(last), last + Duration::from_secs(60)));
}

#[test]
fn a_sign_in_asks_for_what_its_page_needs() {
    let url = "https://example.com/a";
    let paste = json!({ "id": "claude:alt", "slot": "Work", "state": "waiting", "paste": true, "url": url });
    let typed = json!({ "id": "codex", "state": "waiting", "paste": false, "url": url, "userCode": "AB-12" });
    assert_eq!(
        started(reply(paste.clone())),
        Step::Paste {
            url: url.into(),
            slot: Some("Work".into())
        }
    );
    assert_eq!(
        started(reply(typed.clone())),
        Step::Type {
            url: url.into(),
            code: "AB-12".into()
        }
    );
    let odd = json!({ "state": "waiting", "paste": true, "url": "file:///etc/hosts" });
    assert!(matches!(started(reply(odd)), Step::Failed(_)));

    // The code did not take it, though the CLI still waits.
    assert!(matches!(after_code(reply(paste)), Step::Failed(_)));
    assert_eq!(after_code(reply(json!({ "state": "done" }))), Step::Done);

    // Coming back too early, or while the server is away, keeps the code on screen.
    assert_eq!(looked(reply(typed)), None);
    assert_eq!(looked(Err("Not connected to the server".into())), None);
    assert!(matches!(looked(Err("No sign-in".into())), Some(Step::Failed(_))));
    let failed = json!({ "state": "failed", "error": "Expired" });
    assert_eq!(looked(reply(failed)), Some(Step::Failed("Expired".into())));
}

#[test]
fn a_claude_link_names_the_browser_to_use() {
    assert_eq!(
        where_to_open(Some("Work")),
        "Open it in the browser or private window that has your Work account"
    );
    assert!(where_to_open(None).ends_with("has this account"));
    assert_eq!([settings_group("models"), settings_group("macs")], ["Models", "Macs"]);
}

struct Root(Entity<Setup>, Frames);

impl Render for Root {
    fn render(&mut self, _: &mut gpui_kit::Window, _: &mut Context<Self>) -> impl IntoElement {
        self.1.wrap(div().size_full().child(self.0.clone()))
    }
}

fn bench(cx: &mut TestAppContext) -> (Entity<Setup>, Frames, &mut VisualTestContext) {
    cx.executor().allow_parking();
    let frames = Frames::default();
    cx.update(|cx| {
        gpui_kit::init(cx);
        Theme::follow(WindowAppearance::Dark, cx);
        cx.set_global(frames.clone());
    });
    let f = frames.clone();
    let (root, cx) =
        cx.add_window_view(move |window, cx| Root(cx.new(|cx| Setup::new(Api::new(local()), window, cx)), f));
    let setup = root.read_with(cx, |r, _| r.0.clone());
    (setup, frames, cx)
}

#[gpui_kit::test]
fn it_is_read_in_view_and_once_a_minute(cx: &mut TestAppContext) {
    let (setup, _, cx) = bench(cx);
    let mut reads = |act: &dyn Fn(&mut gpui_kit::App)| {
        cx.update(|_, cx| act(cx));
        cx.run_until_parked();
        let n = setup.read_with(cx, |s, _| s.reads);
        cx.executor().advance_clock(Duration::from_secs(20));
        n
    };
    // A chat with messages, then Home, away and back within the minute, and back after it.
    assert_eq!(reads(&|cx| wake::stand(true, true, cx)), 0);
    assert_eq!(reads(&|cx| wake::showing(Page::Home, None, cx)), 1);
    assert_eq!(reads(&|cx| wake::stand(true, false, cx)), 1);
    assert_eq!(reads(&|cx| wake::stand(true, true, cx)), 1);
    assert_eq!(reads(&|cx| wake::stand(true, false, cx)), 1);
    assert_eq!(reads(&|cx| wake::stand(true, true, cx)), 2);
    // Nothing runs on its own.
    assert_eq!(reads(&|_| {}), 2);
    assert_eq!(reads(&|_| {}), 2);
    assert_eq!(reads(&|_| {}), 2);
    assert_eq!(reads(&|cx| wake::showing(Page::Chat, None, cx)), 2);
    let s = setup.clone();
    assert_eq!(reads(&move |cx| s.update(cx, |s, cx| s.set_empty_chat(true, cx))), 3);
}

#[gpui_kit::test]
fn the_same_rows_draw_nothing(cx: &mut TestAppContext) {
    let (setup, frames, cx) = bench(cx);
    let mut drew = |act: &dyn Fn(&mut Setup, &mut Context<Setup>)| {
        setup.update(cx, |s, cx| act(s, cx));
        cx.run_until_parked();
        cx.update(|window, cx| window.simulate_next_frame(cx));
        cx.run_until_parked();
        frames.take()["drew"]["setup"].as_u64().unwrap_or(0)
    };
    assert!(drew(&|s, cx| s.took(Ok(rows()), cx)) > 0);
    drew(&|_, _| {});
    assert_eq!(drew(&|s, cx| s.took(Ok(rows()), cx)), 0);
    assert_eq!(drew(&|s, cx| s.took(Err("Not connected".into()), cx)), 0);
    setup.read_with(cx, |s, _| assert_eq!(s.rows.len(), 2));
}

#[gpui_kit::test]
fn a_cancelled_sign_in_does_not_come_back(cx: &mut TestAppContext) {
    let (setup, _, cx) = bench(cx);
    setup.update(cx, |s, cx| {
        s.signing = Some(Signing {
            id: "codex".into(),
            step: Step::Type {
                url: "https://example.com".into(),
                code: "AB-12".into(),
            },
            not_yet: false,
            copied: false,
        });
        let late = |_: &Api, _: &str| reply(json!({ "state": "done" }));
        s.ask("codex", Step::Checking, late, cx, |_, r, _| looked(r));
        s.cancel(cx);
    });
    cx.run_until_parked();
    setup.read_with(cx, |s, _| assert!(s.signing.is_none() && s.reads == 0));
}
