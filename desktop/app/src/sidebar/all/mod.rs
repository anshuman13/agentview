// All chats: one page that finds any chat by its name or by what was said in it, also an archived one, and restores or
// deletes archived ones, one or several at once.
pub mod rules;
mod view;

use std::collections::BTreeMap;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::rules::Mark;
use super::sessions::last_used;
use super::{Page, Sidebar, live_of};
use crate::chat::sought;
use crate::format::plural;
use crate::net::{Api, MessageHit};
use crate::page_text::PageText;
use crate::shell::history::{Spot, Top};
use crate::sidebar::RowState;
use rules::{Chat, Filter};

// From this many letters a search also looks in what was said, once you stop typing.
const MIN_LETTERS: usize = 3;
const TYPED: Duration = Duration::from_millis(300);
// How long a note stands that says what was done.
const NOTE_FOR: Duration = Duration::from_secs(6);

// Where the search in what was said is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Said {
    Rest,
    Asking,
    Failed,
}

#[derive(Debug, Clone)]
enum Deed {
    Restore(Vec<String>),
    // Without `ids` every archived chat. `agreed` are the chats with unmerged work you said may go too.
    Delete {
        ids: Option<Vec<String>>,
        agreed: Option<Vec<String>>,
    },
}

// Delete for good, waiting for your answer.
struct Question {
    ids: Option<Vec<String>>,
    unmerged: Vec<String>,
}

struct Note {
    text: String,
    // What failed, for Retry.
    failed: Option<Deed>,
    _leaves: Option<Task<()>>,
}

pub struct AllChats {
    sidebar: Entity<Sidebar>,
    pub focus: FocusHandle,
    scroll: ScrollHandle,
    pub search: Entity<InputState>,
    filter: Filter,
    // The groups you opened (true) or closed yourself.
    folds: BTreeMap<String, bool>,
    picked: Vec<String>,
    hits: Vec<MessageHit>,
    said: Said,
    question: Option<Question>,
    // What it is doing to the chats now.
    busy: Option<String>,
    note: Option<Note>,
    _asking: Option<Task<()>>,
    _subs: [Subscription; 2],
}

impl AllChats {
    pub fn new(sidebar: Entity<Sidebar>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search chats"));
        Self {
            _subs: [
                cx.observe(&sidebar, |_, sidebar, cx| {
                    if sidebar.read(cx).page == Page::AllChats {
                        cx.notify();
                    }
                }),
                cx.subscribe(&search, |p, _, e: &InputEvent, cx| {
                    if matches!(e, InputEvent::Change) {
                        p.look(cx);
                    }
                }),
            ],
            sidebar,
            focus: cx.focus_handle(),
            scroll: ScrollHandle::new(),
            search,
            filter: Filter::All,
            folds: BTreeMap::new(),
            picked: Vec::new(),
            hits: Vec::new(),
            said: Said::Rest,
            question: None,
            busy: None,
            note: None,
            _asking: None,
        }
    }

    pub fn place(&self) -> Spot {
        Spot::new(&[], Top::of(&self.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, cx: &mut Context<Self>) -> bool {
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    fn api(&self, cx: &App) -> Api {
        self.sidebar.read(cx).store.read(cx).api()
    }

    fn query(&self, cx: &App) -> String {
        self.search.read(cx).value().trim().to_owned()
    }

    // Asks the server which chats have the words. The names show at once.
    fn look(&mut self, cx: &mut Context<Self>) {
        let query = self.query(cx);
        self.picked.clear();
        self.hits.clear();
        cx.notify();
        if query.chars().count() < MIN_LETTERS {
            (self.said, self._asking) = (Said::Rest, None);
            return;
        }
        self.said = Said::Asking;
        let api = self.api(cx);
        self._asking = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(TYPED).await;
            let found = cx.background_spawn(async move { api.search_messages(&query) }).await;
            let _ = this.update(cx, |p, cx| {
                p.said = if found.is_ok() { Said::Rest } else { Said::Failed };
                p.hits = found.unwrap_or_default();
                cx.notify();
            });
        }));
    }

    fn narrow(&mut self, filter: Filter, cx: &mut Context<Self>) {
        self.filter = filter;
        self.picked.clear();
        self.folds.clear();
        Top::default().put(&self.scroll);
        cx.notify();
    }

    fn pick(&mut self, id: &str, cx: &mut Context<Self>) {
        match self.picked.iter().position(|p| p == id) {
            Some(i) => drop(self.picked.remove(i)),
            None => self.picked.push(id.to_owned()),
        }
        cx.notify();
    }

    // The chat, at the line the search found in it.
    fn open(&self, id: &str, cx: &mut Context<Self>) {
        let query = self.query(cx);
        let hit = self
            .hits
            .iter()
            .find(|h| rules::is_of(h, id))
            .filter(|_| !query.is_empty());
        let sought = hit.map(|h| sought(&h.session_id, &query, &h.at));
        self.sidebar.update(cx, |s, cx| {
            s.open_saved(id, cx);
            s.store.update(cx, |s, cx| s.opened_from_all(sought, cx));
        });
    }

    // The chats that show, by the filter and the search.
    fn shown<'a>(&'a self, sidebar: &'a Sidebar, cx: &'a App) -> Vec<Chat<'a>> {
        let live = sidebar.live_rows(cx);
        let listed = |id: &str| sidebar.saved.iter().any(|s| s.session_id == id);
        // The later sessions of a chat are part of its first one.
        let rows = sidebar.saved.iter();
        let rows = rows.filter(|s| !s.parent_id.as_deref().is_some_and(listed));
        let open = rows.map(|s| {
            let of = live_of(&live, &s.session_id);
            Chat {
                id: &s.session_id,
                title: &s.title,
                at: last_used(s, of),
                state: Mark::of(Some(s), of).state,
                archived: false,
                line: None,
            }
        });
        let archived = sidebar.bin.iter().flatten().map(|b| Chat {
            id: &b.session_id,
            title: &b.title,
            at: b.last_modified,
            state: None,
            archived: true,
            line: None,
        });
        rules::found(open.chain(archived).collect(), &self.hits, &self.query(cx), self.filter)
    }

    fn run(&mut self, deed: Deed, cx: &mut Context<Self>) {
        self.note = None;
        match deed {
            Deed::Restore(ids) => self.restore(ids, cx),
            Deed::Delete { ids, agreed } => self.check(ids, agreed, cx),
        }
    }

    fn restore(&mut self, ids: Vec<String>, cx: &mut Context<Self>) {
        let done = match ids.len() {
            1 => "The chat is back in its project".to_owned(),
            n => format!("{} are back in their projects", plural(n, "chat")),
        };
        self.busy = Some(format!("Restoring {}", plural(ids.len(), "chat")));
        let (deed, gone) = (Deed::Restore(ids.clone()), Some(ids.clone()));
        self.ask(
            cx,
            move |api| api.restore_chats(&ids),
            move |p, answer, cx| p.ended(answer, gone.as_deref(), Some(done), deed, cx),
        );
    }

    // Looks for unmerged work first, so that the question can name it.
    fn check(&mut self, ids: Option<Vec<String>>, agreed: Option<Vec<String>>, cx: &mut Context<Self>) {
        self.busy = Some("Looking for work that is not merged".to_owned());
        let asked = ids.clone();
        self.ask(
            cx,
            move |api| api.unmerged(asked.as_deref()),
            move |p, answer, cx| match answer {
                Ok(unmerged) => {
                    let known = |a: &Vec<String>| unmerged.iter().all(|u| a.contains(u));
                    if agreed.as_ref().is_some_and(known) {
                        p.delete(ids, unmerged, cx);
                    } else {
                        p.question = Some(Question { ids, unmerged });
                    }
                }
                Err(why) => p.say(format!("Not deleted: {why}"), Some(Deed::Delete { ids, agreed }), cx),
            },
        );
    }

    fn delete(&mut self, ids: Option<Vec<String>>, unmerged: Vec<String>, cx: &mut Context<Self>) {
        let count = ids.as_ref().map(Vec::len);
        // Without any left the page itself says so.
        let done = count.map(|n| match n {
            1 => "The chat is deleted".to_owned(),
            n => format!("{} are deleted", plural(n, "chat")),
        });
        self.busy = Some(count.map_or_else(
            || "Deleting all archived chats".to_owned(),
            |n| format!("Deleting {}", plural(n, "chat")),
        ));
        let (asked, too) = (ids.clone(), !unmerged.is_empty());
        self.ask(
            cx,
            move |api| api.delete_chats(asked.as_deref(), too),
            move |p, answer, cx| {
                let gone = ids.clone();
                let agreed = Some(unmerged);
                p.ended(answer, gone.as_deref(), done, Deed::Delete { ids, agreed }, cx);
            },
        );
    }

    // The chats are archived no longer, or the page says why with Retry. The list is read again either way: a part of
    // them can be done.
    fn ended(
        &mut self,
        answer: Result<(), String>,
        ids: Option<&[String]>,
        done: Option<String>,
        deed: Deed,
        cx: &mut Context<Self>,
    ) {
        let ok = answer.is_ok();
        self.sidebar.update(cx, |s, cx| {
            if ok {
                s.unlist(ids);
            }
            s.edited(cx);
        });
        match answer {
            Ok(()) => {
                self.picked.clear();
                if let Some(done) = done {
                    self.say(done, None, cx);
                }
            }
            Err(why) => self.say(why, Some(deed), cx),
        }
    }

    // Asks the server off the foreground thread.
    fn ask<T: Send + 'static>(
        &self,
        cx: &mut Context<Self>,
        ask: impl FnOnce(Api) -> T + Send + 'static,
        then: impl FnOnce(&mut Self, T, &mut Context<Self>) + 'static,
    ) {
        let api = self.api(cx);
        cx.notify();
        cx.spawn(async move |this, cx| {
            let answer = cx.background_spawn(async move { ask(api) }).await;
            let _ = this.update(cx, |p, cx| {
                p.busy = None;
                then(p, answer, cx);
                cx.notify();
            });
        })
        .detach();
    }

    // What failed stays until it is closed or tried again.
    fn say(&mut self, text: String, failed: Option<Deed>, cx: &mut Context<Self>) {
        let leaves = failed.is_none().then(|| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(NOTE_FOR).await;
                let _ = this.update(cx, |p, cx| {
                    p.note = None;
                    cx.notify();
                });
            })
        });
        self.note = Some(Note {
            text,
            failed,
            _leaves: leaves,
        });
        cx.notify();
    }

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let line = |c: &Chat| {
            let state = if c.archived {
                "Archived"
            } else {
                c.state.map_or("", RowState::says)
            };
            [c.title, c.id, state, c.line.unwrap_or_default()].join(" | ")
        };
        PageText::new("All chats")
            .on(self.filter.label())
            .fact("Search", self.query(cx))
            .fact("Picked", self.picked.join(", "))
            .list("Chats", self.shown(self.sidebar.read(cx), cx).iter().map(line))
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let sidebar = self.sidebar.read(cx);
        if sidebar.page != Page::AllChats {
            return Value::Null;
        }
        json!({
            "filter": self.filter.label(),
            "query": self.query(cx),
            "rows": self.shown(sidebar, cx).iter().map(|c| c.id).collect::<Vec<_>>(),
            "picked": self.picked,
            "question": self.question.as_ref().map(|q| rules::question(q.ids.as_ref().map(Vec::len), &q.unmerged)),
            "busy": self.busy,
            "note": self.note.as_ref().map(|n| &n.text),
        })
    }
}
