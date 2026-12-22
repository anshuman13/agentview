// The Library (wiki) over the hub copy: the index (search, Memory, sections, Needs a look, Feed, Ask, archived pages),
// a page or Memory (propose or remember, pending proposals, claims by heading with their edits, Older), and the
// Review list (filter chips, pick, approve or reject with a reason). Escape goes back; the last edit can be undone.
pub mod claims;
pub(crate) mod index;
mod page;
mod review;
pub mod rules;
#[cfg(test)]
mod tests;

use std::collections::HashSet;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::rows::{deleted, key};
use super::{Hub, now_ms};
use crate::theme::kit;
use claims::{edited_claim_text, state};
use rules::{Change, page_of, page_title};

actions!(wiki, [Back]);

const CONTEXT: &str = "Wiki";
pub const MEMORY: &str = "memory";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum View {
    Index,
    // A page by its id, or `MEMORY`.
    Page(String),
    Review,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Sheet {
    Feed,
    Ask,
    Archived,
}

// Asks a new chat the question with the wiki's claims; the shell sends it and shows the chat.
pub struct AskChat {
    pub text: String,
    pub profile: String,
    // Kept by the page over a failed send; without one the store keeps it by the text.
    pub id: Option<String>,
}

pub struct Wiki {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub view: View,
    search: Entity<InputState>,
    new_page: Entity<InputState>,
    adding: bool,
    sheet: Option<Sheet>,
    ask: Entity<InputState>,
    asking: bool,
    // The question is on its way to a chat.
    sending: bool,
    draft: Entity<InputState>,
    drafting: bool,
    edit: Entity<InputState>,
    // The claim being edited or contested, by row key.
    editing: Option<String>,
    // The claim whose actions show.
    cursor: Option<String>,
    contesting: Option<String>,
    older_open: bool,
    look_open: bool,
    filter: String,
    picked: HashSet<String>,
    reasons: bool,
    // The open page was opened from Review, so back goes there.
    from_review: bool,
    note: Option<String>,
    undo: Vec<Change>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<AskChat> for Wiki {}

impl Wiki {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search"));
        let new_page = cx.new(|cx| InputState::new(window, cx).placeholder("Page title"));
        let ask = cx.new(|cx| InputState::new(window, cx).placeholder("Ask the wiki"));
        let draft = cx.new(|cx| InputState::new(window, cx).placeholder("New claim (Enter to save)"));
        let edit = cx.new(|cx| InputState::new(window, cx).placeholder("What is wrong or out of date?"));
        let subs = vec![
            cx.observe(&hub, |_, _, cx| cx.notify()),
            cx.subscribe(&search, |_, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    cx.notify();
                }
            }),
            cx.subscribe_in(&new_page, window, |w, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } | InputEvent::Blur => w.create_page(window, cx),
                _ => {}
            }),
            cx.subscribe(&ask, |w, _, ev: &InputEvent, cx| {
                if let InputEvent::PressEnter { .. } = ev {
                    w.send_ask(cx);
                }
            }),
            cx.subscribe_in(&draft, window, |w, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = ev {
                    w.save_draft(window, cx);
                }
            }),
            cx.subscribe_in(&edit, window, |w, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = ev {
                    w.save_edit(window, cx);
                }
            }),
        ];
        Self {
            hub,
            focus: cx.focus_handle(),
            view: View::Index,
            search,
            new_page,
            adding: false,
            sheet: None,
            ask,
            asking: false,
            sending: false,
            draft,
            drafting: false,
            edit,
            editing: None,
            cursor: None,
            contesting: None,
            older_open: false,
            look_open: false,
            filter: "all".into(),
            picked: HashSet::new(),
            reasons: false,
            from_review: false,
            note: None,
            undo: Vec::new(),
            _subs: subs,
        }
    }

    fn rows<'a>(&self, table: &str, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows(table)
    }

    fn query(&self, cx: &App) -> String {
        self.search.read(cx).value().trim().to_string()
    }

    // The shown page: a live, proposed or retired page, or Memory with its summary.
    pub fn page(&self, id: &str, cx: &App) -> Option<Row> {
        if id == MEMORY {
            return Some(
                json!({ "id": MEMORY, "profile": "work", "title": "Memory",
                    "summary": "What Claude remembers about you and your work outside the wiki pages." })
                .as_object()
                .cloned()
                .unwrap_or_default(),
            );
        }
        self.rows("pages", cx)
            .iter()
            .find(|p| text(p, "id") == id && !deleted(p) && state(p) != Some("rejected"))
            .cloned()
    }

    pub fn go(&mut self, view: View, window: &mut Window, cx: &mut Context<Self>) {
        self.view = view;
        self.drafting = false;
        self.asking = false;
        self.editing = None;
        self.cursor = None;
        self.contesting = None;
        self.older_open = false;
        self.reasons = false;
        self.from_review = false;
        self.picked.clear();
        self.focus.focus(window, cx);
        cx.notify();
    }

    pub fn open(&mut self, id: Option<&str>, window: &mut Window, cx: &mut Context<Self>) {
        self.go(View::Page(id.unwrap_or(MEMORY).to_string()), window, cx);
    }

    pub fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.editing.is_some() || self.contesting.is_some() || self.drafting || self.asking {
            self.editing = None;
            self.contesting = None;
            self.drafting = false;
            self.asking = false;
            self.focus.focus(window, cx);
            cx.notify();
        } else if self.view != View::Index {
            let to = if self.from_review { View::Review } else { View::Index };
            self.go(to, window, cx);
        } else if self.sheet.is_some() || self.adding {
            self.sheet = None;
            self.adding = false;
            cx.notify();
        } else if !self.query(cx).is_empty() {
            self.search.update(cx, |i, cx| i.set_value("", window, cx));
        }
    }

    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        self.back(window, cx);
    }

    pub fn set_query(&mut self, q: String, window: &mut Window, cx: &mut Context<Self>) {
        self.search.update(cx, |i, cx| i.set_value(q, window, cx));
        cx.notify();
    }

    fn say(&mut self, text: impl Into<String>, undo: Vec<Change>, cx: &mut Context<Self>) {
        self.note = Some(text.into());
        self.undo = undo;
        cx.notify();
    }

    fn write(&mut self, table: &'static str, row: &Row, patch: Value, cx: &mut Context<Self>) {
        let (row, patch) = (row.clone(), patch.as_object().cloned().unwrap_or_default());
        self.hub.update(cx, |h, cx| h.edit_row(table, row, patch, cx));
    }

    // Applies the changes and keeps their undo for the note's Undo.
    fn run(&mut self, changes: Vec<Change>, done: String, cx: &mut Context<Self>) {
        for c in &changes {
            self.write(c.table, &c.row, Value::Object(c.patch.clone()), cx);
        }
        self.say(done, changes, cx);
    }

    fn edit_one(
        &mut self,
        table: &'static str,
        row: &Row,
        patch: Value,
        undo: Value,
        done: &str,
        cx: &mut Context<Self>,
    ) {
        let obj = |v: Value| v.as_object().cloned().unwrap_or_default();
        let change = Change {
            table,
            row: row.clone(),
            patch: obj(patch),
            undo: obj(undo),
        };
        self.run(vec![change], done.to_string(), cx);
    }

    fn undo_last(&mut self, cx: &mut Context<Self>) {
        for c in std::mem::take(&mut self.undo).into_iter().rev() {
            self.write(c.table, &c.row, Value::Object(c.undo), cx);
        }
        self.note = None;
        cx.notify();
    }

    fn approve(&mut self, list: Vec<Row>, cx: &mut Context<Self>) {
        let n = list.len();
        let changes = rules::approve_all_changes(&list, self.rows("pages", cx), self.rows("facts", cx), now_ms());
        self.run(changes, format!("Approved {}", claims_n(n)), cx);
    }

    fn replace(&mut self, fact: &Row, old: &Row, cx: &mut Context<Self>) {
        let mut f = fact.clone();
        f.insert("replaces".into(), json!(text(old, "id")));
        let mut changes = rules::approve_changes(&f, self.rows("pages", cx), self.rows("facts", cx), now_ms());
        changes[0].patch.insert("replaces".into(), json!(text(old, "id")));
        changes[0].undo.insert("replaces".into(), Value::Null);
        self.run(changes, "Approved 1 claim, replacing the old one".into(), cx);
    }

    fn reject(&mut self, list: Vec<Row>, reason: Option<&str>, cx: &mut Context<Self>) {
        let n = list.len();
        let changes = rules::reject_changes(&list, self.rows("pages", cx), self.rows("facts", cx), reason, now_ms());
        self.run(changes, format!("Rejected {}", claims_n(n)), cx);
    }

    fn create_page(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.adding {
            return;
        }
        self.adding = false;
        let title = self.new_page.read(cx).value().trim().to_string();
        self.new_page.update(cx, |i, cx| i.set_value("", window, cx));
        if title.is_empty() {
            cx.notify();
            return;
        }
        let sort = rules::next_sort(&rules::sections(self.rows("pages", cx)));
        let page = rules::new_page(uuid::Uuid::new_v4().to_string(), &title, sort, "work", now_ms());
        let id = text(&page, "id").to_string();
        self.write("pages", &page, json!({}), cx);
        self.open(Some(&id), window, cx);
    }

    pub fn start_adding(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.adding = true;
        self.new_page.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn start_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.drafting = true;
        self.draft.update(cx, |i, cx| {
            i.set_value("", window, cx);
            i.focus(window, cx);
        });
        cx.notify();
    }

    // Proposes the draft on a page, or saves it to Memory replacing a claim it restates.
    fn save_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let View::Page(id) = self.view.clone() else { return };
        let body = self.draft.read(cx).value().trim().to_string();
        self.drafting = false;
        self.focus.focus(window, cx);
        if body.is_empty() {
            cx.notify();
            return;
        }
        let new_id = uuid::Uuid::new_v4().to_string();
        if id != MEMORY {
            let Some(page) = self.page(&id, cx) else { return };
            let fact = rules::new_fact(new_id, &body, Some(&id), text(&page, "profile"), now_ms());
            self.edit_one("facts", &fact, json!({}), json!({ "deleted": 1 }), "Claim proposed", cx);
            return;
        }
        let Some(fact) = rules::memory_claim(new_id, &body, "work", now_ms()) else {
            return;
        };
        let old = rules::restated_claim(&body, self.rows("facts", cx), "work").cloned();
        let obj = |v: Value| v.as_object().cloned().unwrap_or_default();
        let mut changes = vec![Change {
            table: "facts",
            row: fact.clone(),
            patch: obj(old.as_ref().map_or(json!({}), |o| json!({ "replaces": text(o, "id") }))),
            undo: obj(json!({ "deleted": 1 })),
        }];
        if let Some(o) = &old {
            changes.push(Change {
                table: "facts",
                row: o.clone(),
                patch: obj(json!({ "superseded_by": text(&fact, "id") })),
                undo: obj(json!({ "superseded_by": null })),
            });
        }
        let done = if old.is_some() {
            "Saved to Memory, replacing a similar claim"
        } else {
            "Saved to Memory"
        };
        self.run(changes, done.into(), cx);
    }

    fn start_edit(&mut self, f: &Row, contest: bool, window: &mut Window, cx: &mut Context<Self>) {
        let value = if contest {
            String::new()
        } else {
            text(f, "text").to_string()
        };
        self.edit.update(cx, |i, cx| {
            i.set_value(value, window, cx);
            i.focus(window, cx);
        });
        if contest {
            self.contesting = Some(key(f));
            self.editing = None;
        } else {
            self.editing = Some(key(f));
            self.contesting = None;
        }
        cx.notify();
    }

    fn find_fact(&self, k: &str, cx: &App) -> Option<Row> {
        self.rows("facts", cx).iter().find(|f| key(f) == k).cloned()
    }

    fn save_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.edit.read(cx).value().to_string();
        if let Some(f) = self.editing.take().and_then(|k| self.find_fact(&k, cx))
            && let Some(next) = edited_claim_text(Some(text(&f, "text")), &typed)
        {
            let old = json!({ "text": text(&f, "text") });
            self.edit_one("facts", &f, json!({ "text": next }), old, "Claim updated", cx);
        }
        if let Some(f) = self.contesting.take().and_then(|k| self.find_fact(&k, cx)) {
            let c = json!({ "by": "you", "at": now_ms(), "note": typed.trim() }).to_string();
            self.edit_one(
                "facts",
                &f,
                json!({ "contested": c }),
                json!({ "contested": null }),
                "Claim contested",
                cx,
            );
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn confirm(&mut self, f: &Row, cx: &mut Context<Self>) {
        let undo = json!({ "at": f.get("at").cloned().unwrap_or(Value::Null) });
        self.edit_one("facts", f, json!({ "at": now_ms() }), undo, "Claim confirmed", cx);
    }

    fn set_state(&mut self, f: &Row, retire: bool, cx: &mut Context<Self>) {
        let (to, from, done) = if retire {
            (json!("retired"), Value::Null, "Claim retired")
        } else {
            (Value::Null, json!("retired"), "Claim restored")
        };
        self.edit_one("facts", f, json!({ "state": to }), json!({ "state": from }), done, cx);
    }

    fn resolve(&mut self, f: &Row, cx: &mut Context<Self>) {
        let undo = json!({ "contested": f.get("contested").cloned().unwrap_or(Value::Null) });
        self.edit_one("facts", f, json!({ "contested": null }), undo, "Marked as resolved", cx);
    }

    fn cite(&mut self, f: &Row, page: &str, cx: &mut Context<Self>) {
        let body = rules::claim_cite(f, page, |at| super::time::when(at, now_ms()));
        cx.write_to_clipboard(ClipboardItem::new_string(body));
        self.say("Claim copied", Vec::new(), cx);
    }

    fn archive(&mut self, page: &Row, window: &mut Window, cx: &mut Context<Self>) {
        let done = format!("Archived {}", page_title(page));
        self.edit_one(
            "pages",
            page,
            json!({ "state": "retired" }),
            json!({ "state": null }),
            &done,
            cx,
        );
        self.go(View::Index, window, cx);
    }

    fn start_ask(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.asking = true;
        self.ask.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn send_ask(&mut self, cx: &mut Context<Self>) {
        let q = self.ask.read(cx).value().trim().to_string();
        if q.is_empty() || std::mem::replace(&mut self.sending, true) {
            return;
        }
        let page = match &self.view {
            View::Page(id) if id != MEMORY => Some(id.clone()),
            _ => None,
        };
        let profile = page
            .as_deref()
            .and_then(|id| self.page(id, cx))
            .map_or("work".to_string(), |p| text(&p, "profile").to_string());
        let body = rules::wiki_ask_text(
            &q,
            self.rows("pages", cx),
            self.rows("facts", cx),
            page.as_deref(),
            now_ms(),
        );
        cx.emit(AskChat {
            text: body,
            profile,
            id: None,
        });
    }

    // The question leaves its box once a chat has it.
    pub fn asked(&mut self, sent: Result<(), String>, window: &mut Window, cx: &mut Context<Self>) {
        self.sending = false;
        if let Err(e) = sent {
            return self.say(e, Vec::new(), cx);
        }
        self.ask.update(cx, |i, cx| i.set_value("", window, cx));
        self.asking = false;
        if self.sheet == Some(Sheet::Ask) {
            self.sheet = None;
        }
        cx.notify();
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let now = now_ms();
        let (pages, facts) = (self.rows("pages", cx), self.rows("facts", cx));
        let view = match &self.view {
            View::Index => {
                let q = self.query(cx);
                if q.is_empty() {
                    json!({
                        "kind": "index",
                        "toReview": rules::proposals(facts).len(),
                        "sections": rules::sections(pages).iter().map(|(n, ps)| json!({
                            "name": n, "pages": ps.iter().map(page_title).collect::<Vec<_>>(),
                        })).collect::<Vec<_>>(),
                        "stale": rules::stale_facts(facts, pages, self.rows("meetings", cx), now).len(),
                        "drift": rules::drift_facts(facts, pages, self.rows("meetings", cx), now, 90).len(),
                        "sheet": self.sheet.map(|s| format!("{s:?}").to_lowercase()),
                    })
                } else {
                    let (ps, fs) = rules::search_wiki(pages, facts, &q);
                    json!({
                        "kind": "search",
                        "pages": ps.iter().map(|p| page_title(p)).collect::<Vec<_>>(),
                        "claims": fs.iter().map(|f| text(f, "text")).collect::<Vec<_>>(),
                    })
                }
            }
            View::Page(id) => {
                let pid = (id != MEMORY).then_some(id.as_str());
                json!({
                    "kind": "page",
                    "id": id,
                    "title": self.page(id, cx).map(|p| page_title(&p)),
                    "groups": rules::page_claims(facts, pid, now).iter().map(|g| json!({
                        "heading": g.heading,
                        "claims": g.claims.iter().map(|c| text(&c.fact, "text")).collect::<Vec<_>>(),
                    })).collect::<Vec<_>>(),
                    "pending": rules::proposals(facts).iter().filter(|f| page_of(f) == pid).count(),
                    "older": rules::older_claims(facts, pid, now).len(),
                    "drafting": self.drafting,
                    "editing": self.editing,
                    "contesting": self.contesting,
                    "asking": self.asking,
                })
            }
            View::Review => {
                let v = rules::review_list(pages, facts, &self.filter);
                json!({
                    "kind": "review",
                    "filters": v.filters.iter().map(|f| json!({ "key": f.key, "count": f.count })).collect::<Vec<_>>(),
                    "filter": v.filter,
                    "sections": v.sections.iter().map(|s| json!({
                        "title": s.title, "claims": s.claims.iter().map(|f| text(f, "text")).collect::<Vec<_>>(),
                    })).collect::<Vec<_>>(),
                    "picked": self.picked.len(),
                })
            }
        };
        json!({ "view": view, "query": self.query(cx), "note": self.note, "undo": !self.undo.is_empty() })
    }
}

impl Render for Wiki {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = crate::theme::Theme::of(cx).c;
        let hub = self.hub.read(cx);
        let status = (!hub.ready || !hub.message.is_empty()).then(|| hub.message.clone());
        let index = self.view == View::Index;
        let mut body = Some(match self.view.clone() {
            View::Index => self.index_el(cx),
            View::Page(id) => self.page_el(&id, cx),
            View::Review => self.review_el(cx),
        });
        let note = self.note.clone().map(|n| {
            let undo = (!self.undo.is_empty()).then(|| {
                kit::action("wiki-undo", "Undo", "history", &c).on_click(cx.listener(|w, _, _, cx| w.undo_last(cx)))
            });
            let close = kit::icon_button("wiki-note-close", "close", &c).on_click(cx.listener(|w, _, _, cx| {
                w.note = None;
                w.undo.clear();
                cx.notify();
            }));
            kit::note(n, c.fg_strong, undo.into_iter().chain([close]).collect(), &c)
        });
        div()
            .id("wiki")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .on_action(cx.listener(|w, _: &gpui_kit::component::input::Escape, window, cx| w.back(window, cx)))
            .size_full()
            .when(index, |d| {
                d.child(
                    div().id("wiki-index").size_full().overflow_y_scroll().child(
                        kit::column()
                            .gap(crate::theme::tokens::SPACE_12)
                            .children(
                                status
                                    .clone()
                                    .filter(|s| !s.is_empty())
                                    .map(|s| crate::hub::meetings::list::muted(s, &c)),
                            )
                            .child(body.take().unwrap_or_else(div)),
                    ),
                )
            })
            .when(!index, |d| {
                d.flex().justify_center().child(
                    div()
                        .flex()
                        .flex_col()
                        .w_full()
                        .max_w(kit::COLUMN_W)
                        .h_full()
                        .px(px(32.))
                        .pt(px(28.))
                        .children(
                            status
                                .filter(|s| !s.is_empty())
                                .map(|s| crate::hub::meetings::list::muted(s, &c)),
                        )
                        .child(div().flex_1().min_h_0().children(body)),
                )
            })
            .children(note)
    }
}

fn claims_n(n: usize) -> String {
    format!("{n} claim{}", if n == 1 { "" } else { "s" })
}
