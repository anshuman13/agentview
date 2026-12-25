// ⌘F: finds the loaded prompts and replies that hold every word of the query and steps through them.
use crate::theme::kit::Tip as _;
use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Enter, Escape, Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Transcript;
use super::transcript::place::row_of;
use super::transcript::rows::said;
use crate::protocol::ChatEvent;
use crate::theme::{Colors, kit, tokens};

const MIN_QUERY: usize = 2;

// The ids, oldest first, of the prompts and top-level replies that hold every word of the query, ignoring case.
pub fn find_in_chat(events: &[ChatEvent], query: &str) -> Vec<String> {
    if !searches(query) {
        return Vec::new();
    }
    let query = query.to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    events
        .iter()
        .filter_map(|e| {
            let (id, text) = match e {
                ChatEvent::User {
                    id,
                    text,
                    queued: false,
                    ..
                } => (id, text.to_lowercase()),
                ChatEvent::Assistant {
                    id, text, parent: None, ..
                } => (id, said(text).to_lowercase()),
                _ => return None,
            };
            words.iter().all(|w| text.contains(w)).then(|| id.clone())
        })
        .collect()
}

// The hit the first Enter goes to: the nearest at or above the last row on screen, or else the next one below it.
// `rows` has the row of each hit.
pub fn nearest(rows: &[Option<usize>], last: usize) -> Option<usize> {
    let above = rows.iter().rposition(|row| row.is_some_and(|row| row <= last));
    above.or((!rows.is_empty()).then_some(0))
}

fn searches(query: &str) -> bool {
    query.trim().chars().count() >= MIN_QUERY
}

pub fn find_label(at: Option<usize>, count: usize, earlier: u64) -> String {
    let found = match (at, count) {
        (_, 0) => "No matches".to_owned(),
        (Some(at), n) => format!("{} of {n}", at + 1),
        (None, 1) => "1 match".to_owned(),
        (None, n) => format!("{n} matches"),
    };
    format!("{found}{}", if earlier > 0 { " so far" } else { "" })
}

pub struct Find {
    input: Entity<InputState>,
    hits: Vec<String>,
    // The hit stepped to, which its row outlines.
    pub hit: Option<String>,
    // Older pages load until one has a hit before the oldest one there was.
    seeking: Option<Seeking>,
    _sub: Subscription,
}

struct Seeking {
    before: Option<String>,
}

impl Find {
    fn at(&self) -> Option<usize> {
        let hit = self.hit.as_ref()?;
        self.hits.iter().position(|h| h == hit)
    }
}

impl Transcript {
    // Opens the bar, or takes the keys back to an open one with its query selected.
    pub fn open_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.empty(cx) {
            return;
        }
        let input = match &self.find {
            Some(find) => find.input.clone(),
            None => {
                let input = cx.new(|cx| InputState::new(window, cx).placeholder("Find in chat"));
                let sub = cx.subscribe(&input, |t, _, e: &InputEvent, cx| {
                    if matches!(e, InputEvent::Change) {
                        t.search(cx);
                        t.stop_seeking(cx);
                        t.show_hit(None, cx);
                    }
                });
                self.find = Some(Find {
                    input: input.clone(),
                    hits: Vec::new(),
                    hit: None,
                    seeking: None,
                    _sub: sub,
                });
                input
            }
        };
        input.update(cx, |i, cx| {
            i.focus(window, cx);
            i.select_all(window, cx);
        });
        cx.notify();
    }

    fn close_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.show_hit(None, cx);
        self.find = None;
        self.composer.update(cx, |c, cx| c.focus(window, cx));
        cx.notify();
    }

    fn search(&mut self, cx: &mut Context<Self>) {
        let Some(find) = &mut self.find else { return };
        let query = find.input.read(cx).value();
        find.hits = find_in_chat(&self.store.read(cx).chats.events, &query);
        cx.notify();
    }

    // The held events changed: the hit stays where it is.
    pub(super) fn refind(&mut self, cx: &mut Context<Self>) {
        if self.find.is_none() {
            return;
        }
        self.search(cx);
        let store = self.store.read(cx);
        let (paging, more) = (store.paging, store.chats.earlier > 0 && store.unpaged().is_none());
        let Some(find) = &self.find else { return };
        let Some(seeking) = find.seeking.as_ref().filter(|_| !paging) else {
            return;
        };
        // The nearest to what was loaded before.
        let known = seeking
            .before
            .as_ref()
            .and_then(|b| find.hits.iter().position(|h| h == b));
        let older = known.unwrap_or(find.hits.len()).checked_sub(1);
        match older.map(|at| find.hits[at].clone()) {
            Some(hit) => {
                self.stop_seeking(cx);
                self.show_hit(Some(hit), cx);
            }
            None if more => self.load_older(cx),
            None => self.stop_seeking(cx),
        }
    }

    fn stop_seeking(&mut self, cx: &mut Context<Self>) {
        if self.find.as_mut().is_some_and(|f| f.seeking.take().is_some()) {
            // It says again whether the list is at its end.
            self.scroller.update(cx, |_, cx| cx.notify());
        }
    }

    pub(super) fn load_older(&self, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| {
            // At its end the list would drop the pages again.
            s.chats.at_latest = false;
            s.load_earlier(cx);
        });
    }

    fn step_find(&mut self, on: bool, cx: &mut Context<Self>) {
        let Some(find) = &self.find else { return };
        let n = find.hits.len();
        // Past the oldest hit, or without one, the search goes on in the messages not loaded yet.
        let ends = n == 0 || (!on && find.at() == Some(0));
        if ends && searches(&find.input.read(cx).value()) && self.store.read(cx).chats.earlier > 0 {
            return self.find_earlier(cx);
        }
        let to = match find.at() {
            Some(at) if on => Some((at + 1) % n),
            Some(at) => Some((at + n - 1) % n),
            None => {
                let rows: Vec<_> = find.hits.iter().map(|hit| row_of(&self.rows, hit)).collect();
                nearest(&rows, self.last_on_screen(cx))
            }
        };
        let Some(to) = to else { return };
        let hit = find.hits[to].clone();
        self.show_hit(Some(hit), cx);
    }

    // Outlines a hit and scrolls to it, unless all of it is on screen.
    fn show_hit(&mut self, hit: Option<String>, cx: &mut Context<Self>) {
        let Some(find) = &mut self.find else { return };
        let old = std::mem::replace(&mut find.hit, hit.clone());
        if old != hit {
            for key in old.iter().chain(&hit) {
                if let Some(row) = self.views.get(key) {
                    row.view.update(cx, |_, cx| cx.notify());
                }
            }
        }
        if let Some(hit) = &hit {
            self.unfold(hit, cx);
        }
        let row = hit.and_then(|hit| self.rows.iter().position(|r| r.key == hit));
        if let Some(ix) = row.filter(|ix| !self.in_full(*ix, cx)) {
            self.resized = true;
            self.scroller.update(cx, |s, cx| s.scroll_to_item(ix, cx));
        }
        cx.notify();
    }

    // Opens the closed fold a message is in.
    pub(super) fn unfold(&mut self, id: &str, cx: &mut Context<Self>) {
        let holds = |r: &&super::Row| {
            r.fold
                .as_ref()
                .is_some_and(|f| !f.open && f.hidden.iter().any(|h| h == id))
        };
        if let Some(key) = self.rows.iter().find(holds).map(|r| r.key.clone()) {
            self.toggle_fold(&key, cx);
        }
    }

    fn find_earlier(&mut self, cx: &mut Context<Self>) {
        if let Some(find) = self.find.as_mut().filter(|f| f.seeking.is_none()) {
            find.seeking = Some(Seeking {
                before: find.hits.first().cloned(),
            });
            self.load_older(cx);
            cx.notify();
        }
    }

    pub fn find_state(&self, cx: &App) -> Option<serde_json::Value> {
        let find = self.find.as_ref()?;
        Some(serde_json::json!({
            "query": find.input.read(cx).value().to_string(),
            "hits": find.hits,
            "hit": find.hit,
        }))
    }

    pub(super) fn find_bar(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let find = self.find.as_ref()?;
        let store = self.store.read(cx);
        let earlier = store.chats.earlier;
        let none = find.hits.is_empty();
        let searched = searches(&find.input.read(cx).value());
        let seeking = find.seeking.is_some();
        let label = searched.then(|| match store.unpaged() {
            _ if seeking => ("Searching older messages…".to_owned(), c.fg_muted),
            Some(_) if none => ("Older messages not loaded".to_owned(), c.err),
            _ => (find_label(find.at(), find.hits.len(), earlier), c.fg_muted),
        });
        let arrow = |id: &'static str, icon: &'static str, tip: &'static str, on: bool| match none {
            true => kit::icon_button_off(id, icon, c),
            false => kit::icon_button(id, icon, c)
                .tip(tip)
                .on_click(cx.listener(move |t, _, _, cx| t.step_find(on, cx))),
        };
        let steps = if searched && none && seeking {
            Vec::new()
        } else if searched && none && earlier > 0 {
            vec![
                kit::button("find-earlier", "Search older", c)
                    .tip("Search older messages (Enter)")
                    .on_click(cx.listener(|t, _, _, cx| t.find_earlier(cx))),
            ]
        } else {
            vec![
                arrow("find-previous", "arrow-up", "Previous match", false),
                arrow("find-next", "arrow-down", "Next match", true),
            ]
        };
        let close = kit::icon_button("find-close", "close", c)
            .tip("Close")
            .on_click(cx.listener(|t, _, window, cx| t.close_find(window, cx)));
        Some(
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_16)
                .py(tokens::SPACE_4)
                .capture_action(cx.listener(|t, _: &Escape, window, cx| {
                    cx.stop_propagation();
                    t.close_find(window, cx);
                }))
                // Left unhandled, Enter would type into the field and start the search over.
                .on_action(cx.listener(|t, e: &Enter, _, cx| t.step_find(!e.shift, cx)))
                .child(div().flex_1().min_w_0().child(Input::new(&find.input).small()))
                .children(label.map(|(text, color)| {
                    div()
                        .flex_none()
                        .px(tokens::SPACE_4)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(color)
                        .child(text)
                }))
                .children(steps)
                .child(close),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::{find_in_chat, find_label, nearest};
    use crate::protocol::ChatEvent;

    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        query: String,
        // The time of a message hit in the phone's chat list, which this app does not search.
        at: Option<i64>,
        events: Vec<ChatEvent>,
        expected: Vec<String>,
    }

    #[test]
    fn finds_as_the_shared_fixture_says() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/chat-find.json");
        let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases.iter().filter(|c| c.at.is_none()) {
            assert_eq!(find_in_chat(&c.events, &c.query), c.expected, "{}", c.name);
        }
        assert!(find_in_chat(&cases[0].events, " d ").is_empty());
    }

    #[test]
    fn the_first_hit_is_the_nearest_to_what_is_on_screen() {
        // Rows up to 10 are on screen or above it.
        let from = |rows: &[usize]| nearest(&rows.iter().copied().map(Some).collect::<Vec<_>>(), 10);
        assert_eq!(from(&[1, 4, 20]), Some(1), "above");
        assert_eq!(from(&[15, 20]), Some(0), "only below");
        assert_eq!(from(&[4, 10, 11]), Some(1), "on screen");
        assert_eq!(from(&[]), None, "none loaded");
    }

    #[test]
    fn the_label_counts_what_is_loaded() {
        assert_eq!(find_label(Some(1), 3, 0), "2 of 3");
        assert_eq!(find_label(None, 0, 40), "No matches so far");
        assert_eq!(find_label(None, 2, 0), "2 matches");
    }
}
