// What the chat's last review found, one at a time and the most serious first, in the place of the conversation, which
// stands at the right. All findings lists those that wait.
pub mod rules;
mod view;

pub use view::over_box;

use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use rules::{key, next};

use crate::diff::Snippet;
use crate::net::NetResult;
use crate::protocol::{Finding, ReviewFindings};
use crate::store::{Changed, Found, Store};
use crate::workspace::editor::{code_lang, grammar};

// How long "Finding left as it is" shows.
const UNDO_FOR: Duration = Duration::from_secs(8);

// The one that was left last, for Undo.
struct Left {
    target: String,
    key: String,
    _leaves: Task<()>,
}

pub struct Findings {
    store: Entity<Store>,
    chat: String,
    review: Option<ReviewFindings>,
    read: Option<Task<()>>,
    not_read: bool,
    open: bool,
    list: bool,
    // The key of the one on the page. None is the first that waits.
    at: Option<String>,
    // Its lines, drawn from once.
    code: Option<(String, Snippet)>,
    // An answer is on its way to the server.
    going: Option<Task<()>>,
    failed: Option<String>,
    left: Option<Left>,
    field: Entity<InputState>,
    keys: FocusHandle,
    scroll: ScrollHandle,
    _subs: [Subscription; 3],
}

impl Findings {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field = cx.new(|cx| InputState::new(window, cx).placeholder("Search the findings"));
        let subs = [
            cx.subscribe(&store, |w: &mut Self, _, changed: &Changed, cx| {
                if changed.chat() || changed.link {
                    // A server that just started may have refused the first time.
                    w.follow(changed.link || changed.all && w.not_read, cx);
                }
            }),
            cx.subscribe(&store, |w: &mut Self, _, found: &Found, cx| w.took(found.0.clone(), cx)),
            cx.subscribe(&field, |_, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    cx.notify();
                }
            }),
        ];
        Self {
            store,
            chat: String::new(),
            review: None,
            read: None,
            not_read: false,
            open: false,
            list: false,
            at: None,
            code: None,
            going: None,
            failed: None,
            left: None,
            field,
            keys: cx.focus_handle(),
            scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    pub fn is_open(&self) -> bool {
        self.open
    }

    // Opens the most serious one that waits.
    pub fn show(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.field.update(cx, |f, cx| f.set_value("", window, cx));
        (self.open, self.left) = (true, None);
        self.go(None, cx);
        self.load(cx);
        self.keys.focus(window, cx);
    }

    pub fn close(&mut self, cx: &mut Context<Self>) {
        (self.open, self.list, self.at, self.code) = (false, false, None, None);
        (self.failed, self.left) = (None, None);
        cx.notify();
    }

    fn follow(&mut self, again: bool, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        if !store.chats.settled {
            return;
        }
        let moved = store.chat_id() != self.chat;
        if moved {
            self.chat = store.chat_id().to_owned();
            (self.review, self.not_read, self.going) = (None, false, None);
            self.close(cx);
        }
        if (moved || again) && !self.chat.is_empty() {
            self.load(cx);
        }
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let (api, chat) = (self.store.read(cx).api(), self.chat.clone());
        self.read = Some(cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.chat_findings(&chat) }).await;
            let _ = this.update(cx, |w, cx| {
                w.read = None;
                w.not_read = got.is_err();
                if let Ok(review) = got {
                    w.review = review;
                    w.look(cx);
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    // A list the server sent: after a review, or an answer in this or another app.
    fn took(&mut self, review: ReviewFindings, cx: &mut Context<Self>) {
        let old = self.review.as_ref().is_some_and(|r| r.at > review.at);
        if review.chat.as_deref() != Some(&self.chat) || old {
            return;
        }
        // What is being read is older.
        (self.review, self.read, self.not_read) = (Some(review), None, false);
        self.look(cx);
    }

    fn waiting(&self) -> &[Finding] {
        self.review.as_ref().map_or(&[], |r| &r.findings)
    }

    fn one(&self) -> Option<&Finding> {
        let all = self.waiting();
        let at = |f: &&Finding| self.at.as_ref() == Some(&key(f));
        all.iter().find(at).or(all.first())
    }

    fn can(&self, cx: &App) -> bool {
        self.store.read(cx).chats.session.read_only != Some(true)
    }

    // Colours the lines of the one on the page.
    fn look(&mut self, cx: &mut Context<Self>) {
        let shown = self.one().map(|f| (key(f), f));
        let same = |(k, _): &(String, &Finding)| self.code.as_ref().is_some_and(|(held, _)| held == k);
        if !shown.as_ref().is_some_and(same) {
            self.code = shown.and_then(|(k, f)| {
                let lines = f.code.as_ref()?.lines.join("\n");
                Some((k, Snippet::new(&lines, &lines, grammar(code_lang(&f.file)))))
            });
        }
        cx.notify();
    }

    fn go(&mut self, at: Option<String>, cx: &mut Context<Self>) {
        (self.at, self.list, self.failed) = (at, false, None);
        self.scroll.set_offset(point(px(0.), px(0.)));
        self.look(cx);
    }

    fn go_all(&mut self, cx: &mut Context<Self>) {
        (self.list, self.failed) = (true, None);
        cx.notify();
    }

    // Sends an answer and goes on once the server has it. What it could not do is said, and you stay.
    fn send(
        &mut self,
        action: &'static str,
        target: String,
        on: String,
        done: impl FnOnce(&mut Self, &mut Context<Self>) + 'static,
        cx: &mut Context<Self>,
    ) {
        if self.going.is_some() || !self.can(cx) {
            return;
        }
        let (api, chat) = (self.store.read(cx).api(), self.chat.clone());
        self.failed = None;
        self.going = Some(cx.spawn(async move |this, cx| {
            let got: NetResult<Option<ReviewFindings>> = cx
                .background_spawn(async move { api.answer_finding(&chat, action, &target, &on) })
                .await;
            let _ = this.update(cx, |w, cx| {
                w.going = None;
                match got {
                    Ok(review) => {
                        if let Some(review) = review {
                            w.took(review, cx);
                        }
                        done(w, cx);
                    }
                    Err(why) => w.failed = Some(why.to_string()),
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    // The one on the page with the review it is in.
    fn place(&self) -> Option<(String, String)> {
        Some((self.review.as_ref()?.target.clone(), key(self.one()?)))
    }

    // Leads to the next one. After the last the empty list stays, so that it can still be taken back.
    fn leave(&mut self, cx: &mut Context<Self>) {
        let Some((target, on)) = self.place() else { return };
        let to = next(self.waiting(), &on).map(key);
        let (of, left) = (target.clone(), on.clone());
        self.send(
            "dismiss",
            target,
            on,
            move |w, cx| {
                match to {
                    Some(to) => w.go(Some(to), cx),
                    None => w.go_all(cx),
                }
                w.say(of, left, cx);
            },
            cx,
        );
    }

    fn say(&mut self, target: String, key: String, cx: &mut Context<Self>) {
        let leaves = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(UNDO_FOR).await;
            let _ = this.update(cx, |w, cx| {
                w.left = None;
                cx.notify();
            });
        });
        self.left = Some(Left {
            target,
            key,
            _leaves: leaves,
        });
    }

    fn take_back(&mut self, cx: &mut Context<Self>) {
        let Some(left) = &self.left else { return };
        let (target, on) = (left.target.clone(), left.key.clone());
        let to = on.clone();
        self.send(
            "restore",
            target,
            on,
            move |w, cx| {
                w.left = None;
                w.go(Some(to), cx);
            },
            cx,
        );
    }

    // The chat starts on it, and the line over its box offers the next one.
    fn fix(&mut self, cx: &mut Context<Self>) {
        let Some((target, on)) = self.place() else { return };
        self.send("fix", target, on, |w, cx| w.close(cx), cx);
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "open": self.open,
            "list": self.list,
            "line": self.review.as_ref().and_then(rules::line),
            "at": self.one().map(|f| &f.summary),
            "findings": self.waiting().iter().map(|f| json!([f.summary, f.file, rules::weight(f)])).collect::<Vec<_>>(),
            "failed": self.failed,
            "notRead": self.not_read,
            "left": self.left.as_ref().map(|l| &l.key),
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
    use crate::protocol::ClientMessage;

    fn state(page: &mut Page) -> Value {
        page.chat.read_with(page.cx, |t, cx| t.findings.read(cx).bridge_state())
    }

    // The answers come over a real socket.
    fn until(page: &mut Page, is: impl Fn(&Value) -> bool) {
        for _ in 0..200 {
            page.cx.run_until_parked();
            if is(&state(page)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        panic!("{}", state(page));
    }

    fn review(names: &[&str]) -> Value {
        let one = |n: &&str| json!({ "file": "src/a.ts", "line": 2, "summary": n, "weight": "small", "code": { "start": 1, "lines": ["a", "b"] } });
        let findings: Vec<Value> = names.iter().map(one).collect();
        json!({ "repo": "/w", "target": "local", "at": 1, "chat": "c1", "done": 3 - names.len(), "findings": findings })
    }

    fn open(page: &mut Page, events: &Value) {
        let session = json!({ "id": "c1", "sessionId": "s-c1", "cwd": "/w", "running": false });
        let state = json!({ "session": session, "status": "", "events": events, "pending": [] });
        page.say(&json!({ "type": "init", "state": state }));
    }

    #[gpui_kit::test]
    fn leave_leads_to_the_next_and_fix_back_to_the_chat(cx: &mut TestAppContext) {
        let answers = Answers::default();
        let mut page = Page::at(&serve(answers.clone()), cx);
        answer(&answers, "/api/findings/chat ", &review(&["One", "Two", "Three"]));
        open(&mut page, &json!([]));
        until(&mut page, |s| s["line"] == "The review found 3 things");
        page.follow("findings-look");
        assert_eq!(state(&mut page)["at"], "One");

        answer(&answers, "/api/findings/dismiss ", &review(&["Two", "Three"]));
        answer(&answers, "/api/findings/chat ", &review(&["Two", "Three"]));
        page.follow("finding-leave");
        until(&mut page, |s| s["at"] == "Two" && !s["left"].is_null());
        answer(&answers, "/api/findings/restore ", &review(&["One", "Two", "Three"]));
        page.follow("finding-back");
        until(&mut page, |s| s["at"] == "One" && s["left"].is_null());

        page.follow("findings-all");
        page.follow("finding-row-1");
        assert_eq!(state(&mut page)["at"], "Two");
        // A refused answer is said, and you stay.
        page.follow("finding-fix");
        until(&mut page, |s| !s["failed"].is_null());
        answer(&answers, "/api/findings/fix ", &review(&["One", "Three"]));
        page.follow("finding-fix");
        until(&mut page, |s| s["open"] == false);
        assert_eq!(state(&mut page)["line"], "2 findings are left");
    }

    #[gpui_kit::test]
    fn a_failed_load_says_so_and_kept_changes_offer_a_review(cx: &mut TestAppContext) {
        let answers = Answers::default();
        let mut page = Page::at(&serve(answers.clone()), cx);
        let hunk = json!({ "line": 1, "del": ["a"], "add": ["b"], "state": "kept" });
        let files = json!([{ "path": "a.ts", "hunks": [hunk] }]);
        answer(&answers, "/api/findings/chat ", &Value::Null);
        open(
            &mut page,
            &json!([{ "id": "r1", "kind": "review", "files": files, "result": "Kept 1", "at": 2 }]),
        );
        page.follow("findings-review");
        let sent = page.sent().pop();
        assert!(
            matches!(&sent, Some(ClientMessage::Prompt { text, .. }) if text == "/code-review"),
            "{sent:?}"
        );

        // Refused at first, it is read when the chat comes again.
        answers.lock().unwrap().clear();
        let session = |id: &str| json!({ "type": "init", "state": { "session": { "id": id }, "status": "", "events": [], "pending": [] } });
        page.say(&session("c2"));
        until(&mut page, |s| s["notRead"] == true);
        answer(&answers, "/api/findings/chat ", &Value::Null);
        page.say(&session("c2"));
        until(&mut page, |s| s["notRead"] == false);
        page.say(&session("c1"));

        page.say(&json!({ "type": "findings", "review": review(&["One"]) }));
        assert_eq!(state(&mut page)["line"], "1 finding is left");
        answers.lock().unwrap().clear();
        page.follow("findings-look");
        page.follow("findings-all");
        until(&mut page, |s| s["notRead"] == true);
        answer(&answers, "/api/findings/chat ", &review(&[]));
        page.follow("findings-retry");
        until(&mut page, |s| s["notRead"] == false && s["findings"] == json!([]));
    }
}
