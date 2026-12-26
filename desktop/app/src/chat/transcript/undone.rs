// What you decided about a turn's changes, in one line, and the way to bring undone ones back: over the box for the last
// turn, under its line for an earlier one. The phone has the same rules in Undone.kt (`shared/fixtures/undone.json`).
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use crate::chat::Transcript;
use crate::chat::changes::{look_line, rules};
use crate::chat::findings::over_box;
use crate::net::NetResult;
use crate::protocol::{ChangedSince, ChatEvent, ClientMessage, ReviewFile};
use crate::store::Store;
use crate::theme::{Colors, kit, tokens};
use crate::time;

const KEPT_MS: i64 = 30 * 86_400_000;
const BRING: &str = "Bring the changes back";

// The changes that are on their way back.
pub struct BringingBack {
    chat: String,
    review: String,
    state: State,
    _task: Task<()>,
}

enum State {
    Going,
    // These changed since the undo, so it asks first.
    Changed(Vec<String>),
    Failed(String),
}

fn changes(n: usize) -> String {
    format!("{n} change{}", if n == 1 { "" } else { "s" })
}

// How many of all the changes are undone.
fn undone(files: &[ReviewFile]) -> (usize, usize) {
    let states = files.iter().flat_map(|f| match f.hunks.is_empty() {
        true => vec![&f.state],
        false => f.hunks.iter().map(|h| &h.state).collect(),
    });
    states.fold((0, 0), |(n, all), s| {
        (n + usize::from(s.as_deref() == Some("undone")), all + 1)
    })
}

fn are(n: usize) -> &'static str {
    if n == 1 { "is" } else { "are" }
}

// The line of changes that are all decided.
fn decided(files: &[ReviewFile], back: Option<usize>) -> String {
    match (undone(files), back) {
        ((0, _), Some(n)) if n > 0 => format!("{} {} back", changes(n), are(n)),
        ((0, 1), _) => "You kept the change".into(),
        ((0, _), _) => "You kept the changes".into(),
        ((n, all), _) if n == all => format!("You undid {}", changes(n)),
        ((n, all), _) => format!("You undid {n} of {}", changes(all)),
    }
}

// What is said about undone changes, and whether they can still come back.
fn offer(files: &[ReviewFile], undone_at: i64, now: i64) -> (String, bool) {
    if now - undone_at > KEPT_MS {
        let day = time::local(undone_at).strftime("%-d %B").to_string();
        let old =
            format!("These changes are from {day}. Their copies are kept for 30 days, so they can’t be brought back.");
        return (old, false);
    }
    let (n, all) = undone(files);
    let said = match n == all {
        true => "The files are as they were before.".into(),
        false => format!("{} {} undone.", changes(n), are(n)),
    };
    (said, true)
}

// The changes of the last turn. What you can do with them stands over the box.
pub fn last_review(events: &[ChatEvent]) -> Option<&ChatEvent> {
    let turn = events
        .iter()
        .rev()
        .take_while(|e| !matches!(e, ChatEvent::User { queued: false, .. }));
    turn.into_iter().find(|e| matches!(e, ChatEvent::Review { .. }))
}

fn line(this: &Entity<Transcript>, event: &ChatEvent, can: bool, c: &Colors) -> Option<Div> {
    let ChatEvent::Review {
        id,
        files,
        undone_at: Some(at),
        ..
    } = event
    else {
        return None;
    };
    let (said, back) = offer(files, *at, time::now_ms());
    let bring = (back && can).then(|| {
        let (this, id) = (this.clone(), id.clone());
        kit::button(ElementId::Name(format!("bring-back-{id}").into()), BRING, c)
            .debug_selector(|| "bring-back".into())
            .on_click(move |_, _, cx| this.update(cx, |t, cx| t.ask_bring_back(id.clone(), cx)))
    });
    Some(
        div()
            .debug_selector(|| "undone-line".into())
            .flex()
            .items_center()
            .gap(tokens::SPACE_12)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_CARD)
            .bg(c.field)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg)
            .child(div().flex_1().min_w_0().child(said))
            .children(bring),
    )
}

// The row of a turn's changes: what you decided, or how many files wait for you when that is not over the box. It opens
// them.
pub(super) fn review(this: &Entity<Transcript>, event: &ChatEvent, store: &Store, c: &Colors) -> AnyElement {
    let ChatEvent::Review {
        id,
        files,
        result,
        back,
        ..
    } = event
    else {
        return div().into_any_element();
    };
    let can = store.chats.session.read_only != Some(true);
    let over = store.chats.part.is_none() && can;
    let last = over && last_review(&store.chats.events).and_then(ChatEvent::id) == Some(id.as_str());
    if last && result.is_none() {
        return div().into_any_element();
    }
    let says = match result {
        Some(_) => decided(files, *back),
        None => rules::changed(files.len()),
    };
    let (list, review, hover) = (this.clone(), id.clone(), c.fg_strong);
    let row = div()
        .id(ElementId::Name(format!("review-{id}").into()))
        .debug_selector(|| "review-line".into())
        .flex()
        .items_center()
        .gap(tokens::SPACE_6)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .cursor_pointer()
        .hover(move |d| d.text_color(hover))
        .child(says)
        .child(kit::icon("chevron-right", px(12.), c.fg_muted))
        .on_click(move |_, window, cx| {
            list.read(cx)
                .changes
                .clone()
                .update(cx, |w, cx| w.show(&review, window, cx))
        });
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_8)
        .child(row)
        .children(if last || result.is_none() {
            None
        } else {
            line(this, event, can, c)
        })
        .into_any_element()
}

impl Transcript {
    // Over the box.
    pub(in crate::chat) fn undone_line(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let chats = &self.store.read(cx).chats;
        if !chats.asks.is_empty() {
            return None;
        }
        let can = chats.session.read_only != Some(true);
        let last = last_review(&chats.events);
        let line = match last {
            Some(ChatEvent::Review {
                id,
                files,
                result: None,
                ..
            }) if can => {
                let (review, pages) = (id.clone(), self.changes.clone());
                let (line, look) = look_line(files.len(), c);
                line.child(look.on_click(move |_, window, cx| {
                    pages.update(cx, |w, cx| w.show(&review, window, cx));
                }))
            }
            _ => return self.after_review(last, can, c, cx),
        };
        Some(div().flex_none().px(tokens::SPACE_16).pb(tokens::SPACE_8).child(line))
    }

    // Once each change is decided: the way back for the undone ones, and what a review found.
    fn after_review(&self, last: Option<&ChatEvent>, can: bool, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let undone = last.and_then(|e| line(&cx.entity(), e, can, c));
        let kept = matches!(last, Some(ChatEvent::Review { files, result: Some(_), undone_at: None, .. }) if self::undone(files).0 == 0);
        let rests = self.store.read(cx).chats.session.running != Some(true);
        let found = over_box(&self.findings, &self.store, kept && rests, c, cx);
        if undone.is_none() && found.is_none() {
            return None;
        }
        let lines = div().flex().flex_col().flex_none().gap(tokens::SPACE_8);
        let lines = lines.px(tokens::SPACE_16).pb(tokens::SPACE_8);
        Some(lines.children(undone).children(found))
    }

    // Looks first which files changed since the undo.
    fn ask_bring_back(&mut self, review: String, cx: &mut Context<Self>) {
        if self
            .bringing_back
            .as_ref()
            .is_some_and(|b| matches!(b.state, State::Going))
        {
            return;
        }
        let store = self.store.read(cx);
        let (api, chat) = (store.api(), store.chat_id().to_owned());
        let (of, id) = (chat.clone(), review.clone());
        let read = cx.background_spawn(async move { api.changed_since(&of, &id) });
        let task = cx.spawn(async move |this, cx| {
            let got: NetResult<ChangedSince> = read.await;
            let _ = this.update(cx, |t, cx| match got {
                Ok(c) if c.files.is_empty() => t.bring_back(vec![], cx),
                Ok(c) => t.bringing_back_is(State::Changed(c.files), cx),
                Err(why) => t.bringing_back_is(State::Failed(why.to_string()), cx),
            });
        });
        self.bringing_back = Some(BringingBack {
            chat,
            review,
            state: State::Going,
            _task: task,
        });
        cx.notify();
    }

    fn bringing_back_is(&mut self, state: State, cx: &mut Context<Self>) {
        if let Some(b) = &mut self.bringing_back {
            b.state = state;
        }
        cx.notify();
    }

    fn bring_back(&mut self, over: Vec<String>, cx: &mut Context<Self>) {
        let Some(b) = &self.bringing_back else { return };
        let msg = ClientMessage::BringBack {
            id: b.review.clone(),
            over,
        };
        let done = self.store.update(cx, |s, cx| s.tell_chat(b.chat.clone(), msg, cx));
        let task = cx.spawn(async move |this, cx| {
            let done = done.await;
            let _ = this.update(cx, |t, cx| match done {
                Err(why) => t.bringing_back_is(State::Failed(why), cx),
                Ok(()) => {
                    t.bringing_back = None;
                    cx.notify();
                }
            });
        });
        if let Some(b) = &mut self.bringing_back {
            (b.state, b._task) = (State::Going, task);
        }
        cx.notify();
    }

    pub(in crate::chat) fn bring_question(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let here = self.store.read(cx).chat_id().to_owned();
        self.bringing_back.take_if(|b| b.chat != here);
        let (title, text, act, files) = match &self.bringing_back.as_ref()?.state {
            State::Going => return None,
            State::Changed(files) => (
                "Write over your later changes?",
                "These files changed after the undo. They get the text they had before it:".to_owned(),
                "Bring back",
                files.clone(),
            ),
            State::Failed(why) => ("The changes are not back", why.clone(), "Retry", vec![]),
        };
        let yes = cx.listener(|t: &mut Self, _, _, cx| match &t.bringing_back {
            Some(BringingBack {
                state: State::Changed(files),
                ..
            }) => {
                let over = files.clone();
                t.bring_back(over, cx);
            }
            Some(b) => {
                let review = b.review.clone();
                t.ask_bring_back(review, cx);
            }
            None => {}
        });
        let no = cx.listener(|t: &mut Self, _, _, cx| {
            t.bringing_back = None;
            cx.notify();
        });
        Some(
            kit::dialog("bring-back", title, text, act, yes, no)
                .files(files, None)
                .into_any_element(),
        )
    }

    // For the tests over the bridge.
    pub fn undone_state(&self, cx: &App) -> Value {
        let offered = match last_review(&self.store.read(cx).chats.events) {
            Some(ChatEvent::Review {
                files,
                result: Some(_),
                undone_at: Some(at),
                ..
            }) => Some(offer(files, *at, time::now_ms())),
            _ => None,
        };
        json!({
            "line": offered,
            "asks": self.bringing_back.as_ref().map(|b| match &b.state {
                State::Going => json!("going"),
                State::Changed(files) => json!(files),
                State::Failed(why) => json!({ "failed": why }),
            }),
        })
    }
}

#[cfg(test)]
mod tests {
    use core::prelude::v1::test;

    use gpui_kit::TestAppContext;

    use super::*;
    use crate::chat::composer::ask_tests::Page;
    use crate::chat::work::tests::{Answers, answer, serve};

    #[test]
    fn the_lines_follow_the_shared_cases() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/undone.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let files: Vec<ReviewFile> = serde_json::from_value(c["files"].clone()).unwrap();
            let back = c["broughtBack"].as_u64().map(|n| n as usize);
            let line = (c["decided"] == true).then(|| decided(&files, back));
            let offered = c["undoneAt"]
                .as_i64()
                .map(|at| offer(&files, at, c["now"].as_i64().unwrap()));
            let (said, can) = offered.map_or((None, false), |(said, can)| (Some(said), can));
            assert_eq!(
                json!([line, said, can]),
                json!([c["line"], c["mac"], c["back"]]),
                "{}",
                c["name"]
            );
        }
    }

    fn show(page: &mut Page, events: &Value) {
        let session = json!({ "id": "c1", "sessionId": "s-c1", "cwd": "/w" });
        let state = json!({ "session": session, "status": "", "events": events, "pending": [] });
        page.say(&json!({ "type": "init", "state": state }));
    }

    fn until(page: &mut Page, is: impl Fn(&Value) -> bool) {
        for _ in 0..200 {
            page.cx.run_until_parked();
            if is(&page.chat.read_with(page.cx, |t, cx| t.undone_state(cx))["asks"]) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        panic!("{}", page.chat.read_with(page.cx, |t, cx| t.undone_state(cx)));
    }

    #[gpui_kit::test]
    fn a_file_changed_since_is_named_before_it_is_written_over(cx: &mut TestAppContext) {
        let answers = Answers::default();
        let mut page = Page::at(&serve(answers.clone()), cx);
        page.cx.update(|_, cx| crate::theme::dialog::init(cx));
        let user = |id: &str| json!({ "id": id, "kind": "user", "text": "Prices", "at": 1 });
        let files = json!([{ "path": "a.ts", "hunks": [], "created": true, "state": "undone" }]);
        let review = json!({ "id": "r1", "kind": "review", "files": files, "result": "Undid 1", "undoneAt": time::now_ms(), "at": 2 });
        show(&mut page, &json!([user("u1"), review]));
        answer(&answers, "/api/review/changed r1", &json!({ "files": ["a.ts"] }));
        page.follow("bring-back");
        until(&mut page, |asks| *asks == json!(["a.ts"]));
        page.follow("dialog-act");
        until(&mut page, Value::is_null);
        let sent = page.sent().pop();
        assert!(
            matches!(&sent, Some(ClientMessage::BringBack { id, over }) if id == "r1" && over == &["a.ts"]),
            "{sent:?}"
        );

        // After your next message the offer stands under the line in the chat.
        show(&mut page, &json!([user("u1"), review, user("u2")]));
        assert_eq!(
            page.chat.read_with(page.cx, |t, cx| t.undone_state(cx))["line"],
            Value::Null
        );
        page.follow("bring-back");
        until(&mut page, |asks| *asks == json!(["a.ts"]));
    }
}
