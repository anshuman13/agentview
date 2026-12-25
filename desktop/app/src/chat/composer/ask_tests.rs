// What was filled in on an open request while another chat shows.
use std::time::Duration;

use gpui_kit::{AppContext, Entity, Modifiers, Pixels, Point, TestAppContext, VisualTestContext, WindowAppearance};
use serde_json::{Value, json};

use super::ask::AskCard;
use crate::chat::Transcript;
use crate::net::{Api, StreamEvent};
use crate::protocol::{ClientMessage, parse_message};
use crate::shell::wake;
use crate::store::{Drafts, Go, Store};
use crate::theme::Theme;

struct Page<'a> {
    chat: Entity<Transcript>,
    store: Entity<Store>,
    cx: &'a mut VisualTestContext,
}

impl Page<'_> {
    fn new(cx: &mut TestAppContext) -> Page<'_> {
        cx.executor().allow_parking();
        let dir = std::env::temp_dir().join(format!("agentview-ask-{}", uuid::Uuid::new_v4()));
        let (store, drafts) = cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
            wake::stand(true, true, cx);
            // A port nothing listens on.
            let store = Store::connect(Api::new("http://127.0.0.1:9"), "", cx);
            (store, cx.new(|_| Drafts::open(&dir)))
        });
        let held = store.clone();
        let (chat, cx) = cx.add_window_view(|window, cx| Transcript::new(held, drafts, window, cx));
        Page { chat, store, cx }
    }

    fn say(&mut self, msg: &Value) {
        self.hear(msg);
        self.cx.executor().advance_clock(Duration::from_secs(1));
        self.cx.run_until_parked();
    }

    // The same without the time that passes after it.
    fn hear(&mut self, msg: &Value) {
        let msg = parse_message(&msg.to_string()).expect("message");
        self.store
            .update(self.cx, |s, cx| s.take(StreamEvent::Message(Box::new(msg)), cx));
        self.cx.run_until_parked();
    }

    fn show(&mut self, id: &str, pending: &Value) {
        self.say(&Self::state(id, pending));
    }

    fn state(id: &str, pending: &Value) -> Value {
        let session = json!({ "id": id, "sessionId": format!("s-{id}"), "cwd": "/w" });
        let state = json!({ "session": session, "status": "", "events": [], "pending": pending });
        json!({ "type": "init", "state": state })
    }

    fn click(&mut self, at: Point<Pixels>) {
        self.cx.simulate_click(at, Modifiers::default());
        self.cx.run_until_parked();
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

    fn sent(&mut self) -> Vec<ClientMessage> {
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
    page.show("c2", &json!([plan("p2")]));
    let card = page.card();
    page.cx
        .update(|window, cx| card.update(cx, |c, cx| c.refuse(window, cx)));
    page.write(&card, 0, "Shorter");
    drop(card);

    page.show("c1", &json!([questions("q1")]));
    let (picks, typed, _) = page.card().read_with(page.cx, |c, cx| c.filled(cx));
    assert_eq!((&picks[&0], &picks[&1]), (&vec!["B".to_owned()], &vec!["A".to_owned()]));
    assert_eq!(typed, ["", "", "Teal"]);
    page.show("c2", &json!([plan("p2")]));
    let (_, typed, denying) = page.card().read_with(page.cx, |c, cx| c.filled(cx));
    assert_eq!((typed, denying), (vec!["Shorter".to_owned()], true));

    // Answered elsewhere in the meantime.
    assert_eq!(page.chat.read_with(page.cx, |t, _| t.asks.away()), 1);
    page.show("c1", &json!([]));
    assert_eq!(page.chat.read_with(page.cx, |t, _| t.asks.away()), 1);
    page.show("c2", &json!([]));
    assert_eq!(page.chat.read_with(page.cx, |t, _| t.asks.away()), 0);
}

#[gpui_kit::test]
fn a_permission_of_another_chat_takes_no_keys(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    page.show("c1", &json!([plan("p1")]));
    let card = page.card();
    page.write(&card, 0, "Shorter");
    let gone = card.downgrade();
    drop(card);
    page.show("c2", &json!([]));
    std::thread::sleep(Duration::from_millis(450));
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    assert_eq!(page.sent(), []);
    assert!(gone.upgrade().is_none());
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
    let (picks, ..) = page.child().unwrap().read_with(page.cx, |c, cx| c.filled(cx));
    assert_eq!(picks[&0], ["B"]);
    page.show("c2", &json!([]));
    page.say(&live(Value::Null));
    page.show("c1", &json!([]));
    page.say(&live(questions("q1")));
    let (picks, ..) = page.child().unwrap().read_with(page.cx, |c, cx| c.filled(cx));
    assert!(picks.is_empty());
}

#[gpui_kit::test]
fn a_second_press_does_not_answer_the_next_request(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let both = json!([plan("p1"), plan("p2"), plan("p3")]);
    page.show("c1", &both);
    let allowed = |page: &mut Page| -> Vec<&str> {
        let held = |id: &&str| page.store.read_with(page.cx, |s, _| s.held(id).is_some());
        ["p3", "p2", "p1"].into_iter().filter(held).collect()
    };
    // The last card stands on the box, and the one before it takes its place.
    let at = page.cx.debug_bounds("ask-Approve").expect("button").center();
    page.click(at);
    assert_eq!(allowed(&mut page), ["p3"]);
    page.hear(&Page::state("c1", &json!([plan("p1"), plan("p2")])));
    // The store tells it a moment later.
    page.cx.executor().advance_clock(Duration::from_millis(100));
    page.cx.run_until_parked();
    // By a click and by the key.
    let at = page.cx.debug_bounds("ask-Approve").expect("button").center();
    page.click(at);
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    assert_eq!(allowed(&mut page), ["p3"]);
    page.cx.executor().advance_clock(Duration::from_secs(1));
    page.cx.run_until_parked();
    page.click(at);
    assert_eq!(allowed(&mut page), ["p3", "p2"]);
}

#[gpui_kit::test]
fn an_answer_goes_out_once_its_undo_is_over(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let wait = |page: &mut Page, secs: u64| {
        page.cx.executor().advance_clock(Duration::from_secs(secs));
        page.cx.run_until_parked();
    };
    page.show("c1", &json!([plan("p1")]));
    wait(&mut page, 1);
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    page.cx.run_until_parked();
    wait(&mut page, 1);
    // The keys do nothing on what is answered, and Undo brings the card back.
    page.chat.update(page.cx, |t, cx| t.allow(false, cx));
    let undo = page.cx.debug_bounds("answer-undo").expect("undo").center();
    page.click(undo);
    wait(&mut page, 10);
    assert_eq!(page.sent(), []);
    let at = page.cx.debug_bounds("ask-Approve").expect("button").center();
    page.click(at);
    wait(&mut page, 4);
    assert_eq!(page.sent(), []);
    wait(&mut page, 1);
    let sent = page.sent();
    assert!(
        matches!(&sent[..], [ClientMessage::Permission { allow: true, .. }]),
        "{sent:?}"
    );
}

#[gpui_kit::test]
fn what_follows_an_answer_waits_for_it(cx: &mut TestAppContext) {
    let mut page = Page::new(cx);
    let tell = |page: &mut Page, id: &str, then: ClientMessage| {
        page.store.update(page.cx, |s, cx| {
            let go = Go::Chat(ClientMessage::Answer {
                id: id.into(),
                answers: [].into(),
            });
            s.hold(id, "c1".into(), String::new(), go, cx);
            s.tell_chat("c1".into(), then, cx).detach();
        });
        page.cx.executor().advance_clock(Duration::from_secs(10));
        page.sent().len()
    };
    assert_eq!(tell(&mut page, "p1", ClientMessage::SendNow { id: "m".into() }), 2);
    assert!(matches!(page.sent()[0], ClientMessage::Answer { .. }));
    // A chat you stop gets no answer.
    assert_eq!(tell(&mut page, "p2", ClientMessage::Interrupt), 3);
}
