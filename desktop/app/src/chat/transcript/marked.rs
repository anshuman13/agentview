// ⌥↑ and ⌥↓ mark a line of the transcript that opens: a fold, a step, a plan or a file. Enter and Space open and close it,
// Escape gives the keys back to the box and so does a typed letter, which lands there.
use gpui_kit::prelude::*;
use gpui_kit::{App, Context, Div, FocusHandle, KeyBinding, KeyDownEvent, Keystroke, Pixels, Window, actions, div, px};
use serde_json::{Value, json};

use super::fold;
use super::paging::{FRAMES, KEPT, end_of, moved};
use super::place::row_of;
use super::rows::{Kind, Row};
use super::timeline::{LINE_H, file_of};
use crate::chat::Transcript;
use crate::store::ShowFile;
use crate::theme::{Colors, keys, tokens};

actions!(marked_line, [LineUp, LineDown, OpenLine, LeaveLine]);

// The chat, and the marked line in it.
const CHAT: &str = "Chat";
const LINE: &str = "ChatLine";

pub fn init(cx: &mut App) {
    cx.bind_keys([
        // The text field has no use for these two.
        KeyBinding::new("alt-up", LineUp, Some(CHAT)),
        KeyBinding::new("alt-down", LineDown, Some(LINE)),
        KeyBinding::new("enter", OpenLine, Some(LINE)),
        KeyBinding::new("space", OpenLine, Some(LINE)),
        KeyBinding::new("escape", LeaveLine, Some(LINE)),
    ]);
}

pub struct Marked {
    keys: FocusHandle,
    // The row, while its line has the keys.
    key: Option<String>,
    // The row at the top, and how far into it, where the list stopped following its end.
    stopped: Option<(String, Pixels)>,
}

impl Marked {
    pub fn new(cx: &App) -> Self {
        Self {
            keys: cx.focus_handle(),
            key: None,
            stopped: None,
        }
    }

    pub fn clear(&mut self) {
        (self.key, self.stopped) = (None, None);
    }

    // What has the keys of the row's line when it is marked.
    pub fn on(&self, key: &str, window: &Window) -> Option<&FocusHandle> {
        (self.key.as_deref() == Some(key) && self.keys.is_focused(window)).then_some(&self.keys)
    }
}

// The look of a marked line, behind it and a little wider.
pub fn behind(mark: Option<&FocusHandle>, c: &Colors) -> Option<Div> {
    let place = div()
        .absolute()
        .top_0()
        .bottom_0()
        .left(-tokens::SPACE_8)
        .right(-tokens::SPACE_8)
        .rounded(tokens::R_CONTROL);
    mark.map(|keys| keys::at(place, Some(keys), c))
}

fn opens(row: &Row) -> bool {
    matches!(
        row.kind,
        Kind::Fold | Kind::Step | Kind::Plan | Kind::File | Kind::Denied
    )
}

// The next line that opens from the row `at`; without one, the nearest up from the row `last`.
fn next(rows: &[Row], at: Option<usize>, last: usize, up: bool) -> Option<usize> {
    match at {
        Some(at) if up => rows[..at].iter().rposition(opens),
        Some(at) => (at + 1..rows.len()).find(|ix| opens(&rows[*ix])),
        None if up => rows.iter().take(last + 1).rposition(opens),
        None => None,
    }
}

// The row that has the marked line now: its own, or the fold it went into, as the runs of a turn do once it is older.
fn kept(rows: &[Row], key: &str) -> Option<usize> {
    row_of(rows, key).or_else(|| {
        let holds = |r: &Row, id: &str| r.fold.as_ref().is_some_and(|f| f.hidden.iter().any(|h| h == id));
        let first = key.strip_prefix(&fold::fold_key(""))?;
        rows.iter().position(|r| holds(r, first))
    })
}

impl Transcript {
    pub(crate) fn with_lines(&self, chat: Div, cx: &mut Context<Self>) -> Div {
        chat.key_context(CHAT)
            .on_action(cx.listener(|t, _: &LineUp, window, cx| t.next_line(true, window, cx)))
            .on_action(cx.listener(|t, _: &LineDown, window, cx| t.next_line(false, window, cx)))
    }

    // Holds the keys of the marked line, whose row may be out of view and so not there.
    pub(crate) fn line_keys(&self, cx: &mut Context<Self>) -> Div {
        div()
            .absolute()
            .track_focus(&self.marked.keys)
            .key_context(LINE)
            .on_action(cx.listener(|t, _: &OpenLine, window, cx| t.open_line(window, cx)))
            .on_action(cx.listener(|t, _: &LeaveLine, window, cx| t.leave_line(window, cx)))
            .on_key_down(cx.listener(|t, e: &KeyDownEvent, window, cx| {
                if t.type_in_box(&e.keystroke, window, cx) {
                    t.unmark(cx);
                }
            }))
    }

    // A letter typed on something else goes to the box. False for any other key.
    pub(crate) fn type_in_box(&self, stroke: &Keystroke, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let typed = stroke.key_char.clone().filter(|k| !k.chars().any(char::is_control));
        let Some(typed) =
            typed.filter(|_| !self.is_archived(cx) && !stroke.modifiers.platform && !stroke.modifiers.control)
        else {
            return false;
        };
        cx.stop_propagation();
        self.composer.update(cx, |b, cx| b.type_in(typed, window, cx));
        true
    }

    fn next_line(&mut self, up: bool, window: &mut Window, cx: &mut Context<Self>) {
        let marked = self.marked.key.as_ref().filter(|_| self.marked.keys.is_focused(window));
        let at = marked.and_then(|key| kept(&self.rows, key));
        match next(&self.rows, at, self.last_on_screen(cx), up) {
            Some(ix) => {
                let key = self.rows[ix].key.clone();
                let old = self.marked.key.replace(key.clone());
                self.redraw(old.iter().chain([&key]), cx);
                self.marked.keys.focus(window, cx);
                self.reveal(ix, window, cx);
                cx.notify();
            }
            None if !up => self.leave_line(window, cx),
            // The next press goes on in the older messages.
            None if at.is_some() && self.store.read(cx).chats.before() > 0 => self.load_older(cx),
            None => {}
        }
    }

    fn open_line(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(ix) = self.marked.key.as_ref().and_then(|key| kept(&self.rows, key)) else {
            return;
        };
        self.reveal(ix, window, cx);
        let (key, kind, event) = (self.rows[ix].key.clone(), self.rows[ix].kind, self.rows[ix].event);
        match kind {
            Kind::Fold => self.toggle_fold(&key, cx),
            Kind::File => self.store.update(cx, |s, cx| {
                if let Some((path, line)) = s.chats.shown().get(event).and_then(file_of) {
                    let path = path.to_owned();
                    cx.emit(ShowFile { path, line });
                }
            }),
            _ => self.toggle(&key, cx),
        }
    }

    // An open request gets the keys, unless you have typed something in the box.
    fn leave_line(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.unmark(cx);
        if self.composer.read(cx).text(cx).is_empty() {
            self.take_keys(window, cx);
        } else {
            self.composer.update(cx, |b, cx| b.focus(window, cx));
        }
    }

    // The keys went elsewhere, such as to a new request.
    pub(crate) fn check_line(&self, window: &mut Window, cx: &mut Context<Self>) {
        if self.marked.key.is_some() && !self.marked.keys.is_focused(window) {
            cx.defer_in(window, |t, window, cx| {
                if !t.marked.keys.is_focused(window) {
                    t.unmark(cx);
                }
            });
        }
    }

    // The list follows its end again if it only stopped for the mark.
    fn unmark(&mut self, cx: &mut Context<Self>) {
        let old = self.marked.key.take();
        self.redraw(old.iter(), cx);
        let stopped = self.marked.stopped.take();
        if self.held.is_none() && stopped.is_some() && stopped == self.top_row(cx) {
            self.to_latest(cx);
        }
        cx.notify();
    }

    fn redraw<'a>(&self, keys: impl Iterator<Item = &'a String>, cx: &mut Context<Self>) {
        for row in keys.filter_map(|key| self.views.get(key)) {
            row.view.update(cx, |_, cx| cx.notify());
        }
    }

    // The rows are new.
    pub(crate) fn keep_line(&mut self, cx: &mut Context<Self>) {
        let Some(old) = &self.marked.key else { return };
        let now = kept(&self.rows, old).map(|ix| self.rows[ix].key.clone());
        if now.as_ref() != Some(old) {
            self.marked.key = now;
            self.redraw(self.marked.key.iter(), cx);
        }
    }

    fn top_row(&self, cx: &App) -> Option<(String, Pixels)> {
        let top = self.scroller.read(cx).logical_scroll_top();
        Some((self.rows.get(top.item_ix)?.key.clone(), top.offset_in_item))
    }

    // Called before the list grows: at its end it would push the marked line up and away.
    pub(crate) fn hold_line(&mut self, cx: &mut Context<Self>) {
        let scroller = self.scroller.read(cx);
        if self.marked.key.is_none() || !scroller.is_following_tail() {
            return;
        }
        let (top, row) = (scroller.logical_scroll_top(), self.top_row(cx));
        if self.scroller.update(cx, |s, cx| s.scroll_to_offset(top, cx)) {
            self.marked.stopped = row;
        }
    }

    // A line you opened stays where it is.
    pub(crate) fn opened_line(&mut self) {
        self.marked.stopped = None;
    }

    // Scrolls no further than it takes to show the row's line.
    fn reveal(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        let scroller = self.scroller.read(cx);
        let (top, up) = (scroller.logical_scroll_top(), scroller.is_scrolled_up());
        let height = |ix: usize| self.height(ix);
        let begins = match ix.checked_sub(1) {
            _ if ix < top.item_ix => None,
            Some(before) if ix > top.item_ix => end_of(top, before, height),
            _ => Some(-top.offset_in_item),
        };
        // Under the header the list fades out.
        let Some(begins) = begins.filter(|b| *b >= tokens::SPACE_16 || ix == 0 && *b >= px(0.)) else {
            self.scroller.update(cx, |s, cx| s.scroll_to_item(ix, cx));
            return self.move_by(-KEPT, FRAMES, window, cx);
        };
        let line = match self.rows[ix].kind {
            Kind::File => self.height(ix).unwrap_or(LINE_H),
            _ => LINE_H,
        };
        let over = begins + line - self.tall.get() + if up { KEPT } else { px(0.) };
        if over > px(0.) {
            let (to, _) = moved(top, over, self.rows.len(), height);
            self.seek = None;
            self.scroller.update(cx, |s, cx| s.scroll_to_offset(to, cx));
            self.resized = true;
        }
    }

    pub fn line_state(&self, window: &Window) -> Value {
        let key = self.marked.key.as_ref().filter(|_| self.marked.keys.is_focused(window));
        let row = key.and_then(|key| self.rows.iter().find(|r| r.key == *key));
        let open = |r: &Row| r.fold.as_ref().map_or(self.open.contains(&r.key), |f| f.open);
        row.map_or(Value::Null, |r| json!({ "key": r.key, "open": open(r) }))
    }
}
