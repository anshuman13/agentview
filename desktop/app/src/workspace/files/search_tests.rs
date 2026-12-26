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
    if url.starts_with("/api/search/places") {
        let q = arg("q");
        let found = files.iter().filter(|(_, (text, _))| text.contains(q.trim()));
        let found = found.map(|(path, (text, at))| {
            let lines = text.lines().enumerate().filter(|(_, l)| l.contains(q.trim()));
            let lines: Vec<usize> = lines.map(|(i, _)| i + 1).collect();
            json!({ "path": path, "mtime": at, "lines": lines, "places": text.matches(q.trim()).count() })
        });
        reply = json!({ "files": found.collect::<Vec<_>>() });
    } else if url.starts_with("/api/search") {
        let q = arg("q");
        let mut hits = vec![];
        for (path, (text, _)) in files.iter() {
            let on = text.lines().enumerate().filter(|(_, l)| l.contains(q.trim()));
            hits.extend(on.map(|(i, l)| json!({ "path": path, "line": i + 1, "text": l, "ranges": [] })));
        }
        let more = hits.len() > 200;
        hits.truncate(200);
        reply = json!({ "hits": hits, "more": more });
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
        search.update(cx, |s, cx| {
            s.show_replace = true;
            s.set_chat("c1", cx);
        });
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

    // Asks to replace all and gives the question back.
    fn ask(&mut self, by: &str) -> Option<String> {
        self.fill(|s| s.replace.clone(), by);
        self.search.update(self.cx, |s, cx| {
            s.ask_all(cx);
            let (title, text, _) = s.asks.as_ref()?.question();
            Some(format!("{title} {text}"))
        })
    }

    fn replace(&mut self, by: &str) {
        self.ask(by);
        self.search.update(self.cx, |s, cx| s.answer(true, cx));
        self.cx.run_until_parked();
    }

    // Another program writes the file.
    fn change(&self, path: &str, text: &str) {
        let mut files = self.files.lock().unwrap();
        files.insert(path.into(), (text.into(), 9));
    }

    fn unsaved(&mut self, path: Option<&'static str>) {
        self.search.update(self.cx, |s, _| {
            s.unsaved = Box::new(move |_, p, _| Some(p) == path);
        });
    }

    fn left(&mut self) -> Vec<String> {
        self.search.read_with(self.cx, |s, _| {
            let left = s
                .work()
                .and_then(|w| w.outcome.as_ref())
                .into_iter()
                .flat_map(|o| &o.left);
            left.map(|(path, why)| format!("{path}, {why}")).collect()
        })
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
            .read_with(self.cx, |s, _| Some(s.work()?.outcome.as_ref()?.text.clone()))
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
        ("shop one".into(), Some("3 places replaced in 3 files".into()))
    );
    pane.change("a.ts", "shop one, edited");
    // Undo stays while other words are searched.
    pane.words("three");
    pane.wait();
    pane.undo();
    assert_eq!(
        [pane.text("a.ts"), pane.text("b.ts"), pane.text("c.ts")],
        ["shop one, edited", "store two", "store three"]
    );
    assert_eq!(pane.line().as_deref(), Some("Undone in 2 files"));
    assert_eq!(pane.left(), ["a.ts, changed on disk"]);
}

#[gpui_kit::test]
fn one_question_replaces_every_place_in_many_files(cx: &mut TestAppContext) {
    let held: Vec<(String, String)> = (0..30)
        .map(|i| (format!("f{i:02}.ts"), "store store\n".repeat(20)))
        .collect();
    let texts: Vec<(&str, &str)> = held.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
    let mut pane = Pane::new(&texts, cx);
    pane.words("store");
    pane.wait();
    let asked = pane.ask("shop").unwrap();
    let first = "Replace “store” in 30 files? 1\u{a0}200 places change to “shop”.";
    assert!(asked.starts_with(first), "{asked}");
    // Nothing is written before the yes, and none after a no.
    pane.search.update(pane.cx, |s, cx| s.answer(false, cx));
    pane.cx.run_until_parked();
    assert_eq!(pane.text("f29.ts"), held[29].1);
    let asked = pane.ask("").unwrap();
    assert!(asked.starts_with("Remove “store” from 30 files? 1\u{a0}200 places are removed."));
    // One file changes while the question is open, another has unsaved text.
    pane.change("f07.ts", "new\nstore store\n");
    pane.unsaved(Some("f08.ts"));
    pane.replace("shop");
    assert_eq!(pane.text("f07.ts"), "new\nstore store\n");
    assert_eq!(pane.text("f08.ts"), held[8].1);
    let all = "shop shop\n".repeat(20);
    let done = (0..30).filter(|i| pane.text(&format!("f{i:02}.ts")) == all).count();
    assert_eq!(done, 28);
    assert_eq!(pane.line().as_deref(), Some("1\u{a0}120 places replaced in 28 files"));
    assert_eq!(pane.left(), ["f07.ts, changed on disk", "f08.ts, not saved yet"]);
}

#[gpui_kit::test]
fn stop_leaves_the_other_files_and_go_on_does_them(cx: &mut TestAppContext) {
    let texts = [("a.ts", "store a"), ("b.ts", "store b"), ("c.ts", "store c")];
    let mut pane = Pane::new(&texts, cx);
    pane.words("store");
    pane.wait();
    pane.ask("shop");
    pane.search.update(pane.cx, |s, cx| s.answer(true, cx));
    // Stop is pressed while the first file is written.
    while pane.search.read_with(pane.cx, |s, _| s.writing()) && pane.text("a.ts") == "store a" {
        assert!(pane.cx.executor().tick());
    }
    pane.search.update(pane.cx, |s, cx| s.stop(cx));
    pane.cx.run_until_parked();
    let now = |p: &Pane| [p.text("a.ts"), p.text("b.ts"), p.text("c.ts")];
    assert_eq!(now(&pane), ["shop a", "store b", "store c"]);
    let line = "Stopped after 1 file. The others are as they were.";
    assert_eq!(pane.line().as_deref(), Some(line));
    // Another chat shows nothing of it, and it is still there on the way back.
    pane.search.update(pane.cx, |s, cx| s.set_chat("c2", cx));
    pane.cx.run_until_parked();
    assert_eq!(pane.line(), None);
    pane.search.update(pane.cx, |s, cx| s.set_chat("c1", cx));
    pane.cx.run_until_parked();
    pane.search.update(pane.cx, |s, cx| s.go_on(cx));
    pane.cx.run_until_parked();
    assert_eq!(now(&pane), ["shop a", "shop b", "shop c"]);
    assert_eq!(pane.line().as_deref(), Some("3 places replaced in 3 files"));
    // A file with unsaved text waits for another Undo.
    pane.unsaved(Some("b.ts"));
    pane.undo();
    assert_eq!(now(&pane), ["store a", "shop b", "store c"]);
    assert_eq!(pane.left(), ["b.ts, not saved yet"]);
    pane.unsaved(None);
    pane.undo();
    assert_eq!(now(&pane), ["store a", "store b", "store c"]);
    assert_eq!(pane.line().as_deref(), Some("All files are as they were"));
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
