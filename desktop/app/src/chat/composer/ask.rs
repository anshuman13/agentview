// A question or permission request with its answer buttons. A question also takes a typed answer; Deny and Keep planning
// open a field for the reason. A permission takes the keys to be read, and what is typed on it starts the reason; ⌘Y, ⇧⌘Y
// and ⌘D answer it. The open chat shows its own requests so, and the running line a child's.
use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{ElementExt, Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use super::pending::{Picks, answers, asked, changes, more_after, pick, plan_room, read_first, sends_on_click};
use crate::chat::above::SHARE;
use crate::chat::build::PANEL_W;
use crate::chat::transcript::rows::step_label;
use crate::chat::transcript::timeline;
use crate::chat::{Transcript, note};
use crate::diff::{SNIPPET_H, Snippet};
use crate::protocol::{ClientMessage, PendingOption, PendingQuestion, PendingRequest};
use crate::store::{Chats, Store};
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, Theme, icons, tokens};
use crate::workspace::editor::{code_lang, grammar};

actions!(ask, [Allow, AlwaysAllow, Deny]);

const LINE_H: Pixels = px(18.);
// What shows of a command before Show all: 8 lines.
const SHORT: Pixels = px(144.);
// A click or a key that allows does nothing on a card this new, and each such press starts the time again: a double
// click, or a key that is held, would answer the next request unread. The phone waits as long (`TAP_GUARD_MS`).
const UNREAD: Duration = Duration::from_millis(500);
// The most of a plan where its card has no room of its own: in a row of the running line or in the build's list.
const PLAN_H: Pixels = px(240.);
// The most of a choice's preview: 8 lines and the space around them.
const PREVIEW_H: Pixels = px(194.);
// The heading and the row over a child's card in the running line with the space around them, and the least of its
// questions that shows.
const ROWS: Pixels = px(76.);
const LEAST: Pixels = px(64.);
// How far an arrow scrolls a plan, and what stays on screen of the page before.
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
    // The chat that asks.
    chat: String,
    request: PendingRequest,
    // Options picked per question.
    picks: Picks,
    // One per question, or the one for a permission's reason.
    fields: Vec<Entity<InputState>>,
    // The keys of the card, and of each question's choices.
    keys: FocusHandle,
    choices: Vec<Vec<FocusHandle>>,
    // What a permission asks to do: its text, or for an edit or a new file the path and the lines of each file.
    text: String,
    files: Vec<(String, Snippet)>,
    // The keys of that.
    reader: FocusHandle,
    // The first choice, or what it asks to do, was not offered the keys yet.
    fresh: bool,
    // When it came up, or was last pressed too early to answer.
    since: Instant,
    // How many requests of the chat wait behind it.
    behind: usize,
    // Deny was clicked, so the field for the reason shows.
    denying: bool,
    // It asks for more than 8 lines, and Show all was clicked.
    long: bool,
    whole: bool,
    // What had the keys in the last frame, and whether it still has to scroll into view.
    spot: Option<Spot>,
    reveal: bool,
    // The choice with a preview the pointer was on last, until a key is pressed.
    over: Option<(usize, usize)>,
    // The scroll place of the text or the questions, and the most of a plan, a whole text or the questions that shows.
    scroll: ScrollHandle,
    room: Pixels,
    // An answer is on its way, and why the last one did not arrive.
    sent: bool,
    failed: Option<String>,
    _subs: Vec<Subscription>,
}

impl AskCard {
    fn new(
        store: Entity<Store>,
        chat: String,
        request: PendingRequest,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let (count, hint) = match &request {
            PendingRequest::Question { questions, .. } => (questions.len(), "Or type your answer"),
            PendingRequest::Permission { tool_name, .. } if tool_name == "ExitPlanMode" => {
                (1, "What to change, if you like. Enter sends it")
            }
            PendingRequest::Permission { .. } => (1, "Why not, or what to do instead. Enter sends it"),
        };
        let fields: Vec<_> = (0..count)
            .map(|_| cx.new(|cx| InputState::new(window, cx).placeholder(hint)))
            .collect();
        let mut subs: Vec<_> = fields
            .iter()
            .map(|f| {
                cx.subscribe(f, |a: &mut Self, _, e: &InputEvent, cx| match e {
                    InputEvent::Change => cx.notify(),
                    InputEvent::PressEnter { .. } => a.entered(cx),
                    _ => {}
                })
            })
            .collect();
        // Before the bindings: the chat takes Page Up, Page Down and End, wherever the keys are on its page.
        let this = cx.weak_entity();
        subs.push(cx.intercept_keystrokes(move |e, window, cx| {
            let read = this.update(cx, |a, cx| a.permission_asked() && a.read_key(&e.keystroke, window, cx));
            if read.unwrap_or(false) {
                cx.stop_propagation();
            }
        }));
        let choices: Vec<Vec<FocusHandle>> = match &request {
            PendingRequest::Question { questions, .. } => questions
                .iter()
                .map(|q| q.options.iter().map(|_| cx.focus_handle()).collect())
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
                (asked(tool_name, input), files)
            }
            PendingRequest::Question { .. } => Default::default(),
        };
        let long = files.iter().any(|(_, s)| s.long());
        Self {
            store,
            chat,
            request,
            text,
            files,
            picks: Picks::new(),
            fields,
            keys: cx.focus_handle(),
            choices,
            reader: cx.focus_handle().tab_index(0).tab_stop(true),
            fresh: true,
            since: Instant::now(),
            behind: 0,
            denying: false,
            long,
            whole: false,
            spot: None,
            reveal: false,
            over: None,
            scroll: ScrollHandle::new(),
            room: PLAN_H,
            sent: false,
            failed: None,
            _subs: subs,
        }
    }

    fn typed(&self, cx: &App) -> Vec<String> {
        let text = |f: &Entity<InputState>| f.read(cx).value().trim().to_owned();
        self.fields.iter().map(text).collect()
    }

    // What to keep when the card goes. None when nothing was filled in or the answer is sent.
    fn half(&self, cx: &App) -> Option<Half> {
        let half = Half {
            picks: self.picks.clone(),
            typed: self.fields.iter().map(|f| f.read(cx).value().to_string()).collect(),
            denying: self.denying,
        };
        let empty = !half.denying && half.typed.iter().all(String::is_empty) && half.picks.values().all(Vec::is_empty);
        (!self.sent && !empty).then_some(half)
    }

    #[cfg(test)]
    pub fn filled(&self, cx: &App) -> (Picks, Vec<String>, bool) {
        (self.picks.clone(), self.typed(cx), self.denying)
    }

    #[cfg(test)]
    pub fn write(&mut self, q: usize, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.fields[q].update(cx, |f, cx| f.set_value(text.to_owned(), window, cx));
    }

    fn fill(&mut self, half: Half, window: &mut Window, cx: &mut Context<Self>) {
        self.picks = half.picks;
        self.denying = half.denying;
        for (field, text) in self.fields.iter().zip(half.typed) {
            field.update(cx, |f, cx| f.set_value(text, window, cx));
        }
    }

    // Enter in a field sends the answer, or the denial with its reason.
    fn entered(&mut self, cx: &mut Context<Self>) {
        match &self.request {
            PendingRequest::Question { .. } => self.submit(cx),
            PendingRequest::Permission { .. } => self.decide(false, false, cx),
        }
    }

    // The first click asks for the reason, the second sends the denial with what is typed by then.
    fn deny(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.denying {
            return self.decide(false, false, cx);
        }
        self.denying = true;
        if let Some(field) = self.fields.first() {
            field.update(cx, |f, cx| f.focus(window, cx));
        }
        cx.notify();
    }

    // The keys that answer. False when this card has no such answer.
    pub fn allow(&mut self, always: bool, cx: &mut Context<Self>) -> bool {
        let PendingRequest::Permission { can_always_allow, .. } = &self.request else {
            return false;
        };
        if always && (!can_always_allow || self.is_plan()) {
            return false;
        }
        // The press is taken: it must not allow a request of the open chat instead.
        if !self.opens(cx) && !self.early() {
            self.decide(true, always, cx);
        }
        true
    }

    // It stands in another chat and can't be undone, so it has Open instead of Allow.
    fn opens(&self, cx: &App) -> bool {
        read_first(&self.request) && self.store.read(cx).chat_id() != self.chat
    }

    fn open_chat(&mut self, cx: &mut Context<Self>) {
        let chat = self.chat.clone();
        self.store.update(cx, |s, cx| s.open(&chat, cx));
    }

    // It took the place of another so recently that a press may be meant for that one.
    fn early(&mut self) -> bool {
        let early = self.since.elapsed() < UNREAD;
        if early {
            self.since = Instant::now();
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

    pub fn refuse(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let asked = self.permission_asked();
        if asked {
            self.deny(window, cx);
        }
        asked
    }

    // Page Up and Page Down scroll the text from anywhere on its card. While the text itself has the keys, so do the
    // arrows, Space, Home and End, and a typed letter starts the reason. Enter does nothing there. On one that is cut the
    // keys that go down show all of it first.
    fn read_key(&mut self, stroke: &Keystroke, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let m = stroke.modifiers;
        if m.platform || m.control || !self.keys.contains_focused(window, cx) {
            return false;
        }
        let page = (self.scroll.bounds().size.height - KEPT).max(STEP);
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
            key if key.chars().count() == 1 => {
                let typed = stroke.key_char.clone().filter(|t| !t.chars().any(char::is_control));
                let Some(typed) = typed else { return false };
                return self.start_reason(typed, window, cx);
            }
            _ => return false,
        };
        let mut at = self.scroll.offset();
        at.y = (at.y - by).max(-end).min(px(0.));
        self.scroll.set_offset(at);
        cx.notify();
        true
    }

    fn start_reason(&mut self, typed: String, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(field) = self.fields.first().cloned().filter(|_| !self.sent) else {
            return false;
        };
        self.denying = true;
        field.update(cx, |f, cx| {
            f.focus(window, cx);
            f.insert(typed, window, cx);
        });
        cx.notify();
        true
    }

    // What takes the keys when the card comes up: the first choice of a question, or what a permission asks to do.
    fn first(&self) -> Option<FocusHandle> {
        if self.permission_asked() {
            return (!self.text.is_empty()).then(|| self.reader.clone());
        }
        self.choices.first()?.first().cloned()
    }

    // While a choice has the keys the arrows move, 1 to 9 choose in its question, and Enter sends picks that are
    // complete. Else Enter clicks the choice. Escape on what a permission asks to do stops the turn, but not while it is
    // held: the same press may have closed something before.
    fn key(&mut self, e: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if e.keystroke.modifiers.modified() {
            return;
        }
        if self.over.take().is_some() {
            cx.notify();
        }
        let reads = self.permission_asked() && self.reader.is_focused(window);
        if e.keystroke.key == "escape" && reads && self.store.read(cx).chat_id() == self.chat {
            cx.stop_propagation();
            if !e.is_held {
                self.store.update(cx, |s, cx| s.send(ClientMessage::Interrupt, cx));
            }
            return;
        }
        let all: Vec<(usize, &FocusHandle)> = self
            .choices
            .iter()
            .enumerate()
            .flat_map(|(q, handles)| handles.iter().map(move |h| (q, h)))
            .collect();
        let Some(at) = all.iter().position(|(_, h)| h.is_focused(window)) else {
            return;
        };
        let q = all[at].0;
        match e.keystroke.key.as_str() {
            "left" | "up" => all[at.saturating_sub(1)].1.focus(window, cx),
            "right" | "down" => all[(at + 1).min(all.len() - 1)].1.focus(window, cx),
            "enter" if self.gathers() && self.ready(cx) => self.submit(cx),
            key => {
                let nth = key.parse::<usize>().ok().and_then(|n| n.checked_sub(1));
                let Some(o) = nth.filter(|o| *o < self.choices[q].len()) else {
                    return;
                };
                self.choose(q, o, cx);
            }
        }
        cx.stop_propagation();
    }

    // Several questions or picks, which go out together.
    fn gathers(&self) -> bool {
        matches!(&self.request, PendingRequest::Question { questions, .. } if !sends_on_click(questions))
    }

    // Every question has an answer.
    fn ready(&self, cx: &App) -> bool {
        match &self.request {
            PendingRequest::Question { questions, .. } => answers(questions, &self.picks, &self.typed(cx)).is_some(),
            PendingRequest::Permission { .. } => false,
        }
    }

    fn decide(&mut self, allow: bool, always: bool, cx: &mut Context<Self>) {
        let note = self.typed(cx).pop().filter(|t| !allow && !t.is_empty());
        let id = self.request.id().to_owned();
        self.send(
            ClientMessage::Permission {
                id,
                allow,
                always,
                note,
            },
            cx,
        );
    }

    pub(super) fn choose(&mut self, q: usize, option: usize, cx: &mut Context<Self>) {
        let PendingRequest::Question { id, questions } = &self.request else {
            return;
        };
        // Letting go of the Enter that sent the picks clicks the choice too.
        if self.sent {
            return;
        }
        let label = &questions[q].options[option].label;
        pick(&mut self.picks, questions, q, label);
        if sends_on_click(questions) {
            let answers = [(questions[q].question.clone(), label.clone())].into();
            let msg = ClientMessage::Answer {
                id: id.clone(),
                answers,
            };
            self.send(msg, cx);
        }
        cx.notify();
    }

    fn submit(&mut self, cx: &mut Context<Self>) {
        let PendingRequest::Question { id, questions } = &self.request else {
            return;
        };
        if let Some(answers) = answers(questions, &self.picks, &self.typed(cx)) {
            let id = id.clone();
            self.send(ClientMessage::Answer { id, answers }, cx);
        }
    }

    fn send(&mut self, msg: ClientMessage, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.sent, true) {
            return;
        }
        self.failed = None;
        let reply = self.store.update(cx, |s, cx| s.tell_chat(self.chat.clone(), msg, cx));
        cx.spawn(async move |this, cx| {
            if let Err(e) = reply.await {
                let _ = this.update(cx, |a, cx| {
                    a.sent = false;
                    a.failed = Some(format!("Not sent: {e}"));
                    cx.notify();
                });
            }
        })
        .detach();
        cx.notify();
    }

    // The text takes the height the window has left, which is known once the card has its place over the box.
    fn fit(&mut self, card: Bounds<Pixels>, window: &Window, cx: &mut Context<Self>) {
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
            match self.is_plan() {
                true => PLAN_H,
                // The whole card fits in the running line's list, under its heading and its row.
                false if !self.permission_asked() && card.size.width > px(PANEL_W) => {
                    (window * SHARE - ROWS - around).max(LEAST)
                }
                false => window * 0.4,
            }
        };
        if (room - self.room).abs() >= px(1.) {
            self.room = room;
            self.reveal = true;
            cx.notify();
        }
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

    fn is_plan(&self) -> bool {
        matches!(&self.request, PendingRequest::Permission { tool_name, .. } if tool_name == "ExitPlanMode")
    }

    // Questions, a plan, several files and a text that shows in full take the height that is left and scroll.
    fn scrolls(&self) -> bool {
        !self.permission_asked() || self.is_plan() || self.files.len() > 1 || self.whole
    }

    // Each file under its path. The first 8 lines of each until Show all, and how many more there are.
    fn files(&self, c: &Colors, cx: &App) -> Div {
        let mut above = "";
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .children(self.files.iter().map(|(path, lines)| {
                // Edits of one file stand under its path together.
                let head = (path != std::mem::replace(&mut above, path)).then(|| path_line(path, c));
                let past = Some(lines.past()).filter(|n| *n > 0 && !self.whole);
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_4)
                    .children(head)
                    .child(lines.draw(self.whole, cx))
                    .children(past.map(|n| {
                        let more = if n == 1 {
                            "1 more line".into()
                        } else {
                            format!("{n} more lines")
                        };
                        note(more, c.fg_muted)
                    }))
            }))
    }

    // What it asks to do: a plan and several files scroll, anything else shows 8 lines until Show all.
    fn asked(&self, id: &str, plan: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let several = self.files.len() > 1;
        let short = if self.files.is_empty() { SHORT } else { SNIPPET_H };
        let scrolls = self.scrolls();
        let most = if scrolls { self.room } else { short };
        let text = if plan {
            timeline::markdown(&format!("plan-{id}"), &self.text).into_any_element()
        } else {
            let this = cx.entity().downgrade();
            let cut = self.files.iter().any(|(_, s)| s.long());
            let text = match &self.files[..] {
                [(_, lines)] => lines.draw(self.whole, cx),
                [_, ..] => self.files(c, cx),
                [] => div()
                    .font_family(tokens::FONT_CODE)
                    .text_size(tokens::TEXT_SMALL)
                    .line_height(LINE_H)
                    .child(self.text.clone()),
            };
            text.on_prepaint(move |b, window, cx| {
                let long = cut || (!several && b.size.height > short + px(1.));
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
            .max_h(most)
            .map(|d| match scrolls {
                true => d.overflow_y_scroll().track_scroll(&self.scroll),
                false => d.overflow_hidden(),
            })
            .child(text);
        let all = (self.long && !self.whole && !plan).then(|| {
            div()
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
                .child("Show all")
                .on_click(cx.listener(|a, _, _, cx| {
                    a.whole = true;
                    cx.notify();
                }))
        });
        let block = div()
            .w_full()
            .p(tokens::SPACE_8)
            .rounded(tokens::R_CARD)
            .border_1()
            .border_color(c.border_card)
            .bg(c.surf_bg)
            .text_color(c.fg)
            .track_focus(&self.reader)
            .focus(|d| d.border_color(c.focus))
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
            ..
        } = req
        else {
            return Vec::new();
        };
        let plan = self.is_plan();
        let opens = self.opens(cx);
        let body = (!self.text.is_empty()).then(|| self.asked(id, plan, c, cx));
        let button = |label: &'static str, keys: &str| {
            Button::new(ElementId::Name(format!("{label}-{id}").into()))
                .label(label)
                .tooltip(format!("{label} ({keys})"))
                .debug_selector(|| format!("ask-{label}"))
                .h(tokens::H_CONTROL)
        };
        let buttons = div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_8)
            .child(if opens {
                Button::new(ElementId::Name(format!("open-{id}").into()))
                    .label("Open")
                    .debug_selector(|| "ask-Open".into())
                    .h(tokens::H_CONTROL)
                    .primary()
                    .on_click(cx.listener(|a, _, _, cx| a.open_chat(cx)))
            } else {
                button(if plan { "Approve" } else { "Allow" }, "⌘Y")
                    .primary()
                    .on_click(cx.listener(|a, _, _, cx| {
                        a.allow(false, cx);
                    }))
            })
            .child(
                button(if plan { "Keep planning" } else { "Deny" }, "⌘D").on_click(cx.listener(|a, _, window, cx| {
                    if !a.early() {
                        a.deny(window, cx);
                    }
                })),
            );
        let reason = self.fields.first().filter(|_| self.denying);
        let title = div()
            .flex()
            .items_start()
            .justify_between()
            .gap(tokens::SPACE_8)
            .child(head(title.clone(), c).min_w_0())
            .children((*can_always_allow && !plan && !opens).then(|| self.menu(id, cx)));
        let mut out = vec![title.into_any_element()];
        out.extend(detail.clone().map(|d| note(d, c.fg_muted)));
        out.extend(body.map(IntoElement::into_any_element));
        out.push(buttons.into_any_element());
        out.extend(reason.map(|f| div().flex().child(field(f)).into_any_element()));
        out
    }

    // What else answers it.
    fn menu(&self, id: &str, cx: &Context<Self>) -> impl IntoElement + use<> {
        let this = cx.entity().downgrade();
        Button::new(ElementId::Name(format!("ask-more-{id}").into()))
            .icon(Icon::empty().path(icons::path("ellipsis")))
            .ghost()
            .small()
            .tooltip("More")
            .debug_selector(|| "ask-more".into())
            .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                let this = this.clone();
                m.item(PopupMenuItem::new("Always allow").on_click(move |_, _, cx| {
                    let _ = this.update(cx, |a, cx| a.allow(true, cx));
                }))
            })
    }

    // One choice. With descriptions it is a row with its number, else as tall as the kit's button; long text wraps.
    fn choice(
        &self,
        q: usize,
        o: usize,
        question: &PendingQuestion,
        c: &Colors,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let PendingOption {
            label,
            description,
            preview,
        } = &question.options[o];
        let on = self.picks.get(&q).is_some_and(|p| p.contains(label));
        let (fill, over) = if on {
            (c.list_selected, c.list_selected)
        } else {
            (c.surf_bg, c.list_hover)
        };
        let rows = described(question);
        let previews = has_text(preview);
        let check = (on && question.multi_select).then(|| {
            let icon = timeline::icon("check", px(14.), c.accent);
            div().flex().flex_none().items_center().h(LINE_H).child(icon)
        });
        let number = rows.then(|| {
            let n = if o < 9 { (o + 1).to_string() } else { String::new() };
            div().flex_none().w(tokens::SPACE_12).text_color(c.fg_muted).child(n)
        });
        let about = Some(description).filter(|d| !d.is_empty());
        let text = div()
            .min_w_0()
            .when(rows, |d| d.flex_1())
            .child(label.clone())
            .children(about.map(|d| div().text_color(c.fg_muted).child(d.clone())));
        div()
            .id(ElementId::Name(format!("{}-{q}-{label}", self.request.id()).into()))
            .debug_selector(|| format!("ask-{label}"))
            .track_focus(&self.choices[q][o].clone().tab_index(0).tab_stop(true))
            .flex()
            .gap(tokens::SPACE_8)
            .max_w_full()
            .when(rows, |d| d.w_full())
            .min_h(tokens::H_CONTROL)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_4)
            .rounded(tokens::R_CONTROL)
            .border_1()
            .border_color(c.border_strong)
            .bg(fill)
            .text_size(tokens::TEXT_SMALL)
            .line_height(LINE_H)
            .text_color(if on { c.accent } else { c.fg_strong })
            .cursor_pointer()
            .hover(|d| d.bg(over))
            .focus(|d| d.border_color(c.focus))
            .when(!rows && o < 9, |d| d.tip(format!("Press {}", o + 1)))
            .children(number)
            .child(text)
            .children(check)
            .when(previews, |d| {
                d.on_hover(cx.listener(move |a, on: &bool, _, cx| {
                    if *on && a.over != Some((q, o)) {
                        a.over = Some((q, o));
                        cx.notify();
                    }
                }))
            })
            .on_click(cx.listener(move |a, _, _, cx| {
                if !a.early() {
                    a.choose(q, o, cx);
                }
            }))
    }

    // The preview of the choice under the pointer, else of the one with the keys. Where several choices have one it keeps
    // its height, so the choices do not move away from the pointer.
    fn preview(&self, q: usize, question: &PendingQuestion, c: &Colors) -> Option<Stateful<Div>> {
        let keys = self.spot.and_then(|(q, o)| Some((q, o?)));
        let (_, o) = self.over.filter(|s| s.0 == q).or(keys.filter(|s| s.0 == q))?;
        let text = question.options[o].preview.as_ref().filter(|p| !p.trim().is_empty())?;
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
                .bg(c.surf_bg)
                .text_color(c.fg)
                .child(text),
        )
    }

    fn question(&self, q: usize, question: &PendingQuestion, c: &Colors, cx: &mut Context<Self>) -> Div {
        let top = Rc::new(Cell::new(px(0.)));
        let choices: Vec<_> = (0..question.options.len())
            .map(|o| {
                let choice = self.choice(q, o, question, c, cx);
                self.revealed(choice, (q, Some(o)), (o == 0).then(|| top.clone()), cx)
            })
            .collect();
        let several = question
            .multi_select
            .then(|| note("Choose one or more".into(), c.fg_muted));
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
                    .flex_wrap()
                    .items_baseline()
                    .gap_x(tokens::SPACE_8)
                    .child(head(question.question.clone(), c).max_w_full())
                    .children(several),
            )
            .child(
                div()
                    .flex()
                    .map(|d| match described(question) {
                        true => d.flex_col().gap(tokens::SPACE_4),
                        false => d.flex_wrap().gap(tokens::SPACE_8),
                    })
                    .children(choices),
            )
            .children(self.preview(q, question, c))
    }

    // A single question goes out with a click on a choice, or has Send beside its field once something is typed. Several
    // questions or picks have Send once all are answered. The questions scroll, Send and a single question's field stay.
    fn questions(&self, questions: &[PendingQuestion], c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let send = self.ready(cx).then(|| {
            Button::new(ElementId::Name(format!("submit-{}", self.request.id()).into()))
                .label("Send")
                .debug_selector(|| "ask-send".into())
                .h(tokens::H_CONTROL)
                .primary()
                .on_click(cx.listener(|a, _, _, cx| a.submit(cx)))
        });
        let alone = questions.len() == 1;
        let all: Vec<_> = questions
            .iter()
            .enumerate()
            .map(|(q, question)| {
                let typed = self.fields.get(q).filter(|_| !alone);
                let typed = typed.map(|f| self.revealed(div().flex().child(field(f)), (q, None), None, cx));
                self.question(q, question, c, cx).children(typed)
            })
            .collect();
        let list = div()
            .id(ElementId::Name(format!("questions-{}", self.request.id()).into()))
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .max_h(self.room)
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .children(all);
        // What is below fades out.
        let more = -self.scroll.offset().y + px(1.) < self.scroll.max_offset().y;
        let fade = more.then(|| {
            div()
                .absolute()
                .bottom_0()
                .left_0()
                .right_0()
                .h(tokens::SPACE_16)
                .bg(linear_gradient(
                    0.,
                    linear_color_stop(c.surf_panel, 0.),
                    linear_color_stop(c.surf_panel.opacity(0.), 1.),
                ))
        });
        let list = div().relative().child(list).children(fade);
        let typed = self.fields.first().filter(|_| alone).map(field);
        let foot = (alone || send.is_some()).then(|| {
            div()
                .flex()
                .items_center()
                .justify_end()
                .gap(tokens::SPACE_8)
                .children(typed)
                .children(send)
                .into_any_element()
        });
        std::iter::once(list.into_any_element()).chain(foot).collect()
    }
}

fn has_text(preview: &Option<String>) -> bool {
    preview.as_ref().is_some_and(|p| !p.trim().is_empty())
}

// A choice of it says what it means, so the choices stand under each other.
fn described(question: &PendingQuestion) -> bool {
    question.options.iter().any(|o| !o.description.is_empty())
}

fn pass_unless(done: bool, cx: &mut App) {
    if !done {
        cx.propagate();
    }
}

// The keys that answer, from anywhere on the chat's page: they take the request that shows.
impl Transcript {
    fn first_ask(&self, cx: &App) -> Option<Entity<AskCard>> {
        self.asks.cards().find(|c| c.read(cx).permission_asked())
    }

    pub fn allow(&mut self, always: bool, cx: &mut Context<Self>) {
        if let Some(card) = self.first_ask(cx) {
            card.update(cx, |a, cx| a.allow(always, cx));
        }
    }

    pub fn refuse(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(card) = self.first_ask(cx) {
            card.update(cx, |a, cx| a.refuse(window, cx));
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

fn field(input: &Entity<InputState>) -> Div {
    // `Input` has an `h` of its own, for fields of several lines.
    let input = Styled::h(Input::new(input).small(), tokens::H_CONTROL);
    div().flex_1().min_w_0().child(input)
}

impl Render for AskCard {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let spot = self.spot(window, cx);
        if spot != self.spot {
            self.spot = spot;
            self.reveal = spot.is_some();
        }
        let body = match self.request.clone() {
            PendingRequest::Question { questions, .. } => self.questions(&questions, &c, cx),
            req @ PendingRequest::Permission { .. } => self.permission(&req, &c, cx),
        };
        let card = div()
            .track_focus(&self.keys)
            .on_key_down(cx.listener(Self::key))
            .on_action(cx.listener(|a, _: &Allow, _, cx| pass_unless(a.allow(false, cx), cx)))
            .on_action(cx.listener(|a, _: &AlwaysAllow, _, cx| pass_unless(a.allow(true, cx), cx)))
            .on_action(cx.listener(|a, _: &Deny, window, cx| pass_unless(a.refuse(window, cx), cx)))
            .flex()
            .flex_col()
            .w_full()
            .gap(tokens::SPACE_8)
            .p(tokens::SPACE_12)
            .rounded(tokens::R_DIALOG)
            .bg(c.surf_panel)
            .border_1()
            .border_color(c.border_strong)
            .text_size(tokens::TEXT_BODY)
            .children(body)
            .children(self.failed.clone().map(|e| note(e, c.err)))
            .when(self.scrolls(), |d| {
                let this = cx.entity().downgrade();
                d.relative().on_prepaint(move |b, window, cx| {
                    window.defer(cx, move |window, cx| {
                        let _ = this.update(cx, |a, cx| a.fit(b, window, cx));
                    });
                })
            });
        let behind = (self.behind > 0).then(|| note(more_after(self.behind), c.fg_muted));
        div()
            .flex()
            .flex_col()
            .w_full()
            .gap(tokens::SPACE_8)
            .child(card)
            .children(behind.map(|line| div().px(tokens::SPACE_4).child(line)))
    }
}

// What was picked and typed on a card, and that Deny was clicked.
struct Half {
    picks: Picks,
    typed: Vec<String>,
    denying: bool,
}

// The cards of the requests that are open. When another chat shows, a card goes and only what was filled in stays, by
// chat and request: a hidden card would still take keys.
#[derive(Default)]
pub struct Asks {
    cards: Vec<(Entity<AskCard>, Subscription)>,
    away: Vec<(String, PendingRequest, Half)>,
}

impl Asks {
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
            wanted.iter().all(|w| w.1 != card.request) && card.keys.contains_focused(window, cx)
        });
        let away = &mut self.away;
        self.cards.retain(|(card, _)| {
            let card = card.read(cx);
            let stays = wanted.iter().any(|w| w.1 == card.request);
            if !stays && let Some(half) = card.half(cx) {
                away.push((card.chat.clone(), card.request.clone(), half));
            }
            stays
        });
        let chats = &store.read(cx).chats;
        away.retain(|(chat, request, _)| open(chats, chat, request));
        for (at, (chat, request)) in wanted.into_iter().enumerate() {
            if self.cards.get(at).is_some_and(|c| c.0.read(cx).request == request) {
                continue;
            }
            let held = self.cards.iter().position(|c| c.0.read(cx).request == request);
            let card = held.map(|i| self.cards.remove(i)).unwrap_or_else(|| {
                let half = self.away.iter().position(|a| a.0 == chat && a.1 == request);
                let half = half.map(|i| self.away.remove(i).2);
                let card = cx.new(|cx| {
                    let mut card = AskCard::new(store.clone(), chat, request, window, cx);
                    if let Some(half) = half {
                        card.fill(half, window, cx);
                    }
                    card
                });
                let sub = cx.observe(&card, |_, _, cx| cx.notify());
                (card, sub)
            });
            self.cards.insert(at, card);
        }
        went
    }

    // What takes the keys of a request that came in since the last call.
    pub fn first_choice(&self, cx: &mut App) -> Option<FocusHandle> {
        let mut found = None;
        for (card, _) in &self.cards {
            card.update(cx, |a, _| {
                if std::mem::take(&mut a.fresh) && found.is_none() {
                    found = a.first();
                }
            });
        }
        found
    }

    #[cfg(test)]
    pub fn away(&self) -> usize {
        self.away.len()
    }

    // The same for all that are open.
    pub fn choice(&self, cx: &App) -> Option<FocusHandle> {
        self.cards.iter().find_map(|(card, _)| card.read(cx).first())
    }

    pub fn cards(&self) -> impl Iterator<Item = Entity<AskCard>> {
        self.cards.iter().map(|c| c.0.clone())
    }

    pub fn of(&self, request: &PendingRequest, cx: &App) -> Option<Entity<AskCard>> {
        self.cards().find(|c| c.read(cx).request == *request)
    }
}
