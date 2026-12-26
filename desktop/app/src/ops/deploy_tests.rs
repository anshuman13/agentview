// The question before a deploy, against a small server.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use gpui_kit::{Entity, TestAppContext, VisualTestContext, WindowAppearance};
use serde_json::{Value, json};

use super::{Ask, Deploy};
use crate::net::Api;
use crate::store::Store;
use crate::theme::Theme;

type Sent = Arc<Mutex<Vec<Value>>>;

// Main has moved by the time a deploy of it arrives.
fn answer(stream: TcpStream, sent: &Sent) {
    let mut from = BufReader::new(stream);
    let (mut head, mut line) = (String::new(), String::new());
    while from.read_line(&mut line).unwrap() > 2 {
        head.push_str(&line.to_lowercase());
        line.clear();
    }
    let size = head.split("content-length: ").nth(1).and_then(|s| s.lines().next());
    let mut body = vec![0; size.map_or(0, |n| n.trim().parse().unwrap())];
    from.read_exact(&mut body).unwrap();
    let url = head.split(' ').nth(1).unwrap();
    let route = url.split('?').next().unwrap().rsplit('/').next().unwrap();
    let (status, reply) = match route {
        "status" => {
            let old = json!({ "id": 1, "sha": "old", "state": "success" });
            let test = json!({
                "name": "shop/test", "label": "test", "deployed": old, "latest": old, "rollbackTo": null,
                "behind": 1, "changes": [{ "title": "Fix the login", "by": "ada", "at": "" }],
            });
            let head = json!({ "sha": "new", "branch": "main" });
            let all = json!({ "app": "shop", "repo": "o/r", "serviceUrl": "", "head": head, "envs": [test] });
            (200, all)
        }
        "version" => {
            let reference = if url.contains("ref=feat") { "feat" } else { "main" };
            let v =
                json!({ "ref": reference, "sha": format!("{reference}-shown"), "question": "Deploy?", "detail": "" });
            (200, v)
        }
        "run" => {
            let asked: Value = serde_json::from_slice(&body).unwrap();
            let moved = asked["ref"] == "main";
            sent.lock().unwrap().push(asked);
            if moved {
                (
                    500,
                    json!({ "error": "Nothing was sent. main got 1 more change since you looked." }),
                )
            } else {
                (
                    200,
                    json!({ "id": "j1", "lines": [], "done": false, "ok": false, "url": "" }),
                )
            }
        }
        _ => (404, json!({ "error": "Not here" })),
    };
    let reply = reply.to_string();
    let head = format!(
        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
        reply.len()
    );
    from.get_mut().write_all((head + &reply).as_bytes()).unwrap();
}

fn page(cx: &mut TestAppContext) -> (Sent, Entity<Deploy>, &mut VisualTestContext) {
    cx.executor().allow_parking();
    let sent = Sent::default();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let api = Api::new(&format!("http://{}", listener.local_addr().unwrap()));
    let seen = sent.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            answer(stream.unwrap(), &seen);
        }
    });
    let store = cx.update(|cx| {
        gpui_kit::init(cx);
        crate::theme::dialog::init(cx);
        super::init(cx);
        Theme::follow(WindowAppearance::Dark, cx);
        Store::connect(Api::new("http://127.0.0.1:9"), "", cx)
    });
    let (page, cx) = cx.add_window_view(|window, cx| Deploy::new(api, store, window, cx));
    page.update(cx, |d, cx| d.load(cx));
    cx.run_until_parked();
    (sent, page, cx)
}

fn asked(page: &Entity<Deploy>, cx: &mut VisualTestContext) -> Option<String> {
    page.read_with(cx, |d, _| match &d.ask {
        Some(Ask::Deploy(_, v)) => Some(v.sha.clone()),
        _ => None,
    })
}

#[gpui_kit::test]
fn enter_on_a_typed_branch_asks_and_never_answers(cx: &mut TestAppContext) {
    let (sent, page, cx) = page(cx);
    cx.update(|window, cx| {
        page.update(cx, |d, cx| {
            let env = d.status.as_ref().unwrap().envs[0].clone();
            d.type_branch(env, window, cx);
            d.reference.update(cx, |i, cx| i.set_value("feat", window, cx));
        });
    });
    cx.run_until_parked();
    cx.simulate_keystrokes("enter");
    cx.run_until_parked();
    assert_eq!(asked(&page, cx).as_deref(), Some("feat-shown"));
    cx.simulate_keystrokes("enter enter");
    cx.run_until_parked();
    assert_eq!(asked(&page, cx).as_deref(), Some("feat-shown"));
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    assert_eq!((asked(&page, cx), sent.lock().unwrap().len()), (None, 0));
    // Asked again and answered with the button.
    cx.simulate_keystrokes("enter");
    cx.run_until_parked();
    page.update(cx, |d, cx| d.send_asked(cx));
    cx.run_until_parked();
    let want = json!({ "app": "shop", "env": "shop/test", "ref": "feat", "sha": "feat-shown" });
    assert_eq!(*sent.lock().unwrap(), [want]);
}

#[gpui_kit::test]
fn a_main_that_moved_shows_why_and_the_new_changes(cx: &mut TestAppContext) {
    let (sent, page, cx) = page(cx);
    page.update(cx, |d, cx| {
        let env = d.status.as_ref().unwrap().envs[0].clone();
        d.look(env, String::new(), cx);
    });
    cx.run_until_parked();
    assert_eq!(
        (asked(&page, cx).as_deref(), sent.lock().unwrap().len()),
        (Some("main-shown"), 0)
    );
    page.update(cx, |d, cx| d.send_asked(cx));
    cx.run_until_parked();
    page.read_with(cx, |d, _| {
        let why = d.refused.as_deref().unwrap_or_default();
        assert!(why.contains("main got 1 more change since you looked"), "{why}");
        assert_eq!((d.open.as_deref(), d.job.is_none()), (Some("shop/test"), true));
    });
}
