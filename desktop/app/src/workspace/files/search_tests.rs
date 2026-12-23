// Replace and its Undo, against a small server that holds the files.
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use gpui_kit::component::input::InputState;
use gpui_kit::{Entity, TestAppContext, VisualTestContext, WindowAppearance};
use serde_json::{Value, json};

use super::Search;
use crate::net::Api;
use crate::theme::Theme;

// Each file's text and the number of its last write, which stands for its time.
type Files = Arc<Mutex<BTreeMap<String, (String, u64)>>>;

fn answer(stream: TcpStream, files: &Files) {
    let mut from = BufReader::new(stream);
    let (mut head, mut line) = (String::new(), String::new());
    while from.read_line(&mut line).unwrap() > 2 {
        head.push_str(&line.to_lowercase());
        line.clear();
    }
    let size = head.split("content-length: ").nth(1).and_then(|s| s.lines().next());
    let mut body = vec![0; size.map_or(0, |n| n.trim().parse().unwrap())];
    from.read_exact(&mut body).unwrap();
    let url = head.split(' ').nth(1).unwrap().to_owned();
    let arg = |name: &str| {
        let found = url
            .split(['?', '&'])
            .find_map(|p| p.strip_prefix(name)?.strip_prefix('='));
        found.unwrap_or_default().replace("%20", " ")
    };
    let mut files = files.lock().unwrap();
    let (mut status, mut reply) = (200, Value::Null);
    if url.starts_with("/api/search") {
        let q = arg("q");
        let mut hits = vec![];
        for (path, (text, _)) in files.iter() {
            let on = text.lines().enumerate().filter(|(_, l)| l.contains(q.trim()));
            hits.extend(on.map(|(i, l)| json!({ "path": path, "line": i + 1, "text": l, "ranges": [] })));
        }
        reply = json!({ "hits": hits, "more": false });
    } else if head.starts_with("put") {
        let held = files.get_mut(&arg("path")).unwrap();
        if arg("mtime") == held.1.to_string() {
            *held = (String::from_utf8(body).unwrap(), held.1 + 1);
        } else {
            status = 409;
        }
    } else if let Some((text, at)) = files.get(&arg("path")) {
        reply = json!({ "content": text, "mtime": at });
    }
    let reply = reply.to_string();
    let head = format!(
        "HTTP/1.1 {status} X\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
        reply.len()
    );
    from.get_mut().write_all((head + &reply).as_bytes()).unwrap();
}

struct Pane<'a> {
    files: Files,
    search: Entity<Search>,
    cx: &'a mut VisualTestContext,
}

impl Pane<'_> {
    fn new<'a>(texts: &[(&str, &str)], cx: &'a mut TestAppContext) -> Pane<'a> {
        cx.executor().allow_parking();
        let held = texts.iter().map(|(p, t)| ((*p).to_owned(), ((*t).to_owned(), 1)));
        let files: Files = Arc::new(Mutex::new(held.collect()));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let api = Api::new(&format!("http://{}", listener.local_addr().unwrap()));
        let served = files.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                answer(stream.unwrap(), &served);
            }
        });
        cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
        });
        let (search, cx) = cx.add_window_view(|window, cx| Search::new(api, window, cx));
        search.update(cx, |s, cx| s.set_chat("c1", cx));
        Pane { files, search, cx }
    }

    fn fill(&mut self, field: impl Fn(&Search) -> Entity<InputState>, text: &str) {
        let input = self.search.read_with(self.cx, |s, _| field(s));
        self.cx
            .update(|window, cx| input.update(cx, |i, cx| i.set_value(text.to_owned(), window, cx)));
    }

    // Types the words; the search after them starts at `wait`.
    fn words(&mut self, text: &str) {
        self.fill(|s| s.q.clone(), text);
        self.search.update(self.cx, |s, cx| s.later(cx));
    }

    fn wait(&mut self) {
        self.cx.executor().advance_clock(Duration::from_millis(400));
        self.cx.run_until_parked();
    }

    fn replace(&mut self, by: &str) {
        self.fill(|s| s.replace.clone(), by);
        self.search.update(self.cx, |s, cx| s.replace(None, cx));
        self.cx.run_until_parked();
    }

    fn undo(&mut self) {
        self.search.update(self.cx, |s, cx| s.undo(cx));
        self.cx.run_until_parked();
    }

    fn text(&self, path: &str) -> String {
        self.files.lock().unwrap()[path].0.clone()
    }

    fn line(&mut self) -> Option<String> {
        self.search
            .read_with(self.cx, |s, _| s.outcome.as_ref().map(|o| o.text.clone()))
    }
}

#[gpui_kit::test]
fn undo_puts_back_the_files_nobody_changed_since(cx: &mut TestAppContext) {
    let texts = [("a.ts", "store one"), ("b.ts", "store two"), ("c.ts", "store three")];
    let mut pane = Pane::new(&texts, cx);
    pane.words("store");
    pane.wait();
    pane.replace("shop");
    assert_eq!(
        (pane.text("a.ts"), pane.line()),
        ("shop one".into(), Some("Replaced in 3 files".into()))
    );
    pane.files
        .lock()
        .unwrap()
        .insert("a.ts".into(), ("shop one, edited".into(), 9));
    // Undo stays while other words are searched.
    pane.words("three");
    pane.wait();
    pane.undo();
    assert_eq!(
        [pane.text("a.ts"), pane.text("b.ts"), pane.text("c.ts")],
        ["shop one, edited", "store two", "store three"]
    );
    let line = "Undone in 2 files, not in a.ts (changed on disk)";
    assert_eq!(pane.line().as_deref(), Some(line));
}

#[gpui_kit::test]
fn a_replace_waits_for_the_rows_of_the_typed_words(cx: &mut TestAppContext) {
    let mut pane = Pane::new(&[("a.ts", "store one")], cx);
    pane.words("store");
    pane.wait();
    pane.words("one");
    pane.replace("x");
    assert_eq!(pane.text("a.ts"), "store one");
    pane.wait();
    pane.replace("x");
    assert_eq!(pane.text("a.ts"), "store x");
}

#[gpui_kit::test]
fn a_space_after_the_words_counts_neither_for_the_search_nor_the_replace(cx: &mut TestAppContext) {
    let mut pane = Pane::new(&[("a.ts", "store store.")], cx);
    pane.words("store ");
    pane.wait();
    pane.replace("shop");
    assert_eq!(pane.text("a.ts"), "shop shop.");
}
