// "This answer used": the memories the chat knew when it wrote an answer, over the window. A press on one opens its page
// in Memory. Escape, Close or a click beside it closes.
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::text;
use serde_json::Value;

use crate::chat::Transcript;
use crate::hub::memory::rules::{remembered, told_at, told_log};
use crate::hub::rows::key;
use crate::protocol::{ChatEvent, SessionInfo};
use crate::theme::Colors;
use crate::theme::press::on;
use crate::theme::{Theme, keys, tokens};
use tilework_gpui::{Button, Modal};

actions!(used, [Leave]);

const CONTEXT: &str = "Used";
const WIDTH: Pixels = px(520.);

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Leave, Some(CONTEXT))]);
}

// The key of the memory you pressed, none when it is closed.
pub struct Picked(pub Option<String>);

pub struct Used {
    // By key, with its words.
    rows: Vec<(String, String)>,
    back: Option<FocusHandle>,
}

impl EventEmitter<Picked> for Used {}

impl Used {
    fn new(rows: Vec<(String, String)>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        Self {
            rows,
            back: window.focused(cx),
        }
    }

    fn close(&self, k: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(back) = &self.back {
            back.focus(window, cx);
        }
        cx.emit(Picked(k));
    }

    fn row_el(&self, i: usize, c: &Colors, cx: &mut Context<Self>) -> keys::Stop {
        let (k, words) = self.rows[i].clone();
        let row = div()
            .id(("used-row", i))
            .debug_selector(|| format!("used-{i}"))
            .role(Role::Button)
            .aria_label(words.clone())
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_8)
            .border_b_1()
            .border_color(c.border)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .text_color(c.fg_strong)
            .child(words);
        keys::stop(row, c, cx).on_click(cx.listener(move |u, _, window, cx| u.close(Some(k.clone()), window, cx)))
    }
}

impl Render for Used {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let rows: Vec<_> = (0..self.rows.len()).map(|i| self.row_el(i, &c, cx)).collect();
        let body = if rows.is_empty() {
            // They were deleted since.
            div()
                .text_color(c.fg_muted)
                .child("These memories are gone.")
                .into_any_element()
        } else {
            div()
                .flex()
                .flex_col()
                .border_t_1()
                .border_color(c.border)
                .children(rows)
                .into_any_element()
        };
        let (close, press) = (on(cx, |u, window, cx| u.close(None, window, cx)), cx.weak_entity());
        Modal::new("used", "This answer used", move |_, window, cx| close(window, cx))
            .width(WIDTH)
            .child(body)
            .button(Button::new("used-close", "Close").on_click(move |_, window, cx| {
                let _ = press.update(cx, |u, cx| u.close(None, window, cx));
            }))
    }
}

impl Transcript {
    // Whether the chat knew any memory when it wrote the answer.
    pub fn knew(session: &SessionInfo, at: i64) -> bool {
        let log = told_log(session.rest.get("told"));
        told_at(&log, at).is_some_and(|ids| !ids.is_empty())
    }

    // Shows what the answer with this id used.
    pub fn show_used(&mut self, answer: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some((at, said)) = self.said_with(answer, cx) else {
            return;
        };
        let log = told_log(self.store.read(cx).chats.session.rest.get("told"));
        let facts = self.hub.as_ref().map(|h| h.read(cx).rows("facts")).unwrap_or_default();
        let rows = remembered(&log, facts, at, &said);
        let rows = rows.into_iter().map(|f| (key(f), text(f, "text").to_owned())).collect();
        let dialog = cx.new(|cx| Used::new(rows, window, cx));
        let sub = cx.subscribe(&dialog, |t, _, picked: &Picked, cx| {
            t.used = None;
            if let Some(k) = &picked.0 {
                cx.emit(crate::hub::wiki::OpenMemory(k.clone()));
            }
            cx.notify();
        });
        self.used = Some((dialog, sub));
        cx.notify();
    }

    // When the answer was written, with its text and your message before it.
    fn said_with(&self, answer: &str, cx: &App) -> Option<(i64, String)> {
        let events = &self.store.read(cx).chats.events;
        let i = events
            .iter()
            .rposition(|e| matches!(e, ChatEvent::Assistant { id, .. } if id == answer))?;
        let ChatEvent::Assistant { text, at, .. } = &events[i] else {
            return None;
        };
        let asked = events[..i].iter().rev().find_map(|e| match e {
            ChatEvent::User { text, .. } => Some(text.as_str()),
            _ => None,
        });
        Some((*at, format!("{} {text}", asked.unwrap_or_default())))
    }

    pub fn used_state(&self, cx: &App) -> Value {
        let Some((used, _)) = &self.used else {
            return Value::Null;
        };
        used.read(cx).rows.iter().map(|(_, words)| words.as_str()).collect()
    }
}
