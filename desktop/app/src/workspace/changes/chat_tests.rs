// What stays with the chat it belongs to when another one is shown, against a small server.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use gpui_kit::{Entity, TestAppContext, VisualTestContext, WindowAppearance};
use serde_json::{Value, json};

use super::Changes;
use crate::net::Api;
use crate::theme::Theme;

// The writes that came in, as "commit c1".
type Writes = Arc<Mutex<Vec<String>>>;

// Refuses a commit whose message has "hook" in it. Every chat has a staged file and one in conflict.
fn answer(stream: TcpStream, writes: &Writes) {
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
    if head.starts_with("post") {
        let chat = url.split("chat=").nth(1).unwrap();
        writes.lock().unwrap().push(format!("{route} {chat}"));
    }
    let refused = String::from_utf8(body).unwrap().contains("hook");
    let last = json!({ "hash": "abc1", "parents": ["abc0"], "author": "A", "at": 0, "subject": "Last", "refs": [] });
    let reply = match route {
        "status" => json!({ "branch": "main", "files": [
            { "path": "a.ts", "status": "M", "staged": true },
            { "path": "b.ts", "status": "U", "staged": false, "conflict": true },
        ] }),
        "graph" => json!({ "commits": [last], "local": ["abc1"] }),
        "details" => json!({ "hash": "abc1", "parents": ["abc0"], "message": "Last", "files": [] }),
        "commit" | "stage" => Value::Null,
        _ => json!({ "content": "<<<<<<< HEAD\n=======\n>>>>>>> b\n", "mtime": 1 }),
    };
    let (status, reply) = if refused {
        (500, "the hook failed".to_owned())
    } else {
        (200, reply.to_string())
    };
    let head = format!(
        "HTTP/1.1 {status} X\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
        reply.len()
    );
    from.get_mut().write_all((head + &reply).as_bytes()).unwrap();
}

struct Pane<'a> {
    writes: Writes,
    changes: Entity<Changes>,
    cx: &'a mut VisualTestContext,
}

impl Pane<'_> {
    // With chat c1 shown.
    fn new(cx: &mut TestAppContext) -> Pane<'_> {
        cx.executor().allow_parking();
        let writes = Writes::default();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let api = Api::new(&format!("http://{}", listener.local_addr().unwrap()));
        let seen = writes.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                answer(stream.unwrap(), &seen);
            }
        });
        cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
        });
        let (changes, cx) = cx.add_window_view(|window, cx| Changes::new(api, window, cx));
        let mut pane = Pane { writes, changes, cx };
        pane.show("c1");
        pane.cx.run_until_parked();
        pane
    }

    // Does not wait, so a write that was just started ends after it.
    fn show(&mut self, chat: &str) {
        self.changes.update(self.cx, |c, cx| c.set_chat(chat, cx));
    }

    fn go(&mut self, chat: &str) {
        self.show(chat);
        self.cx.run_until_parked();
    }

    fn write(&mut self, text: &str) {
        self.write_now(text);
        self.cx.run_until_parked();
    }

    // While a write that was just started still runs.
    fn write_now(&mut self, text: &str) {
        let message = self.changes.read_with(self.cx, |c, _| c.message_box());
        self.cx
            .update(|window, cx| message.update(cx, |m, cx| m.set_value(text.to_owned(), window, cx)));
    }

    fn amend(&mut self) {
        self.changes.update(self.cx, |c, cx| c.start_amend(cx));
        self.cx.run_until_parked();
    }

    fn commit(&mut self) {
        self.changes.update(self.cx, |c, cx| c.commit(cx));
    }

    fn state(&mut self, key: &str) -> Value {
        self.changes.read_with(self.cx, |c, cx| c.bridge_state(cx))[key].clone()
    }

    fn message(&mut self) -> String {
        self.state("message").as_str().unwrap().to_owned()
    }
}

#[gpui_kit::test]
fn each_chat_has_its_own_message(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("Fix the login");
    pane.go("c2");
    assert_eq!(pane.message(), "");
    pane.write("Add a page");
    pane.go("c1");
    assert_eq!(pane.message(), "Fix the login");
    pane.go("c2");
    assert_eq!(pane.message(), "Add a page");
}

#[gpui_kit::test]
fn an_amend_puts_away_the_text_from_before_it(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("Fix the login");
    pane.amend();
    assert_eq!(pane.message(), "Last");
    pane.write("Last, better");
    pane.go("c2");
    assert_eq!((pane.message(), pane.state("amend")), (String::new(), Value::Null));
    pane.go("c1");
    assert_eq!(pane.message(), "Fix the login");
    pane.amend();
    assert_eq!(pane.message(), "Last, better");
    // The commit it changes goes through after the switch.
    pane.commit();
    pane.go("c2");
    assert_eq!(pane.message(), "");
    pane.go("c1");
    assert_eq!(pane.message(), "Fix the login");
    pane.amend();
    assert_eq!(pane.message(), "Last");
}

#[gpui_kit::test]
fn a_commit_that_ends_after_a_switch_empties_its_own_message(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.go("c2");
    pane.write("Add a page");
    pane.go("c1");
    pane.write("Fix the login");
    pane.commit();
    pane.go("c2");
    assert_eq!(*pane.writes.lock().unwrap(), ["commit c1"]);
    assert_eq!(pane.message(), "Add a page");
    assert_eq!(
        [pane.state("done"), pane.state("error"), pane.state("busy")],
        [Value::Null, Value::Null, Value::Null]
    );
    pane.go("c1");
    assert_eq!(pane.message(), "");
    // Typed after it was sent.
    pane.write("One");
    pane.commit();
    pane.write_now("One and two");
    pane.go("c2");
    pane.go("c1");
    assert_eq!(pane.message(), "One and two");
}

#[gpui_kit::test]
fn a_commit_refused_after_a_switch_says_so_in_its_own_chat(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("Fix the hook");
    pane.commit();
    pane.go("c2");
    assert_eq!((pane.message(), pane.state("error")), (String::new(), Value::Null));
    pane.go("c1");
    assert_eq!(pane.message(), "Fix the hook");
    assert!(pane.state("error").is_string());
}

#[gpui_kit::test]
fn a_question_that_comes_after_a_switch_is_dropped(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    let stage = |pane: &mut Pane| {
        pane.changes
            .update(pane.cx, |c, cx| c.stage(vec!["b.ts".into()], true, cx))
    };
    stage(&mut pane);
    pane.cx.run_until_parked();
    assert_eq!(pane.state("ask"), "Stage b.ts with a conflict in it?");
    stage(&mut pane);
    pane.go("c2");
    assert_eq!(pane.state("ask"), Value::Null);
    pane.go("c1");
    assert_eq!([pane.state("ask"), pane.state("error")], [Value::Null, Value::Null]);
    assert!(pane.writes.lock().unwrap().is_empty());
}

#[gpui_kit::test]
fn a_commit_waits_for_the_write_of_another_chat(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.go("c2");
    pane.write("Add a page");
    pane.go("c1");
    pane.changes
        .update(pane.cx, |c, cx| c.stage(vec!["a.ts".into()], true, cx));
    pane.show("c2");
    pane.commit();
    pane.cx.run_until_parked();
    assert_eq!(*pane.writes.lock().unwrap(), ["stage c1", "commit c2"]);
    assert_eq!(pane.message(), "");
}
