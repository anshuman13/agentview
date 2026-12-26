// The Library (wiki) over the hub copy: the index (search, the pages changed last, sections, Needs a look, Ask,
// archived pages), a page (propose, pending proposals, claims by heading with their edits, Older), and Review (one
// claim at a time by the keys, or picked ones together). Escape goes back; the last edit can be undone.
mod acts;
pub mod claims;
pub mod desk;
pub(crate) mod index;
pub(crate) mod never_store;
mod page;
mod review;
pub mod rules;
#[cfg(test)]
pub mod tests;

use std::collections::HashSet;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde_json::{Value, json};

use super::Hub;
use super::long::LongList;
use super::memo::Memo;
use super::memory::OpenSession;
use super::rows::{deleted, key};
use super::undo::Change;
use crate::held::{Field, Unsaved};
use crate::page_text::{self, PageText};
use crate::shell::history::{Spot, Top};
use crate::theme::Rest;
use crate::theme::tokens;
use crate::theme::{keys, kit};
use crate::time::now_ms;
use claims::{is_old, state};
use desk::Desk;
use index::{Hits, Library};
use never_store::never_store;
use page::PageData;
use rules::{page_of, page_title};

actions!(wiki, [Back, NextClaim, PrevClaim, OpenClaim, Approve, Reject, Skip]);

const CONTEXT: &str = "Wiki";
// A page and Review have a cursor of their own over their claims.
const PAGE: &str = "WikiPage";
const REVIEW: &str = "WikiReview";
const PAGE_ONLY: &str = "WikiPage && !Input";
const REVIEW_ONLY: &str = "WikiReview && !Input";
// Above each part of a page and of Review.
const GAP: Pixels = tokens::SPACE_16;

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("escape", Back, Some(CONTEXT)),
        KeyBinding::new("down", NextClaim, Some(PAGE_ONLY)),
        KeyBinding::new("up", PrevClaim, Some(PAGE_ONLY)),
        KeyBinding::new("enter", OpenClaim, Some(PAGE_ONLY)),
        KeyBinding::new("down", NextClaim, Some(REVIEW_ONLY)),
        KeyBinding::new("up", PrevClaim, Some(REVIEW_ONLY)),
        KeyBinding::new("enter", OpenClaim, Some(REVIEW_ONLY)),
        KeyBinding::new("a", Approve, Some(REVIEW_ONLY)),
        KeyBinding::new("r", Reject, Some(REVIEW_ONLY)),
        KeyBinding::new("s", Skip, Some(REVIEW_ONLY)),
    ]);
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum View {
    Index,
    // A page by its id.
    Page(String),
    Review,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Sheet {
    Ask,
    Archived,
}

// Asks a new chat the question with the wiki's claims; the shell sends it and shows the chat.
#[derive(Clone)]
pub struct AskChat {
    pub text: String,
    pub profile: String,
    // Kept by the page over a failed send; without one the store keeps it by the text.
    pub id: Option<String>,
}

// Shows a claim without a page on the Memory page, by its row key.
pub struct OpenMemory(pub String);

pub struct Wiki {
    hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub view: View,
    pub search: Entity<InputState>,
    new_page: Field<InputState>,
    adding: bool,
    sheet: Option<Sheet>,
    ask: Field<InputState>,
    asking: bool,
    // The field whose question is on its way to a chat.
    sending: Option<String>,
    draft: Field<InputState>,
    drafting: bool,
    desk: Desk,
    // The claim of the open page the keys act on, and that of Review, which stays while its page is open.
    cursor: Option<String>,
    review_at: Option<String>,
    // The claim decided on last in Review, which Undo goes back to.
    decided: Option<String>,
    // The one after it came up just now.
    rest: Rest,
    // The sections that show all their pages.
    open_sections: HashSet<String>,
    // A search shows every claim it found.
    all_hits: bool,
    older_open: bool,
    look_open: bool,
    all_stale: bool,
    all_drift: bool,
    filter: String,
    picked: HashSet<String>,
    reasons: bool,
    // The open page was opened from Review, so back goes there.
    from_review: bool,
    // The rows of the view that shows.
    list: LongList,
    // Where the index was scrolled to when a page opened from it.
    index_at: Top,
    library: Memo<(u64, i64), Library>,
    hits: Memo<(u64, String, bool), Hits>,
    page_data: Memo<((u64, i64), String), PageData>,
    review: Memo<(u64, String), rules::ReviewList>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<AskChat> for Wiki {}
impl EventEmitter<OpenMemory> for Wiki {}
impl EventEmitter<OpenSession> for Wiki {}

impl Wiki {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search pages and claims"));
        let new_page = cx.new(|cx| InputState::new(window, cx).placeholder("Page title"));
        let ask = cx.new(|cx| InputState::new(window, cx).placeholder("Ask the Library"));
        let draft = cx.new(|cx| InputState::new(window, cx).placeholder("New claim (Enter to save)"));
        let desk = Desk::new(hub.clone(), "What is wrong or out of date?", window, cx);
        let subs = vec![
            cx.observe_in(&hub, window, |w, _, window, cx| {
                w.desk.follow(window, cx);
                cx.notify();
            }),
            cx.subscribe(&search, |w, _, ev: &InputEvent, cx| {
                if let InputEvent::Change = ev {
                    w.all_hits = false;
                    w.list.top();
                    cx.notify();
                }
            }),
            cx.subscribe_in(&new_page, window, |w, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } | InputEvent::Blur => w.create_page(window, cx),
                _ => {}
            }),
            cx.subscribe(&ask, |w, _, ev: &InputEvent, cx| match ev {
                InputEvent::PressEnter { .. } => w.send_ask(cx),
                InputEvent::Blur => w.stash(cx),
                _ => {}
            }),
            cx.subscribe_in(&draft, window, |w, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => w.save_draft(window, cx),
                InputEvent::Blur => w.stash(cx),
                _ => {}
            }),
            cx.subscribe_in(&desk.edit.input, window, |w, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::PressEnter { .. } => w.save_edit(window, cx),
                InputEvent::Blur => w.stash(cx),
                _ => {}
            }),
        ];
        Self {
            hub,
            focus: cx.focus_handle(),
            view: View::Index,
            search,
            new_page: Field::new(new_page),
            adding: false,
            sheet: None,
            ask: Field::new(ask),
            asking: false,
            sending: None,
            draft: Field::new(draft),
            drafting: false,
            desk,
            cursor: None,
            review_at: None,
            decided: None,
            rest: Rest::default(),
            open_sections: HashSet::new(),
            all_hits: false,
            older_open: false,
            look_open: false,
            all_stale: false,
            all_drift: false,
            filter: "all".into(),
            picked: HashSet::new(),
            reasons: false,
            from_review: false,
            list: LongList::default(),
            index_at: Top::default(),
            library: Memo::default(),
            hits: Memo::default(),
            page_data: Memo::default(),
            review: Memo::default(),
            _subs: subs,
        }
    }

    fn rows<'a>(&self, table: &str, cx: &'a App) -> &'a [Row] {
        self.hub.read(cx).rows(table)
    }

    fn query(&self, cx: &App) -> String {
        self.search.read(cx).value().trim().to_string()
    }

    // The shown page: a live, proposed or retired one.
    pub fn page(&self, id: &str, cx: &App) -> Option<Row> {
        self.rows("pages", cx)
            .iter()
            .find(|p| text(p, "id") == id && !deleted(p) && state(p) != Some("rejected"))
            .cloned()
    }

    // Keeps what is typed in the open fields, for when they are left and when the app quits.
    pub fn stash(&self, cx: &mut App) {
        for field in [&self.new_page, &self.ask, &self.draft, &self.desk.edit] {
            field.stash(cx);
        }
    }

    // Escape closes every open field and gives up the text of the one it is pressed in.
    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for field in [&mut self.new_page, &mut self.ask, &mut self.draft, &mut self.desk.edit] {
            field.escape(window, cx);
        }
        self.back(window, cx);
    }

    fn page_key(&self) -> String {
        match &self.view {
            View::Page(id) => format!("page:{id}"),
            View::Index | View::Review => "wiki".into(),
        }
    }

    pub fn go(&mut self, view: View, window: &mut Window, cx: &mut Context<Self>) {
        self.stash(cx);
        self.leave_index(window, cx);
        self.view = view;
        if self.view == View::Index && self.sheet == Some(Sheet::Ask) {
            self.fill_ask(window, cx);
        }
        self.drafting = false;
        self.asking = false;
        self.desk.close();
        self.cursor = None;
        self.older_open = false;
        self.reasons = false;
        self.from_review = false;
        self.picked.clear();
        self.list.top();
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn leave_index(&mut self, window: &Window, cx: &App) {
        if self.view == View::Index {
            self.index_at = self.list.at();
            keys::leave(CONTEXT, window, cx);
        }
    }

    pub fn open(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.go(View::Page(id.to_string()), window, cx);
    }

    // The claim where it lives: on its page, or on the Memory page.
    fn open_claim(&mut self, f: &Row, window: &mut Window, cx: &mut Context<Self>) {
        match page_of(f) {
            Some(id) => {
                self.open(id, window, cx);
                self.older_open = is_old(f, now_ms());
                self.cursor = Some(key(f));
                self.list.ask();
            }
            None => {
                self.leave_index(window, cx);
                cx.emit(OpenMemory(key(f)));
            }
        }
    }

    pub fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.stash(cx);
        if self.desk.is_open() || self.drafting || self.asking {
            self.desk.close();
            self.drafting = false;
            self.asking = false;
            self.focus.focus(window, cx);
            cx.notify();
        } else if self.view != View::Index {
            let to = if self.from_review { View::Review } else { View::Index };
            self.go(to, window, cx);
            if self.view == View::Index {
                self.list.put(self.index_at);
                keys::again(CONTEXT, window, cx);
            }
        } else if self.sheet.is_some() || self.adding {
            self.sheet = None;
            self.adding = false;
            cx.notify();
        } else if !self.query(cx).is_empty() {
            self.search.update(cx, |i, cx| i.set_value("", window, cx));
        }
    }

    fn step(&mut self, down: bool, cx: &mut Context<Self>) {
        if self.view == View::Review {
            let order = self.review_order(cx);
            let at = self.review_focus(&order);
            self.review_at = rules::step_claim(&order, at.as_deref(), down);
        } else if let View::Page(id) = &self.view {
            let order = self.page_order(id, cx);
            self.cursor = rules::step_claim(&order, self.cursor.as_deref(), down);
        }
        self.list.ask();
        cx.notify();
    }

    // Enter: in Review the claim's page, on a page its first act, which is Edit, or Approve on a proposal.
    fn open_key(&mut self, _: &OpenClaim, window: &mut Window, cx: &mut Context<Self>) {
        let at = if self.view == View::Review {
            self.review_focus(&self.review_order(cx))
        } else {
            self.cursor.clone()
        };
        let Some(f) = at.and_then(|k| self.desk.find(&k, cx)) else {
            return;
        };
        if self.view == View::Review {
            self.open_from_review(&f, window, cx);
        } else if state(&f) == Some("proposed") {
            self.decide(std::slice::from_ref(&f), true, None, cx);
        } else {
            self.start_edit(&f, false, window, cx);
        }
    }

    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        self.escape(window, cx);
    }

    pub fn set_query(&mut self, q: String, window: &mut Window, cx: &mut Context<Self>) {
        self.search.update(cx, |i, cx| i.set_value(q, window, cx));
        cx.notify();
    }

    fn say(&mut self, text: impl Into<String>, undo: Vec<Change>, cx: &mut Context<Self>) {
        self.desk.note.say(text, undo);
        cx.notify();
    }

    fn write(&mut self, table: &'static str, row: &Row, patch: Value, cx: &mut Context<Self>) {
        let (row, patch) = (row.clone(), patch.as_object().cloned().unwrap_or_default());
        self.hub.update(cx, |h, cx| h.edit_row(table, row, patch, cx));
    }

    // Does something to a claim and shows what the note says of it.
    fn act(&mut self, cx: &mut Context<Self>, f: impl FnOnce(&mut Desk, &mut App)) {
        f(&mut self.desk, cx);
        cx.notify();
    }

    fn start_edit(&mut self, f: &Row, contest: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.stash(cx);
        self.act(cx, |d, cx| d.start_edit(f, contest, window, cx));
    }

    fn save_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.desk.save_edit(window, cx) {
            self.focus.focus(window, cx);
        }
        cx.notify();
    }

    fn create_page(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.adding {
            return;
        }
        self.adding = false;
        let title = self.new_page.text(cx).trim().to_string();
        self.new_page.clear(window, cx);
        if title.is_empty() {
            cx.notify();
            return;
        }
        let sort = rules::next_sort(&rules::sections(self.rows("pages", cx)));
        let page = rules::new_page(uuid::Uuid::new_v4().to_string(), &title, sort, "work", now_ms());
        let id = text(&page, "id").to_string();
        self.write("pages", &page, json!({}), cx);
        self.open(&id, window, cx);
    }

    pub fn start_adding(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.adding = true;
        self.new_page.fill("wiki:page".into(), "", window, cx);
        self.new_page.input.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn start_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.stash(cx);
        self.drafting = true;
        self.draft.fill(format!("{}:claim", self.page_key()), "", window, cx);
        self.draft.input.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    // Proposes the draft on the open page.
    fn save_draft(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let View::Page(id) = self.view.clone() else { return };
        let Some(page) = self.page(&id, cx) else { return };
        let body = self.draft.text(cx).trim().to_string();
        if let Some(kind) = never_store(&body) {
            return self.say(format!("Not saved: it contains {kind}"), Vec::new(), cx);
        }
        self.draft.clear(window, cx);
        self.drafting = false;
        self.focus.focus(window, cx);
        if body.is_empty() {
            cx.notify();
            return;
        }
        let new_id = uuid::Uuid::new_v4().to_string();
        let fact = rules::new_fact(new_id, &body, Some(&id), text(&page, "profile"), now_ms());
        self.act(cx, |d, cx| {
            d.edit_one("facts", &fact, json!({}), json!({ "deleted": 1 }), "Claim proposed", cx);
        });
    }

    fn cite(&mut self, f: &Row, page: &str, cx: &mut Context<Self>) {
        let body = rules::claim_cite(f, page, |at| crate::time::when(at, now_ms()));
        cx.write_to_clipboard(ClipboardItem::new_string(body));
        self.say("Claim copied", Vec::new(), cx);
    }

    fn archive(&mut self, page: &Row, window: &mut Window, cx: &mut Context<Self>) {
        let done = format!("Archived {}", page_title(page));
        self.act(cx, |d, cx| {
            d.edit_one(
                "pages",
                page,
                json!({ "state": "retired" }),
                json!({ "state": null }),
                done,
                cx,
            );
        });
        // The index keeps its place when a row in it is archived.
        if self.view != View::Index {
            self.go(View::Index, window, cx);
        }
    }

    // Each page and the Library's own Ask have their own question.
    fn fill_ask(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.stash(cx);
        self.ask.fill(format!("{}:ask", self.page_key()), "", window, cx);
    }

    fn start_ask(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.asking = true;
        self.fill_ask(window, cx);
        self.ask.input.update(cx, |i, cx| i.focus(window, cx));
        cx.notify();
    }

    fn send_ask(&mut self, cx: &mut Context<Self>) {
        let q = self.ask.text(cx).trim().to_string();
        if q.is_empty() || self.sending.is_some() {
            return;
        }
        self.sending = Some(self.ask.key().to_string());
        let page = match &self.view {
            View::Page(id) => Some(id.clone()),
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
        let from = self.sending.take().unwrap_or_default();
        if let Err(e) = sent {
            return self.say(e, Vec::new(), cx);
        }
        Unsaved::forget(&from, cx);
        // Another page's question may be in the field by now.
        if self.ask.key() == from {
            self.ask.clear(window, cx);
            self.asking = false;
            if self.sheet == Some(Sheet::Ask) {
                self.sheet = None;
            }
        }
        cx.notify();
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        let top = self.list.at();
        match &self.view {
            View::Index => Spot::new(&[], top),
            View::Page(id) => Spot::new(&["page", id], top),
            View::Review => Spot::new(&["review"], top),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let view = match spot.parts().as_slice() {
            [] => View::Index,
            ["page", id] if self.page(id, cx).is_some() => View::Page((*id).to_owned()),
            ["review"] => View::Review,
            _ => return false,
        };
        if self.view != view {
            self.go(view, window, cx);
        }
        self.list.put(spot.top);
        if self.view == View::Index {
            keys::again(CONTEXT, window, cx);
        }
        cx.notify();
        true
    }

    // What a chat reads of it: the open page or Review, else the pages that show.
    pub fn page_text(&self, cx: &App) -> PageText {
        let (pages, facts) = (self.rows("pages", cx), self.rows("facts", cx));
        let page = PageText::new("Library");
        let claim = |f: &Row| format!("{} ({})", text(f, "text"), page_text::ids(f));
        match &self.view {
            View::Page(id) => {
                let Some(row) = self.page(id, cx) else { return page };
                let mut page = page
                    .on(&page_title(&row))
                    .line(page_text::ids(&row))
                    .fact("Summary", text(&row, "summary"));
                if let Some(on) = facts.iter().find(|f| Some(key(f)) == self.cursor) {
                    page = page.fact("Selected claim", claim(on));
                }
                for g in rules::page_claims(facts, Some(id), now_ms()) {
                    page = page.list(&g.heading, g.claims.iter().map(|c| claim(&c.fact)));
                }
                page
            }
            View::Review => {
                let list = rules::review_list(pages, facts, &self.filter);
                let page = page.on("Review");
                let sections = list.sections.iter();
                sections.fold(page, |page, s| page.list(&s.title, s.claims.iter().map(claim)))
            }
            View::Index => {
                let q = self.query(cx);
                let line = |p: &Row| format!("{} ({})", page_title(p), page_text::ids(p));
                if q.is_empty() {
                    let sections = rules::sections(pages);
                    return sections
                        .iter()
                        .fold(page, |page, (name, ps)| page.list(name, ps.iter().map(&line)));
                }
                let (found, claims) = rules::search_wiki(pages, facts, &q);
                page.fact("Search", &q)
                    .list("Pages", found.iter().map(|p| line(p)))
                    .list("Claims", claims.iter().map(|f| claim(f)))
            }
        }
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
                        "toReview": rules::page_proposals(facts).len(),
                        "sections": rules::sections(pages).iter().map(|(n, ps)| json!({
                            "name": n, "pages": ps.iter().map(page_title).collect::<Vec<_>>(),
                        })).collect::<Vec<_>>(),
                        "stale": index::stale_on_pages(facts, pages, self.rows("meetings", cx), now).len(),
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
                let pid = Some(id.as_str());
                json!({
                    "kind": "page",
                    "id": id,
                    "title": self.page(id, cx).map(|p| page_title(&p)),
                    "groups": rules::page_claims(facts, pid, now).iter().map(|g| json!({
                        "heading": g.heading,
                        "claims": g.claims.iter().map(|c| text(&c.fact, "text")).collect::<Vec<_>>(),
                    })).collect::<Vec<_>>(),
                    "at": self.cursor,
                    "pending": rules::proposals(facts).iter().filter(|f| page_of(f) == pid).count(),
                    "older": rules::older_claims(facts, pid, now).len(),
                    "drafting": self.drafting,
                    "editing": self.desk.editing,
                    "contesting": self.desk.contesting,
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
                    "at": self.review_focus(&self.review_order(cx)),
                    "picked": self.picked.len(),
                })
            }
        };
        let clash = self
            .desk
            .edited(cx)
            .is_some_and(|(_, row)| self.desk.edit.clash(&row, cx));
        json!({
            "view": view, "query": self.query(cx), "note": self.desk.note.text, "undo": self.desk.note.can_undo(),
            "typed": { "page": self.new_page.text(cx), "ask": self.ask.text(cx),
                "claim": self.draft.text(cx), "edit": self.desk.edit.text(cx) },
            "clash": clash,
        })
    }

    fn close_note(&mut self, undo: bool, cx: &mut Context<Self>) {
        if undo && let Some(k) = self.decided.take() {
            self.review_at = Some(k);
        }
        self.act(cx, |d, cx| d.close_note(undo, cx));
    }

    // What the shown Undo does, for ⌘Z.
    pub fn undo_last(&mut self, cx: &mut Context<Self>) {
        if self.desk.note.can_undo() {
            self.close_note(true, cx);
        }
    }

    // What the last action did, with its Undo.
    fn note_el(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = crate::theme::Theme::of(cx).c;
        let close = cx.listener(|w, undo: &bool, _, cx| w.close_note(*undo, cx));
        self.desk.note.el("wiki-note", close, &c)
    }
}

impl Render for Wiki {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let body = match self.view.clone() {
            View::Index => self.index_el(cx),
            View::Page(id) => self.page_el(&id, cx),
            View::Review => self.review_el(cx),
        };
        // Review keeps it above its bar.
        let note = (self.view != View::Review).then(|| self.note_el(cx)).flatten();
        let root = div().id("wiki");
        let own = |name: &'static str| {
            let mut keys = KeyContext::default();
            keys.add(CONTEXT);
            keys.add(name);
            keys
        };
        let root = match self.view {
            View::Index => keys::over(root, CONTEXT, None),
            View::Page(_) => root.key_context(own(PAGE)),
            View::Review => root
                .key_context(own(REVIEW))
                .on_action(cx.listener(Self::approve_key))
                .on_action(cx.listener(Self::reject_key))
                .on_action(cx.listener(Self::skip_key)),
        };
        root.on_action(cx.listener(|w, _: &NextClaim, _, cx| w.step(true, cx)))
            .on_action(cx.listener(|w, _: &PrevClaim, _, cx| w.step(false, cx)))
            .on_action(cx.listener(Self::open_key))
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back_key))
            .on_action(cx.listener(|w, _: &gpui_kit::component::input::Escape, window, cx| w.escape(window, cx)))
            .size_full()
            .child(kit::noted(body, note))
    }
}
