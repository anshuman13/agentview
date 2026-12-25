// A chat opens where you left it, also after a restart: per chat, the row at the top and, for as long as the app runs, what
// was shown open. One left at its end opens at the reply that came since.
use std::collections::HashSet;
use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::{App, Context, ListOffset, Pixels, px};
use serde::{Deserialize, Serialize};

use super::rows::Kind;
use crate::chat::{Row, Transcript};
use crate::protocol::{ChatEvent, SessionInfo};
use crate::store::{read_list, write_list};

const FILE: &str = "gpui-places.json";
const MAX_PLACES: usize = 100;
const SAVE_AFTER: Duration = Duration::from_millis(500);

// The row at the top, how far into it the list was scrolled and when its event was. A chat the server opened again has
// new keys for its last rows, which the time finds.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Top {
    key: String,
    offset: f32,
    at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Place {
    chat: String,
    // None at the latest message.
    top: Option<Top>,
    // When you left it.
    left: i64,
    #[serde(skip)]
    open: HashSet<String>,
}

// Where the chats were left, the one left last at the end.
pub struct Places {
    path: PathBuf,
    held: Vec<Place>,
}

impl Places {
    pub fn open(beside: impl Fn(&str) -> PathBuf) -> Self {
        let path = beside(FILE);
        let held = read_list(&path);
        Self { path, held }
    }

    fn put(&mut self, place: Place) {
        self.held.retain(|p| p.chat != place.chat);
        if !place.chat.is_empty() {
            self.held.push(place);
        }
        let over = self.held.len().saturating_sub(MAX_PLACES);
        self.held.drain(..over);
    }

    fn get(&self, chat: &str) -> Place {
        self.held.iter().find(|p| p.chat == chat).cloned().unwrap_or_default()
    }
}

pub struct Seek {
    to: Top,
    // The list was sent there and has yet to lay out.
    pub landed: bool,
}

// A chat's id lasts until the server restarts, its session's for good.
pub fn lasting_id(session: &SessionInfo) -> &str {
    session.session_id.as_deref().unwrap_or(&session.id)
}

// The row that shows `key`: its own, or the closed fold it went into since.
pub fn row_of(rows: &[Row], key: &str) -> Option<usize> {
    let own = rows.iter().position(|r| r.key == key);
    own.or_else(|| {
        rows.iter()
            .position(|r| r.fold.as_ref().is_some_and(|f| f.hidden.iter().any(|h| h == key)))
    })
}

// The row nearest in time, once the events reach back that far.
fn row_at(rows: &[Row], events: &[ChatEvent], at: i64) -> Option<usize> {
    events.first().filter(|e| e.at() <= at)?;
    (0..rows.len()).min_by_key(|ix| events[rows[*ix].event].at().abs_diff(at))
}

// The row that shows this message, or the one nearest to it in time.
pub fn row_near(rows: &[Row], events: &[ChatEvent], id: &str, at: i64) -> Option<usize> {
    row_of(rows, id).or_else(|| (0..rows.len()).min_by_key(|ix| events[rows[*ix].event].at().abs_diff(at)))
}

// The last reply, when it came after you left the chat at `left` and nothing runs. The phone's `opensAt` runs the same
// cases (`shared/fixtures/opens-at.json`).
pub fn opens_at(rows: &[Row], events: &[ChatEvent], left: i64, running: bool) -> Option<usize> {
    let ix = rows
        .iter()
        .rposition(|r| r.kind == Kind::Reply || matches!(events[r.event], ChatEvent::User { .. }))?;
    match &events[rows[ix].event] {
        ChatEvent::Assistant {
            at, streaming: false, ..
        } if !running && *at > left => Some(ix),
        _ => None,
    }
}

impl Transcript {
    // Keeps the place in the chat on screen and takes up the one in `next`.
    pub(crate) fn leave(&mut self, next: &str, cx: &App) {
        self.keep_place(cx);
        self.marked.clear();
        self.save_places();
        let place = self.places.get(next);
        self.open = place.open;
        self.opens = place.top.is_none().then_some(place.left);
        self.seek = place.top.map(|to| Seek { to, landed: false });
        self.session = next.to_owned();
    }

    fn keep_place(&mut self, cx: &App) {
        let to = self.seek.as_ref().map(|s| s.to.clone());
        let top = self.top(cx).map(|(key, offset)| {
            let row = self.rows.iter().position(|r| r.key == key);
            let at = row.and_then(|ix| self.ats.get(ix)).copied().unwrap_or_default();
            Top {
                key,
                offset: offset.into(),
                at,
            }
        });
        self.places.put(Place {
            chat: self.session.clone(),
            top: top.or(to),
            left: jiff::Timestamp::now().as_millisecond(),
            open: self.open.clone(),
        });
    }

    fn save_places(&self) {
        write_list(&self.places.path, &self.places.held);
    }

    pub fn save_place(&mut self, cx: &App) {
        self.keep_place(cx);
        self.save_places();
    }

    // Shortly after you scrolled, once for all of it.
    pub(crate) fn save_place_soon(&mut self, cx: &mut Context<Self>) {
        if self.saving.is_some() {
            return;
        }
        self.saving = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SAVE_AFTER).await;
            let _ = this.update(cx, |t, cx| {
                t.saving = None;
                let kept = t.places.get(&t.session).top;
                t.keep_place(cx);
                if t.places.get(&t.session).top != kept {
                    t.save_places();
                }
            });
        }));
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
        let store = self.store.read(cx);
        let events = store.chats.shown();
        if let Some(left) = self.opens.take()
            && self.sought.is_none()
            && self.lit.is_none()
            && let Some(ix) = opens_at(&self.rows, events, left, self.shown.0)
        {
            let to = Top {
                key: self.rows[ix].key.clone(),
                offset: 0.,
                at: events[self.rows[ix].event].at(),
            };
            self.seek = Some(Seek { to, landed: false });
        }
        let Some(seek) = self.seek.as_mut().filter(|s| !s.landed) else {
            return;
        };
        let to = &seek.to;
        if let Some(ix) = row_of(&self.rows, &to.key).or_else(|| row_at(&self.rows, events, to.at)) {
            let own = self.rows[ix].key == to.key;
            let top = ListOffset {
                item_ix: ix,
                offset_in_item: if own { px(to.offset) } else { Pixels::ZERO },
            };
            seek.landed = true;
            self.resized = true;
            self.scroller.update(cx, |s, cx| s.scroll_to_offset(top, cx));
            return;
        }
        if store.chats.before() == 0 || store.unpaged().is_some() {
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
    pub(crate) fn scrolled(&mut self, latest: bool, cx: &mut Context<Self>) {
        self.seek.take_if(|s| !latest && !s.landed);
        self.sought.take_if(|_| !latest);
        self.save_place_soon(cx);
    }
}

#[cfg(test)]
mod tests {
    use super::super::rows::rows;
    use super::*;

    #[test]
    fn opens_at_cases() {
        #[derive(Deserialize)]
        struct Case {
            name: String,
            events: Vec<ChatEvent>,
            left: i64,
            running: bool,
            expected: Option<String>,
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/opens-at.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let rows = rows(&c.events, c.running, &HashSet::new());
            let got = opens_at(&rows, &c.events, c.left, c.running).map(|ix| rows[ix].key.clone());
            assert_eq!(got, c.expected, "{}", c.name);
        }
    }

    #[test]
    fn a_row_with_a_new_key_is_found_by_its_time() {
        let said = |id: &str, at: i64| {
            serde_json::from_value(serde_json::json!({ "kind": "user", "id": id, "text": "hi", "at": at })).unwrap()
        };
        let events: Vec<ChatEvent> = vec![said("a", 1000), said("b", 2000), said("c", 3000)];
        let rows = rows(&events, false, &HashSet::new());
        assert_eq!(row_at(&rows, &events, 2100), Some(1));
        assert_eq!(row_at(&rows, &events, 900), None);
    }
}
