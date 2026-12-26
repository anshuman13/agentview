// A question or permission request with its answer buttons. Several questions come one after the other, and what was answered
// is kept until all of it has arrived. A permission takes the keys to be read; ⌘Y, ⇧⌘Y and ⌘D answer it. One that can't be
// undone has no key that allows it, and its Allow waits until the end of it was on screen. A long change is read on a page of
// its own. Deny and Keep planning answer at once, and the chat's box then asks why. The open chat shows its own requests so,
// and the running line a child's.
mod page;
mod put_off;

use std::cell::Cell;
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Disableable, ElementExt, Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use super::held::held_line;
use super::pending::{
    Reply, answered_line, answers, asked, changes, danger, decided_line, more_after, not_sent, paged, plan_line,
    plan_paragraphs, plan_room, read_first, reply_key, sends_on_click,
};
use crate::chat::above::SHARE;
use crate::chat::build::PANEL_W;
use crate::chat::transcript::rows::step_label;
use crate::chat::transcript::timeline;
use crate::chat::{Transcript, note};
use crate::diff::Snippet;
use crate::protocol::{ClientMessage, PendingQuestion, PendingRequest};
use crate::store::{Changed, Chats, Drafts, Go, Half, Stage, Store};
use crate::theme::kit::Tip as _;
use crate::theme::rest::Rest;
use crate::theme::{Colors, Theme, icons, kit, menu, tokens};
use crate::workspace::editor::{code_lang, grammar};

actions!(ask, [Allow, AlwaysAllow, Deny]);

const LINE_H: Pixels = px(18.);
// What shows of a command before Show all: 8 lines.
const SHORT: Pixels = px(144.);
const PLAN: &str = "ExitPlanMode";
// The most of a text before its card is laid out, and of the files of a change.
const TEXT_H: Pixels = px(240.);
// The most of a choice's preview: 8 lines and the space around them.
const PREVIEW_H: Pixels = px(194.);
// The heading and the row over a child's card in the running line with the space around them, and the least of its
// questions that shows.
const ROWS: Pixels = px(76.);
const LEAST: Pixels = px(64.);
// How far an arrow scrolls a text, and what stays on screen of the page before.
const STEP: Pixels = px(40.);
const KEPT: Pixels = px(32.);

// What has the keys in a question: its field, or one of its choices.
type Spot = (usize, Option<usize>);

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("cmd-y", Allow, None),
        KeyBinding::new("cmd-shift-y", AlwaysAllow, None),
        KeyBinding::new("cmd-d", Deny, Some("!CodeEditor && !Terminal")),
    ]);
}

pub struct AskCard {
    store: Entity<Store>,
    // Where the replies are kept, and under what.
    drafts: Entity<Drafts>,
    key: String,
    // The chat that asks.
    chat: String,
    request: PendingRequest,
    // One per question, and the question that shows. For a plan on its own page the comment on each paragraph.
    replies: Vec<Reply>,
    step: usize,
    // For the words of each reply.
    fields: Vec<Entity<InputState>>,
    // The keys of the card, and of each question's choices. Where you pick one, Something else is the last.
    keys: FocusHandle,
    choices: Vec<Vec<FocusHandle>>,
    // What a permission asks to do: its text, or for an edit or a new file the path and the lines of each file.
    text: String,
    files: Rc<Vec<(String, Snippet)>>,
    // The keys of that.
    reader: FocusHandle,
    // It was not offered the keys yet.
    fresh: bool,
    // What got the keys without a key press. It has no outline, which would look picked.
    handed: Option<FocusHandle>,
    // It came up or moved just now, or was pressed too early: a double click, or a key that is held, would answer the next
    // request unread.
    rest: Rest,
    // How many requests of the chat wait behind it.
    behind: usize,
    // It asks for more than 8 lines, and Show all was clicked.
    long: bool,
    pub(super) whole: bool,
    // The end of one that is read first was on screen.
    seen: bool,
    // It has a page of its own, whether that is open, and its rows.
    page: bool,
    reading: bool,
    list: ListState,
    // The paragraphs of a plan there, and the one whose comment is written.
    parts: Rc<Vec<String>>,
    commenting: Option<usize>,
    // Whether it changes files without asking once a plan starts. None for a server that does not know.
    changes: Option<bool>,
    // What had the keys in the last frame, and whether it still has to scroll into view.
    spot: Option<Spot>,
    reveal: bool,
    // The choice with a preview the pointer was on last, until a key is pressed.
    over: Option<(usize, usize)>,
    // The scroll place of the text or the questions, and the most of a whole text or the questions that shows.
    scroll: ScrollHandle,
    room: Pixels,
    // Later was pressed and is on its way.
    putting_off: bool,
    // What was answered shows in its place, as the list of cards last saw it.
    put_by: bool,
    // Hears whether the reason written beside the page went out.
    told: Option<async_channel::Sender<bool>>,
    // The field of Pick a time, and why it was not put off.
    picking: Option<put_off::Picking>,
    pub(super) unset: Option<String>,
    _subs: Vec<Subscription>,
}

impl AskCard {
    fn new(
        store: Entity<Store>,
        drafts: Entity<Drafts>,
        chat: String,
        request: PendingRequest,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let page = paged(&request);
        let parts = match &request {
            PendingRequest::Permission { tool_name, input, .. } if page && tool_name == PLAN => {
                plan_paragraphs(&asked(tool_name, input))
            }
            _ => Vec::new(),
        };
        let (count, hint) = match &request {
            PendingRequest::Question { questions, .. } => (questions.len(), "Write your answer"),
            PendingRequest::Permission { .. } => (parts.len(), "Write a comment"),
        };
        let key = reply_key(&request);
        let half = drafts.read(cx).half(&key).cloned();
        let half = half.filter(|h| h.replies.len() == count && h.step < count);
        let (step, mut replies) = half.map_or_else(|| (0, vec![Reply::default(); count]), |h| (h.step, h.replies));
        if let PendingRequest::Question { questions, .. } = &request {
            // Kept by an app that still had Something else there.
            for (reply, _) in replies.iter_mut().zip(questions).filter(|(_, q)| !has_other(q)) {
                reply.other = false;
            }
        }
        let fields: Vec<_> = replies
            .iter()
            .map(|r| {
                let typed = r.typed.clone();
                cx.new(|cx| InputState::new(window, cx).placeholder(hint).default_value(typed))
            })
            .collect();
        let mut subs: Vec<_> = fields
            .iter()
            .map(|f| {
                cx.subscribe_in(f, window, |a: &mut Self, _, e: &InputEvent, window, cx| match e {
                    InputEvent::Change => {
                        a.keep(cx);
                        cx.notify();
                    }
                    InputEvent::PressEnter { .. } if a.page => a.close_comment(window, cx),
                    InputEvent::PressEnter { .. } => a.go_on(window, cx),
                    _ => {}
                })
            })
            .collect();
        subs.push(cx.subscribe(&store, |a, _, changed: &Changed, cx| {
            if changed.pending {
                a.went_out(cx);
                cx.notify();
            }
        }));
        // Before the bindings: the chat takes Page Up, Page Down and End, wherever the keys are on its page.
        let this = cx.weak_entity();
        subs.push(cx.intercept_keystrokes(move |e, window, cx| {
            let read = this.update(cx, |a, cx| {
                a.asks_permission(cx) && a.read_key(&e.keystroke, window, cx)
            });
            if read.unwrap_or(false) {
                cx.stop_propagation();
            }
        }));
        let choices: Vec<Vec<FocusHandle>> = match &request {
            PendingRequest::Question { questions, .. } => questions
                .iter()
                .map(|q| {
                    let rows = q.options.len() + usize::from(has_other(q));
                    (0..rows).map(|_| cx.focus_handle()).collect()
                })
                .collect(),
            PendingRequest::Permission { .. } => Vec::new(),
        };
        let (text, files) = match &request {
            PendingRequest::Permission { tool_name, input, .. } => {
                let cwd = store.read(cx).chats.session.cwd.clone().unwrap_or_default();
                let rel = |path: &str| step_label("Edit", &json!({ "file_path": path }), "", &cwd).1;
                let files = changes(tool_name, input).into_iter().map(|w| {
                    let mut path = rel(w.path);
                    match w.mark {
                        "" => {}
                        "Moved to" => path.push_str(&format!(" · Moved to {}", rel(w.to))),
                        mark => path.push_str(&format!(" · {mark}")),
                    }
                    if w.all {
                        path.push_str(" · every match");
                    }
                    let lang = grammar(code_lang(w.path));
                    (path, Snippet::new(w.old.unwrap_or(w.new), w.new, lang))
                });
                let files: Vec<_> = files.collect();
                (asked(tool_name, input), Rc::new(files))
            }
            PendingRequest::Question { .. } => Default::default(),
        };
        let changes = match &request {
            PendingRequest::Permission { changes, .. } => *changes,
            PendingRequest::Question { .. } => None,
        };
        let rest = Rest::default();
        rest.start(cx);
        let list = page::list_of(&files, parts.len(), why_of(&request).is_some());
        Self {
            page,
            reading: false,
            list,
            parts: Rc::new(parts),
            commenting: None,
            changes,
            store,
            drafts,
            key,
            chat,
            request,
            text,
            files,
            replies,
            step,
            fields,
            keys: cx.focus_handle(),
            choices,
            reader: cx.focus_handle().tab_index(0).tab_stop(true),
            fresh: true,
            handed: None,
            rest,
            behind: 0,
            long: false,
            whole: false,
            seen: false,
            spot: None,
            reveal: false,
            over: None,
            scroll: ScrollHandle::new(),
            room: TEXT_H,
            putting_off: false,
            put_by: false,
            told: None,
            picking: None,
            unset: None,
            _subs: subs,
        }
    }

    // Its answer waits for the Undo or is on its way.
    pub(super) fn given(&self, cx: &App) -> bool {
        self.store.read(cx).held(self.request.id()).is_some()
    }

    // Until the answer has arrived, also when the app closes.
    fn keep(&mut self, cx: &mut Context<Self>) {
        if self.given(cx) {
            return;
        }
        for (reply, field) in self.replies.iter_mut().zip(&self.fields) {
            reply.typed = field.read(cx).value().to_string();
        }
        let half = Half {
            key: self.key.clone(),
            step: self.step,
            replies: self.replies.clone(),
        };
        self.drafts.update(cx, |d, cx| {
            if d.keep_half(half) {
                d.save_soon(cx);
            }
        });
    }

    #[cfg(test)]
    pub fn filled(&self) -> (usize, Vec<Reply>) {
        (self.step, self.replies.clone())
    }

    #[cfg(test)]
    pub fn write(&mut self, q: usize, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.fields[q].update(cx, |f, cx| f.set_value(text.to_owned(), window, cx));
        self.keep(cx);
    }

    // The keys that allow. False when this card has no such answer. They do nothing on one that is read first.
    pub fn allow(&mut self, always: bool, cx: &mut Context<Self>) -> bool {
        if self.given(cx) {
            return false;
        }
        let PendingRequest::Permission { can_always_allow, .. } = &self.request else {
            return false;
        };
        if always && (!can_always_allow || self.is_plan()) {
            return false;
        }
        // The press is taken: it must not allow a request of the open chat instead.
        if !read_first(&self.request) {
            self.press(always, cx);
        }
        true
    }

    // A click on Allow or Always allow.
    fn press(&mut self, always: bool, cx: &mut Context<Self>) {
        if !self.waits() && !self.early(cx) {
            self.decide(true, always, cx);
        }
    }

    // Allow is grey until the end was on screen.
    pub(super) fn waits(&self) -> bool {
        (self.page || read_first(&self.request)) && !self.seen
    }

    // After each frame, with the place of the card in it. A click may have opened the text since: then it has no size yet, and
    // nothing says where its end is.
    pub(super) fn laid_out(&mut self, card: Bounds<Pixels>, window: &Window, cx: &mut Context<Self>) {
        let sized = || self.scroll.bounds().size.height > px(0.);
        if !self.scrolls() || (sized() && !self.fit(card, window, cx)) {
            self.look(cx);
        }
    }

    // How much of the text is below what shows.
    fn left(&self) -> Pixels {
        self.scroll.max_offset().y + self.scroll.offset().y
    }

    // Once it is laid out: whether its end is on screen.
    fn look(&mut self, cx: &mut Context<Self>) {
        let left = self.left();
        let ended = match self.page {
            true => self.reading && !self.broken() && self.at_end(),
            false => !self.long || (self.whole && left <= px(1.)),
        };
        if self.waits() && ended {
            self.seen = true;
            // Allow comes up where the button to the end was.
            self.rest.start(cx);
            cx.notify();
        }
    }

    // It stands in another chat and is read before it is allowed, so it has Open instead of Allow.
    fn opens(&self, cx: &App) -> bool {
        (self.page || read_first(&self.request)) && self.store.read(cx).chat_id() != self.chat
    }

    fn open_chat(&mut self, cx: &mut Context<Self>) {
        let chat = self.chat.clone();
        self.store.update(cx, |s, cx| s.open(&chat, cx));
    }

    // It took the place of another so recently that a press may be meant for that one.
    fn early(&self, cx: &Context<Self>) -> bool {
        let early = self.rest.now(cx);
        if early {
            self.rest.start(cx);
        }
        early
    }

    pub fn stand_before(&mut self, behind: usize, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.behind, behind) != behind {
            cx.notify();
        }
    }

    #[cfg(test)]
    pub fn behind(&self) -> usize {
        self.behind
    }

    // Deny and Keep planning, which sends the comments on a plan along. False when this card has no such answer.
    pub fn refuse(&mut self, cx: &mut Context<Self>) -> bool {
        let asked = self.asks_permission(cx);
        if asked && !self.early(cx) {
            let comments = self.comments();
            if comments.is_empty() {
                self.decide(false, false, cx);
            } else {
                self.deny_with(Some(comments), cx);
            }
        }
        asked
    }

    // What it asks to do has the keys, or the card itself.
    pub fn reads(&self, window: &Window) -> bool {
        self.permission_asked() && (self.reader.is_focused(window) || self.keys.is_focused(window))
    }

    // Page Up and Page Down scroll the text from anywhere on its card. While the text itself has the keys, so do the
    // arrows, Space, Home and End. A letter goes to the chat's box, and Enter does nothing there. On one that is cut the keys
    // that go down show all of it first.
    fn read_key(&mut self, stroke: &Keystroke, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let m = stroke.modifiers;
        // ⌥↑ marks a line of the chat.
        if m.platform || m.control || m.alt || !self.keys.contains_focused(window, cx) {
            return false;
        }
        if self.reading {
            return self.page_key(stroke, window, cx);
        }
        let page = self.turn();
        let end = self.scroll.max_offset().y;
        let reads = self.reader.is_focused(window);
        let key = stroke.key.as_str();
        if matches!(key, "pageup" | "pagedown") && end <= px(0.) && !self.long {
            return false;
        }
        let down = key == "pagedown" || (reads && !m.shift && matches!(key, "space" | "down" | "end"));
        if down && self.long && !self.whole {
            self.whole = true;
            cx.notify();
            return true;
        }
        let by = match key {
            "pageup" => -page,
            "pagedown" => page,
            _ if !reads => return false,
            "space" if m.shift => -page,
            "space" => page,
            "up" => -STEP,
            "down" => STEP,
            "home" => -end,
            "end" => end,
            _ => return false,
        };
        self.scroll_by(by, cx);
        true
    }

    fn scroll_by(&self, by: Pixels, cx: &mut Context<Self>) {
        let mut at = self.scroll.offset();
        at.y = (at.y - by).max(-self.scroll.max_offset().y).min(px(0.));
        self.scroll.set_offset(at);
        cx.notify();
    }

    // How far a page of the text goes.
    fn turn(&self) -> Pixels {
        (self.scroll.bounds().size.height - KEPT).max(STEP)
    }

    // What takes the keys when the card comes up: the first choice of a question or its field, or what a permission asks
    // to do.
    fn first(&self, cx: &App) -> FocusHandle {
        let found = if self.permission_asked() {
            (!self.text.is_empty()).then(|| self.reader.clone())
        } else {
            let choice = self.choices.get(self.step).and_then(|all| all.first().cloned());
            choice.or_else(|| Some(self.fields.get(self.step)?.focus_handle(cx)))
        };
        found.unwrap_or_else(|| self.keys.clone())
    }

    // The app gives it the keys. The Enter that sent a message may still be down, and must not click a choice.
    pub fn take_keys(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let first = self.first(cx);
        first.focus(window, cx);
        self.handed = Some(first);
        self.rest.start(cx);
        cx.notify();
    }

    // Whether `at` is outlined while it has the keys.
    fn outlined(&self, at: &FocusHandle) -> bool {
        self.handed.as_ref() != Some(at)
    }

    // While a choice has the keys the arrows move, 1 to 9 choose, and Enter goes on once the question is answered. Else
    // Enter clicks the choice. Escape stops the turn, but not in a field, and not while it is held: the same press may
    // have closed something before.
    fn key(&mut self, e: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if e.keystroke.modifiers.modified() {
            return;
        }
        if self.over.take().is_some() {
            cx.notify();
        }
        let chooses = || self.choices.iter().flatten().any(|h| h.is_focused(window));
        let holds = self.reads(window) || chooses();
        if e.keystroke.key == "escape" && holds && self.store.read(cx).chat_id() == self.chat {
            cx.stop_propagation();
            if !e.is_held {
                self.store.update(cx, |s, cx| s.send(ClientMessage::Interrupt, cx));
            }
            return;
        }
        let Some(all) = self.choices.get(self.step) else {
            return;
        };
        let Some(at) = all.iter().position(|h| h.is_focused(window)) else {
            return;
        };
        match e.keystroke.key.as_str() {
            "left" | "up" => all[at.saturating_sub(1)].focus(window, cx),
            "right" | "down" => all[(at + 1).min(all.len() - 1)].focus(window, cx),
            // Held since the question before: letting go must not click a choice of this one.
            "enter" if e.is_held && self.gathers() => self.rest.start(cx),
            "enter" if self.gathers() && self.ready() => {
                if !self.early(cx) {
                    self.go_on(window, cx);
                }
            }
            key => {
                let nth = key.parse::<usize>().ok().and_then(|n| n.checked_sub(1));
                let Some(o) = nth.filter(|o| *o < all.len()) else {
                    return;
                };
                if !self.early(cx) {
                    self.take(o, window, cx);
                }
            }
        }
        cx.stop_propagation();
    }

    // Several questions or picks, which go out together.
    fn gathers(&self) -> bool {
        matches!(&self.request, PendingRequest::Question { questions, .. } if !sends_on_click(questions))
    }

    fn questions(&self) -> &[PendingQuestion] {
        match &self.request {
            PendingRequest::Question { questions, .. } => questions,
            PendingRequest::Permission { .. } => &[],
        }
    }

    // The question that shows has an answer.
    fn ready(&self) -> bool {
        let question = self.questions().get(self.step);
        question.is_some_and(|q| self.replies[self.step].text(q).is_some())
    }

    // Next, or Send on the last question.
    fn go_on(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.given(cx) || !self.ready() {
            return;
        }
        if self.step + 1 < self.questions().len() {
            self.turn_to(self.step + 1, window, cx);
        } else {
            self.submit(cx);
        }
    }

    fn turn_to(&mut self, step: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.step = step;
        // A second click, or letting go of Enter, must not answer the question that came.
        self.rest.start(cx);
        self.over = None;
        self.scroll.set_offset(Point::default());
        let first = self.first(cx);
        first.focus(window, cx);
        self.handed = (!window.last_input_was_keyboard()).then_some(first);
        self.keep(cx);
        cx.notify();
    }

    fn decide(&mut self, allow: bool, always: bool, cx: &mut Context<Self>) {
        self.answer(allow, always, None, cx);
    }

    fn deny_with(&mut self, note: Option<String>, cx: &mut Context<Self>) {
        self.answer(false, false, note, cx);
    }

    fn answer(&mut self, allow: bool, always: bool, note: Option<String>, cx: &mut Context<Self>) {
        let PendingRequest::Permission {
            id, tool_name, title, ..
        } = &self.request
        else {
            return;
        };
        let line = decided_line(tool_name, title, allow, always);
        let msg = ClientMessage::Permission {
            id: id.clone(),
            allow,
            always,
            note,
            read: allow && read_first(&self.request) && self.seen,
            changes: self.changes.filter(|_| allow),
        };
        self.send(line, msg, cx);
    }

    // The choice at `o`, or Something else after the last one.
    fn take(&mut self, o: usize, window: &mut Window, cx: &mut Context<Self>) {
        let q = self.step;
        let question = &self.questions()[q];
        if o < question.options.len() {
            self.choose(q, o, cx);
            return;
        }
        let several = question.multi_select;
        if self.given(cx) {
            return;
        }
        self.replies[q].pick_other(several);
        if self.replies[q].other {
            self.fields[q].update(cx, |f, cx| f.focus(window, cx));
        }
        self.keep(cx);
        cx.notify();
    }

    pub(super) fn choose(&mut self, q: usize, option: usize, cx: &mut Context<Self>) {
        // Letting go of the Enter that sent the picks clicks the choice too.
        if self.given(cx) {
            return;
        }
        let question = &self.questions()[q];
        let (label, several) = (question.options[option].label.clone(), question.multi_select);
        self.replies[q].pick(&label, several);
        self.keep(cx);
        if !self.gathers() {
            self.submit(cx);
        }
        cx.notify();
    }

    fn submit(&mut self, cx: &mut Context<Self>) {
        let PendingRequest::Question { id, questions, .. } = &self.request else {
            return;
        };
        if let Some(answers) = answers(questions, &self.replies) {
            let id = id.clone();
            let said = questions.iter().filter_map(|q| answers.get(&q.question));
            let line = answered_line(said.map(String::as_str));
            self.send(line, ClientMessage::Answer { id, answers }, cx);
        }
    }

    // It goes out once its Undo is over. The box asks why at once: what is written there goes after it.
    fn send(&mut self, line: String, msg: ClientMessage, cx: &mut Context<Self>) {
        if self.given(cx) {
            return;
        }
        let denies = matches!(
            msg,
            ClientMessage::Permission {
                allow: false,
                note: None,
                ..
            }
        );
        let (id, chat) = (self.request.id(), self.chat.clone());
        self.store.update(cx, |s, cx| {
            s.ask_why(&chat, denies, cx);
            s.hold(id, chat, line, Go::Chat(msg), cx);
        });
        self.reading = false;
        // Undo comes up under the pointer.
        self.rest.start(cx);
        cx.notify();
    }

    // The server has the answer, so what was filled in goes.
    fn went_out(&mut self, cx: &mut Context<Self>) {
        let sent = self
            .store
            .read(cx)
            .held(self.request.id())
            .map(|h| h.stage == Stage::Sent);
        if sent == Some(false) {
            return;
        }
        if let Some(told) = self.told.take() {
            let _ = told.try_send(sent == Some(true));
        }
        if sent == Some(true) {
            self.drafts.update(cx, |d, cx| {
                if d.forget_half(&self.key) {
                    d.save_soon(cx);
                }
            });
        }
    }

    fn take_back(&mut self, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| s.take_back(self.request.id(), cx));
        self.rest.start(cx);
        cx.notify();
    }

    // Whether the list of cards has to follow what became of the answer. The card asks again after an Undo.
    fn follow(&mut self, cx: &mut Context<Self>) -> bool {
        let given = self.given(cx);
        let moved = std::mem::replace(&mut self.put_by, given) != given;
        if moved && !given {
            self.fresh = true;
            self.store.update(cx, |s, cx| s.ask_why(&self.chat, false, cx));
        }
        moved
    }

    // Why the last answer did not arrive.
    fn failed(&self, cx: &App) -> Option<String> {
        let store = self.store.read(cx);
        let why = store.not_sent(self.request.id())?;
        Some(if self.permission_asked() {
            format!("Not sent: {why}")
        } else {
            not_sent(why)
        })
    }

    // The text takes the height the window has left, which is known once the card has its place over the box. True when it
    // is drawn again for it.
    fn fit(&mut self, card: Bounds<Pixels>, window: &Window, cx: &mut Context<Self>) -> bool {
        let alone = self.store.read(cx).chat_id() == self.chat && card.size.width > px(PANEL_W);
        let room = if alone {
            let shown = self.scroll.bounds().size.height;
            let window = window.viewport_size().height;
            px(plan_room(
                window.into(),
                card.top().into(),
                card.size.height.into(),
                shown.into(),
            ))
        } else {
            let window = window.viewport_size().height;
            let around = card.size.height - self.scroll.bounds().size.height;
            // The whole card fits in the running line's list, under its heading and its row.
            if !self.permission_asked() && card.size.width > px(PANEL_W) {
                (window * SHARE - ROWS - around).max(LEAST)
            } else {
                window * 0.4
            }
        };
        let other = (room - self.room).abs() >= px(1.);
        if other {
            self.room = room;
            self.reveal = true;
            cx.notify();
        }
        other
    }

    fn spot(&self, window: &Window, cx: &App) -> Option<Spot> {
        let choice = self
            .choices
            .iter()
            .enumerate()
            .find_map(|(q, all)| Some((q, Some(all.iter().position(|h| h.is_focused(window))?))));
        let field = || self.fields.iter().position(|f| f.focus_handle(cx).is_focused(window));
        choice.or_else(|| field().map(|q| (q, None)))
    }

    // Scrolls the questions until `b` shows, its top before its end.
    fn show(&mut self, b: Bounds<Pixels>, cx: &mut Context<Self>) {
        self.reveal = false;
        let view = self.scroll.bounds();
        let by = (b.bottom() - view.bottom()).max(px(0.)).min(b.top() - view.top());
        if by != px(0.) {
            let mut at = self.scroll.offset();
            at.y = (at.y - by).max(-self.scroll.max_offset().y).min(px(0.));
            self.scroll.set_offset(at);
        }
        cx.notify();
    }

    // `el` scrolls into view when it got the keys, with what stands above it from `top` on.
    fn revealed<E: ParentElement + Styled + 'static>(
        &self,
        el: E,
        spot: Spot,
        top: Option<Rc<Cell<Pixels>>>,
        cx: &Context<Self>,
    ) -> E {
        if !self.reveal || self.spot != Some(spot) {
            return el;
        }
        let this = cx.entity().downgrade();
        el.relative().on_prepaint(move |b, window, cx| {
            let top = top.as_ref().map_or(b.top(), |t| t.get());
            // `b` is inside the border, and what is below fades out.
            let end = point(b.right(), b.bottom() + tokens::SPACE_16);
            let b = Bounds::from_corners(point(b.left(), top - tokens::SPACE_4), end);
            let this = this.clone();
            window.defer(cx, move |_, cx| {
                let _ = this.update(cx, |a, cx| a.show(b, cx));
            });
        })
    }

    fn permission_asked(&self) -> bool {
        matches!(&self.request, PendingRequest::Permission { .. })
    }

    // A permission that has no answer yet.
    fn asks_permission(&self, cx: &App) -> bool {
        self.permission_asked() && !self.given(cx)
    }

    fn is_plan(&self) -> bool {
        matches!(&self.request, PendingRequest::Permission { tool_name, .. } if tool_name == PLAN)
    }

    // Questions and a text that shows in full take the height that is left and scroll.
    fn scrolls(&self) -> bool {
        !self.permission_asked() || self.whole
    }

    // What an edit is for.
    fn why(&self) -> Option<String> {
        why_of(&self.request)
    }

    // Each file under its path. Edits of one file stand under it together.
    fn files(&self, c: &Colors, cx: &App) -> Div {
        let mut above = "";
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .children(self.files.iter().map(|(path, lines)| {
                let head = (path != std::mem::replace(&mut above, path)).then(|| path_line(path, c));
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_4)
                    .children(head)
                    .child(lines.draw(cx))
            }))
    }

    // The command with what can't be undone in it red.
    fn command(&self, c: &Colors) -> StyledText {
        let parts = match &self.request {
            PendingRequest::Permission { cant_undo: Some(d), .. } => danger(&self.text, &d.parts),
            _ => Vec::new(),
        };
        let red = HighlightStyle {
            color: Some(c.err),
            font_weight: Some(FontWeight::BOLD),
            ..Default::default()
        };
        StyledText::new(self.text.clone()).with_highlights(parts.into_iter().map(|r| (r, red)))
    }

    // Under a text that is cut: Show all and Show less, or for one that is read first the way to its end, which is a page
    // further with each click.
    fn more(&self, id: &str, c: &Colors, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        let label = match (read_first(&self.request), self.whole) {
            (true, _) if !self.seen => "Read to the end",
            (true, _) => return None,
            (false, true) => "Show less",
            (false, false) => "Show all",
        };
        let link = div()
            .id(ElementId::Name(format!("all-{id}").into()))
            .debug_selector(|| "ask-all".into())
            .tab_index(0)
            .flex_none()
            .rounded(tokens::R_ROW)
            .border_1()
            .border_color(transparent_black())
            .focus_visible(|d| d.border_color(c.focus))
            .cursor_pointer()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .hover(|d| d.text_color(c.fg_strong))
            .child(label)
            .on_click(cx.listener(|a, _, _, cx| {
                if a.whole && a.waits() {
                    a.scroll_by(a.turn(), cx);
                    return;
                }
                a.whole = !a.whole;
                a.scroll.set_offset(Point::default());
                cx.notify();
            }));
        Some(link)
    }

    // What it asks to do: a short plan or change stands there whole, and anything else shows 8 lines until Show all.
    fn asked(&self, id: &str, plan: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let scrolls = self.scrolls();
        let most = if scrolls { self.room } else { SHORT };
        let text = if plan {
            timeline::markdown(&format!("plan-{id}"), &self.text).into_any_element()
        } else if let [(_, lines)] = &self.files[..] {
            lines.draw(cx).into_any_element()
        } else if !self.files.is_empty() {
            self.files(c, cx).into_any_element()
        } else {
            let this = cx.entity().downgrade();
            div()
                .font_family(tokens::FONT_CODE)
                .text_size(tokens::TEXT_SMALL)
                .line_height(LINE_H)
                .child(self.command(c))
                .on_prepaint(move |b, window, cx| {
                    let long = b.size.height > SHORT + px(1.);
                    let Some(card) = this.upgrade() else { return };
                    if card.read(cx).long != long {
                        window.defer(cx, move |_, cx| {
                            card.update(cx, |a, cx| {
                                a.long = long;
                                cx.notify();
                            });
                        });
                    }
                })
                .into_any_element()
        };
        let clip = div()
            .id(ElementId::Name(format!("asked-{id}").into()))
            .when(self.files.is_empty() && !plan, |d| d.max_h(most))
            .map(|d| match scrolls {
                true => d.overflow_y_scroll().track_scroll(&self.scroll),
                false => d.overflow_hidden(),
            })
            .child(text);
        let all = (self.long && !plan).then(|| self.more(id, c, cx)).flatten();
        let below = self.long && !plan && (!self.whole || self.waits());
        let clip = div().relative().child(clip).children(below.then(|| fade(c.field)));
        let block = div()
            .w_full()
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .border_1()
            .border_color(transparent_black())
            .bg(c.field)
            .text_color(c.fg)
            .track_focus(&self.reader)
            .when(self.outlined(&self.reader), |d| d.focus(|d| d.border_color(c.focus)))
            .child(clip);
        let path = match &self.files[..] {
            [(path, _)] => Some(path_line(path, c)),
            _ => None,
        };
        div()
            .flex()
            .flex_col()
            .items_start()
            .gap(tokens::SPACE_4)
            .children(path)
            .child(block)
            .children(all)
    }

    fn permission(&self, req: &PendingRequest, c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let PendingRequest::Permission {
            id,
            title,
            detail,
            can_always_allow,
            cant_undo,
            ..
        } = req
        else {
            return Vec::new();
        };
        let plan = self.is_plan();
        let opens = self.opens(cx);
        let body = if self.page && plan {
            Some(self.plan_row(plan_line(&self.text), c).into_any_element())
        } else if self.page {
            Some(self.file_rows(id, c, cx).into_any_element())
        } else {
            (!self.text.is_empty()).then(|| self.asked(id, plan, c, cx).into_any_element())
        };
        let rests = self.rest.now(cx);
        let button = |label: &'static str, keys: &str| {
            Button::new(ElementId::Name(format!("{label}-{id}").into()))
                .label(label)
                .tooltip(format!("{label} ({keys})"))
                .debug_selector(|| format!("ask-{label}"))
                .disabled(rests)
                .h(tokens::H_CONTROL)
        };
        let first = read_first(req) && !self.page && !opens;
        let waits = self.waits();
        let refuse = button(if plan { "Keep planning" } else { "Deny" }, "⌘D")
            .when(first, Button::primary)
            .on_click(cx.listener(|a, _, _, cx| {
                a.refuse(cx);
            }));
        let says = cant_undo.as_ref().filter(|_| !self.long || self.whole);
        let says = says.map(|d| note(d.says.clone(), c.err));
        let press = cx.listener(|a, _, _, cx| a.press(false, cx));
        let allow = if opens {
            Button::new(ElementId::Name(format!("open-{id}").into()))
                .label("Open")
                .debug_selector(|| "ask-Open".into())
                .h(tokens::H_CONTROL)
                .primary()
                .on_click(cx.listener(|a, _, _, cx| a.open_chat(cx)))
        } else if self.page {
            Button::new(ElementId::Name(format!("read-{id}").into()))
                .label(if plan { "Read the plan" } else { "Read the change" })
                .debug_selector(|| "ask-Read".into())
                .h(tokens::H_CONTROL)
                .primary()
                .on_click(cx.listener(|a, _, window, cx| a.open_page(window, cx)))
        } else if first {
            Button::new(ElementId::Name(format!("Allow-{id}").into()))
                .label("Allow")
                .debug_selector(|| "ask-Allow".into())
                .h(tokens::H_CONTROL)
                .danger()
                .outline()
                .disabled(waits || rests)
                // Plain grey, not a paler red.
                .when(waits, |b| {
                    b.bg(c.field).border_color(transparent_black()).text_color(c.fg_muted)
                })
                .on_click(press)
        } else {
            button(if plan { "Start" } else { "Allow" }, "⌘Y")
                .primary()
                .on_click(press)
        };
        // Deny is the main button of one that can't be undone.
        let both = if first { [refuse, allow] } else { [allow, refuse] };
        let goes_on = (!self.page).then(|| self.goes_on(c, cx)).flatten();
        let buttons = div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_8)
            .children(both)
            .children(goes_on);
        let title = div()
            .flex()
            .items_start()
            .justify_between()
            .gap(tokens::SPACE_8)
            .child(head(title.clone(), c).min_w_0())
            .child(self.menu(id, *can_always_allow && !plan && !opens && !waits, cx));
        let mut out = vec![title.into_any_element()];
        out.extend(detail.clone().filter(|_| !self.page).map(|d| note(d, c.fg_muted)));
        out.extend(body);
        out.extend(says);
        out.push(buttons.into_any_element());
        out.extend(self.later_foot(c, cx));
        out
    }

    // What else answers it, and Later.
    fn menu(&self, id: &str, always: bool, cx: &Context<Self>) -> impl IntoElement + use<> {
        let (this, deadline) = (cx.entity().downgrade(), self.request.deadline());
        Button::new(ElementId::Name(format!("ask-more-{id}").into()))
            .icon(Icon::empty().path(icons::path("ellipsis")))
            .ghost()
            .small()
            .tooltip("More")
            .debug_selector(|| "ask-more".into())
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, window, cx| {
                let card = this.clone();
                let m = m.when(always, |m| {
                    m.item(PopupMenuItem::new("Always allow").on_click(move |_, _, cx| {
                        let _ = card.update(cx, |a, cx| a.press(true, cx));
                    }))
                });
                let card = this.clone();
                m.submenu("Later", window, cx, move |m, _, _| {
                    menu::fill(m, &Self::later_entries(&card, deadline))
                })
            })
    }

    // One answer: a circle where you pick one, a box where you may pick several. The whole row picks it. Where you pick
    // one, Something else comes after the last choice.
    fn choice(
        &self,
        q: usize,
        o: usize,
        question: &PendingQuestion,
        c: &Colors,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let option = question.options.get(o);
        let reply = &self.replies[q];
        let on = option.map_or(reply.other, |x| reply.picked.contains(&x.label));
        let label = option.map_or("Something else", |x| x.label.as_str()).to_owned();
        let name = option.map_or_else(|| "other".to_owned(), |x| x.label.clone());
        let about = option.map(|x| x.description.clone()).filter(|d| !d.is_empty());
        let previews = option.is_some_and(|x| has_text(&x.preview));
        let text = div()
            .flex_1()
            .min_w_0()
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(label),
            )
            .children(about.map(|d| note(d, c.fg_muted)));
        div()
            .id(ElementId::Name(format!("{}-{q}-{o}", self.request.id()).into()))
            .debug_selector(|| format!("ask-{name}"))
            .track_focus(&self.choices[q][o].clone().tab_index(0).tab_stop(true))
            .flex()
            .flex_none()
            .items_start()
            .gap(tokens::SPACE_12)
            .w_full()
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_CONTROL)
            .border_1()
            .border_color(if on { c.fg_strong } else { c.border_card })
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .when(self.outlined(&self.choices[q][o]), |d| {
                d.focus(|d| d.border_color(c.focus))
            })
            .when(o < 9, |d| d.tip(format!("Press {}", o + 1)))
            .child(kit::pick_mark(on, question.multi_select, c))
            .child(text)
            .when(previews, |d| {
                d.on_hover(cx.listener(move |a, on: &bool, _, cx| {
                    if *on && a.over != Some((q, o)) {
                        a.over = Some((q, o));
                        cx.notify();
                    }
                }))
            })
            .when(self.rest.now(cx), |d| d.opacity(0.4).cursor_default())
            .on_click(cx.listener(move |a, _, window, cx| {
                if !a.early(cx) {
                    a.take(o, window, cx);
                }
            }))
    }

    // The preview of the choice under the pointer, else of the one with the keys. Where several choices have one it keeps
    // its height, so the choices do not move away from the pointer.
    fn preview(&self, q: usize, question: &PendingQuestion, c: &Colors) -> Option<Stateful<Div>> {
        let keys = self.spot.and_then(|(q, o)| Some((q, o?)));
        let (_, o) = self.over.filter(|s| s.0 == q).or(keys.filter(|s| s.0 == q))?;
        let text = question
            .options
            .get(o)?
            .preview
            .as_ref()
            .filter(|p| !p.trim().is_empty())?;
        let several = question.options.iter().filter(|o| has_text(&o.preview)).count() > 1;
        let id = format!("preview-{}-{q}-{o}", self.request.id());
        let text = timeline::markdown(&format!("{id}-text"), text);
        Some(
            div()
                .id(ElementId::Name(id.into()))
                .debug_selector(|| "ask-preview".into())
                .w_full()
                .map(|d| if several { d.h(PREVIEW_H) } else { d.max_h(PREVIEW_H) })
                .overflow_y_scroll()
                .p(tokens::SPACE_8)
                .rounded(tokens::R_CARD)
                .border_1()
                .border_color(c.border_card)
                .bg(c.field)
                .text_color(c.fg)
                .child(text),
        )
    }

    // The question that shows with its choices, and the field once Something else is picked. Without choices there is only the
    // field.
    fn question(&self, q: usize, question: &PendingQuestion, c: &Colors, cx: &mut Context<Self>) -> Div {
        let top = Rc::new(Cell::new(px(0.)));
        let choices: Vec<_> = (0..self.choices[q].len())
            .map(|o| {
                let choice = self.choice(q, o, question, c, cx);
                self.revealed(choice, (q, Some(o)), (o == 0).then(|| top.clone()), cx)
            })
            .collect();
        let own = self.replies[q].other || question.options.is_empty();
        let own = own.then(|| self.revealed(div().flex().child(field(&self.fields[q])), (q, None), None, cx));
        let count = self.questions().len();
        let place = (count > 1).then(|| note(format!("{} of {count}", q + 1), c.fg_muted));
        div()
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_8)
            .child(
                div()
                    .relative()
                    .on_prepaint(move |b, _, _| top.set(b.top()))
                    .flex()
                    .items_baseline()
                    .justify_between()
                    .gap(tokens::SPACE_8)
                    .child(head(question.question.clone(), c).min_w_0())
                    .children(place.map(|p| div().flex_none().child(p))),
            )
            .children(choices)
            .children(own)
            .children(self.preview(q, question, c))
    }

    // Next and Back between several questions, and Send on the last one, or Retry when it did not arrive. A single question
    // goes out with a click on a choice. The question scrolls, the buttons stay.
    fn asking(&self, questions: &[PendingQuestion], c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let Some(question) = questions.get(self.step) else {
            return Vec::new();
        };
        let list = div()
            .id(ElementId::Name(format!("questions-{}", self.key).into()))
            .max_h(self.room)
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .child(self.question(self.step, question, c, cx));
        // What is below fades out.
        let more = -self.scroll.offset().y + px(1.) < self.scroll.max_offset().y;
        let fade = more.then(|| fade(c.lane_card));
        let list = div().relative().child(list).children(fade);
        let ready = self.ready();
        let shown = self.gathers() || self.replies[self.step].other || ready;
        let foot = self
            .foot(questions.len(), shown.then_some(ready), cx)
            .into_any_element();
        let mut out = vec![list.into_any_element(), foot];
        out.extend(self.later_foot(c, cx));
        out
    }

    // `ready` is None where a click on a choice sends the answer.
    fn foot(&self, count: usize, ready: Option<bool>, cx: &mut Context<Self>) -> Div {
        let label = if self.step + 1 < count {
            "Next"
        } else if self.failed(cx).is_some() {
            "Retry"
        } else {
            "Send"
        };
        let button = |name: &str| Button::new(ElementId::Name(format!("{name}-{}", self.key).into()));
        let go = ready.map(|ready| {
            button("go")
                .label(label)
                .debug_selector(|| "ask-go".into())
                .h(tokens::H_CONTROL)
                .primary()
                .disabled(!ready || self.rest.now(cx))
                .on_click(cx.listener(|a, _, window, cx| {
                    if !a.early(cx) {
                        a.go_on(window, cx);
                    }
                }))
        });
        let back = (self.step > 0).then(|| {
            button("back")
                .label("Back")
                .debug_selector(|| "ask-back".into())
                .h(tokens::H_CONTROL)
                .ghost()
                .text_color(Theme::of(cx).c.fg_muted)
                .on_click(cx.listener(|a, _, window, cx| a.turn_to(a.step.saturating_sub(1), window, cx)))
        });
        div()
            .flex()
            .gap(tokens::SPACE_8)
            .children(go)
            .children(back)
            // On the first question only; Back leads to it.
            .children((self.step == 0).then(|| self.later_button(cx)))
    }
}

// The answer did not arrive, over the card that still has it.
fn kept_line(text: String, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .w_full()
        .px(tokens::SPACE_12)
        .py(tokens::SPACE_8)
        .rounded(tokens::R_CARD)
        .bg(c.field)
        .child(kit::icon("error", px(16.), c.err))
        .child(div().flex_1().min_w_0().child(note(text, c.fg_muted)))
}

// Where you may pick several there is no Something else.
fn has_other(question: &PendingQuestion) -> bool {
    !question.options.is_empty() && !question.multi_select
}

fn has_text(preview: &Option<String>) -> bool {
    preview.as_ref().is_some_and(|p| !p.trim().is_empty())
}

fn pass_unless(done: bool, cx: &mut App) {
    if !done {
        cx.propagate();
    }
}

// The keys that answer, from anywhere on the chat's page: they take the request that shows.
impl Transcript {
    fn first_ask(&self, cx: &App) -> Option<Entity<AskCard>> {
        self.asks.cards().find(|c| c.read(cx).asks_permission(cx))
    }

    pub fn allow(&mut self, always: bool, cx: &mut Context<Self>) {
        if let Some(card) = self.first_ask(cx) {
            card.update(cx, |a, cx| a.allow(always, cx));
        }
    }

    pub fn refuse(&mut self, cx: &mut Context<Self>) {
        if let Some(card) = self.first_ask(cx) {
            card.update(cx, |a, cx| a.refuse(cx));
        }
    }
}

fn head(text: String, c: &Colors) -> Div {
    div()
        .font_weight(FontWeight::MEDIUM)
        .text_color(c.fg_strong)
        .child(text)
}

fn path_line(path: &str, c: &Colors) -> Div {
    div()
        .w_full()
        .font_family(tokens::FONT_CODE)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .child(path.to_owned())
}

// What an edit is for: its detail without the first line, which names the file.
fn why_of(request: &PendingRequest) -> Option<String> {
    let PendingRequest::Permission {
        tool_name,
        detail: Some(d),
        ..
    } = request
    else {
        return None;
    };
    if tool_name == PLAN {
        return None;
    }
    let (_, why) = d.split_once('\n')?;
    (!why.trim().is_empty()).then(|| why.trim().to_owned())
}

// What is below fades out into `bg`.
fn fade(bg: Hsla) -> Div {
    div()
        .absolute()
        .bottom_0()
        .left_0()
        .right_0()
        .h(tokens::SPACE_16)
        .bg(linear_gradient(
            0.,
            linear_color_stop(bg, 0.),
            linear_color_stop(bg.opacity(0.), 1.),
        ))
}

fn field(input: &Entity<InputState>) -> Div {
    // `Input` has an `h` of its own, for fields of several lines.
    let input = Styled::h(Input::new(input).small(), tokens::H_CONTROL);
    div().flex_1().min_w_0().child(input)
}

impl Render for AskCard {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let id = self.request.id().to_owned();
        if let Some(held) = self.store.read(cx).held(&id) {
            let undo = cx.listener(|a, _, _, cx| a.take_back(cx));
            return held_line(&id, held, self.rest.now(cx), &c, undo);
        }
        if self.reading {
            return self.draw_page(&c, cx);
        }
        self.handed.take_if(|h| !h.is_focused(window));
        let spot = self.spot(window, cx);
        if spot != self.spot {
            self.spot = spot;
            self.reveal = spot.is_some();
        }
        let body = match self.request.clone() {
            PendingRequest::Question { questions, .. } => self.asking(&questions, &c, cx),
            req @ PendingRequest::Permission { .. } => self.permission(&req, &c, cx),
        };
        let asked = self.permission_asked();
        let failed = self.failed(cx);
        let card = div()
            .track_focus(&self.keys)
            .on_key_down(cx.listener(Self::key))
            .on_action(cx.listener(|a, _: &Allow, _, cx| pass_unless(a.allow(false, cx), cx)))
            .on_action(cx.listener(|a, _: &AlwaysAllow, _, cx| pass_unless(a.allow(true, cx), cx)))
            .on_action(cx.listener(|a, _: &Deny, _, cx| pass_unless(a.refuse(cx), cx)))
            .flex()
            .flex_col()
            .w_full()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_16)
            .rounded(tokens::R_COMPOSER)
            .bg(c.lane_card)
            .border_1()
            .border_color(c.border_card)
            .text_size(tokens::TEXT_BODY)
            .children(body)
            .children(asked.then_some(failed.clone()).flatten().map(|e| note(e, c.err)))
            .when(self.scrolls() || self.waits(), |d| {
                let this = cx.entity().downgrade();
                d.relative().on_prepaint(move |b, window, cx| {
                    window.defer(cx, move |window, cx| {
                        let _ = this.update(cx, |a, cx| {
                            a.laid_out(b, window, cx);
                        });
                    });
                })
            });
        let behind = (self.behind > 0).then(|| note(more_after(self.behind), c.fg_muted));
        div()
            .flex()
            .flex_col()
            .w_full()
            .gap(tokens::SPACE_8)
            .children(failed.filter(|_| !asked).map(|e| kept_line(e, &c)))
            .child(card)
            .children(behind.map(|line| div().px(tokens::SPACE_4).child(line)))
    }
}

// The cards of the requests that are open. When another chat shows, a card goes and only what was filled in stays, in the
// drafts: a hidden card would still take keys.
pub struct Asks {
    drafts: Entity<Drafts>,
    cards: Vec<(Entity<AskCard>, Subscription)>,
    // The requests whose card went with something filled in, by chat.
    away: Vec<(String, PendingRequest)>,
}

impl Asks {
    pub fn new(drafts: Entity<Drafts>) -> Self {
        Self {
            drafts,
            cards: Vec::new(),
            away: Vec::new(),
        }
    }

    // Follows the requests, each with the chat that asks. A card that changes draws `cx`'s view again. True when a card
    // that had the keys went. `open` is false for a request that is known to be answered.
    pub fn keep<T: 'static>(
        &mut self,
        wanted: Vec<(String, PendingRequest)>,
        open: fn(&Chats, &str, &PendingRequest) -> bool,
        store: &Entity<Store>,
        window: &mut Window,
        cx: &mut Context<T>,
    ) -> bool {
        let went = self.cards.iter().any(|(card, _)| {
            let card = card.read(cx);
            let gone = card.given(cx) || wanted.iter().all(|w| w.1 != card.request);
            gone && card.keys.contains_focused(window, cx)
        });
        let mut moved = false;
        for (card, _) in &self.cards {
            moved |= card.update(cx, |a, cx| a.follow(cx));
        }
        let before: Vec<EntityId> = self.cards.iter().map(|c| c.0.entity_id()).collect();
        // The same request came again, as after Retry: its page stays open.
        let reads = self.cards.iter().find(|(card, _)| card.read(cx).reading);
        let reads = reads.map(|(card, _)| card.read(cx).request.id().to_owned());
        let away = &mut self.away;
        self.cards.retain(|(card, _)| {
            let card = card.read(cx);
            let stays = wanted.iter().any(|w| w.1 == card.request);
            if !stays && self.drafts.read(cx).half(&card.key).is_some() {
                away.push((card.chat.clone(), card.request.clone()));
            }
            stays
        });
        let chats = &store.read(cx).chats;
        let (away, answered): (Vec<_>, Vec<_>) = std::mem::take(away)
            .into_iter()
            .partition(|(chat, request)| open(chats, chat, request));
        self.away = away;
        for (_, request) in answered {
            self.drafts.update(cx, |d, cx| {
                if d.forget_half(&reply_key(&request)) {
                    d.save_soon(cx);
                }
            });
        }
        for (at, (chat, request)) in wanted.into_iter().enumerate() {
            if self.cards.get(at).is_some_and(|c| c.0.read(cx).request == request) {
                continue;
            }
            let held = self.cards.iter().position(|c| c.0.read(cx).request == request);
            let card = held.map(|i| self.cards.remove(i)).unwrap_or_else(|| {
                self.away.retain(|a| a.0 != chat || a.1 != request);
                let drafts = self.drafts.clone();
                let reads = reads.as_deref() == Some(request.id());
                let card = cx.new(|cx| AskCard::new(store.clone(), drafts, chat, request, window, cx));
                card.update(cx, |a, _| a.reading = reads && a.page);
                let sub = cx.observe(&card, |_, _, cx| cx.notify());
                (card, sub)
            });
            self.cards.insert(at, card);
        }
        // The ones that stay move, so another one can be under the pointer.
        if moved || before != self.cards.iter().map(|c| c.0.entity_id()).collect::<Vec<_>>() {
            for (card, _) in &self.cards {
                card.update(cx, |a, cx| a.rest.start(cx));
            }
        }
        went
    }

    // The first card that came up since the last call.
    pub fn fresh(&self, cx: &mut App) -> Option<Entity<AskCard>> {
        let mut found = None;
        for (card, _) in &self.cards {
            if card.update(cx, |a, cx| !a.given(cx) && std::mem::take(&mut a.fresh)) && found.is_none() {
                found = Some(card.clone());
            }
        }
        found
    }

    // The one that asks, over which stands what was answered before it.
    pub fn open(&self, cx: &App) -> Option<Entity<AskCard>> {
        self.cards().find(|c| !c.read(cx).given(cx))
    }

    #[cfg(test)]
    pub fn away(&self) -> usize {
        self.away.len()
    }

    pub fn cards(&self) -> impl Iterator<Item = Entity<AskCard>> {
        self.cards.iter().map(|c| c.0.clone())
    }

    pub fn of(&self, request: &PendingRequest, cx: &App) -> Option<Entity<AskCard>> {
        self.cards().find(|c| c.read(cx).request == *request)
    }
}
