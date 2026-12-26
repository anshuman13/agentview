// The chat and the user write in the same file: neither text is lost without a pick, against a small server.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use gpui_kit::{Entity, TestAppContext, VisualTestContext, WindowAppearance};
use serde_json::{Value, json};

use super::{Editor, replace_text};
use crate::net::Api;
use crate::settings::prefs::Prefs;
use crate::theme::Theme;

const FILE: &str = "notes.txt";

// The one file on disk: its text and when it was written.
type Disk = Arc<Mutex<(String, u64)>>;

fn answer(stream: TcpStream, disk: &Disk) {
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
    let mut disk = disk.lock().unwrap();
    let (status, reply) = if head.starts_with("put") {
        let read_at = url.split("mtime=").nth(1).unwrap().split('&').next().unwrap();
        if read_at == disk.1.to_string() {
            *disk = (String::from_utf8(body).unwrap(), disk.1 + 1);
            (200, json!({ "mtime": disk.1 }))
        } else {
            (409, json!({ "error": "Changed on disk" }))
        }
    } else if url.starts_with("/api/file/writer") {
        (200, json!({ "title": "Online booking" }))
    } else if url.starts_with("/api/file") {
        (200, json!({ "content": disk.0, "original": "", "mtime": disk.1 }))
    } else {
        (404, Value::Null)
    };
    drop(disk);
    let reply = reply.to_string();
    let head = format!(
        "HTTP/1.1 {status} X\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
        reply.len()
    );
    from.get_mut().write_all((head + &reply).as_bytes()).unwrap();
}

struct Pane<'a> {
    disk: Disk,
    editor: Entity<Editor>,
    cx: &'a mut VisualTestContext,
}

impl Pane<'_> {
    // With the file open, which has "one" in it.
    fn new(cx: &mut TestAppContext) -> Pane<'_> {
        cx.executor().allow_parking();
        let disk: Disk = Arc::new(Mutex::new(("one\n".into(), 5)));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let api = Api::new(&format!("http://{}", listener.local_addr().unwrap()));
        let seen = disk.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                answer(stream.unwrap(), &seen);
            }
        });
        cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
            cx.set_global(Prefs::default());
        });
        let dir = std::env::temp_dir().join(format!("agentview-meanwhile-{}", std::process::id()));
        let (editor, cx) = cx.add_window_view(|window, cx| Editor::new(api, dir, window, cx));
        let mut pane = Pane { disk, editor, cx };
        pane.run(|e, window, cx| {
            e.set_chat("c1", cx);
            e.open(FILE, None, window, cx);
        });
        assert_eq!(pane.text(), "one\n");
        pane
    }

    fn run(&mut self, act: impl FnOnce(&mut Editor, &mut gpui_kit::Window, &mut gpui_kit::Context<Editor>)) {
        self.editor.update_in(self.cx, act);
        self.cx.run_until_parked();
    }

    fn text(&mut self) -> String {
        self.editor.read_with(self.cx, |e, cx| e.docs[FILE].text(cx))
    }

    fn on_disk(&self) -> String {
        self.disk.lock().unwrap().0.clone()
    }

    fn write(&mut self, text: &str) {
        let view = self.editor.read_with(self.cx, |e, _| e.focused_view().unwrap());
        view.update_in(self.cx, |s, window, cx| replace_text(s, text, window, cx));
        self.run(|e, _, cx| e.changed(FILE, cx));
    }

    // The chat writes, and the app hears of it.
    fn chat_writes(&mut self, text: &str) {
        self.chat_writes_unheard(text);
        self.run(|e, window, cx| e.reload_changed(window, cx));
    }

    fn chat_writes_unheard(&self, text: &str) {
        let mut disk = self.disk.lock().unwrap();
        *disk = (text.into(), disk.1 + 1);
    }

    fn differs(&mut self, key: &str) -> Value {
        self.editor.read_with(self.cx, |e, cx| e.bridge_state(cx))["differs"][key].clone()
    }

    fn save(&mut self) {
        self.run(|e, _, cx| e.save(FILE, false, cx));
    }
}

#[gpui_kit::test]
fn a_new_text_comes_in_by_itself_only_when_nothing_is_unsaved(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.chat_writes("two\n");
    assert_eq!((pane.text(), pane.differs("who")), ("two\n".into(), Value::Null));
    pane.write("mine\n");
    pane.chat_writes("three\n");
    assert_eq!((pane.text(), pane.on_disk()), ("mine\n".into(), "three\n".into()));
    assert_eq!(pane.differs("who"), "Online booking");
    // Saving shows both and writes nothing.
    pane.save();
    assert_eq!([pane.differs("open"), pane.differs("places")], [json!(true), json!(1)]);
    assert_eq!((pane.text(), pane.on_disk()), ("mine\n".into(), "three\n".into()));
}

#[gpui_kit::test]
fn keep_mine_writes_it_and_undo_brings_the_other_back(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("mine\n");
    // Only the save finds out.
    pane.chat_writes_unheard("two\n");
    pane.save();
    assert_eq!(
        (pane.on_disk(), pane.differs("who")),
        ("two\n".into(), json!("Online booking"))
    );
    pane.run(|e, _, cx| e.keep_mine(FILE, cx));
    assert_eq!((pane.text(), pane.on_disk()), ("mine\n".into(), "mine\n".into()));
    pane.run(|e, window, cx| e.undo_pick(FILE, window, cx));
    pane.run(|e, window, cx| e.reload_changed(window, cx));
    assert_eq!((pane.text(), pane.on_disk()), ("mine\n".into(), "two\n".into()));
    assert_eq!(pane.differs("who"), "Online booking");
}

#[gpui_kit::test]
fn take_the_new_one_shows_it_and_undo_brings_mine_back(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("mine\n");
    pane.chat_writes("two\n");
    pane.run(|e, window, cx| e.take_new(FILE, window, cx));
    assert_eq!((pane.text(), pane.on_disk()), ("two\n".into(), "two\n".into()));
    assert!(!pane.editor.read_with(pane.cx, |e, _| e.docs[FILE].dirty));
    pane.run(|e, window, cx| e.undo_pick(FILE, window, cx));
    pane.run(|e, window, cx| e.reload_changed(window, cx));
    assert_eq!((pane.text(), pane.on_disk()), ("mine\n".into(), "two\n".into()));
    pane.save();
    assert_eq!((pane.differs("open"), pane.on_disk()), (json!(true), "two\n".into()));
}

#[gpui_kit::test]
fn a_text_that_came_after_the_one_on_show_is_shown_first(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("mine\n");
    pane.chat_writes("two\n");
    pane.save();
    pane.chat_writes_unheard("three\n");
    pane.run(|e, _, cx| e.keep_mine(FILE, cx));
    assert_eq!((pane.text(), pane.on_disk()), ("mine\n".into(), "three\n".into()));
    assert_eq!(pane.differs("open"), true);
    pane.run(|e, window, cx| e.take_new(FILE, window, cx));
    assert_eq!(pane.text(), "three\n");
}

#[gpui_kit::test]
fn a_file_that_only_got_a_new_time_is_saved(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("mine\n");
    pane.chat_writes_unheard("one\n");
    pane.save();
    assert_eq!((pane.on_disk(), pane.differs("who")), ("mine\n".into(), Value::Null));
}

#[gpui_kit::test]
fn another_chat_in_between_keeps_both_texts(cx: &mut TestAppContext) {
    let mut pane = Pane::new(cx);
    pane.write("mine\n");
    pane.run(|e, _, cx| e.set_chat("c2", cx));
    pane.chat_writes_unheard("two\n");
    pane.run(|e, _, cx| e.set_chat("c1", cx));
    assert_eq!((pane.text(), pane.on_disk()), ("mine\n".into(), "two\n".into()));
    pane.save();
    assert_eq!((pane.differs("open"), pane.on_disk()), (json!(true), "two\n".into()));
}
