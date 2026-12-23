// A question or permission request with its answer buttons. A question also takes a typed answer; Deny and Keep planning
// open a field for the reason. A permission takes the keys to be read, and what is typed on it starts the reason; ⌘Y, ⇧⌘Y
// and ⌘D answer it. The open chat shows its own requests so, and the running line a child's.
use std::time::{Duration, Instant};

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{ElementExt, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use super::build::PANEL_W;
use super::pending::{Picks, answers, asked, changes, pick, plan_room, sends_on_click};
use super::rows::step_label;
use super::{Transcript, timeline};
use crate::diff::{SNIPPET_H, Snippet};
use crate::protocol::{ClientMessage, PendingOption, PendingQuestion, PendingRequest};
use crate::store::Store;
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, Theme, tokens};
use crate::workspace::editor::{code_lang, grammar};

actions!(ask, [Allow, AlwaysAllow, Deny]);

const LINE_H: Pixels = px(18.);
// What shows of a command before Show all: 8 lines.
const SHORT: Pixels = px(144.);
// A key that allows does nothing on a card this new, and each such press starts the time again: one that is held, or
// pressed twice, would allow the next request unread.
const UNREAD: Duration = Duration::from_millis(400);
// The most of a plan where its card has no room of its own: in a row of the running line or in the build's list.
const PLAN_H: Pixels = px(240.);
// How far an arrow scrolls a plan, and what stays on screen of the page before.
const STEP: Pixels = px(40.);
const KEPT: Pixels = px(32.);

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
    // When it came up, or a key was pressed too early to allow.
    since: Instant,
    // Deny was clicked, so the field for the reason shows.
    denying: bool,
    // It asks for more than 8 lines, and Show all was clicked.
    long: bool,
    whole: bool,
    // The scroll place of the text, and the most of a plan or a whole text that shows.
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
            denying: false,
            long,
            whole: false,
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
        if self.since.elapsed() < UNREAD {
            self.since = Instant::now();
        } else {
            self.decide(true, always, cx);
        }
        true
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

    fn choose(&mut self, q: usize, option: usize, cx: &mut Context<Self>) {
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
            match self.is_plan() {
                true => PLAN_H,
                false => window.viewport_size().height * 0.4,
            }
        };
        if (room - self.room).abs() >= px(1.) {
            self.room = room;
            cx.notify();
        }
    }

    fn permission_asked(&self) -> bool {
        matches!(&self.request, PendingRequest::Permission { .. })
    }

    fn is_plan(&self) -> bool {
        matches!(&self.request, PendingRequest::Permission { tool_name, .. } if tool_name == "ExitPlanMode")
    }

    // A plan, several files and a text that shows in full take the height that is left and scroll.
    fn scrolls(&self) -> bool {
        self.is_plan() || self.files.len() > 1 || self.whole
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
                        super::note(more, c.fg_muted)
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
            .child(
                button(if plan { "Approve" } else { "Allow" }, "⌘Y")
                    .primary()
                    .on_click(cx.listener(|a, _, _, cx| a.decide(true, false, cx))),
            )
            .when(*can_always_allow && !plan, |d| {
                d.child(button("Always allow", "⇧⌘Y").on_click(cx.listener(|a, _, _, cx| a.decide(true, true, cx))))
            })
            .child(
                button(if plan { "Keep planning" } else { "Deny" }, "⌘D")
                    .on_click(cx.listener(|a, _, window, cx| a.deny(window, cx))),
            );
        let reason = self.fields.first().filter(|_| self.denying);
        let mut out = vec![head(title.clone(), c).into_any_element()];
        out.extend(body.map(IntoElement::into_any_element));
        out.extend(detail.clone().map(|d| super::note(d, c.fg_muted)));
        out.push(buttons.into_any_element());
        out.extend(reason.map(|f| div().flex().child(field(f)).into_any_element()));
        out
    }

    // One choice, as tall as the kit's button; a long one wraps.
    fn choice(
        &self,
        q: usize,
        o: usize,
        question: &PendingQuestion,
        c: &Colors,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let PendingOption { label, description, .. } = &question.options[o];
        let on = self.picks.get(&q).is_some_and(|p| p.contains(label));
        let (fill, over) = if on {
            (c.list_selected, c.list_selected)
        } else {
            (c.surf_bg, c.list_hover)
        };
        let tip = match (description.is_empty(), o < 9) {
            (true, true) => format!("Press {}", o + 1),
            (false, true) => format!("{description} · press {}", o + 1),
            (_, false) => description.clone(),
        };
        div()
            .id(ElementId::Name(format!("{}-{q}-{label}", self.request.id()).into()))
            .debug_selector(|| format!("ask-{label}"))
            .track_focus(&self.choices[q][o].clone().tab_index(0).tab_stop(true))
            .max_w_full()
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
            .when(!tip.is_empty(), |d| d.tip(tip))
            .child(label.clone())
            .on_click(cx.listener(move |a, _, _, cx| a.choose(q, o, cx)))
    }

    // `send` puts Send at the right of its field.
    fn question(&self, q: usize, question: &PendingQuestion, send: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let choices: Vec<_> = (0..question.options.len())
            .map(|o| self.choice(q, o, question, c, cx))
            .collect();
        let send = send.then(|| {
            Button::new(ElementId::Name(format!("submit-{}", self.request.id()).into()))
                .label("Send")
                .debug_selector(|| "ask-send".into())
                .h(tokens::H_CONTROL)
                .primary()
                .on_click(cx.listener(|a, _, _, cx| a.submit(cx)))
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(head(question.question.clone(), c))
            .child(div().flex().flex_wrap().gap(tokens::SPACE_8).children(choices))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .children(self.fields.get(q).map(field))
                    .children(send),
            )
    }

    // A single question goes out with a click on a choice; Send comes with a typed answer. Several questions or picks
    // have it once all are answered, by the last field.
    fn questions(&self, questions: &[PendingQuestion], c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let send = self.ready(cx);
        let last = questions.len().saturating_sub(1);
        questions
            .iter()
            .enumerate()
            .map(|(q, question)| self.question(q, question, send && q == last, c, cx).into_any_element())
            .collect()
    }
}

fn pass_unless(done: bool, cx: &mut App) {
    if !done {
        cx.propagate();
    }
}

// The keys that answer, from anywhere on the chat's page: they take its first permission.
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
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let body = match self.request.clone() {
            PendingRequest::Question { questions, .. } => self.questions(&questions, &c, cx),
            req @ PendingRequest::Permission { .. } => self.permission(&req, &c, cx),
        };
        div()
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
            .children(self.failed.clone().map(|e| super::note(e, c.err)))
            .when(self.scrolls(), |d| {
                let this = cx.entity().downgrade();
                d.relative().on_prepaint(move |b, window, cx| {
                    window.defer(cx, move |window, cx| {
                        let _ = this.update(cx, |a, cx| a.fit(b, window, cx));
                    });
                })
            })
    }
}

// The cards of the requests that are open, each kept with what was typed in it until its request is answered.
#[derive(Default)]
pub struct Asks(Vec<(Entity<AskCard>, Subscription)>);

impl Asks {
    // Follows the requests, each with the chat that asks. A card that changes draws `cx`'s view again. True when a card
    // that had the keys went.
    pub fn keep<T: 'static>(
        &mut self,
        wanted: Vec<(String, PendingRequest)>,
        store: &Entity<Store>,
        window: &mut Window,
        cx: &mut Context<T>,
    ) -> bool {
        let went = self.0.iter().any(|(card, _)| {
            let card = card.read(cx);
            wanted.iter().all(|w| w.1 != card.request) && card.keys.contains_focused(window, cx)
        });
        self.0
            .retain(|(card, _)| wanted.iter().any(|w| w.1 == card.read(cx).request));
        for (at, (chat, request)) in wanted.into_iter().enumerate() {
            if self.0.get(at).is_some_and(|c| c.0.read(cx).request == request) {
                continue;
            }
            let held = self.0.iter().position(|c| c.0.read(cx).request == request);
            let card = held.map(|i| self.0.remove(i)).unwrap_or_else(|| {
                let card = cx.new(|cx| AskCard::new(store.clone(), chat, request, window, cx));
                let sub = cx.observe(&card, |_, _, cx| cx.notify());
                (card, sub)
            });
            self.0.insert(at, card);
        }
        went
    }

    // What takes the keys of a request that came in since the last call.
    pub fn first_choice(&self, cx: &mut App) -> Option<FocusHandle> {
        let mut found = None;
        for (card, _) in &self.0 {
            card.update(cx, |a, _| {
                if std::mem::take(&mut a.fresh) && found.is_none() {
                    found = a.first();
                }
            });
        }
        found
    }

    // The same for all that are open.
    pub fn choice(&self, cx: &App) -> Option<FocusHandle> {
        self.0.iter().find_map(|(card, _)| card.read(cx).first())
    }

    pub fn cards(&self) -> impl Iterator<Item = Entity<AskCard>> {
        self.0.iter().map(|c| c.0.clone())
    }

    pub fn of(&self, request: &PendingRequest, cx: &App) -> Option<Entity<AskCard>> {
        self.cards().find(|c| c.read(cx).request == *request)
    }
}
