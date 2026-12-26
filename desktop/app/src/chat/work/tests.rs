// The page of all work, against a server that knows three pieces.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use gpui_kit::TestAppContext;
use serde_json::{Value, json};

use super::piece::newest;
use super::rules::{Group, group, picked, row_says, row_time, stop_text};
use crate::chat::composer::ask_tests::Page;
use crate::protocol::{ChatEvent, ClientMessage, WorkPage, WorkRow};

#[test]
fn the_rows_stand_as_on_the_phone() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/all-work.json");
    let f: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let row = |v: &Value| serde_json::from_value::<WorkRow>(v.clone()).unwrap();
    let rows: Vec<WorkRow> = f["rows"].as_array().unwrap().iter().map(row).collect();
    for c in f["cases"].as_array().unwrap() {
        let mut groups: Vec<(Group, Vec<&str>)> = Vec::new();
        for r in picked(&rows, c["query"].as_str().unwrap_or_default(), c["failed"] == true) {
            match groups.last_mut().filter(|g| g.0 == group(r)) {
                Some(g) => g.1.push(&r.id),
                None => groups.push((group(r), vec![&r.id])),
            }
        }
        let head = |g: Group| match g {
            Group::Needs => "Needs you",
            Group::Working => "Working",
            Group::Failed => "Failed",
            Group::Done => "Done",
        };
        let got: Vec<Value> = (groups.into_iter())
            .map(|(g, ids)| json!({ "head": head(g), "ids": ids }))
            .collect();
        assert_eq!(json!(got), c["groups"], "{}", c["name"]);
    }
    for c in f["times"].as_array().unwrap() {
        let (r, now) = (row(&c["row"]), c["now"].as_i64().unwrap());
        assert_eq!(
            json!([row_time(&r, now), row_says(&r, now)]),
            json!([c["time"], c["says"]])
        );
    }
    for c in f["stops"].as_array().unwrap() {
        let titles: Vec<&str> = (c["titles"].as_array().unwrap().iter())
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(json!(stop_text(&titles)), c["text"]);
    }
}

#[test]
fn older_steps_stay_when_the_page_is_read_again() {
    let page = |ids: &[&str], earlier: u64| -> WorkPage {
        let step = |id: &&str| json!({ "kind": "thinking", "id": id, "text": "", "at": 1 });
        let events: Vec<Value> = ids.iter().map(step).collect();
        let row = json!({ "id": "a", "kind": "agent", "title": "a", "state": "running", "startedAt": 0 });
        serde_json::from_value(json!({ "row": row, "events": events, "earlier": earlier })).unwrap()
    };
    let ids =
        |p: &WorkPage| -> Vec<String> { (p.events.iter()).filter_map(ChatEvent::id).map(str::to_owned).collect() };
    let got = newest(Some(page(&["1", "2", "3"], 4)), page(&["2", "3", "4"], 5));
    assert_eq!(
        (ids(&got), got.earlier),
        (vec!["1".into(), "2".into(), "3".into(), "4".into()], 4)
    );
    let got = newest(Some(page(&["1", "2"], 4)), page(&["8", "9"], 7));
    assert_eq!((ids(&got), got.earlier), (vec!["8".into(), "9".into()], 7));
}

pub type Answers = Arc<Mutex<HashMap<String, String>>>;

// Answers by the path and id of the request, with a 404 for what it does not know.
pub fn serve(held: Answers) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut buf = [0; 4096];
            let n = stream.read(&mut buf).unwrap_or_default();
            let asked = String::from_utf8_lossy(&buf[..n]).into_owned();
            let path = asked.split_whitespace().nth(1).unwrap_or_default();
            let (path, query) = path.split_once('?').unwrap_or((path, ""));
            let which = ["id=", "q=", "around=", "after="];
            let id = query
                .split('&')
                .find_map(|q| which.iter().find_map(|w| q.strip_prefix(w)));
            let id = id.unwrap_or_default();
            let body = if path == "/api/cmd" {
                Some("{}".to_owned())
            } else {
                held.lock().unwrap().get(&format!("{path} {id}")).cloned()
            };
            let (code, body) = body.map_or(("404 Not Found", "{}".to_owned()), |b| ("200 OK", b));
            let head = format!(
                "HTTP/1.1 {code}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(format!("{head}{body}").as_bytes());
        }
    });
    url
}

fn page(cx: &mut TestAppContext) -> (Page<'_>, Answers) {
    let answers = Answers::default();
    let url = serve(answers.clone());
    let rows = json!([
        { "id": "t1", "kind": "command", "title": "bun test prices", "state": "running", "startedAt": 5, "stop": true },
        { "id": "a1", "kind": "agent", "title": "Move the rules", "state": "done", "startedAt": 1, "endedAt": 2 },
        { "id": "s5", "kind": "side", "title": "Why teal", "state": "running", "startedAt": 6, "chat": "c2", "stop": true },
    ]);
    answer(&answers, "/api/chat/work ", &rows);
    let mut page = Page::at(&url, cx);
    let session = json!({ "id": "c1", "sessionId": "s-c1", "cwd": "/w", "running": true });
    let said = json!({ "id": "u1", "kind": "user", "text": "Tidy the rules", "at": 1 });
    let state = json!({ "session": session, "status": "", "events": [said], "pending": [] });
    page.say(&json!({ "type": "init", "state": state }));
    page.follow("all-work");
    until(&mut page, |s| s["read"] == true);
    (page, answers)
}

pub fn answer(answers: &Answers, to: &str, with: &Value) {
    answers.lock().unwrap().insert(to.to_owned(), with.to_string());
}

fn state(page: &mut Page) -> Value {
    page.chat.read_with(page.cx, |t, cx| t.work.read(cx).bridge_state(cx))
}

// The answers come over a real socket.
fn until(page: &mut Page, is: impl Fn(&Value) -> bool) {
    for _ in 0..200 {
        page.cx.run_until_parked();
        page.cx.executor().advance_clock(std::time::Duration::from_millis(100));
        if is(&state(page)) {
            page.cx.run_until_parked();
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    panic!("{}", state(page));
}

#[gpui_kit::test]
fn a_row_opens_its_page_and_what_does_not_load_has_retry(cx: &mut TestAppContext) {
    let (mut page, answers) = page(cx);
    let titles: Vec<Value> = state(&mut page)["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r[0].clone())
        .collect();
    assert_eq!(titles, ["bun test prices", "Why teal", "Move the rules"]);
    page.follow("work-row-a1");
    until(&mut page, |s| s["pages"][0]["failed"] == true);
    let step = |id: &str, name: &str, input: Value| json!({ "kind": "tool_use", "id": id, "name": name, "input": input, "at": 1, "parent": "a1" });
    let done =
        json!({ "kind": "tool_result", "id": "r1", "toolUseId": "x1", "text": "18 pass", "at": 2, "parent": "a1" });
    answer(
        &answers,
        "/api/chat/work/page a1",
        &json!({
            "row": { "id": "a1", "kind": "agent", "title": "Move the rules", "state": "done", "startedAt": 1, "endedAt": 2 },
            "prompt": "Move the rules for repairs.", "report": "They are moved.",
            "events": [step("x1", "Bash", json!({ "command": "bun test" })), done],
        }),
    );
    page.follow("work-piece-retry");
    until(&mut page, |s| s["pages"][0]["steps"] == 2);
    page.follow("log-step-x1");
    until(&mut page, |s| s["pages"][1]["text"] == "18 pass");
    page.follow("All work");
    assert_eq!(state(&mut page)["pages"], json!([]));
    page.follow("New chat");
    assert_eq!(state(&mut page)["open"], false);
}

#[gpui_kit::test]
fn the_whole_of_a_cut_output_loads(cx: &mut TestAppContext) {
    let (mut page, answers) = page(cx);
    answer(
        &answers,
        "/api/chat/work/page t1",
        &json!({
            "row": { "id": "t1", "kind": "command", "title": "bun test prices", "state": "done", "startedAt": 5, "endedAt": 9 },
            "command": "bun test prices", "text": "18 pass", "cut": true,
        }),
    );
    answer(&answers, "/api/chat/output t1", &json!({ "text": "18 pass\n31 pass" }));
    page.follow("work-row-t1");
    until(&mut page, |s| s["pages"][0]["cut"] == true);
    assert!(page.cx.debug_bounds("work-copy").is_none());
    page.follow("whole-output");
    until(&mut page, |s| s["pages"][0]["cut"] == false);
    page.follow("work-copy");
    assert_eq!(state(&mut page)["copied"], true);
}

#[gpui_kit::test]
fn a_step_that_runs_goes_on_with_its_agent(cx: &mut TestAppContext) {
    let (mut page, answers) = page(cx);
    let agent = |state: &str, more: &[Value]| {
        let step = json!({ "kind": "tool_use", "id": "x1", "name": "Bash", "input": { "command": "bun test" }, "at": 1, "parent": "a1" });
        let events: Vec<Value> = std::iter::once(step).chain(more.iter().cloned()).collect();
        json!({ "row": { "id": "a1", "kind": "agent", "title": "Move the rules", "state": state, "startedAt": 1 },
            "prompt": "Move them.", "events": events })
    };
    answer(&answers, "/api/chat/work/page a1", &agent("running", &[]));
    page.follow("work-row-a1");
    until(&mut page, |s| s["pages"][0]["steps"] == 1);
    page.follow("log-step-x1");
    assert_eq!(state(&mut page)["pages"][1]["state"], "Running");
    let done =
        json!({ "kind": "tool_result", "id": "r1", "toolUseId": "x1", "text": "18 pass", "at": 2, "parent": "a1" });
    answer(&answers, "/api/chat/work/page a1", &agent("running", &[done]));
    until(&mut page, |s| s["pages"][1]["text"] == "18 pass");
    assert_eq!(state(&mut page)["pages"][1]["state"], "Done");
}

#[gpui_kit::test]
fn an_edit_shows_the_lines_it_changed_and_a_failed_one_its_answer(cx: &mut TestAppContext) {
    let (mut page, answers) = page(cx);
    let agent = |failed: bool| {
        let input = json!({ "file_path": "/w/src/repairs.ts", "old_string": "a\nb", "new_string": "a\nc" });
        json!({ "row": { "id": "a1", "kind": "agent", "title": "Move the rules", "state": "running", "startedAt": 1 },
            "prompt": "Move them.", "events": [
                { "kind": "tool_use", "id": "x1", "name": "Edit", "input": input, "at": 1, "parent": "a1" },
                { "kind": "tool_result", "id": "r1", "toolUseId": "x1", "text": "ok", "isError": failed, "at": 2, "parent": "a1" },
            ] })
    };
    answer(&answers, "/api/chat/work/page a1", &agent(false));
    page.follow("work-row-a1");
    until(&mut page, |s| s["pages"][0]["steps"] == 2);
    page.follow("log-step-x1");
    assert_eq!(state(&mut page)["pages"][1]["changed"], json!([3]));
    assert!(page.cx.debug_bounds("work-copy").is_none());
    answer(&answers, "/api/chat/work/page a1", &agent(true));
    until(&mut page, |s| s["pages"][1]["state"] == "Failed");
    assert_eq!(state(&mut page)["pages"][1]["changed"], json!([]));
}

#[gpui_kit::test]
fn stop_all_asks_and_stops_what_it_named(cx: &mut TestAppContext) {
    let (mut page, _answers) = page(cx);
    let before = page.sent().len();
    page.follow("work-stop-all");
    let text = "bun test prices and Why teal stop. What is done so far stays.";
    assert_eq!(state(&mut page)["asks"], text);
    page.follow("question-cancel");
    assert_eq!(
        (state(&mut page)["asks"].clone(), page.sent().len()),
        (Value::Null, before)
    );
    page.follow("work-stop-all");
    page.follow("question-act");
    let one = ClientMessage::StopTask {
        tool_use_id: "t1".into(),
    };
    assert_eq!(page.sent()[before..], [one, ClientMessage::Interrupt]);
}

#[gpui_kit::test]
fn stop_all_before_the_rows_are_read_asks_when_they_are(cx: &mut TestAppContext) {
    let (mut page, _answers) = page(cx);
    let work = page.chat.read_with(page.cx, |t, _| t.work.clone());
    let rows = work.update(page.cx, |w, cx| {
        cx.notify();
        w.rows.remove("c1").unwrap()
    });
    page.cx.run_until_parked();
    // There is nothing to search yet.
    assert!(page.cx.debug_bounds("work-only-failed").is_none());
    page.follow("work-stop-all");
    assert_eq!(state(&mut page)["asks"], Value::Null);
    work.update(page.cx, |w, cx| w.took(Ok(rows), cx));
    page.cx.run_until_parked();
    assert!(state(&mut page)["asks"].is_string());
    assert!(page.cx.debug_bounds("work-only-failed").is_some());
}

#[gpui_kit::test]
fn a_row_and_the_last_that_runs_stop_without_a_question(cx: &mut TestAppContext) {
    let (mut page, _answers) = page(cx);
    page.follow("work-stop-t1");
    let one = ClientMessage::StopTask {
        tool_use_id: "t1".into(),
    };
    assert_eq!(page.sent().pop(), Some(one));
    assert_eq!(state(&mut page)["pages"], json!([]));
    page.follow("work-stop-all");
    assert_eq!(page.sent().pop(), Some(ClientMessage::Interrupt));
}
