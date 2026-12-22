// ⌘F: finds the loaded prompts and replies that hold every word of the query and steps through them.
use crate::theme::kit::Tip as _;
use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Enter, Escape, Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Transcript;
use super::rows::said;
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
    format!("{found}{}", if earlier > 0 { " · loaded only" } else { "" })
}

pub struct Find {
    input: Entity<InputState>,
    hits: Vec<String>,
    // The hit stepped to, which its row outlines.
    pub hit: Option<String>,
    // Load earlier was clicked: a hit in the page goes on screen.
    seeking: bool,
    _sub: Subscription,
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
                        let first = t.find.as_ref().and_then(|f| f.hits.first().cloned());
                        t.show_hit(first, cx);
                    }
                });
                self.find = Some(Find {
                    input: input.clone(),
                    hits: Vec::new(),
                    hit: None,
                    seeking: false,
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
        let paging = self.store.read(cx).paging;
        let Some(find) = &mut self.find else { return };
        if find.seeking && !paging {
            find.seeking = false;
            // The page's last hit is the nearest to what was loaded before.
            let nearest = find.hits.last().cloned();
            self.show_hit(nearest, cx);
        }
    }

    fn step_find(&mut self, on: bool, cx: &mut Context<Self>) {
        let Some(find) = &self.find else { return };
        let n = find.hits.len();
        if n == 0 {
            return;
        }
        let to = match find.at() {
            Some(at) if on => (at + 1) % n,
            Some(at) => (at + n - 1) % n,
            None => 0,
        };
        let hit = find.hits[to].clone();
        self.show_hit(Some(hit), cx);
    }

    // Outlines a hit and scrolls to it.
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
        // A hit in a closed fold opens it.
        let folded = hit.as_ref().and_then(|hit| {
            let holds = |r: &&super::Row| r.fold.as_ref().is_some_and(|f| !f.open && f.hidden.contains(hit));
            self.rows.iter().find(holds).map(|r| r.key.clone())
        });
        if let Some(key) = folded {
            self.toggle_fold(&key, cx);
        }
        if let Some(ix) = hit.and_then(|hit| self.rows.iter().position(|r| r.key == hit)) {
            self.scroller.update(cx, |s, cx| s.scroll_to_item(ix, cx));
        }
        cx.notify();
    }

    fn find_earlier(&mut self, cx: &mut Context<Self>) {
        if let Some(find) = &mut self.find {
            find.seeking = true;
            self.store.update(cx, |s, cx| s.load_earlier(cx));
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
        let label = searched.then(|| match store.unpaged() {
            Some(_) if none => ("Older messages not loaded".to_owned(), c.err),
            _ => (find_label(find.at(), find.hits.len(), earlier), c.fg_muted),
        });
        let arrow = |id: &'static str, icon: &'static str, tip: &'static str, on: bool| match none {
            true => kit::icon_button_off(id, icon, c),
            false => kit::icon_button(id, icon, c)
                .tip(tip)
                .on_click(cx.listener(move |t, _, _, cx| t.step_find(on, cx))),
        };
        let paging = store.paging;
        let steps = if searched && none && earlier > 0 {
            let label = if paging { "Loading…" } else { "Load earlier" };
            let load = kit::button("find-earlier", label, c);
            vec![match paging {
                true => load.opacity(0.5),
                false => load.on_click(cx.listener(|t, _, _, cx| t.find_earlier(cx))),
            }]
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
    use super::{find_in_chat, find_label};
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
    fn the_label_counts_what_is_loaded() {
        assert_eq!(find_label(Some(1), 3, 0), "2 of 3");
        assert_eq!(find_label(None, 0, 40), "No matches · loaded only");
        assert_eq!(find_label(None, 2, 0), "2 matches");
    }
}
