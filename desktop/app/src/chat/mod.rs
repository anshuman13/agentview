// The open chat's transcript: a virtualized list of its events, pinned to the bottom while there, paging older
// events in at the top. Under it, over the box: what the agent asks, what runs and what waits.
mod above;
mod archived;
mod build;
pub(crate) mod changes;
mod composer;
mod find;
pub(crate) mod findings;
mod fitted;
mod full;
pub(crate) mod head;
pub mod later;
mod next;
mod running;
mod start;
pub(crate) mod transcript;
mod voice;
mod waiting;
mod work;

pub use build::{Build, Stand, names_task, plain_name};
pub use composer::ask::{Allow, AlwaysAllow, Deny};
pub use composer::pending::{Reply, answered_line, answers, asked, changes, decided_line, read_first, sends_on_click};
pub use composer::{Composer, OpenMore, Picked, message, not_attached, pasted, read_picked};
pub(crate) use transcript::found::sought;
pub use transcript::paging::{PageDown, PageUp, ToLatest, init};
pub use transcript::rows::{Kind, Row, line_count, plan, rows, step_label};
pub(crate) use transcript::timeline::markdown;

use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use gpui_kit::component::ElementExt;
use gpui_kit::component::message_scroller::{MessageScroller, MessageScrollerState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use archived::Bringing;
use build::{BuildLine, BuildPage, Layout, Room, lines};
use changes::Changes;
use composer::ask::{AskCard, Asks};
use find::{Find, FindPage};
use findings::Findings;
use fitted::Fitted;
pub use head::permission;
use running::Running;
use start::Start;
pub use start::rules::permitted;
use transcript::found::Lit;
use transcript::go_back::GoingBack;
use transcript::learned::LearnedLine;
use transcript::marked::Marked;
use transcript::place::{Places, Seek, lasting_id};
use transcript::row::RowView;
use transcript::undone::BringingBack;
use transcript::used::Used;
use waiting::page::WaitingPage;
use waiting::{Ask, ShowAll, TakenBack, Waiting};
use work::AllWork;

use crate::design::step::DesignStep;
use crate::design::step::cards::card;
use crate::design::step::rules::{Card, chat_width};
use crate::hub::Hub;
use crate::hub::board::pictures::Pictures;
use crate::hub::setup::Setup;
use crate::hub::wiki::OpenMemory;
use crate::net::SavedSession;
use crate::page_picture;
use crate::page_text::PageText;
use crate::protocol::{ClientMessage, PendingRequest};
use crate::shell::frames;
use crate::shell::wake::{self, Ticking};
use crate::store::{Changed, Chats, Drafts, Sought, Store};
use crate::theme::{Colors, Theme, kit, tokens};
use crate::time::now_ms;

// Longest tool input or result text an open tool row shows.
const DETAIL_MAX: usize = 4000;

// What the rows show of the session: whether it runs, its agent, its folder, its newest plan, and whether a reply can
// go on in a new chat or go back.
type Shown = (bool, Option<String>, Option<String>, Option<String>, (bool, bool));

pub struct Transcript {
    store: Entity<Store>,
    drafts: Entity<Drafts>,
    scroller: Entity<MessageScrollerState>,
    pub composer: Entity<Composer>,
    box_: Fitted<Composer>,
    // What stands under the box of a new chat.
    pub start: Entity<Start>,
    // Drawn by Home.
    pub setup: Entity<Setup>,
    working: Entity<Working>,
    build: Entity<Build>,
    build_line: Fitted<BuildLine>,
    // Its build on the engine, or a plan: a page that has the chat beside it.
    page: Entity<BuildPage>,
    // The design of its build, beside the chat, and the card of each version under the row it came after.
    pub design: Entity<DesignStep>,
    cards: HashMap<String, Vec<Card>>,
    // The design was on show when it was last looked at.
    designs: bool,
    running: Fitted<Running>,
    waiting: Fitted<Waiting>,
    // All that waits, in the place of the conversation.
    waiting_page: Entity<WaitingPage>,
    // All its agents, commands and side chats, in the same place.
    work: Entity<AllWork>,
    // The changes of a turn, in the same place, and whether they were open.
    changes: Entity<Changes>,
    looked: bool,
    // What its last review found, in the same place.
    findings: Entity<Findings>,
    // What the newest turn taught Memory, once the hub is there.
    learned: Option<Fitted<LearnedLine>>,
    // The row it stands under, by its key.
    learned_under: Option<String>,
    hub: Option<Entity<Hub>>,
    // The memories an answer used, while they show.
    used: Option<(Entity<Used>, Subscription)>,
    // The width the shell gives the chat and its build's list, and what of it the chat has: the heights of its rows and
    // box belong to that.
    pub room: Pixels,
    wide: Pixels,
    // How much of the list shows.
    tall: Rc<Cell<Pixels>>,
    rows: Vec<Row>,
    // When the event of each row was, and the day that begins there.
    ats: Vec<i64>,
    days: HashMap<String, String>,
    // The rows drawn so far, by key.
    views: HashMap<String, Fitted<RowView>>,
    // Of the sketches the chats opened.
    pictures: Entity<Pictures>,
    chat: String,
    shown: Shown,
    // Steps and folds shown open.
    open: HashSet<String>,
    // The row whose opening stopped the list from following its end.
    held: Option<String>,
    // A row opened or closed: whether the list is at its end is known once it has laid out.
    resized: bool,
    // Where each chat of this session was left.
    places: Places,
    // The open chat's lasting id, and its save to come.
    session: String,
    saving: Option<Task<()>>,
    // When it was left at its end, until it opens.
    opens: Option<i64>,
    // What its last turn finished, under the reply.
    finished: Rc<[String]>,
    // The row the open chat goes back to, until it is on screen.
    seek: Option<Seek>,
    // What a search found in the open chat, until its message is loaded, and the row that stands out for it.
    sought: Option<Sought>,
    lit: Option<Lit>,
    // The archived chat you restore, and the keys while no box is there.
    bringing: Option<Bringing>,
    foot_keys: FocusHandle,
    // The error that has Retry, and the last one Retry was clicked on.
    retry: Option<String>,
    retried: Option<String>,
    // The agent's open requests.
    asks: Asks,
    // The line for older events that did not load, over the first row.
    unpaged: Option<String>,
    // The same under the last row of an older part.
    unpaged_later: Option<String>,
    // Every message with the words you look for, in the place of the conversation, and the bar at one of them.
    find: Entity<FindPage>,
    // On its way to one of them.
    going: Option<Task<()>>,
    going_back: Option<GoingBack>,
    bringing_back: Option<BringingBack>,
    marked: Marked,
    // Saved chats, read on each chat switch for the "Started from" line.
    saved: Vec<SavedSession>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<OpenMemory> for Transcript {}

impl Transcript {
    pub fn new(store: Entity<Store>, drafts: Entity<Drafts>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let scroller = cx.new(|cx| MessageScrollerState::new(0, cx));
        let design = cx.new(|cx| DesignStep::new(store.clone(), window, cx));
        let composer = cx.new(|cx| Composer::new(store.clone(), drafts.clone(), design.clone(), window, cx));
        let host = cx.weak_entity();
        let build = cx.new(|cx| Build::new(store.clone(), host, cx));
        let host = cx.weak_entity();
        let page = cx.new(|cx| BuildPage::new(store.clone(), host, window, cx));
        let build_line = cx.new(|cx| BuildLine::new(build.clone(), design.clone(), cx));
        let setup = cx.new(|cx| Setup::new(store.read(cx).api(), window, cx));
        let running = cx.new(|cx| Running::new(store.clone(), drafts.clone(), cx));
        let waiting = cx.new(|cx| Waiting::new(store.clone(), cx));
        let waiting_page = cx.new(|cx| WaitingPage::new(store.clone(), window, cx));
        let work = cx.new(|cx| AllWork::new(store.clone(), window, cx));
        let changes = cx.new(|cx| Changes::new(store.clone(), cx));
        let findings = cx.new(|cx| Findings::new(store.clone(), window, cx));
        let find = cx.new(|cx| FindPage::new(store.clone(), window, cx));
        let subs = vec![
            // They come and go with the build, the work and the messages.
            cx.observe(&build, |t, build, cx| {
                let open = build.read(cx).is_open();
                // Beside the chat there is room for one of them.
                if open && t.design.read(cx).on_show() {
                    t.design.update(cx, |d, cx| d.open(false, cx));
                }
                t.composer.update(cx, |b, cx| b.answers_aside(open, cx));
                cx.notify();
            }),
            cx.observe(&design, |t, design, cx| {
                let shows = design.read(cx).on_show();
                if shows && !std::mem::replace(&mut t.designs, shows) && t.build.read(cx).is_open() {
                    t.build.update(cx, |b, cx| b.toggle(cx));
                }
                t.designs = shows;
                t.place_cards(cx);
                cx.notify();
            }),
            cx.observe(&page, |_, _, cx| cx.notify()),
            cx.observe(&build_line, |_, _, cx| cx.notify()),
            cx.observe(&running, |_, _, cx| cx.notify()),
            cx.observe(&waiting, |_, _, cx| cx.notify()),
            cx.observe(&waiting_page, |_, _, cx| cx.notify()),
            // One page has the place of the conversation.
            cx.observe(&work, |t, work, cx| {
                if work.read(cx).is_open() {
                    if t.waiting_page.read(cx).is_open() {
                        t.waiting_page.update(cx, |p, cx| p.close(cx));
                    }
                    if t.changes.read(cx).is_open() {
                        t.changes.update(cx, |w, cx| w.close(cx));
                    }
                    if t.findings.read(cx).is_open() {
                        t.findings.update(cx, |w, cx| w.close(cx));
                    }
                }
                cx.notify();
            }),
            cx.observe(&findings, |t, findings, cx| {
                if findings.read(cx).is_open() {
                    if t.work.read(cx).is_open() {
                        t.work.update(cx, |w, cx| w.close(cx));
                    }
                    if t.waiting_page.read(cx).is_open() {
                        t.waiting_page.update(cx, |p, cx| p.close(cx));
                    }
                    if t.changes.read(cx).is_open() {
                        t.changes.update(cx, |w, cx| w.close(cx));
                    }
                }
                cx.notify();
            }),
            cx.observe_in(&changes, window, |t, changes, window, cx| {
                let open = changes.read(cx).is_open();
                if open && t.findings.read(cx).is_open() {
                    t.findings.update(cx, |w, cx| w.close(cx));
                }
                if open && t.work.read(cx).is_open() {
                    t.work.update(cx, |w, cx| w.close(cx));
                }
                if open && t.waiting_page.read(cx).is_open() {
                    t.waiting_page.update(cx, |p, cx| p.close(cx));
                }
                // The keys go back to the box.
                if std::mem::replace(&mut t.looked, open) && !open {
                    t.take_keys(window, cx);
                }
                cx.notify();
            }),
            cx.observe(&find, |_, _, cx| cx.notify()),
            cx.subscribe_in(&find, window, |t, _, find: &Find, window, cx| match find {
                Find::Go(to) => t.go_to(to, window, cx),
                Find::Leave => t.leave_find(window, cx),
            }),
            cx.subscribe(&waiting, |t, _, _: &ShowAll, cx| {
                t.work.update(cx, |w, cx| w.close(cx));
                t.changes.update(cx, |w, cx| w.close(cx));
                t.findings.update(cx, |w, cx| w.close(cx));
                t.waiting_page.update(cx, |p, cx| p.show(cx))
            }),
            cx.subscribe_in(&waiting, window, |t, _, back: &TakenBack, window, cx| {
                t.composer.update(cx, |c, cx| c.take_back(&back.0, window, cx));
            }),
            cx.subscribe(&composer, |t, _, ask: &Ask, cx| {
                t.waiting.view.update(cx, |w, cx| w.act(ask.name, &ask.id, cx));
            }),
            cx.subscribe(&store, |t, _, changed: &Changed, cx| t.follow(changed, cx)),
            cx.observe(&scroller, |t, scroller, cx| {
                let part = t.store.read(cx).chats.part.is_some();
                let latest = !part && !scroller.read(cx).is_scrolled_up();
                t.scrolled(latest, cx);
                t.composer.update(cx, |c, cx| c.scrolled(!latest, cx));
                let latest = latest && t.seek.is_none() && t.sought.is_none();
                t.store.update(cx, |s, _| s.chats.at_latest = latest);
                cx.notify();
            }),
        ];
        let mut t = Self {
            working: cx.new(|cx| Working::new(store.clone(), work.clone(), cx)),
            build,
            build_line: Fitted::new(build_line, cx),
            page,
            design,
            cards: HashMap::new(),
            designs: false,
            running: Fitted::new(running, cx),
            waiting: Fitted::new(waiting, cx),
            waiting_page,
            work,
            changes,
            looked: false,
            findings,
            learned: None,
            learned_under: None,
            hub: None,
            used: None,
            store: store.clone(),
            scroller,
            box_: Fitted::new(composer.clone(), cx),
            start: cx.new(|cx| Start::new(store.clone(), composer.clone(), window, cx)),
            composer,
            setup,
            room: px(0.),
            wide: px(0.),
            tall: Rc::default(),
            rows: Vec::new(),
            ats: Vec::new(),
            days: HashMap::new(),
            views: HashMap::new(),
            pictures: cx.new(|_| Pictures::default()),
            chat: String::new(),
            shown: (false, None, None, None, (false, false)),
            open: HashSet::new(),
            held: None,
            resized: false,
            places: Places::open(|name| drafts.read(cx).beside(name)),
            session: String::new(),
            saving: None,
            opens: None,
            finished: Rc::default(),
            seek: None,
            sought: None,
            lit: None,
            bringing: None,
            foot_keys: cx.focus_handle(),
            retry: None,
            retried: None,
            asks: Asks::new(drafts.clone()),
            drafts,
            unpaged: None,
            unpaged_later: None,
            find,
            going: None,
            going_back: None,
            bringing_back: None,
            marked: Marked::new(cx),
            saved: Vec::new(),
            _subs: subs,
        };
        t.sync(&Changed::default(), cx);
        t
    }

    fn empty(&self, cx: &App) -> bool {
        self.store.read(cx).chats.fresh()
    }

    pub fn follow_memory(&mut self, hub: Entity<Hub>, cx: &mut Context<Self>) {
        self.hub = Some(hub.clone());
        let line = cx.new(|cx| LearnedLine::new(&self.store, hub, cx));
        self._subs.push(cx.observe(&line, |t, _, cx| t.place_learned(true, cx)));
        self._subs
            .push(cx.subscribe(&line, |_, _, open: &OpenMemory, cx| cx.emit(OpenMemory(open.0.clone()))));
        self.learned = Some(Fitted::new(line, cx));
    }

    // Does what the Undo on screen does: the answer you gave last, the waiting page, what you did with the memories.
    pub fn undo_last(&self, cx: &mut App) {
        let last = |s: &Store| s.last_held(s.chat_id());
        if let Some(id) = last(self.store.read(cx)) {
            self.store.update(cx, |s, cx| s.take_back(&id, cx));
            return;
        }
        if self.waiting_page.update(cx, WaitingPage::undo) {
            return;
        }
        if let Some(l) = &self.learned {
            l.view.update(cx, |l, cx| l.take_back(cx));
        }
    }

    pub fn learned_state(&self, cx: &App) -> serde_json::Value {
        let line = self.learned.as_ref().map(|l| l.view.read(cx).bridge_state());
        line.unwrap_or_default()
    }

    pub fn row_count(&self) -> usize {
        self.rows.len()
    }

    pub fn above_state(&self, cx: &App) -> serde_json::Value {
        serde_json::json!({
            "build": self.build_line.view.read(cx).bridge_state(),
            "design": self.build_line.view.read(cx).design_state(),
            "running": self.running.view.read(cx).bridge_state(),
            "waiting": self.waiting.view.read(cx).bridge_state(),
            "waitingPage": self.waiting_page.read(cx).bridge_state(cx),
            "allWork": self.work.read(cx).bridge_state(cx),
            "changes": self.changes.read(cx).bridge_state(cx),
            "findings": self.findings.read(cx).bridge_state(),
            "reading": self.asks.cards().any(|card| card.read(cx).reading()),
            "next": next::next(self.store.read(cx)).map(next::title),
            "archived": self.archived_state(cx),
            "found": self.lit_state(cx),
            "back": self.back_state(cx),
            "undone": self.undone_state(cx),
        })
    }

    pub fn build(&self) -> Entity<Build> {
        self.build.clone()
    }

    pub fn build_state(&self, cx: &App) -> serde_json::Value {
        self.build.read(cx).bridge_state(cx)
    }

    // The chat has a plan or a build on the engine, and shows its page.
    pub fn has_page(&self, cx: &App) -> bool {
        self.page.read(cx).shows()
    }

    // The chat shows, and nothing lies over it.
    pub fn set_clear(&self, clear: bool, cx: &mut App) {
        self.page.update(cx, |p, cx| p.set_clear(clear, cx));
    }

    // What a build says in the conversation, None for any other line.
    fn said_by_build(&self, id: &str, text: &str, cx: &App) -> Option<lines::Said> {
        lines::said(id, text, &self.store.read(cx).chats.builds)
    }

    // What a chat reads of the build's page, when it shows.
    pub fn page_text(&self, cx: &App) -> Option<PageText> {
        self.page.read(cx).page_text()
    }

    pub fn page_state(&self, cx: &App) -> serde_json::Value {
        self.page.read(cx).bridge_state(cx)
    }

    // The cards of the open questions.
    fn cards(&self) -> Vec<Entity<AskCard>> {
        self.asks.cards().collect()
    }

    // A new request takes the keys, unless you are typing somewhere. An answered one gives them back to the box.
    fn hand_keys(&self, went: bool, fresh: Option<Entity<AskCard>>, window: &mut Window, cx: &mut Context<Self>) {
        const TYPING: [&str; 3] = ["Input", "Terminal", "PopupMenu"];
        let stack = window.context_stack();
        let typing = stack.iter().any(|c| TYPING.iter().any(|t| c.contains(t)));
        match fresh {
            Some(card) if went || !typing || self.composer.read(cx).idle(window, cx) => {
                card.update(cx, |a, cx| a.take_keys(window, cx));
            }
            _ if went => self.composer.update(cx, |b, cx| b.focus(window, cx)),
            _ => {}
        }
    }

    // For a chat that was opened: an open request gets the keys, or the box.
    pub fn take_keys(&self, window: &mut Window, cx: &mut Context<Self>) {
        let card = self.asks.open(cx);
        let new = self.store.read(cx).fresh().is_some();
        match card.filter(|_| !new) {
            Some(card) => card.update(cx, |a, cx| a.take_keys(window, cx)),
            None if !new && self.is_archived(cx) => self.foot_keys.focus(window, cx),
            None => self.composer.update(cx, |b, cx| b.focus(window, cx)),
        }
    }

    // Puts each version's card under the row it came after, and measures the rows whose cards changed.
    fn place_cards(&mut self, cx: &mut Context<Self>) {
        let store = self.store.clone();
        let chats = &store.read(cx).chats;
        let at = |r: &Row| chats.shown().get(r.event).map_or(i64::MAX, |e| e.at());
        let times: Vec<i64> = self.rows.iter().map(at).collect();
        let whole = chats.before() == 0;
        let mut cards: HashMap<String, Vec<Card>> = HashMap::new();
        for (ix, card) in self.design.read(cx).cards(&times, whole) {
            cards.entry(self.rows[ix].key.clone()).or_default().push(card);
        }
        let old = std::mem::replace(&mut self.cards, cards);
        let moved = |r: &Row| old.get(&r.key) != self.cards.get(&r.key);
        let changed: Vec<usize> = (0..self.rows.len()).filter(|ix| moved(&self.rows[*ix])).collect();
        for ix in changed {
            self.remeasure(ix, cx);
        }
    }

    // Puts what the newest turn taught Memory under the last row, and measures the row it left and the one it came to.
    // One it stays under is measured again when it `changed`.
    fn place_learned(&mut self, changed: bool, cx: &mut Context<Self>) {
        let shows = self.learned.as_ref().is_some_and(|l| l.view.read(cx).shows());
        let under = self.rows.last().filter(|_| shows).map(|r| r.key.clone());
        let old = std::mem::replace(&mut self.learned_under, under.clone());
        if old == under && !changed {
            return;
        }
        let left = old.filter(|k| Some(k) != under.as_ref());
        for key in left.iter().chain(&under) {
            self.measure(key, cx);
        }
        cx.notify();
    }

    // Brings the chat back when its build's page, list or design has its place.
    pub fn uncover(&self, cx: &mut Context<Self>) {
        self.page.update(cx, |p, cx| p.uncover(cx));
        self.design.update(cx, |d, cx| {
            if d.instead && d.on_show() {
                d.open(false, cx);
            }
        });
        self.build.update(cx, |b, cx| {
            if b.instead && b.is_open() {
                b.toggle(cx);
            }
        });
    }

    fn follow(&mut self, changed: &Changed, cx: &mut Context<Self>) {
        let grew = changed.grown.iter().all(|id| self.grow(id, cx));
        // What is said now is not in the older part that shows.
        let store = self.store.read(cx);
        let part = store.chats.part.as_ref().filter(|_| !changed.chat() && !changed.link);
        let away = part.is_some_and(|p| {
            !p.events
                .iter()
                .any(|e| changed.events.iter().any(|id| e.id() == Some(id)))
        });
        if !grew || changed.chat() || changed.link || !(away || changed.events.is_empty()) {
            self.sync(changed, cx);
        }
        self.offer_retry(cx);
        if changed.pending || changed.live || changed.all {
            cx.notify();
        }
    }

    // A reply got longer: only its row changes. False when it has no row yet.
    fn grow(&mut self, id: &str, cx: &mut Context<Self>) -> bool {
        let Some(ix) = self.rows.iter().rposition(|r| r.key == id) else {
            return false;
        };
        let store = self.store.clone();
        let Some(event) = store.read(cx).chats.get(id).cloned() else {
            return false;
        };
        self.rows[ix].grew(&event);
        match self.views.get(id) {
            // It asks for `measure` once its text is parsed.
            Some(row) => row.view.clone().update(cx, |r, cx| r.read(&event, cx)),
            None => self.remeasure(ix, cx),
        }
        true
    }

    fn measure(&mut self, key: &str, cx: &mut Context<Self>) {
        if let Some(ix) = self.rows.iter().rposition(|r| r.key == key) {
            self.remeasure(ix, cx);
        }
    }

    fn remeasure(&mut self, ix: usize, cx: &mut Context<Self>) {
        self.hold_line(cx);
        self.scroller.update(cx, |s, cx| s.remeasure_items(ix..ix + 1, cx));
    }

    // The view of a row, which is made when it is first asked for.
    fn row_view(&mut self, ix: usize, cx: &mut Context<Self>) -> Option<Entity<RowView>> {
        let row = self.rows.get(ix)?;
        if !self.views.contains_key(&row.key) {
            let event = self.store.read(cx).chats.shown().get(row.event).cloned()?;
            let list = cx.weak_entity();
            let view = cx.new(|cx| RowView::new(list, row, &event, &self.chat, &self.pictures, cx));
            self.views.insert(row.key.clone(), Fitted::new(view, cx));
        }
        self.views.get(&row.key).map(|v| v.view.clone())
    }

    fn row(&mut self, ix: usize, cx: &mut Context<Self>) -> AnyElement {
        if self.row_view(ix, cx).is_none() {
            return div().into_any_element();
        }
        let row = &self.rows[ix];
        let view = self.views[&row.key].element(self.wide);
        let learned = self.learned.as_ref();
        let learned = learned.filter(|_| self.learned_under.as_ref() == Some(&row.key));
        let (cards, day) = (self.cards.get(&row.key), self.days.get(&row.key));
        if cards.is_none() && day.is_none() && learned.is_none() {
            return view;
        }
        let c = Theme::of(cx).c;
        let cards = cards.into_iter().flatten().map(|v| card(&self.design, v, &c));
        let day = day.map(|day| transcript::timeline::day_line(day, &c));
        div()
            .children(day)
            .child(view)
            .children(cards)
            .children(learned.map(|l| l.element(self.wide)))
            .into_any_element()
    }

    // Brings the list in line with the held events: a new chat starts over, the same chat splices. The rows of the
    // changed events draw again.
    fn sync(&mut self, changed: &Changed, cx: &mut Context<Self>) {
        let entity = self.store.clone();
        let store = entity.read(cx);
        if !store.chats.settled {
            return;
        }
        let chat = store.chat_id().to_owned();
        let session = &store.chats.session;
        let lasting = lasting_id(session);
        let left = (chat != self.chat).then(|| self.leave(lasting, cx));
        self.session = lasting.to_owned();
        let running = session.running == Some(true);
        let shown = (
            running || running::rules::command(session).is_some(),
            session.provider.clone(),
            session.cwd.clone(),
            build::plan_slug(session),
            (
                transcript::go_back::can_go_on(session),
                transcript::go_back::can_go_back(session),
            ),
        );
        let part = store.chats.part.is_some();
        let new = rows(store.chats.shown(), running && !part, &self.open);
        let unpaged = store.unpaged().map(str::to_owned);
        let unpaged_later = store.unpaged_later().map(str::to_owned);
        let ops = if chat == self.chat {
            plan(&self.rows, &new)
        } else {
            None
        };
        let count = new.len();
        self.hold_line(cx);
        self.scroller.update(cx, |s, cx| match ops {
            Some(ops) => {
                for (range, n) in ops {
                    s.splice(range, n, cx);
                }
            }
            None => s.reset(count, cx),
        });
        if left.is_some() {
            self.held = None;
            self.views.clear();
            self.going = None;
            (self.sought, self.lit) = (None, None);
            self.chat = chat;
            let api = self.store.read(cx).api();
            cx.spawn(async move |this, cx| {
                let Ok(saved) = cx.background_spawn(async move { api.saved_sessions() }).await else {
                    return;
                };
                this.update(cx, |t, cx| {
                    t.saved = saved;
                    cx.notify();
                })
                .ok();
            })
            .detach();
        }
        // Your own message comes into view, also when you had scrolled up.
        let said = new.last().filter(|r| r.sending && left.is_none());
        if said.is_some_and(|r| self.rows.iter().all(|o| o.key != r.key)) {
            self.scroller.update(cx, |s, cx| s.scroll_to_end(cx));
        }
        let first = std::mem::replace(&mut self.unpaged, unpaged) != self.unpaged;
        if first && !self.rows.is_empty() {
            self.remeasure(0, cx);
        }
        let all = std::mem::replace(&mut self.shown, shown) != self.shown || changed.all;
        let old: HashMap<String, Row> = self.rows.drain(..).map(|r| (r.key.clone(), r)).collect();
        self.rows = new;
        let events = entity.read(cx).chats.shown();
        self.ats = self.rows.iter().map(|r| events[r.event].at()).collect();
        let days = transcript::days::days(&self.rows, events, now_ms());
        let ends = !part && !self.shown.0 && self.rows.last().is_some_and(|r| r.kind == Kind::Reply);
        let finished: Rc<[String]> = if ends {
            transcript::fold::finished(&entity.read(cx).chats.events).into()
        } else {
            Rc::default()
        };
        let old_days = std::mem::replace(&mut self.days, days);
        for ix in 0..self.rows.len() {
            let key = &self.rows[ix].key;
            if old_days.get(key) != self.days.get(key) {
                self.remeasure(ix, cx);
            }
        }
        let under = std::mem::replace(&mut self.unpaged_later, unpaged_later) != self.unpaged_later;
        let ended = std::mem::replace(&mut self.finished, finished) != self.finished;
        if (ended || under) && !self.rows.is_empty() {
            self.remeasure(self.rows.len() - 1, cx);
        }
        self.views.retain(|key, _| self.rows.iter().any(|r| r.key == *key));
        let events = entity.read(cx).chats.shown();
        let mut anew = Vec::new();
        for (ix, row) in self.rows.iter().enumerate() {
            let Some(view) = self.views.get(&row.key) else { continue };
            let result = row.result.and_then(|i| events.get(i)?.id());
            let named = |id: &str| changed.events.iter().any(|e| e == id);
            if all
                || (first && ix < 2)
                || named(&row.key)
                || result.is_some_and(named)
                || old.get(&row.key).is_none_or(|o| !o.reads_as(row))
            {
                anew.push((view.view.clone(), events[row.event].clone()));
            }
        }
        for (view, event) in anew {
            view.update(cx, |r, cx| {
                r.read(&event, cx);
                cx.notify();
            });
        }
        self.keep_line(cx);
        self.place_cards(cx);
        self.place_learned(false, cx);
        self.find_line(cx);
        self.land(cx);
        cx.notify();
    }

    fn toggle(&mut self, key: &str, cx: &mut Context<Self>) {
        let opens = !self.open.remove(key);
        if opens {
            self.open.insert(key.to_owned());
        }
        self.in_place(key, opens, cx, |t, cx| {
            t.measure(key, cx);
            if let Some(row) = t.views.get(key) {
                row.view.update(cx, |_, cx| cx.notify());
            }
        });
    }

    fn toggle_fold(&mut self, key: &str, cx: &mut Context<Self>) {
        let Some(fold) = self.rows.iter().find(|r| r.key == key).and_then(|r| r.fold.as_ref()) else {
            return;
        };
        let opens = !fold.open;
        // A run opened while the turn was the newest holds its fold open.
        for id in &fold.hidden {
            self.open.remove(&transcript::fold::fold_key(id));
        }
        self.open.remove(key);
        if opens {
            self.open.insert(key.to_owned());
        }
        self.in_place(key, opens, cx, |t, cx| t.sync(&Changed::default(), cx));
    }

    // Opens or closes a row without moving it: a list at its end would push it up. Closing it follows the end again.
    fn in_place(
        &mut self,
        key: &str,
        opens: bool,
        cx: &mut Context<Self>,
        change: impl FnOnce(&mut Self, &mut Context<Self>),
    ) {
        let scroller = self.scroller.read(cx);
        let (top, follows) = (scroller.logical_scroll_top(), scroller.is_following_tail());
        change(self, cx);
        if opens {
            self.opened_line();
        }
        self.resized = true;
        cx.notify();
        if opens && follows {
            self.held = Some(key.to_owned());
            self.scroller.update(cx, |s, cx| s.scroll_to_offset(top, cx));
        } else if !opens && self.held.as_deref() == Some(key) {
            self.held = None;
            self.scroller.update(cx, |s, cx| s.scroll_to_end(cx));
        }
    }

    // Over the conversation in a narrow window, which has the page of the build in its place otherwise.
    fn back_to_page(&self, c: &Colors, cx: &Context<Self>) -> Div {
        let back = kit::action("chat-to-build", "Back to the build", "arrow-left", c)
            .debug_selector(|| "chat-to-build".into())
            .on_click(cx.listener(|t, _, _, cx| t.page.update(cx, |p, cx| p.leave_talk(cx))));
        div()
            .flex()
            .flex_none()
            .items_center()
            .h(tokens::ROW_H)
            .px(tokens::SPACE_8)
            .child(back)
    }

    fn send(&self, msg: ClientMessage, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| s.send(msg, cx));
    }

    // Over the first row: the older events did not load, with Retry.
    fn unpaged(this: &Entity<Self>, why: &str, cx: &App) -> Div {
        Self::not_loaded("earlier-retry", this, why, Store::load_earlier, cx)
    }

    fn not_loaded(
        id: &'static str,
        this: &Entity<Self>,
        why: &str,
        load: fn(&mut Store, &mut Context<Store>),
        cx: &App,
    ) -> Div {
        let c = Theme::of(cx).c;
        let store = this.read(cx).store.clone();
        let retry = kit::button(id, "Retry", &c).on_click(move |_, _, cx| store.update(cx, load));
        div()
            .px(tokens::SPACE_16)
            .py(tokens::SPACE_8)
            .child(kit::failed(why.to_owned(), Some(retry), &c))
    }
}

fn note(text: String, color: Hsla) -> AnyElement {
    div()
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text)
        .into_any_element()
}

// The line under a running turn, or while a command the chat waits for runs. Its clock ticks each second and redraws this line alone.
// A click opens All work.
struct Working {
    store: Entity<Store>,
    work: Entity<AllWork>,
    tick: Option<Ticking>,
    _sub: Subscription,
}

impl Working {
    fn new(store: Entity<Store>, work: Entity<AllWork>, cx: &mut Context<Self>) -> Self {
        let sub = cx.subscribe(&store, |w: &mut Self, _, changed: &Changed, cx| {
            if changed.chat() {
                w.follow(cx);
            }
        });
        Self {
            store,
            work,
            tick: None,
            _sub: sub,
        }
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let session = &self.store.read(cx).chats.session;
        let running = session.running == Some(true) || running::rules::command(session).is_some();
        if running != self.tick.is_some() {
            self.tick = running.then(|| wake::ticking(cx, |_, cx| cx.notify()));
        }
        cx.notify();
    }
}

impl Render for Working {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("working", cx);
        let chats = &self.store.read(cx).chats;
        // The request says what it waits for.
        let line = chats
            .pending
            .is_empty()
            .then(|| running::now::now_line(&chats.session, &chats.events, now_ms()))
            .flatten();
        let c = &Theme::of(cx).c;
        div()
            .id("working")
            .debug_selector(|| "working".into())
            .px(tokens::SPACE_16)
            .cursor_pointer()
            .on_click(cx.listener(|w, _, window, cx| w.work.update(cx, |w, cx| w.show(window, cx))))
            .children(line.map(|l| transcript::timeline::working(l, c)))
    }
}

// Whether a request can still be open: not once its chat has loaded without it.
fn still_open(chats: &Chats, chat: &str, request: &PendingRequest) -> bool {
    !chats.settled || chats.session.id != chat || chats.asks.iter().any(|(r, _)| r == request)
}

impl Render for Transcript {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if std::mem::take(&mut self.resized) {
            cx.on_next_frame(window, |t, _, cx| {
                t.seek.take_if(|s| s.landed);
                t.scroller.update(cx, |_, cx| cx.notify());
            });
        }
        self.check_line(window, cx);
        let c = Theme::of(cx).c;
        if let Some(starting) = self.store.read(cx).fresh().map(|f| f.starting.clone()) {
            return self.new_page(starting.as_deref(), &c, cx);
        }
        let room = self.room;
        let paged = self.has_page(cx).then(|| {
            self.page.update(cx, |p, _| p.room = room);
            self.page.read(cx).layout()
        });
        // The page of a build shows some of them itself.
        let carded = self.page.read(cx).carded(cx);
        let chats = &self.store.read(cx).chats;
        // One at a time, the oldest first, under the ones you answered while they can be taken back.
        let store = self.store.read(cx);
        let asked = chats.pending.iter().filter(|p| !carded.iter().any(|id| id == p.id()));
        let (given, open): (Vec<_>, Vec<_>) = asked.partition(|p| store.held(p.id()).is_some());
        let behind = open.len().saturating_sub(1);
        let wanted = given.into_iter().chain(open.into_iter().take(1));
        let wanted = wanted.map(|p| (chats.session.id.clone(), p.clone())).collect();
        let store = self.store.clone();
        let went = self.asks.keep(wanted, still_open, &store, window, cx);
        for card in self.asks.cards() {
            card.update(cx, |a, cx| a.stand_before(behind, cx));
        }
        let fresh = self.asks.fresh(cx);
        if went || fresh.is_some() {
            cx.defer_in(window, move |t, window, cx| t.hand_keys(went, fresh, window, cx));
        }
        // What is read whole takes the page's place, with the chat at its right.
        let reads = self.asks.cards().find(|card| card.read(cx).reading());
        let waits = reads.is_none() && self.waiting_page.read(cx).is_open();
        // A page of this file's own is over that of a build.
        let works = reads.is_none() && !waits && self.work.read(cx).is_open();
        let looks = reads.is_none() && !waits && !works && self.changes.read(cx).is_open();
        let found = reads.is_none() && !waits && !works && !looks && self.findings.read(cx).is_open();
        let finds = reads.is_none() && !waits && !works && !looks && !found && self.find.read(cx).is_open();
        let covers = waits || works || looks || found || finds || reads.is_some();
        let paged = match covers {
            true => Some(build::talk_width(f32::from(room)).map_or(Layout::Alone, Layout::Beside)),
            false => paged,
        };
        let read = reads.as_ref().map(Entity::downgrade);
        self.composer
            .update(cx, |b, cx| b.read_beside(read, looks || found, cx));
        // The build's page is drawn again only when it changes itself.
        let page = |w: DefiniteLength| match &reads {
            Some(card) => div().w(w).h_full().flex_none().child(card.clone()).into_any_element(),
            None if waits => div()
                .w(w)
                .h_full()
                .flex_none()
                .child(self.waiting_page.clone())
                .into_any_element(),
            None if works => div()
                .w(w)
                .h_full()
                .flex_none()
                .child(self.work.clone())
                .into_any_element(),
            None if looks => div()
                .w(w)
                .h_full()
                .flex_none()
                .child(self.changes.clone())
                .into_any_element(),
            None if found => div()
                .w(w)
                .h_full()
                .flex_none()
                .child(self.findings.clone())
                .into_any_element(),
            None if finds => div()
                .w(w)
                .h_full()
                .flex_none()
                .child(self.find.clone())
                .into_any_element(),
            None if page_picture::taking() => div()
                .relative()
                .w(w)
                .h_full()
                .flex_none()
                .child(self.page.clone())
                .children(page_picture::pane())
                .into_any_element(),
            None => self
                .page
                .clone()
                .cached(StyleRefinement::default().w(w).h_full().flex_none())
                .into_any_element(),
        };
        if paged == Some(Layout::Alone) {
            return div().flex().size_full().child(page(relative(1.)));
        }
        // The page's own room follows from the conversation's.
        let talk = match paged {
            Some(Layout::Beside(w)) => Some(px(w)),
            _ => None,
        };
        let page = talk.map(|w| page((self.room - w).into()));
        let room = talk.unwrap_or(self.room);
        // The page has what the design and the list of an older build showed.
        let paged = paged.is_some();
        let designs = !paged && self.design.read(cx).on_show();
        let chat_w = chat_width(f32::from(room));
        self.design.update(cx, |d, _| d.instead = designs && chat_w.is_none());
        if designs && chat_w.is_none() {
            return div().flex().size_full().child(self.design.clone());
        }
        let area = chat_w.filter(|_| designs);
        let total = area.map_or(room, px);
        let open = !paged && self.build.read(cx).is_open();
        let fit = build::fit(open, f32::from(total));
        self.build.update(cx, |b, _| b.instead = fit == Room::Instead);
        // Drawn again only when it changes itself.
        let list = |w: DefiniteLength| {
            self.build
                .clone()
                .cached(StyleRefinement::default().w(w).h_full().flex_none())
        };
        if fit == Room::Instead {
            return div().flex().size_full().child(list(relative(1.)));
        }
        let beside = (fit == Room::Beside).then(|| list(px(build::PANEL_W).into()));
        let room = total - beside.as_ref().map_or(px(0.), |_| px(build::PANEL_W));
        self.wide = room.min(tokens::W_COLUMN);
        self.composer.update(cx, |b, cx| b.stand_in(self.wide, cx));
        let line = !paged && self.build_line.view.read(cx).shows();
        let line = line.then(|| self.build_line.element(self.wide));
        // The box is there while an answer can be taken back, for why you said no.
        let asked = self.asks.open(cx).is_some_and(|card| !open && !card.read(cx).reading());
        let asks = self
            .asks
            .cards()
            // With the list open they are answered there.
            .filter(|card| !open && !card.read(cx).reading())
            .map(|card| div().flex_none().px(tokens::SPACE_16).pb(tokens::SPACE_8).child(card));
        let asks: Vec<Div> = asks.collect();
        // The request has the place of the box, unless you are writing. The keys go along.
        let archived = self.archived_foot(&c, cx);
        if archived.is_none() {
            self.bringing = None;
        }
        let away = archived.is_some() || asked && !self.composer.read(cx).writes(cx);
        if self.composer.update(cx, |b, cx| b.put_away(away, cx)) {
            self.box_.stale();
        }
        if away && self.composer.read(cx).holds_keys(window, cx) {
            cx.defer_in(window, |t, window, cx| t.take_keys(window, cx));
        }
        let running = self.running.view.read(cx).shows();
        if !running {
            self.running.view.update(cx, |r, cx| r.put_away(window, cx));
        }
        let running = running.then(|| self.running.element(self.wide));
        let waiting = self.waiting.view.read(cx).shows();
        let waiting = waiting.then(|| self.waiting.element(self.wide));
        let way_in = (!self.work.read(cx).is_open() && !self.empty(cx) && self.finished.is_empty())
            .then(|| work::way_in(&self.work, &c));
        let next = next::line(&self.store, &c, cx);
        let later = later::line(&self.store, &self.drafts, &c, cx);
        let full = full::line(&self.store, &c, cx).filter(|_| archived.is_none());
        // At the top of the list the page before the first held event loads.
        let store = self.store.read(cx);
        if store.chats.before() > 0
            && !store.paging
            && store.unpaged().is_none()
            && self.scroller.read(cx).logical_scroll_top().item_ix == 0
        {
            let store = self.store.clone();
            cx.defer(move |cx| store.update(cx, |s, cx| s.load_earlier(cx)));
        }
        // The same for what comes after an older part. The list stays where it is instead of following its new end.
        let store = self.store.read(cx);
        if store.chats.part.is_some()
            && !store.paging
            && self.going.is_none()
            && store.unpaged_later().is_none()
            && self.last_on_screen(cx) + 1 >= self.rows.len()
        {
            let top = self.scroller.read(cx).logical_scroll_top();
            let (store, scroller) = (self.store.clone(), self.scroller.clone());
            cx.defer(move |cx| {
                scroller.update(cx, |s, cx| s.scroll_to_offset(top, cx));
                store.update(cx, |s, cx| s.load_later(cx));
            });
        }
        let part = self.store.read(cx).chats.part.is_some();
        let undone = self
            .undone_line(&c, cx)
            .filter(|_| archived.is_none() && !part && !looks && !found);
        let this = cx.entity();
        // Pinned to the latest message the list has no scrollbar: it would fade in, at the display's full rate, each time
        // a line is added.
        let scrollbar = self.scroller.read(cx).is_scrolled_up();
        // What the chat does now stands right under the last row, and scrolls with it. With only requests you put off it
        // stands still.
        let stands = self.store.read(cx).chats.later.is_some();
        let working = (self.shown.0 && !stands && !part).then(|| self.working.clone());
        let (last, under) = (self.rows.len().checked_sub(1), working.clone());
        let working = working.filter(|_| last.is_none());
        let (finished, work) = (self.finished.clone(), self.work.clone());
        let unpaged_later = self.unpaged_later.clone();
        let list = MessageScroller::new("transcript", self.scroller.clone(), move |ix, _, cx| {
            let row = this.update(cx, |t, cx| t.row(ix, cx));
            let later = unpaged_later.as_ref().filter(|_| last == Some(ix));
            let later = later.map(|why| Self::not_loaded("later-retry", &this, why, Store::load_later, cx));
            let under = under.clone().filter(|_| last == Some(ix));
            div()
                .w_full()
                .max_w(tokens::W_COLUMN)
                .mx_auto()
                .child(row)
                .children(later)
                .children(under.map(|w| div().pb(tokens::SPACE_12).child(w)))
                .when(last == Some(ix) && !finished.is_empty(), |d| {
                    d.child(transcript::timeline::finished(&finished, &work, &c))
                })
                .into_any_element()
        })
        .scrollbar(scrollbar)
        // It stands under the box.
        .jump_button(false)
        .with_row_style(StyleRefinement::default().px_0().pb_0())
        .with_bottom_fade(c.surf_bg);
        // What is cut at the top fades out under the header. The room over the first row lies under it at the top.
        let fade = div()
            .absolute()
            .top_0()
            .left_0()
            // Beside the scrollbar.
            .right(tokens::SPACE_16)
            .h(tokens::SPACE_16)
            .bg(linear_gradient(
                180.,
                linear_color_stop(c.surf_bg, 0.),
                linear_color_stop(c.surf_bg.opacity(0.), 1.),
            ));
        let empty = self.empty(cx);
        let session = &self.store.read(cx).chats.session;
        let name = session.cwd.as_deref().filter(|_| empty).map(|cwd| {
            div()
                .px(tokens::SPACE_16)
                .pb(tokens::SPACE_8)
                .text_center()
                .truncate()
                .text_size(tokens::TEXT_TITLE)
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(start::rules::name(cwd).to_owned())
        });
        let foot = div()
            .flex()
            .flex_col()
            .flex_none()
            .w(self.wide)
            .mx_auto()
            .children(name)
            .children(working)
            .children(line)
            .children(asks)
            .children(later)
            .children(running)
            .children(way_in)
            .children(waiting)
            .children(next)
            .children(full)
            .children(undone)
            .children(archived)
            .child(self.box_.element(self.wide))
            // Shows only its More, over the window.
            .child(self.start.clone());
        let chat = self.paged(div().flex().flex_col().flex_1().min_w_0().h_full(), cx);
        let chat = self.with_lines(chat, cx);
        let tall = self.tall.clone();
        let chat = if empty {
            chat.justify_center().child(foot)
        } else {
            let head = match paged && !covers {
                // The page's header stands beside it.
                true if page.is_some() => None,
                true => Some(self.back_to_page(&c, cx).into_any_element()),
                false => {
                    let tools = head::tools(&c, cx, self.store.read(cx));
                    Some(head::header(&self.store, &self.saved, tools, &c, cx))
                }
            };
            let bar = self.find_bar(cx);
            chat.children(head)
                .child(self.line_keys(cx))
                .child(
                    div()
                        .relative()
                        .flex()
                        .flex_col()
                        .flex_1()
                        .min_h_0()
                        // The list begins under the bar, which would cover the message found at its top.
                        .children(bar.is_some().then(|| div().flex_none().h(find::BAR_H)))
                        .child(
                            div()
                                .debug_selector(|| "chat-list".into())
                                .relative()
                                .flex_1()
                                .min_h_0()
                                .on_prepaint(move |b, _, _| tall.set(b.size.height))
                                .child(list)
                                .child(fade),
                        )
                        .children(bar),
                )
                .child(foot)
        };
        // The chat's own width beside the design, which takes the rest.
        let chat = match area {
            Some(w) => div().flex().flex_none().w(px(w)).h_full().child(chat),
            None => chat,
        };
        let design = area.map(|_| div().flex_1().min_w_0().h_full().child(self.design.clone()));
        // Beside the page of a build the chat stands at the right.
        let chat = match talk {
            Some(w) => div()
                .flex()
                .flex_none()
                .w(w)
                .h_full()
                .border_l_1()
                .border_color(c.border)
                .child(chat),
            None => chat,
        };
        div()
            // What is typed on a request goes to the box.
            .on_key_down(cx.listener(|t, e: &KeyDownEvent, window, cx| {
                if t.asks.cards().any(|card| card.read(cx).reads(window)) {
                    t.type_in_box(&e.keystroke, window, cx);
                }
            }))
            .flex()
            .size_full()
            .bg(c.surf_bg)
            .children(page)
            .child(chat)
            .children(design)
            .children(beside)
            .children(self.undo_back(&c, cx))
            .children(self.back_question(cx))
            .children(self.bring_question(cx))
            .children(self.used.as_ref().map(|(used, _)| used.clone()))
    }
}

#[cfg(test)]
mod tests;
