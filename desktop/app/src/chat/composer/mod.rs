// The message box under the transcript: Enter sends, Shift+Enter adds a line, Escape stops the turn, Up and Down step
// through sent prompts and Shift+Tab changes the permission mode. `suggest.rs` is the list for `/` and `@`,
// `ask.rs` the question and permission cards over the box, `files.rs` its files.
pub(super) mod ask;
#[cfg(test)]
pub(super) mod ask_tests;
pub(super) mod file_rules;
mod files;
#[cfg(test)]
mod files_tests;
pub(super) mod held;
mod history;
pub(super) mod pending;
mod suggest;

use std::path::PathBuf;
use std::time::Instant;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{
    Enter, Escape, IndentInline, InputEvent, MoveDown, MoveUp, OutdentInline, Paste, Textarea, TextareaState,
};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Side, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::chat::head::{
    Model, account_choices, can, effort_choices, effort_label, mode_choices, mode_icon, mode_label, mode_short,
    model_choices, model_label, model_row, newest_models, next_mode, permission,
};
use crate::chat::start::rules::permitted;
use crate::chat::transcript::timeline::icon;
use crate::chat::voice::{self, Heard, Listening, Restarts, Words};
use crate::chat::waiting::{self, Ask};
use crate::design::step::{DesignStep, rules::asks_for_version};
use crate::net::by_reason;
use crate::protocol::{ChatEvent, ClientMessage, PendingRequest};
use crate::shell::{RunInTerminal, frames};
use crate::store::{Changed, Drafts, NEW, Store, restore_unsent};
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, tokens};
use crate::workspace::files::fetch;
use crate::workspace::terminal::rules::shell_command;
use ask::AskCard;
use file_rules::{join_marks, split_marks};
use files::Files;
use history::Past;
use pending::asks_why;
use suggest::{Kind, Suggest};

// What sending `text` posts: a new turn when idle. While a turn runs it stops the turn and sends with `stop`, else it
// queues the text.
pub fn message(text: &str, running: bool, stop: bool, id: String) -> Option<ClientMessage> {
    let text = text.trim().to_owned();
    if text.is_empty() {
        return None;
    }
    let id = Some(id);
    Some(if running && stop {
        ClientMessage::Steer { text, id }
    } else if running {
        ClientMessage::Queue { text, id }
    } else {
        ClientMessage::Prompt { text, id }
    })
}

// A picked or pasted file: its name, mime type, and bytes or why it could not be read.
pub type Picked = (String, String, Result<Vec<u8>, String>);

pub fn read_picked(paths: &[PathBuf]) -> Vec<Picked> {
    let read = |p: &PathBuf| {
        let name = p.file_name().unwrap_or(p.as_os_str()).to_string_lossy().into_owned();
        let bytes = std::fs::read(p).map_err(|e| e.kind().to_string());
        (name.clone(), mime_for(&name).to_owned(), bytes)
    };
    paths.iter().map(read).collect()
}

pub fn pasted(image: &Image) -> Picked {
    let (mime, ext) = (image.format().mime_type(), image.format().extension());
    (format!("pasted.{ext}"), mime.to_owned(), Ok(image.bytes().to_vec()))
}

// The button at the end stops a turn while the box is empty; with text it sends or queues it.
pub fn stops(running: bool, text: &str) -> bool {
    running && text.trim().is_empty()
}

// The controls under the text, in the order Tab reaches them.
#[derive(Clone, Copy)]
enum Control {
    Mode,
    Model,
    Attach,
    Voice,
    Send,
}

const CONTROLS: [&str; 5] = ["mode", "model", "attach", "voice", "send"];

// The line for the files that were not attached.
pub fn not_attached(failed: &[(String, String)]) -> Option<String> {
    (!failed.is_empty()).then(|| format!("Not attached: {}", by_reason(failed)))
}

// Voice input while the mic is on, or while its last words arrive.
struct Voice {
    listening: Option<Listening>,
    // The text it put in the field.
    shown: String,
    words: Words,
    _task: Task<()>,
}

pub struct Composer {
    store: Entity<Store>,
    drafts: Entity<Drafts>,
    // While a screen is being designed the box writes about the version on show.
    design: Entity<DesignStep>,
    // The chat whose text the box holds, and what its draft is kept under.
    chat: String,
    key: String,
    input: Entity<TextareaState>,
    hint: String,
    // An open question is answered in the build's list, not above the box.
    aside: bool,
    // An open request stands in its place.
    away: bool,
    // What is read whole beside it. The box says what to change there.
    reads: Option<WeakEntity<AskCard>>,
    // What the chat changed, or what its review found, is open beside it.
    checks: bool,
    // Too narrow for the whole name of the permission and the arrows.
    narrow: bool,
    // The text for a new chat that is on its way, and the chat it was asked from.
    coming: Option<(String, String)>,
    // The transcript is scrolled up, so Jump to latest shows.
    up: bool,
    voice: Option<Voice>,
    note: Option<String>,
    files: Files,
    suggest: Suggest,
    past: Option<Past>,
    // What has the keys of each control, by `Control`.
    keys: [FocusHandle; CONTROLS.len()],
    _subs: Vec<Subscription>,
}

const USUAL: &str = "Write a message";
const CHANGE: &str = "Say what to change";
// Below this the longest permission does not fit beside a model with its effort.
const NARROW: Pixels = px(520.);

impl EventEmitter<Ask> for Composer {}

// The permission button of a new chat, which opens More.
pub struct OpenMore;

impl EventEmitter<OpenMore> for Composer {}

impl Composer {
    pub fn answers_aside(&mut self, aside: bool, cx: &mut Context<Self>) {
        if self.aside != aside {
            self.aside = aside;
            cx.notify();
        }
    }

    pub fn read_beside(&mut self, reads: Option<WeakEntity<AskCard>>, checks: bool, cx: &mut Context<Self>) {
        if self.reads != reads || self.checks != checks {
            (self.reads, self.checks) = (reads, checks);
            cx.notify();
        }
    }

    // Hides the box, but not the line under it. True when that changed.
    pub fn put_away(&mut self, away: bool, cx: &mut Context<Self>) -> bool {
        let changed = std::mem::replace(&mut self.away, away) != away;
        if changed {
            cx.notify();
        }
        changed
    }

    pub fn stand_in(&mut self, room: Pixels, cx: &mut Context<Self>) {
        let narrow = room < NARROW;
        if self.narrow != narrow {
            self.narrow = narrow;
            cx.notify();
        }
    }

    pub fn scrolled(&mut self, up: bool, cx: &mut Context<Self>) {
        if self.up != up {
            self.up = up;
            cx.notify();
        }
    }

    pub fn new(
        store: Entity<Store>,
        drafts: Entity<Drafts>,
        design: Entity<DesignStep>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let input = cx.new(|cx| {
            TextareaState::new(window, cx)
                .submit_on_enter(true)
                .auto_grow(1, 10)
                .placeholder(USUAL)
        });
        let text = drafts.read(cx).get("").to_owned();
        input.update(cx, |i, cx| i.set_value(text, window, cx));
        Self {
            _subs: vec![
                cx.subscribe_in(&store, window, |c, _, changed: &Changed, window, cx| {
                    if changed.chat() || changed.pending || changed.link {
                        c.follow(window, cx);
                        if changed.chat() {
                            c.rank(cx);
                        }
                        cx.notify();
                    }
                }),
                cx.observe(&design, |_, _, cx| cx.notify()),
                // The box is as high as its text.
                cx.observe(&input, |c, _, cx| {
                    c.look(cx);
                    cx.notify();
                }),
                cx.subscribe(&input, |c, _, e: &InputEvent, cx| {
                    if matches!(e, InputEvent::Change) {
                        c.edited(cx);
                    }
                }),
            ],
            store,
            drafts,
            design,
            chat: String::new(),
            key: String::new(),
            input,
            hint: String::new(),
            aside: false,
            away: false,
            reads: None,
            checks: false,
            narrow: false,
            coming: None,
            up: false,
            voice: None,
            note: None,
            files: Files::default(),
            suggest: Suggest::default(),
            past: None,
            keys: std::array::from_fn(|_| cx.focus_handle()),
        }
    }

    // Shows the open chat's own text. What was typed before the first chat arrived goes with it.
    fn follow(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let new = store.fresh().is_some();
        let chat = if new { NEW } else { store.chat_id() }.to_owned();
        let key = store.draft_key().to_owned();
        let born = self.chat == NEW && store.born() == Some(&chat);
        if key == self.key {
            if let Some((_, text)) = self.coming.take_if(|_| new) {
                return self.take_back(&text, window, cx);
            }
            // The new chat did not start.
            if store.chats.settled {
                self.coming = None;
            }
            return;
        }
        // The last key's change event may still be on its way.
        self.keep(cx);
        if chat != self.chat {
            self.stop_voice(cx);
            self.note = None;
            self.files.close();
        }
        // What is typed while a chat starts goes along.
        let same = chat == self.chat || self.chat.is_empty() && !new || born;
        self.past = None;
        let from = std::mem::replace(&mut self.key, key.clone());
        self.chat = chat;
        if same {
            self.files.rename(&from, &key);
        }
        let text = self.drafts.update(cx, |d, cx| {
            if same {
                d.rename(&from, &key);
                d.save_soon(cx);
            }
            d.get(&key).to_owned()
        });
        self.put(text, window, cx);
        if !same {
            // The list and its files were the last chat's.
            let (text, caret) = (self.words(cx), self.caret(cx));
            self.suggest.placed(&text, caret);
        }
        if let Some((_, text)) = self.coming.take().filter(|(from, _)| *from != self.chat) {
            self.take_back(&text, window, cx);
        }
    }

    // Puts the text in the box of the chat that was just asked for, once it is here.
    pub fn start_with(&mut self, text: String, cx: &App) {
        self.coming = Some((self.store.read(cx).chat_id().to_owned(), text));
    }

    // Replaces the text and its files, with the caret at the end of the words.
    fn put(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        if text == self.text(cx) {
            return;
        }
        let (text, marks) = split_marks(&text);
        self.files.marks = marks;
        cx.notify();
        self.input.update(cx, |i, cx| {
            let end = text.len();
            i.set_value(text, window, cx);
            i.set_selected_range(end..end, cx);
        });
    }

    fn keep(&self, cx: &mut Context<Self>) {
        let text = self.text(cx);
        self.drafts.update(cx, |d, cx| {
            if d.set(&self.key, &text) {
                d.save_soon(cx);
            }
        });
    }

    fn caret(&self, cx: &App) -> usize {
        self.input.read(cx).selected_range().end
    }

    // Follows the word at the caret, and loads what its list needs when one begins.
    fn look(&mut self, cx: &mut Context<Self>) {
        let (text, caret) = (self.words(cx), self.caret(cx));
        if self.past.as_ref().is_some_and(|p| p.shows(&self.text(cx))) {
            return self.suggest.placed(&text, caret);
        }
        let session = self.store.read(cx).box_session();
        let Some(kind) = self.suggest.follow(&text, caret, session) else {
            return;
        };
        let (api, chat) = (self.store.read(cx).api(), session.id.clone());
        match kind {
            Kind::Command => {}
            // A new chat elsewhere has no files to name yet.
            Kind::File if chat.is_empty() => {}
            Kind::File => {
                let folder = session.cwd.clone().unwrap_or_default();
                fetch(
                    cx,
                    move || api.files(&chat),
                    |c, files, cx| {
                        // Without an answer the last list stays; a path typed by hand works too.
                        if let Ok(files) = files {
                            (c.suggest.folder, c.suggest.files) = (folder, files);
                            c.rank(cx);
                        }
                    },
                );
            }
            Kind::Chat => {
                let places = api.clone();
                fetch(
                    cx,
                    move || api.saved_sessions(),
                    |c, chats, cx| {
                        if let Ok(chats) = chats {
                            c.suggest.chats = chats;
                            c.rank(cx);
                        }
                    },
                );
                fetch(
                    cx,
                    move || (places.repos().unwrap_or_default(), places.worktrees()),
                    |c, places, cx| {
                        (c.suggest.repos, c.suggest.trees) = places;
                        c.rank(cx);
                    },
                );
            }
        }
    }

    fn rank(&mut self, cx: &mut Context<Self>) {
        self.suggest.rank(self.store.read(cx).box_session());
        cx.notify();
    }

    // The list takes keys only while the text has them.
    fn listed(&self, window: &Window, cx: &App) -> bool {
        self.suggest.open() && self.input.focus_handle(cx).is_focused(window) && !self.input.read(cx).is_composing()
    }

    pub fn close_list(&mut self, cx: &mut Context<Self>) {
        self.suggest.dismiss();
        cx.notify();
    }

    // Puts the suggestion at `i`, or the picked one, in place of the word at the caret.
    pub fn choose(&mut self, i: Option<usize>, window: &mut Window, cx: &mut Context<Self>) {
        let Some((start, text)) = self.suggest.choice(i) else {
            return;
        };
        let end = self.caret(cx);
        self.input.update(cx, |i, cx| {
            i.set_selected_range(start..end, cx);
            i.replace(text, window, cx);
        });
        self.edited(cx);
    }

    // Asks for the newest waiting message back, or sends the first one now. False when none can.
    fn ask(&self, name: &'static str, cx: &mut Context<Self>) -> bool {
        if self.store.read(cx).fresh().is_some() {
            return false;
        }
        let chats = &self.store.read(cx).chats;
        let id = waiting::acted(&chats.events, name, chats.session.compacting == Some(true));
        let Some(id) = id else { return false };
        cx.emit(Ask { name, id });
        true
    }

    // Up or Down: moves in the list, takes back a waiting message, or steps through the sent prompts. Otherwise the
    // caret moves.
    fn up_down(&mut self, up: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.listed(window, cx) {
            self.suggest.turn(up);
            cx.stop_propagation();
            return cx.notify();
        }
        if self.input.read(cx).is_composing() {
            return;
        }
        let (text, caret) = (self.text(cx), self.caret(cx));
        if up && text.is_empty() && self.ask("remove", cx) {
            return cx.stop_propagation();
        }
        let store = self.store.read(cx);
        let events = if store.fresh().is_some() {
            &[]
        } else {
            &store.chats.events[..]
        };
        let list = || history::prompts(events, self.drafts.read(cx).prompts());
        if let Some(text) = Past::step(&mut self.past, up, &text, caret, list) {
            cx.stop_propagation();
            self.put(text, window, cx);
            self.keep(cx);
        }
    }

    fn cycle_mode(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let how = store.box_how();
        let mode = match permission(how.mode.as_deref(), how.review == Some(true)) {
            "default" if store.fresh().is_some() => "auto",
            _ if store.fresh().is_some() => "default",
            mode => next_mode(store.box_session().provider.as_deref(), Some(mode)),
        };
        self.store.update(cx, |s, cx| s.settle(permitted(mode), cx));
    }

    // It has the keys and nothing is typed or said yet.
    pub fn idle(&self, window: &Window, cx: &App) -> bool {
        self.has_keys(window, cx) && !self.writes(cx)
    }

    // Something is typed or being said, or a file is on its way into the message.
    pub fn writes(&self, cx: &App) -> bool {
        let input = self.input.read(cx);
        !input.value().is_empty() || input.is_composing() || self.voice.is_some() || self.files.any(&self.key)
    }

    // The text or one of the controls has the keys.
    pub fn holds_keys(&self, window: &Window, cx: &App) -> bool {
        self.has_keys(window, cx) || self.keys.iter().any(|h| h.is_focused(window))
    }

    pub fn has_keys(&self, window: &Window, cx: &App) -> bool {
        self.input.focus_handle(cx).is_focused(window)
    }

    // Where a menu gives the keys back.
    pub fn field(&self, cx: &App) -> FocusHandle {
        self.input.focus_handle(cx)
    }

    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |i, cx| i.focus(window, cx));
    }

    // Takes the keys with what was typed elsewhere.
    pub fn type_in(&self, typed: String, window: &mut Window, cx: &mut Context<Self>) {
        self.focus(window, cx);
        self.input.update(cx, |i, cx| i.insert(typed, window, cx));
    }

    // Puts a command such as `/sketch` in front of the text.
    pub fn start_command(&mut self, command: &str, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.text(cx);
        if !text.starts_with(command) {
            self.put(format!("{command}{text}"), window, cx);
        }
        self.focus(window, cx);
    }

    // The message as it is sent and kept: the words with the marks of its files.
    pub fn text(&self, cx: &App) -> String {
        join_marks(&self.words(cx), &self.files.marks)
    }

    fn words(&self, cx: &App) -> String {
        self.input.read(cx).value().to_string()
    }

    fn clear(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.files.sent(&self.key);
        self.input.update(cx, |i, cx| i.set_value("", window, cx));
        self.keep(cx);
    }

    fn running(&self, cx: &App) -> bool {
        self.store.read(cx).box_session().running == Some(true)
    }

    // Closes the microphone at once and drops words still on their way.
    pub fn stop_voice(&mut self, cx: &mut Context<Self>) {
        if self.voice.take().is_some() {
            cx.notify();
        }
    }

    fn edited(&mut self, cx: &mut Context<Self>) {
        self.keep(cx);
        self.past = None;
    }

    pub fn listening(&self) -> bool {
        self.voice
            .as_ref()
            .and_then(|v| v.listening.as_ref())
            .is_some_and(Listening::on)
    }

    // The message can go: there is one, and every file of it is there. Send is dark then.
    fn ready(&self, cx: &App) -> bool {
        !self.files.hold(&self.key) && !self.text(cx).trim().is_empty()
    }

    // The settings shown, what the end button does and which control has the keys.
    pub fn box_state(&self, window: &Window, cx: &App) -> serde_json::Value {
        let session = self.store.read(cx).box_session();
        let (model, effort) = model_label(session);
        let focus = if self.input.focus_handle(cx).is_focused(window) {
            Some("text")
        } else {
            (CONTROLS.iter().zip(&self.keys)).find_map(|(name, h)| h.is_focused(window).then_some(*name))
        };
        serde_json::json!({
            "mode": mode_label(Some(&self.permission(cx))),
            "model": model,
            "effort": effort,
            "action": if stops(self.running(cx), &self.text(cx)) { "stop" } else { "send" },
            "ready": self.ready(cx),
            "focus": focus,
            "shown": !self.away,
            "files": self.files.state(&self.key),
            "suggestions": self.listed(window, cx).then(|| self.suggest.state()),
        })
    }

    pub fn voice_state(&self) -> serde_json::Value {
        let on = match &self.voice {
            None => "off",
            Some(v) if v.listening.is_none() => "asking",
            Some(_) if self.listening() => "listening",
            Some(_) => "finishing",
        };
        serde_json::json!({ "state": on, "note": self.note })
    }

    // The mic button: listens through pauses and edits until the message is sent, the button is clicked again or the
    // chat leaves the screen.
    fn toggle_voice(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        self.note = None;
        match self.voice.as_mut().map(|v| &mut v.listening) {
            Some(Some(l)) if l.on() => return l.finish(),
            Some(None) => return self.voice = None,
            // The last words are still on their way: start over from the text so far.
            Some(Some(_)) => self.voice = None,
            None => {}
        }
        self.focus(window, cx);
        let task = cx.spawn_in(window, async move |this, cx| {
            let mut restarts = Restarts::default();
            let mut asked = voice::ask().await;
            loop {
                let (tx, rx) = async_channel::unbounded();
                let begun = Instant::now();
                let started = std::mem::replace(&mut asked, Ok(())).and_then(|()| Listening::start(tx));
                if !this.update(cx, |c, cx| c.opened(started, cx)).unwrap_or(false) {
                    break;
                }
                let mut failed = None;
                while let Ok(heard) = rx.recv().await {
                    match heard {
                        Heard::Text { text, ended } => {
                            let _ = this.update_in(cx, |c, window, cx| c.hear(&text, ended, window, cx));
                        }
                        Heard::Failed(e) => {
                            failed = Some(e);
                            break;
                        }
                        Heard::Done => break,
                    }
                }
                // Turning the mic off before a word was said is no failure.
                let more = this.update(cx, |c, _| {
                    let on = c.listening();
                    if on && !restarts.again(begun.elapsed()) {
                        c.note = Some(failed.unwrap_or_else(|| "Voice input stopped".into()));
                        return false;
                    }
                    if on && let Some(v) = &mut c.voice {
                        // The old microphone closes before the next one opens.
                        v.listening = None;
                    }
                    on
                });
                if !matches!(more, Ok(true)) {
                    break;
                }
            }
            let _ = this.update(cx, |c, cx| {
                c.voice = None;
                cx.notify();
            });
        });
        self.voice = Some(Voice {
            listening: None,
            shown: String::new(),
            words: Words::default(),
            _task: task,
        });
    }

    // What is heard next goes after the text so far; false when the microphone did not open.
    fn opened(&mut self, started: Result<Listening, String>, cx: &mut Context<Self>) -> bool {
        cx.notify();
        let text = self.words(cx);
        match (started, &mut self.voice) {
            (Ok(l), Some(v)) => {
                v.listening = Some(l);
                v.words = Words::after(&text);
                v.shown = text;
                true
            }
            (Err(e), _) => {
                self.note = Some(e);
                false
            }
            _ => false,
        }
    }

    // Puts what was heard in the field.
    fn hear(&mut self, text: &str, ended: bool, window: &mut Window, cx: &mut Context<Self>) {
        let (now, caret) = (self.words(cx), self.caret(cx));
        let composing = self.input.read(cx).is_composing();
        let Some(v) = &mut self.voice else { return };
        if composing {
            return;
        }
        if now != v.shown {
            v.words.edited(&now);
        }
        let text = v.words.hear(text, ended);
        v.shown.clone_from(&text);
        if text == now {
            return;
        }
        // A caret at the end follows the words, which also keeps a long text scrolled to them.
        let at = if caret >= now.len() { text.len() } else { caret };
        self.input.update(cx, |i, cx| {
            i.set_value(text, window, cx);
            i.set_selected_range(at..at, cx);
        });
    }

    // A waiting message was taken back, or a text to start from picked: it goes in the box, in front of anything typed.
    pub fn take_back(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.write(restore_unsent(&self.text(cx), text), window, cx);
        self.focus(window, cx);
    }

    // The box has this text from now on.
    pub fn write(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.put(text, window, cx);
        self.keep(cx);
    }

    // `stop` is ⌘Enter.
    fn submit(&mut self, stop: bool, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.text(cx);
        // Without its files the message does not go. A waiting one still can.
        if self.files.hold(&self.key) && !(stop && text.trim().is_empty()) {
            return;
        }
        self.voice = None;
        self.note = None;
        self.past = None;
        if let Some(cmd) = shell_command(&text) {
            window.dispatch_action(Box::new(RunInTerminal { cmd: cmd.to_owned() }), cx);
            self.clear(window, cx);
            return;
        }
        if stop && text.trim().is_empty() {
            self.ask("send_now", cx);
            return;
        }
        if self.store.read(cx).fresh().is_some() {
            return self.start(text.trim(), window, cx);
        }
        if self.design.read(cx).takes_box(cx) && asks_for_version(&text) {
            return self.ask_version(text.trim(), window, cx);
        }
        if let Some(card) = self.reads.as_ref().and_then(WeakEntity::upgrade) {
            return self.ask_change(&card, text.trim().to_owned(), window, cx);
        }
        let chats = &self.store.read(cx).chats;
        let stop = stop && can(&chats.session, "steering");
        let text = text.trim();
        let id = self.drafts.read(cx).id_for(&self.key, text);
        let Some(msg) = message(text, self.running(cx), stop, id.clone()) else {
            return;
        };
        self.drafts.update(cx, |d, cx| {
            d.send(&self.key, &id, text);
            d.remember(text);
            d.save_soon(cx);
        });
        self.clear(window, cx);
        let sent = self.store.update(cx, |s, cx| s.say(&id, text, msg, cx));
        cx.spawn_in(window, async move |this, cx| {
            let ok = sent.await;
            let _ = this.update_in(cx, |c, window, cx| c.sent(&id, ok, window, cx));
        })
        .detach();
    }

    // Starts the new chat with the text, which comes back when that failed.
    fn start(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        if text.is_empty() || self.running(cx) {
            return;
        }
        let id = self.drafts.read(cx).id_for(NEW, text);
        self.drafts.update(cx, |d, cx| {
            d.send(NEW, &id, text);
            d.remember(text);
            d.save_soon(cx);
        });
        self.clear(window, cx);
        let sent = self.store.update(cx, |s, cx| s.start_chat(text, &id, cx));
        cx.spawn_in(window, async move |this, cx| {
            let ok = sent.await;
            let _ = this.update_in(cx, |c, window, cx| c.sent(&id, ok, window, cx));
        })
        .detach();
    }

    pub fn start_again(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.focus(window, cx);
        self.submit(false, window, cx);
    }

    // Denies what is read beside it, with the text as the reason. The text comes back with an Undo, or when it was not sent.
    fn ask_change(&mut self, card: &Entity<AskCard>, text: String, window: &mut Window, cx: &mut Context<Self>) {
        if text.is_empty() {
            return;
        }
        let sent = card.update(cx, |a, cx| a.say(&text, cx));
        let key = self.key.clone();
        self.clear(window, cx);
        cx.spawn_in(window, async move |this, cx| {
            let sent = sent.await;
            let _ = this.update_in(cx, |c, window, cx| {
                if !sent {
                    if c.key == key && c.text(cx).trim().is_empty() {
                        c.put(text, window, cx);
                    }
                    return;
                }
                c.drafts.update(cx, |d, cx| {
                    d.remember(&text);
                    d.save_soon(cx);
                });
            });
        })
        .detach();
    }

    // Sends the text to the version on show, with the notes pinned there. Without any the box has nothing to say.
    fn ask_version(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        if text.is_empty() && !self.design.read(cx).has_notes(cx) {
            return;
        }
        let id = self.drafts.read(cx).id_for(&self.key, text);
        self.drafts.update(cx, |d, cx| {
            d.send(&self.key, &id, text);
            d.remember(text);
            d.save_soon(cx);
        });
        self.clear(window, cx);
        let sent = self.design.update(cx, |d, cx| d.say(text, cx));
        cx.spawn_in(window, async move |this, cx| {
            let got = sent.await;
            let _ = this.update_in(cx, |c, window, cx| {
                c.sent(&id, got.is_ok(), window, cx);
                c.note = got.err();
                cx.notify();
            });
        })
        .detach();
    }

    // A prompt that did not reach the server goes back in the box of the chat it was sent from.
    fn sent(&mut self, id: &str, ok: bool, window: &mut Window, cx: &mut Context<Self>) {
        // Keys typed since may still have their change event on its way.
        self.keep(cx);
        let back = self.drafts.update(cx, |d, cx| {
            d.save_soon(cx);
            if ok {
                d.landed(id);
                return None;
            }
            d.failed(id)
        });
        if let Some((key, text)) = back
            && key == self.key
        {
            self.put(text, window, cx);
        }
    }

    // A new chat has its permission in More.
    fn more_button(&self, cx: &Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let mode = self.permission(cx);
        let label = mode_label(Some(&mode)).to_owned();
        let shown = if self.narrow {
            mode_short(&mode).to_owned()
        } else {
            label.clone()
        };
        Button::new("chat-mode")
            .track_focus(&self.keys[Control::Mode as usize])
            .ghost()
            .small()
            .min_w_0()
            .flex_shrink(1.)
            .text_color(c.fg_muted)
            .when(self.narrow, |b| b.tooltip(label.clone()).accessibility_label(label))
            .child(icon("shield", px(16.), c.fg_muted))
            .child(div().min_w_0().truncate().text_size(tokens::TEXT_SMALL).child(shown))
            .when(!self.narrow, |b| b.child(icon("chevron-down", px(14.), c.fg_muted)))
            .on_click(cx.listener(|_, _, _, cx| cx.emit(OpenMore)))
            .into_any_element()
    }

    // As the menu lists it.
    fn permission(&self, cx: &App) -> String {
        let how = self.store.read(cx).box_how();
        permission(how.mode.as_deref(), how.review == Some(true)).to_owned()
    }

    // The permission button and its menu, with More for how the chat writes.
    fn mode_menu(&self, cx: &Context<Self>) -> impl IntoElement + use<> {
        let c = Theme::of(cx).c;
        let session = self.store.read(cx).box_session();
        let provider = session.provider.clone();
        let mode = self.permission(cx);
        let label = mode_label(Some(&mode)).to_owned();
        let shown = if self.narrow {
            mode_short(&mode).to_owned()
        } else {
            label.clone()
        };
        let this = cx.entity().downgrade();
        let store = self.store.clone();
        let field = self.input.focus_handle(cx);
        Button::new("chat-mode")
            .track_focus(&self.keys[Control::Mode as usize])
            .ghost()
            .small()
            .min_w_0()
            .flex_shrink(1.)
            .text_color(c.fg_muted)
            .when(self.narrow, |b| b.tooltip(label.clone()).accessibility_label(label))
            .child(icon(mode_icon(Some(&mode)), px(16.), c.fg_muted))
            .child(div().min_w_0().truncate().text_size(tokens::TEXT_SMALL).child(shown))
            .when(!self.narrow, |b| b.child(icon("chevron-down", px(14.), c.fg_muted)))
            .dropdown_menu_with_anchor(Anchor::BottomLeft, move |m, _, _| {
                // A closed menu gives the keys back to the text.
                let m = m.action_context(field.clone());
                let m = m.min_w(px(180.)).check_side(Side::Right).label("Permission");
                let m = mode_choices(provider.as_deref()).iter().fold(m, |m, v| {
                    let store = store.clone();
                    m.item(
                        PopupMenuItem::new(mode_label(Some(v)))
                            .checked(mode == *v)
                            .on_click(move |_, _, cx| store.update(cx, |s, cx| s.settle(permitted(v), cx))),
                    )
                });
                let this = this.clone();
                m.separator()
                    .item(PopupMenuItem::new("More").on_click(move |_, window, cx| {
                        // After the menu gave its keys back, so More has them.
                        let this = this.clone();
                        window.defer(cx, move |_, cx| {
                            let _ = this.update(cx, |_, cx| cx.emit(OpenMore));
                        });
                    }))
            })
    }

    // The model button and its menu, as Claude desktop's: the newest models with what each is for, then Effort and
    // More models.
    fn model_menu(&self, cx: &App) -> impl IntoElement + use<> {
        let c = Theme::of(cx).c;
        let session = self.store.read(cx).box_session();
        let (name, level) = model_label(session);
        let model = model_row(session);
        let (mut models, older) = newest_models(model_choices(session), model.as_deref());
        // The agent's own default repeats a listed model.
        if models.len() > 1 && model.as_deref() != Some("default") {
            models.retain(|m| m.value != "default");
        }
        let efforts = level.map(|l| (l, effort_choices(session)));
        let effort = session.effort.clone();
        let accounts = account_choices(session);
        let store = self.store.clone();
        let field = self.input.focus_handle(cx);
        Button::new("chat-model")
            .track_focus(&self.keys[Control::Model as usize])
            .ghost()
            .small()
            .min_w_0()
            .flex_shrink(1.)
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg)
                    .child(name),
            )
            .children(level.map(|l| {
                div()
                    .flex_none()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(l)
            }))
            .when(!self.narrow, |b| b.child(icon("chevron-down", px(14.), c.fg_muted)))
            .dropdown_menu_with_anchor(Anchor::BottomRight, move |m, window, cx| {
                let mut m = m.action_context(field.clone());
                m = m.min_w(px(260.)).check_side(Side::Right);
                for row in &models {
                    m = m.item(model_item(row, model.as_deref(), &store, c.fg_muted));
                }
                if efforts.is_some() || !older.is_empty() || !accounts.is_empty() {
                    m = m.separator();
                }
                if let Some((level, efforts)) = efforts.clone() {
                    let (effort, store) = (effort.clone(), store.clone());
                    m = m.submenu(format!("Effort · {level}"), window, cx, move |m, _, _| {
                        efforts.iter().fold(m.check_side(Side::Right), |m, v| {
                            let msg = ClientMessage::SetEffort { effort: (*v).into() };
                            m.item(
                                PopupMenuItem::new(effort_label(v))
                                    .checked(effort.as_deref() == Some(*v))
                                    .on_click(sends(&store, msg)),
                            )
                        })
                    });
                }
                if !older.is_empty() {
                    let (older, store) = (older.clone(), store.clone());
                    m = m.submenu("More models", window, cx, move |m, _, _| {
                        let m = m.max_h(px(420.)).scrollable(true);
                        older.iter().fold(m, |m, row| {
                            let msg = ClientMessage::SetModel {
                                model: row.value.clone(),
                            };
                            m.item(PopupMenuItem::new(row.name.clone()).on_click(sends(&store, msg)))
                        })
                    });
                }
                if let Some(on) = accounts.iter().find(|a| a.on) {
                    let (accounts, store) = (accounts.clone(), store.clone());
                    m = m.submenu(format!("Account · {}", on.name), window, cx, move |m, _, _| {
                        accounts.iter().fold(m.check_side(Side::Right), |m, a| {
                            let msg = ClientMessage::SetAccount { account: a.id.clone() };
                            m.item(
                                PopupMenuItem::new(a.name.clone())
                                    .checked(a.on)
                                    .on_click(sends(&store, msg)),
                            )
                        })
                    });
                }
                m
            })
    }

    fn stop(&mut self, cx: &mut Context<Self>) {
        if self.running(cx) {
            self.store.update(cx, |s, cx| s.send(ClientMessage::Interrupt, cx));
        }
    }
}

fn sends(store: &Entity<Store>, msg: ClientMessage) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
    let store = store.clone();
    move |_, _, cx| store.update(cx, |s, cx| s.send(msg.clone(), cx))
}

// A model's row: its name over what it is for.
fn model_item(m: &Model, current: Option<&str>, store: &Entity<Store>, muted: Hsla) -> PopupMenuItem {
    let (name, about) = (m.name.clone(), m.about.clone());
    let msg = ClientMessage::SetModel { model: m.value.clone() };
    PopupMenuItem::element(move |_, _| {
        div()
            .flex()
            .flex_col()
            .flex_1()
            .py(tokens::SPACE_4)
            .child(name.clone())
            .when(!about.is_empty(), |d| {
                d.child(
                    // The menu is at most 500 wide; longer text would run past its edge.
                    div()
                        .max_w(px(430.))
                        .truncate()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(muted)
                        .child(about.clone()),
                )
            })
    })
    .accessibility_label(m.name.clone())
    .checked(current == Some(m.value.as_str()))
    .on_click(sends(store, msg))
}

impl Render for Composer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("composer", cx);
        let c = Theme::of(cx).c;
        let running = self.running(cx);
        let chats = &self.store.read(cx).chats;
        let session = self.store.read(cx).box_session();
        // Its words are not on their way yet.
        let new = self.store.read(cx).fresh();
        let page = new.filter(|_| !running);
        let store = self.store.read(cx);
        let open = chats.pending.iter().map(PendingRequest::id);
        let open: Vec<&str> = open.filter(|id| store.held(id).is_none()).collect();
        let hint = if page.is_some() {
            "Write what you want".to_owned()
        } else if new.is_some() {
            USUAL.to_owned()
        } else if self.reads.is_some() || self.design.read(cx).takes_box(cx) {
            CHANGE.to_owned()
        } else if asks_why(self.store.read(cx).denied(), &open) {
            "Say why, or what it should do instead".to_owned()
        } else {
            let asked = (!open.is_empty()).then_some(self.aside);
            let stopped = !running && stopped_last(&chats.events);
            let starts = !running && starts_here(&chats.events);
            match placeholder(asked, session.compacting == Some(true), stopped, starts) {
                USUAL if self.checks => CHANGE.to_owned(),
                says => says.to_owned(),
            }
        };
        let attachments = can(session, "attachments");
        let mode = match page {
            Some(_) => self.more_button(cx),
            None => self.mode_menu(cx).into_any_element(),
        };
        let page = page.is_some();
        let held = self.files.hold(&self.key);
        let ready = self.ready(cx);
        let stops = stops(running, &self.text(cx));
        if self.hint != hint {
            self.hint = hint.clone();
            self.input.update(cx, |i, cx| i.set_placeholder(hint, window, cx));
        }
        let listening = self.listening();
        let failure = self.store.read(cx).failure().map(str::to_owned);
        let (note, note_color) = if listening {
            (Some("Listening…".to_owned()), c.fg_muted)
        } else if failure.is_some() {
            (failure, c.err)
        } else {
            (self.note.clone(), c.err)
        };
        let this = cx.entity();
        let key = |d: Stateful<Div>, control: Control| {
            d.track_focus(&self.keys[control as usize].clone().tab_index(0).tab_stop(true))
                .border_1()
                .border_color(transparent_black())
                .focus_visible(|d| d.border_color(c.accent))
        };
        let toolbar = |control: Control, name: &'static str| {
            key(div().id(CONTROLS[control as usize]), control)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(22.))
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .child(icon(name, px(16.), c.fg))
        };
        let action = key(div().id("send"), Control::Send)
            .debug_selector(|| "send".into())
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .size(px(26.))
            .ml(px(2.))
            .rounded_full()
            .when(stops || ready, Styled::cursor_pointer)
            .map(|d| match stops {
                _ if ready => d.bg(c.primary).hover(|d| d.bg(c.primary.opacity(0.85))).child(icon(
                    "arrow-up",
                    px(14.),
                    c.on_primary,
                )),
                true => d
                    .bg(c.primary)
                    .hover(|d| d.bg(c.primary.opacity(0.85)))
                    .child(div().size(px(10.)).rounded(px(2.)).bg(c.on_primary)),
                false => d.bg(c.border).child(icon("arrow-up", px(14.), c.fg_muted)),
            })
            .tip(match (stops, running) {
                (false, _) if held => "Sends once every file is uploaded",
                _ if page => "Start (Enter)",
                (true, _) => "Stop (Escape)",
                (false, true) => "Send (Enter) · ⌘Enter stops and sends",
                (false, false) => "Send (Enter)",
            })
            .on_click(move |_, window, cx| {
                this.update(cx, |c, cx| {
                    c.focus(window, cx);
                    if stops { c.stop(cx) } else { c.submit(false, window, cx) }
                })
            });
        // Beside a page the permission stays whole and the model gives way. Else the permission gives way first.
        let gives = |share: f32| div().flex().flex_col().min_w(px(56.)).flex_shrink(share);
        let share = if self.narrow { 0. } else { 1000. };
        let foot = div()
            .flex()
            .items_center()
            .gap(px(2.))
            .pt(px(2.))
            .pr(tokens::SPACE_4)
            .pb(tokens::SPACE_4)
            .pl(px(2.))
            .child(gives(share).debug_selector(|| "mode".into()).child(mode))
            .child(div().flex_1())
            .child(gives(1.).child(self.model_menu(cx)))
            .when(attachments, |d| {
                d.child(
                    toolbar(Control::Attach, "file-add")
                        .tip("Attach files")
                        .on_click(cx.listener(|c, _, window, cx| c.attach(window, cx))),
                )
            })
            .child(
                toolbar(Control::Voice, if listening { "mic-filled" } else { "mic" })
                    .when(listening, |d| d.bg(c.border))
                    .tip(if listening { "Stop voice input" } else { "Voice input" })
                    .on_click(cx.listener(|c, _, window, cx| c.toggle_voice(window, cx))),
            )
            .child(action);
        // Under the box no text of the chat runs beneath it.
        let latest = (self.up && !page).then(|| {
            div()
                .id("jump-to-latest")
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_4)
                .h(px(20.))
                .my(px(-2.))
                .px(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .text_color(c.fg)
                .hover(|d| d.bg(c.list_hover))
                .child(icon("arrow-down", px(12.), c.fg))
                .child("Jump to latest")
                .tip("Jump to latest (End)")
                .on_click(|_, window, cx| window.dispatch_action(Box::new(crate::chat::ToLatest), cx))
        });
        // Without the box the line is there only when it says something.
        let shown = !self.away;
        let under = shown && !page || note.is_some() || latest.is_some();
        div()
            // Its own keys while held: shell/repeat.rs.
            .key_context("ChatBox")
            .flex()
            .flex_col()
            .flex_none()
            // From the cache nothing stretches it.
            .w_full()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_16)
            .pt(if shown { tokens::SPACE_8 } else { px(0.) })
            .pb(match under {
                true => tokens::SPACE_12,
                false if page => tokens::SPACE_8,
                false => tokens::SPACE_4,
            })
            .capture_action(cx.listener(|c, _: &MoveUp, window, cx| c.up_down(true, window, cx)))
            .capture_action(cx.listener(|c, _: &MoveDown, window, cx| c.up_down(false, window, cx)))
            .capture_action(cx.listener(|c, _: &Escape, window, cx| {
                if c.listed(window, cx) {
                    cx.stop_propagation();
                    c.close_list(cx);
                }
            }))
            .capture_action(cx.listener(|c, e: &Enter, window, cx| {
                if !e.shift && c.listed(window, cx) && !c.suggest.exact() {
                    cx.stop_propagation();
                    c.choose(None, window, cx);
                }
            }))
            // As a key, since the action does not say whether it is held: a repeat of the Escape that closed something, or
            // gave the keys to the box, stops nothing.
            .on_key_down(cx.listener(|c, e: &KeyDownEvent, window, cx| {
                let escape = e.keystroke.key == "escape" && !e.keystroke.modifiers.modified();
                if escape && c.input.focus_handle(cx).is_focused(window) {
                    cx.stop_propagation();
                    if !e.is_held {
                        c.stop(cx);
                    }
                }
            }))
            // The field passes on each Enter that adds no line; left unhandled it would type one.
            .on_action(cx.listener(|c, e: &Enter, window, cx| c.submit(e.secondary, window, cx)))
            // Tab takes a suggestion or goes on to the controls; the field would type it.
            .capture_action(cx.listener(|c, _: &IndentInline, window, cx| {
                cx.stop_propagation();
                if c.listed(window, cx) {
                    c.choose(None, window, cx);
                } else {
                    window.focus_next(cx);
                }
            }))
            .capture_action(cx.listener(|c, _: &OutdentInline, _, cx| {
                cx.stop_propagation();
                c.cycle_mode(cx);
            }))
            .capture_action(cx.listener(|c, _: &Paste, window, cx| c.paste_image(window, cx)))
            .children(shown.then(|| {
                div()
                    .relative()
                    .flex()
                    .flex_col()
                    .rounded(tokens::R_COMPOSER)
                    .border_1()
                    .border_color(c.border_card)
                    .bg(c.surf_bg)
                    .shadow_md()
                    .children(self.listed(window, cx).then(|| self.suggest.list(&c, cx)))
                    .children(self.file_rows(&c, cx))
                    .child(
                        Textarea::new(&self.input)
                            .appearance(false)
                            // The field puts its text in the middle of a taller box.
                            .map(|d| match page {
                                true => d.min_h(px(76.)).items_start().pt(tokens::SPACE_4),
                                false => d.min_h(px(50.)),
                            })
                            .text_size(tokens::TEXT_BODY)
                            .line_height(px(20.)),
                    )
                    .child(foot)
                    .children(self.all_files(&c, window, cx))
            }))
            .children(under.then(|| {
                div()
                    .flex()
                    .justify_between()
                    .h(px(16.))
                    .text_size(tokens::TEXT_META)
                    .line_height(px(16.))
                    .text_color(c.fg_muted)
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .text_color(note_color)
                            .children(note),
                    )
                    .children(latest)
                    // As wide as the note's side, so what stands between them is in the middle.
                    .children(self.up.then(|| div().flex_1()))
            }))
            .text_color(c.fg)
    }
}

// Shared `attachMark` with the space the composer adds after it.
pub fn attach_mark(mime: &str, path: &str) -> String {
    let kind = if mime.starts_with("image/") { "Image" } else { "File" };
    format!("[{kind}: {path}] ")
}

// The upload's mime type from its extension: images by type, anything else as bytes.
pub fn mime_for(name: &str) -> &'static str {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        _ => "application/octet-stream",
    }
}

// The empty field's hint. `asked` is whether an open question is answered in the build's list.
pub fn placeholder(asked: Option<bool>, compacting: bool, stopped: bool, starts: bool) -> &'static str {
    match asked {
        Some(true) => "Answer in the build list",
        Some(false) => "Answer above",
        None if compacting => "Sends when compacting is done",
        None if stopped => "Say how it should go on",
        None if starts => "Say what it should do now",
        None => USUAL,
    }
}

// The chat goes on from another one and has no message of its own. The phone's `startsHere` runs the same cases.
pub fn starts_here(events: &[ChatEvent]) -> bool {
    let own = |e: &&ChatEvent| {
        matches!(
            e,
            ChatEvent::User { .. } | ChatEvent::Assistant { .. } | ChatEvent::System { starts: true, .. }
        )
    };
    matches!(events.iter().rev().find(own), Some(ChatEvent::System { .. }))
}

// You stopped the last reply and have not written since. The phone's `stoppedLast` runs the same cases.
pub fn stopped_last(events: &[ChatEvent]) -> bool {
    let last = (events.iter().rev()).find(|e| matches!(e, ChatEvent::User { .. } | ChatEvent::Result { .. }));
    matches!(last, Some(ChatEvent::Result { stopped: true, .. }))
}
