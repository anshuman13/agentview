// A message waits for its files, against a small server that takes or refuses each upload in turn.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use gpui_kit::{Entity, TestAppContext};
use serde_json::json;

use super::Composer;
use super::ask_tests::Page;
use super::file_rules::MAX_FILE;
use super::files::Source;
use crate::protocol::ClientMessage;

// Answers an upload with its path, and refuses the first `refuse` of them. Anything else it does not know.
fn answer(stream: TcpStream, refuse: &Mutex<usize>) {
    let mut from = BufReader::new(stream);
    let (mut head, mut line) = (String::new(), String::new());
    while from.read_line(&mut line).unwrap_or(0) > 2 {
        head.push_str(&line);
        line.clear();
    }
    let lower = head.to_lowercase();
    let size = lower.split("content-length: ").nth(1).and_then(|s| s.lines().next());
    let mut body = vec![0; size.map_or(0, |n| n.trim().parse().unwrap())];
    let _ = from.read_exact(&mut body);
    let name = head.split("/api/paste?name=").nth(1).and_then(|s| s.split(' ').next());
    let mut left = refuse.lock().unwrap();
    let (status, reply) = match name {
        None => (404, "not found".to_owned()),
        Some(_) if *left > 0 => {
            *left -= 1;
            (500, json!({ "error": "the disk is full" }).to_string())
        }
        Some(name) => (200, json!({ "path": format!("/up/{name}") }).to_string()),
    };
    let head = format!(
        "HTTP/1.1 {status} X\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
        reply.len()
    );
    let _ = from.get_mut().write_all((head + &reply).as_bytes());
}

fn page(refuse: usize, cx: &mut TestAppContext) -> (Page<'_>, Entity<Composer>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let refuse = Arc::new(Mutex::new(refuse));
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            answer(stream.unwrap(), &refuse);
        }
    });
    let mut page = Page::at(&url, cx);
    page.show("c1", &json!([]));
    let composer = page.chat.read_with(page.cx, |t, _| t.composer.clone());
    (page, composer)
}

fn file(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("agentview-files-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join(name);
    std::fs::write(&path, "x").unwrap();
    path
}

// The uploads run once the test waits; until then they are slow ones.
fn add(page: &mut Page, composer: &Entity<Composer>, text: &str, names: &[&str]) {
    let sources = names.iter().map(|n| Source::Path(file(n))).collect();
    page.cx.update(|window, cx| {
        composer.update(cx, |c, cx| {
            c.put(text.to_owned(), window, cx);
            c.add_files(sources, window, cx);
        });
    });
}

// Presses Send, and says what was sent so far.
fn send(page: &mut Page, composer: &Entity<Composer>) -> Vec<String> {
    page.cx
        .update(|window, cx| composer.update(cx, |c, cx| c.submit(false, window, cx)));
    let text = |m: ClientMessage| match m {
        ClientMessage::Prompt { text, .. } => Some(text),
        _ => None,
    };
    page.sent().into_iter().filter_map(text).collect()
}

#[gpui_kit::test]
fn a_message_waits_for_a_slow_upload_and_has_its_files(cx: &mut TestAppContext) {
    let (mut page, composer) = page(0, cx);
    let ready = |page: &mut Page| {
        page.cx
            .update(|window, cx| composer.read(cx).box_state(window, cx)["ready"].clone())
    };
    assert_eq!(ready(&mut page), false);
    add(&mut page, &composer, "Use", &["a.png", "b.txt"]);
    assert_eq!(ready(&mut page), false);
    assert_eq!(send(&mut page, &composer), [""; 0]);
    page.cx.run_until_parked();
    assert_eq!(ready(&mut page), true);
    assert_eq!(send(&mut page, &composer), ["Use [Image: /up/a.png] [File: /up/b.txt]"]);
}

#[gpui_kit::test]
fn a_failed_file_holds_the_message_until_it_is_removed(cx: &mut TestAppContext) {
    let (mut page, composer) = page(1, cx);
    add(&mut page, &composer, "Use these", &["a.png"]);
    page.cx.run_until_parked();
    let files = composer.read_with(page.cx, |c, _| c.files.state(&c.key));
    assert_eq!(files["rows"], json!([["a.png", "Not uploaded"]]));
    assert_eq!(send(&mut page, &composer), [""; 0]);
    page.follow("file-remove-a.png");
    assert_eq!(send(&mut page, &composer), ["Use these"]);
}

#[gpui_kit::test]
fn retry_uploads_a_failed_file_again(cx: &mut TestAppContext) {
    let (mut page, composer) = page(1, cx);
    add(&mut page, &composer, "Use", &["a.png"]);
    page.cx.run_until_parked();
    page.follow("file-retry");
    assert_eq!(send(&mut page, &composer), ["Use [Image: /up/a.png]"]);
}

#[gpui_kit::test]
fn a_file_goes_to_the_chat_it_was_picked_for(cx: &mut TestAppContext) {
    let (mut page, composer) = page(1, cx);
    add(&mut page, &composer, "Use", &["a.png", "b.png"]);
    page.show("c2", &json!([]));
    assert!(!composer.read_with(page.cx, |c, _| c.files.hold(&c.key)));
    page.show("c1", &json!([]));
    assert_eq!(send(&mut page, &composer), [""; 0]);
    page.follow("file-remove-a.png");
    assert_eq!(send(&mut page, &composer), ["Use [Image: /up/b.png]"]);
}

// A file of the size, without writing it.
fn sized(name: &str, size: u64) -> Source {
    let path = file(name);
    std::fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_len(size)
        .unwrap();
    Source::Path(path)
}

#[gpui_kit::test]
fn a_file_over_the_limit_says_so_at_once_and_the_others_go(cx: &mut TestAppContext) {
    let (mut page, composer) = page(0, cx);
    let state = |page: &Page| composer.read_with(page.cx, |c, _| c.files.state(&c.key)["rows"].clone());
    page.cx.update(|window, cx| {
        composer.update(cx, |c, cx| {
            let files = vec![sized("film.mov", MAX_FILE + 1), sized("a.png", 1)];
            c.put("Use these".to_owned(), window, cx);
            c.add_files(files, window, cx);
        });
    });
    assert_eq!(state(&page), json!([["film.mov", "Too large"], ["a.png", "Uploading"]]));
    page.cx.run_until_parked();
    assert_eq!(send(&mut page, &composer), ["Use these [Image: /up/a.png]"]);
    assert_eq!(state(&page), json!([]));
}

#[gpui_kit::test]
fn a_file_tried_again_keeps_its_place(cx: &mut TestAppContext) {
    let (mut page, composer) = page(1, cx);
    add(&mut page, &composer, "Use", &["a.png", "b.png"]);
    page.cx.run_until_parked();
    page.follow("file-retry");
    assert_eq!(
        send(&mut page, &composer),
        ["Use [Image: /up/a.png] [Image: /up/b.png]"]
    );
}

#[gpui_kit::test]
fn twenty_files_are_as_high_as_four_and_go_from_all_files(cx: &mut TestAppContext) {
    let (mut page, composer) = page(0, cx);
    let names: Vec<String> = (1..=20).map(|n| format!("{n}.png")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    add(&mut page, &composer, "Use", &names[..4]);
    page.cx.run_until_parked();
    let four = page.cx.debug_bounds("file-rows").unwrap().size.height;
    let text = composer.read_with(page.cx, |c, cx| c.text(cx));
    add(&mut page, &composer, &text, &names[4..]);
    page.cx.run_until_parked();
    assert_eq!(page.cx.debug_bounds("file-rows").unwrap().size.height, four);
    page.follow("all-files");
    let state = composer.read_with(page.cx, |c, _| c.files.state(&c.key));
    assert_eq!((&state["more"], &state["all"]), (&json!("All 20 files"), &json!(true)));
    page.follow("remove-all-files");
    assert_eq!(send(&mut page, &composer), ["Use"]);
}
