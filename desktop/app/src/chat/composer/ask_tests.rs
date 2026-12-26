// What was filled in on an open request while another chat shows, or after the app was closed.
use std::path::Path;
use std::time::Duration;

use gpui_kit::{
    AppContext, Bounds, Entity, Modifiers, TestAppContext, VisualTestContext, WindowAppearance, point, px, size,
};
use serde_json::{Value, json};

use super::ask::AskCard;
use crate::chat::Transcript;
use crate::net::{Api, StreamEvent};
use crate::protocol::{ClientMessage, parse_message};
use crate::shell::wake;
use crate::store::{Drafts, Store};
use crate::theme::{Theme, tokens};

// A port nothing listens on.
const NOWHERE: &str = "http://127.0.0.1:9";

pub struct Page<'a> {
    pub chat: Entity<Transcript>,
    pub store: Entity<Store>,
    pub drafts: Entity<Drafts>,
    pub cx: &'a mut VisualTestContext,
}

impl Page<'_> {
    fn new(cx: &mut TestAppContext) -> Page<'_> {
        Page::at(NOWHERE, cx)
    }

    // Against the server at `url`.
    pub fn at<'a>(url: &str, cx: &'a mut TestAppContext) -> Page<'a> {
        cx.executor().allow_parking();
        cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
            wake::stand(true, true, cx);
        });
        let dir = std::env::temp_dir().join(format!("agentview-ask-{}", uuid::Uuid::new_v4()));
        Page::open_at(url, &dir, cx)
    }

    // The app with its files in `dir`.
    fn open<'a>(dir: &Path, cx: &'a mut TestAppContext) -> Page<'a> {
        Page::open_at(NOWHERE, dir, cx)
    }

    fn open_at<'a>(url: &str, dir: &Path, cx: &'a mut TestAppContext) -> Page<'a> {
        let (store, drafts) = cx.update(|cx| {
            let store = Store::connect(Api::new(url), "", cx);
            (store, cx.new(|_| Drafts::open(dir)))
        });
        let held = (store.clone(), drafts.clone());
        let (chat, cx) = cx.add_window_view(|window, cx| Transcript::new(held.0, held.1, window, cx));
        // As the shell does.
        chat.update(cx, |t, _| t.room = tokens::CHAT_W);
        Page {
            chat,
            store,
            drafts,
            cx,
        }
    }

    pub fn say(&mut self, msg: &Value) {
        let msg = parse_message(&msg.to_string()).expect("message");
        self.store
            .update(self.cx, |s, cx| s.take(StreamEvent::Message(Box::new(msg)), cx));
        self.cx.executor().advance_clock(Duration::from_secs(1));
        self.cx.run_until_parked();
    }

    pub fn show(&mut self, id: &str, pending: &Value) {
        let session = json!({ "id": id, "sessionId": format!("s-{id}"), "cwd": "/w" });
        let state = json!({ "session": session, "status": "", "events": [], "pending": pending });
        self.say(&json!({ "type": "init", "state": state }));
    }

    fn card(&mut self) -> Entity<AskCard> {
        self.chat.read_with(self.cx, |t, _| t.cards().remove(0))
    }

    fn child(&mut self) -> Option<Entity<AskCard>> {
        self.chat
            .read_with(self.cx, |t, cx| t.running.view.read(cx).cards().pop())
    }

    fn write(&mut self, card: &Entity<AskCard>, q: usize, text: &str) {
        self.cx
            .update(|window, cx| card.update(cx, |c, cx| c.write(q, text, window, cx)));
        self.cx.run_until_parked();
    }

    fn click(&mut self, button: &'static str) {
        // A card takes no click at first.
        std::thread::sleep(Duration::from_millis(550));
        let at = self.cx.debug_bounds(button).expect(button).center();
        self.cx.simulate_click(at, Modifiers::default());
        self.cx.run_until_parked();
    }

    // A click on a link of the card, which it takes at once.
    pub fn follow(&mut self, link: &'static str) {
        let at = self.cx.debug_bounds(link).expect(link).center();
        self.cx.simulate_click(at, Modifiers::default());
        self.cx.run_until_parked();
    }

    pub fn sent(&mut self) -> Vec<ClientMessage> {
        self.store.read_with(self.cx, |s, _| s.sent.clone())
    }
}

fn questions(id: &str) -> Value {
    let q = |text: &str| {
        let option = |l: &str| json!({ "label": l, "description": "" });
        json!({ "question": text, "header": "", "options": [option("A"), option("B")] })
    };
    json!({ "kind": "question", "id": id, "questions": [q("One?"), q("Two?"), q("Three?")] })
}

fn plan(id: &str) -> Value {
    json!({ "kind": "permission", "id": id, "toolName": "ExitPlanMode", "title": "Plan", "input": { "plan": "1. Read" } })
}

#[gpui_kit::test]
fn a_half_answer_is_there_after_a_look_at_another_chat(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([questions("q1")]));
    let card = page.card();
    card.update(page.cx, |c, cx| {
        c.choose(0, 1, cx);
        c.choose(1, 0, cx);
    });
    page.write(&card, 2, "Teal");
    drop(card);
    page.show("c2", &json!([plan("p2")]));

    page.show("c1", &json!([questions("q1")]));
    let (_, replies) = page.card().read_with(page.cx, |c, _| c.filled());
    assert_eq!(
        (&replies[0].picked[..], &replies[1].picked[..]),
        (&["B".to_owned()][..], &["A".to_owned()][..])
    );
    assert_eq!(replies[2].typed, "Teal");
    page.show("c2", &json!([plan("p2")]));

    // Answered elsewhere in the meantime.
    assert_eq!(page.chat.read_with(page.cx, |t, _| t.asks.away()), 1);
    page.show("c1", &json!([]));
    assert_eq!(page.chat.read_with(page.cx, |t, _| t.asks.away()), 0);
}

#[gpui_kit::test]
fn the_second_question_is_answered_after_the_app_was_closed(cx: &mut TestAppContext) {
    let dir = std::env::temp_dir().join(format!("agentview-closed-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let mut two = questions("q1");
    two["questions"].as_array_mut().unwrap().pop();
    let asked = json!([two]);
    // Only for the setup of the app.
    drop(Page::new(cx));

    let mut page = Page::open(&dir, cx);
    page.show("c1", &asked);
    page.click("ask-B");
    page.click("ask-go");
    assert_eq!(page.card().read_with(page.cx, |c, _| c.filled().0), 1);
    assert_eq!(page.sent(), []);
    // As the shell does on a quit.
    page.drafts.update(page.cx, |d, _| d.write());
    drop(page);

    let mut page = Page::open(&dir, cx);
    page.show("c1", &asked);
    assert_eq!(page.card().read_with(page.cx, |c, _| c.filled().0), 1);
    page.click("ask-back");
    let (step, replies) = page.card().read_with(page.cx, |c, _| c.filled());
    assert_eq!((step, &replies[0].picked[..]), (0, &["B".to_owned()][..]));
    page.click("ask-go");
    page.click("ask-A");
    page.click("ask-go");
    let sent = page.sent();
    assert_eq!(
        serde_json::to_value(&sent[0]).unwrap(),
        json!({ "type": "answer", "id": "q1", "answers": { "One?": "B", "Two?": "A" } })
    );
    std::fs::remove_dir_all(dir).unwrap();
}

#[gpui_kit::test]
fn a_double_click_answers_one_of_six_requests(cx: &mut TestAppContext) {
    let command = |n: u32| {
        json!({ "kind": "permission", "id": format!("p{n}"), "toolName": "Bash", "title": "Can it run this command?",
            "input": { "command": format!("bun run step{n}") }, "canAlwaysAllow": true })
    };
    let mut page = Page::new(cx);
    let click = |page: &mut Page| {
        let at = page.cx.debug_bounds("ask-Allow").expect("Allow").center();
        page.cx.simulate_click(at, Modifiers::default());
    };
    let behind = |page: &mut Page| {
        let cards = page.chat.read_with(page.cx, |t, _| t.cards());
        assert_eq!(cards.len(), 1);
        cards[0].read_with(page.cx, |c, _| c.behind())
    };
    page.show("c1", &(1..=6).map(command).collect());
    assert_eq!(behind(&mut page), 5);
    std::thread::sleep(Duration::from_millis(550));
    click(&mut page);
    page.show("c1", &(2..=6).map(command).collect());
    assert_eq!(behind(&mut page), 4);
    click(&mut page);
    let ids: Vec<_> = page
        .sent()
        .into_iter()
        .map(|m| serde_json::to_value(m).unwrap()["id"].clone())
        .collect();
    assert_eq!(ids, ["p1"]);
}

#[gpui_kit::test]
fn one_click_denies_and_the_box_asks_why(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([plan("p1"), plan("p2")]));
    std::thread::sleep(Duration::from_millis(550));
    page.chat.update(page.cx, |t, cx| t.refuse(cx));
    let msg = |m: &ClientMessage| serde_json::to_value(m).unwrap();
    assert_eq!(
        page.sent().iter().map(msg).collect::<Vec<_>>(),
        [json!({ "type": "permission", "id": "p1", "allow": false })]
    );
    let denied = |page: &mut Page| page.store.read_with(page.cx, |s, _| s.denied().map(<[String]>::to_vec));
    assert_eq!(denied(&mut page), Some(vec!["p1".to_owned(), "p2".to_owned()]));
    // The next message is the reason, so the box asks no more.
    let text = "Use the package we have";
    page.store.update(page.cx, |s, cx| {
        let msg = ClientMessage::Queue {
            text: text.into(),
            id: None,
        };
        s.say("m1", text, msg, cx).detach();
    });
    assert_eq!(denied(&mut page), None);
}

#[gpui_kit::test]
fn a_request_has_the_place_of_the_box_until_you_write(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([]));
    let composer = page.chat.read_with(page.cx, |t, _| t.composer.clone());
    let state = |page: &mut Page| {
        page.cx.run_until_parked();
        let state = page.cx.update(|window, cx| composer.read(cx).box_state(window, cx));
        (state["shown"].clone(), state["focus"].clone())
    };
    page.cx
        .update(|window, cx| composer.update(cx, |c, cx| c.focus(window, cx)));
    assert_eq!(state(&mut page), (json!(true), json!("text")));
    page.show("c1", &json!([plan("p1")]));
    assert_eq!(state(&mut page), (json!(false), Value::Null));
    page.cx
        .update(|window, cx| composer.update(cx, |c, cx| c.type_in("x".into(), window, cx)));
    assert_eq!(state(&mut page), (json!(true), json!("text")));
    page.cx.simulate_keystrokes("backspace");
    assert_eq!(state(&mut page), (json!(false), Value::Null));
}

#[gpui_kit::test]
fn the_last_answer_leads_to_the_next_chat_that_waits(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let live = |mine: usize, other: usize| {
        json!({ "type": "live", "chats": [
            { "id": "c1", "sessionId": "s-c1", "lastActive": 1, "pending": mine },
            { "id": "c2", "sessionId": "s-c2", "title": "Gift cards", "lastActive": 2, "pending": other },
        ] })
    };
    let next = |page: &mut Page| {
        let state = page.chat.read_with(page.cx, |t, cx| t.above_state(cx));
        state["next"].clone()
    };
    page.show("c1", &json!([plan("p1")]));
    page.say(&live(1, 1));
    std::thread::sleep(Duration::from_millis(550));
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    assert_eq!(next(&mut page), Value::Null);
    page.show("c1", &json!([]));
    page.say(&live(0, 1));
    assert_eq!(next(&mut page), "Gift cards");
    assert!(page.cx.debug_bounds("next-open").is_some());
    page.say(&live(0, 0));
    assert_eq!(next(&mut page), Value::Null);
}

#[gpui_kit::test]
fn a_permission_of_another_chat_takes_no_keys(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([plan("p1")]));
    let card = page.card();
    let gone = card.downgrade();
    drop(card);
    page.show("c2", &json!([]));
    std::thread::sleep(Duration::from_millis(550));
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    assert_eq!(page.sent(), []);
    assert!(gone.upgrade().is_none());
}

#[gpui_kit::test]
fn a_childs_delete_is_opened_and_not_allowed(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let request = json!({ "kind": "permission", "id": "p1", "toolName": "Bash", "title": "Can it run this command?",
        "input": { "command": "rm -r old" }, "confirmFirst": true });
    page.show("c1", &json!([]));
    page.say(&json!({ "type": "live", "chats": [
        { "id": "c1", "sessionId": "s-c1" },
        { "id": "k1", "sessionId": "s-k1", "sideOf": "s-c1", "running": true, "pending": 1, "request": request },
    ] }));
    assert!(page.cx.debug_bounds("ask-Allow").is_none());
    assert!(page.cx.debug_bounds("ask-Open").is_some());
    let card = page.child().unwrap();
    std::thread::sleep(Duration::from_millis(550));
    card.update(page.cx, |c, cx| c.allow(false, cx));
    assert_eq!(page.sent(), []);
}

#[gpui_kit::test]
fn a_childs_half_answer_stays_too(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let live = |request: Value| {
        let pending = u32::from(!request.is_null());
        json!({ "type": "live", "chats": [
            { "id": "c1", "sessionId": "s-c1" },
            { "id": "c2", "sessionId": "s-c2" },
            { "id": "k1", "sessionId": "s-k1", "sideOf": "s-c1", "running": true, "pending": pending, "request": request },
        ] })
    };
    page.show("c1", &json!([]));
    page.say(&live(questions("q1")));
    let card = page.child().unwrap();
    card.update(page.cx, |c, cx| c.choose(0, 1, cx));
    drop(card);
    page.show("c2", &json!([]));
    assert!(page.child().is_none());
    page.show("c1", &json!([]));
    let (_, replies) = page.child().unwrap().read_with(page.cx, |c, _| c.filled());
    assert_eq!(replies[0].picked, ["B"]);
    page.show("c2", &json!([]));
    page.say(&live(Value::Null));
    page.show("c1", &json!([]));
    page.say(&live(questions("q1")));
    let (_, replies) = page.child().unwrap().read_with(page.cx, |c, _| c.filled());
    assert!(replies[0].picked.is_empty());
}

#[gpui_kit::test]
fn a_request_you_put_off_keeps_its_half_answer_and_asks_again_here(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([questions("q1")]));
    let card = page.card();
    card.update(page.cx, |c, cx| c.choose(0, 1, cx));
    drop(card);
    let mut off = questions("q1");
    off["until"] = json!(crate::time::now_ms() + 3_600_000);
    page.say(&json!({ "type": "pending", "request": off }));
    assert!(page.chat.read_with(page.cx, |t, _| t.cards().is_empty()));

    page.click("later-answer");
    let (_, replies) = page.card().read_with(page.cx, |c, _| c.filled());
    assert_eq!(replies[0].picked, ["B"]);
    // Quiet again after a look at another chat.
    page.show("c2", &json!([]));
    page.show("c1", &json!([off]));
    assert!(page.chat.read_with(page.cx, |t, _| t.cards().is_empty()));

    // Its time came.
    page.say(&json!({ "type": "pending", "request": questions("q1") }));
    let (_, replies) = page.card().read_with(page.cx, |c, _| c.filled());
    assert_eq!(replies[0].picked, ["B"]);
    assert_eq!(page.sent(), []);
}

// A command of 80 lines, which is more than the card has room for.
fn long_command(last: &str) -> Value {
    let lines: Vec<String> = (1..80).map(|n| format!("echo step {n}")).collect();
    let command = format!("{}\n{last}", lines.join("\n"));
    json!({ "kind": "permission", "id": "p1", "toolName": "Bash", "title": "Can it run this command?",
        "input": { "command": command }, "canAlwaysAllow": true })
}

#[gpui_kit::test]
fn a_command_that_deletes_is_allowed_after_its_end(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let mut request = long_command("rm -r old");
    let at = request["input"]["command"].as_str().unwrap().find("rm -r old");
    request["cantUndo"] = json!({ "parts": [{ "at": at, "text": "rm -r old" }], "says": "This deletes files." });
    page.show("c1", &json!([request]));
    page.click("ask-Allow");
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    page.chat.update(page.cx, |t, cx| t.allow(true, cx));
    assert_eq!(page.sent(), []);
    // The first click shows all of it, but not yet its end.
    page.follow("ask-all");
    page.click("ask-Allow");
    assert_eq!(page.sent(), []);
    for _ in 0..20 {
        if page.cx.debug_bounds("ask-all").is_none() {
            break;
        }
        page.follow("ask-all");
    }
    // There is no key for it, also not at the end.
    std::thread::sleep(Duration::from_millis(550));
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    assert_eq!(page.sent(), []);
    page.click("ask-Allow");
    let sent = serde_json::to_value(&page.sent()[0]).unwrap();
    assert_eq!(
        sent,
        json!({ "type": "permission", "id": "p1", "allow": true, "read": true })
    );
}

#[gpui_kit::test]
fn allow_waits_until_a_text_that_was_just_opened_is_laid_out(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let mut request = long_command("rm -r old");
    request["cantUndo"] = json!({ "parts": [], "says": "This deletes files." });
    page.show("c1", &json!([request]));
    let card = page.card();
    // The frame from before the click is looked at after it.
    let waits = page.cx.update(|window, cx| {
        card.update(cx, |a, cx| {
            a.whole = true;
            for _ in 0..3 {
                a.laid_out(Bounds::default(), window, cx);
            }
            a.waits()
        })
    });
    assert!(waits);
}

#[gpui_kit::test]
fn one_click_allows_a_folded_command_that_can_be_undone(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([long_command("echo done")]));
    assert!(page.cx.debug_bounds("ask-all").is_some());
    page.click("ask-Allow");
    assert_eq!(page.sent().len(), 1);
}

#[gpui_kit::test]
fn a_long_change_is_read_to_its_end_on_its_page(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let text: Vec<String> = (1..=1000).map(|n| format!("line {n}")).collect();
    let request = json!({ "kind": "permission", "id": "p1", "toolName": "Write", "title": "Can it change this file?",
        "input": { "file_path": "/w/list.txt", "content": text.join("\n") } });
    page.show("c1", &json!([request]));
    assert!(page.cx.debug_bounds("ask-Allow").is_none());
    page.click("ask-Read");
    assert!(page.cx.debug_bounds("read-allow").is_none());
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    page.click("read-back");
    assert!(page.cx.debug_bounds("ask-Read").is_some());
    assert_eq!(page.sent(), []);

    page.click("ask-Read");
    page.click("read-end");
    page.click("read-allow");
    let sent = serde_json::to_value(&page.sent()[0]).unwrap();
    assert_eq!(sent, json!({ "type": "permission", "id": "p1", "allow": true }));
}

#[gpui_kit::test]
fn a_change_that_cant_be_read_has_no_allow(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let request = json!({ "kind": "permission", "id": "p1", "toolName": "Edit", "title": "Can it change this file?",
        "input": { "file_path": "/w/list.txt" } });
    page.show("c1", &json!([request]));
    page.click("ask-Read");
    assert!(page.cx.debug_bounds("read-retry").is_some());
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    assert_eq!(page.sent(), []);
    page.click("read-deny");
    assert_eq!(page.sent().len(), 1);
}

#[gpui_kit::test]
fn comments_on_a_plan_that_were_not_sent_are_kept(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let steps: Vec<String> = (1..=60).map(|n| format!("{n}. Step {n}")).collect();
    let mut long = plan("p1");
    long["input"]["plan"] = json!(steps.join("\n\n"));
    page.show("c1", &json!([long]));
    assert!(page.cx.debug_bounds("ask-Start").is_none());
    page.click("ask-Read");
    page.click("read-part-1");
    let card = page.card();
    page.write(&card, 1, "Only on the site");
    drop(card);
    page.show("c2", &json!([]));

    page.show("c1", &json!([long]));
    let (_, replies) = page.card().read_with(page.cx, |c, _| c.filled());
    assert_eq!(replies[1].typed, "Only on the site");
    assert_eq!(page.sent(), []);
    page.click("ask-Read");
    page.click("read-send");
    let sent = serde_json::to_value(&page.sent()[0]).unwrap();
    let note = "Comments on the plan:\n\n> 2. Step 2\nOnly on the site";
    assert_eq!(
        sent,
        json!({ "type": "permission", "id": "p1", "allow": false, "note": note })
    );
}

#[gpui_kit::test]
fn a_click_on_the_words_of_a_plan_gives_its_comment_the_keys(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let mut long = plan("p1");
    let steps: Vec<String> = (1..=60).map(|n| format!("{n}. Step {n}")).collect();
    long["input"]["plan"] = json!(steps.join("\n\n"));
    page.show("c1", &json!([long]));
    page.click("ask-Read");
    std::thread::sleep(Duration::from_millis(550));
    // On the words, which can be selected, and not beside them.
    let part = page.cx.debug_bounds("read-part-1").unwrap();
    let words = point(part.left() + px(30.), part.center().y);
    page.cx.simulate_click(words, Modifiers::default());
    page.cx.run_until_parked();
    page.cx.simulate_input("Smaller");
    let (_, replies) = page.card().read_with(page.cx, |c, _| c.filled());
    assert_eq!(replies[1].typed, "Smaller");
}

#[gpui_kit::test]
fn a_time_that_cant_be_read_says_why_on_enter(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([plan("p1")]));
    let card = page.card();
    page.cx
        .update(|window, cx| card.update(cx, |a, cx| a.pick_time(window, cx)));
    page.cx.run_until_parked();
    page.cx.simulate_input("banana");
    page.cx.simulate_keystrokes("enter");
    // On the Mac, Enter also reaches the field as a change that changes nothing.
    page.cx.update(|_, cx| card.update(cx, |a, cx| a.typed_on(cx)));
    let why = |page: &mut Page| card.read_with(page.cx, |a, _| a.unset.clone());
    assert_eq!(
        why(&mut page).as_deref(),
        Some("Write a day or a time, such as Fri 14:00")
    );
    page.cx.simulate_input("s");
    assert_eq!(why(&mut page), None);
}

#[gpui_kit::test]
fn a_plan_starts_the_way_that_is_chosen(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let start = |id: &str, own: bool, picks: &[&'static str], page: &mut Page| {
        let mut asks = plan(id);
        asks["changes"] = json!(own);
        page.show(id, &json!([asks]));
        for pick in picks {
            page.click(pick);
        }
        page.click("ask-Start");
        serde_json::to_value(page.sent().last().unwrap()).unwrap()["changes"].clone()
    };
    assert_eq!(start("p1", false, &[], &mut page), json!(false));
    assert_eq!(start("p2", true, &[], &mut page), json!(true));
    assert_eq!(start("p3", false, &["goes-change"], &mut page), json!(true));
    assert_eq!(start("p4", true, &["goes-ask"], &mut page), json!(false));
}

#[gpui_kit::test]
fn the_row_under_the_message_fits_beside_a_page(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let session = json!({
        "id": "c1", "cwd": "/w", "permissionMode": "auto", "review": true,
        "model": "a-model-with-a-rather-long-name", "effort": "high",
    });
    page.say(&json!({ "type": "init", "state": { "session": session, "status": "", "events": [], "pending": [] } }));
    let mut row = |room: f32| {
        page.chat.update(page.cx, |t, cx| {
            t.room = px(room);
            cx.notify();
        });
        page.cx.simulate_resize(size(px(room), px(700.)));
        page.cx.run_until_parked();
        let mut at = |name| page.cx.debug_bounds(name).expect(name);
        (at("mode").size.width, at("send").right())
    };
    let (long, _) = row(804.);
    let (whole, _) = row(510.);
    let (mode, send) = row(350.);
    assert!(send <= px(334.), "{send:?}");
    // The short name, as wide as where there is room for it.
    assert!(whole < long / 2., "{whole:?} {long:?}");
    assert_eq!(mode, whole);
}
