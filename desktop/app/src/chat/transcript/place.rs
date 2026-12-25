// A chat opens where you left it: per chat, for as long as the app runs, the row at the top and what was shown open.
use std::collections::HashSet;

use gpui_kit::{App, Context, ListOffset, Pixels};

use crate::chat::{Row, Transcript};

#[derive(Default)]
pub struct Place {
    // The row at the top and how far into it the list was scrolled. None at the latest message.
    top: Option<(String, Pixels)>,
    open: HashSet<String>,
}

pub struct Seek {
    key: String,
    offset: Pixels,
    // The list was sent there and has yet to lay out.
    pub landed: bool,
}

// The row that shows `key`: its own, or the closed fold it went into since.
pub fn row_of(rows: &[Row], key: &str) -> Option<usize> {
    let own = rows.iter().position(|r| r.key == key);
    own.or_else(|| {
        rows.iter()
            .position(|r| r.fold.as_ref().is_some_and(|f| f.hidden.iter().any(|h| h == key)))
    })
}

impl Transcript {
    // Keeps the place in the chat on screen and takes up the one in `next`.
    pub(crate) fn leave(&mut self, next: &str, cx: &App) {
        let top = self.top(cx).or(self.seek.take().map(|s| (s.key, s.offset)));
        let open = std::mem::take(&mut self.open);
        self.marked.clear();
        self.places.insert(self.chat.clone(), Place { top, open });
        let place = self.places.remove(next).unwrap_or_default();
        self.open = place.open;
        self.seek = place.top.map(|(key, offset)| Seek {
            key,
            offset,
            landed: false,
        });
    }

    // The row at the top of a list scrolled up.
    pub fn top(&self, cx: &App) -> Option<(String, Pixels)> {
        let scroller = self.scroller.read(cx);
        let top = scroller.logical_scroll_top();
        let row = self.rows.get(top.item_ix).filter(|_| scroller.is_scrolled_up())?;
        Some((row.key.clone(), top.offset_in_item))
    }

    // Scrolls to the place the chat was left at, once the page that holds it is loaded.
    pub(crate) fn land(&mut self, cx: &mut Context<Self>) {
        let Some(seek) = self.seek.as_mut().filter(|s| !s.landed) else {
            return;
        };
        if let Some(ix) = row_of(&self.rows, &seek.key) {
            let own = self.rows[ix].key == seek.key;
            let top = ListOffset {
                item_ix: ix,
                offset_in_item: if own { seek.offset } else { Pixels::ZERO },
            };
            seek.landed = true;
            self.resized = true;
            self.scroller.update(cx, |s, cx| s.scroll_to_offset(top, cx));
            return;
        }
        let store = self.store.read(cx);
        if store.chats.earlier == 0 || store.unpaged().is_some() {
            self.seek = None;
            self.scroller.update(cx, |_, cx| cx.notify());
            return;
        }
        self.store.update(cx, |s, cx| {
            s.chats.at_latest = false;
            s.load_earlier(cx);
        });
    }

    // Scrolling while the older pages load ends the way back.
    pub(crate) fn scrolled(&mut self, latest: bool) {
        self.seek.take_if(|s| !latest && !s.landed);
        self.sought.take_if(|_| !latest);
    }
}
