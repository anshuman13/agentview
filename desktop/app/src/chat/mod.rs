// The open chat's transcript: a virtualized list of its events, pinned to the bottom while there, paging older
// events in at the top, with answer buttons for pending questions and permissions.
mod composer;
mod find;
mod fitted;
mod flow;
mod fold;
mod head;
mod history;
mod learned;
mod pending;
mod place;
mod retry;
mod review;
mod row;
mod rows;
mod start;
mod suggest;
mod timeline;
mod voice;

pub use composer::{Composer, message};
pub use pending::{Picks, answers, asked, pick, sends_on_click};
pub use rows::{Kind, Row, line_count, plan, rows, step_label};
pub(crate) use timeline::markdown;

use std::collections::{HashMap, HashSet};

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::message_scroller::{MessageScroller, MessageScrollerState};
use gpui_kit::component::{Disableable, Selectable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use find::Find;
use fitted::Fitted;
use flow::Flow;
use learned::LearnedLine;
use place::{Place, Seek};
use row::RowView;

use crate::hub::Hub;
use crate::hub::setup::Setup;
use crate::net::SavedSession;
use crate::protocol::{ClientMessage, PendingRequest};
use crate::shell::frames;
use crate::shell::wake::{self, Ticking};
use crate::store::{Changed, Drafts, Store};
use crate::theme::{Theme, kit, tokens};

// Longest tool input or result text an open tool row shows.
const DETAIL_MAX: usize = 4000;

pub struct Transcript {
    store: Entity<Store>,
    scroller: Entity<MessageScrollerState>,
    pub composer: Entity<Composer>,
    box_: Fitted<Composer>,
    // Drawn while the chat is empty, and by Home.
    pub setup: Entity<Setup>,
    working: Entity<Working>,
    flow: Fitted<Flow>,
    // What the newest turn taught Memory, once the hub is there.
    learned: Option<Fitted<LearnedLine>>,
    // The width the shell gives the chat, which the heights of its rows and box belong to.
    pub room: Pixels,
    rows: Vec<Row>,
    // The rows drawn so far, by key.
    views: HashMap<String, Fitted<RowView>>,
    chat: String,
    // What the rows show of the session: whether it runs, its agent and its folder.
    shown: (bool, Option<String>, Option<String>),
    // Steps and folds shown open.
    open: HashSet<String>,
    // The row whose opening stopped the list from following its end.
    held: Option<String>,
    // A row opened or closed: whether the list is at its end is known once it has laid out.
    resized: bool,
    // Where each chat of this session was left.
    places: HashMap<String, Place>,
    // The row the open chat goes back to, until it is on screen.
    seek: Option<Seek>,
    // The error that has Retry, and the last one Retry was clicked on.
    retry: Option<String>,
    retried: Option<String>,
    // Options picked per pending question request.
    picks: HashMap<String, Picks>,
    // The line for older events that did not load, over the first row.
    unpaged: Option<String>,
    find: Option<Find>,
    // Saved chats, read on each chat switch for the "Started from" line.
    saved: Vec<SavedSession>,
    _subs: Vec<Subscription>,
}

impl Transcript {
    pub fn new(store: Entity<Store>, drafts: Entity<Drafts>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let scroller = cx.new(|cx| MessageScrollerState::new(0, cx));
        let composer = cx.new(|cx| Composer::new(store.clone(), drafts, window, cx));
        let flow = cx.new(|cx| Flow::new(store.clone(), cx));
        let setup = cx.new(|cx| Setup::new(store.read(cx).api(), window, cx));
        let subs = vec![
            cx.observe(&setup, |t, _, cx| {
                if t.empty(cx) {
                    cx.notify();
                }
            }),
            // It comes and goes with the build.
            cx.observe(&flow, |_, _, cx| cx.notify()),
            cx.subscribe(&store, |t, _, changed: &Changed, cx| t.follow(changed, cx)),
            cx.observe(&scroller, |t, scroller, cx| {
                let latest = !scroller.read(cx).is_scrolled_up();
                t.scrolled(latest);
                let latest = latest && t.seek.is_none();
                t.store.update(cx, |s, _| s.chats.at_latest = latest);
                cx.notify();
            }),
        ];
        let mut t = Self {
            working: cx.new(|cx| Working::new(store.clone(), cx)),
            flow: Fitted::new(flow, cx),
            learned: None,
            store,
            scroller,
            box_: Fitted::new(composer.clone(), cx),
            composer,
            setup,
            room: px(0.),
            rows: Vec::new(),
            views: HashMap::new(),
            chat: String::new(),
            shown: (false, None, None),
            open: HashSet::new(),
            held: None,
            resized: false,
            places: HashMap::new(),
            seek: None,
            retry: None,
            retried: None,
            picks: HashMap::new(),
            unpaged: None,
            find: None,
            saved: Vec::new(),
            _subs: subs,
        };
        t.sync(&Changed::default(), cx);
        t
    }

    // The open chat has no messages yet.
    fn empty(&self, cx: &App) -> bool {
        let chats = &self.store.read(cx).chats;
        chats.settled && chats.events.is_empty() && !self.shown.0
    }

    pub fn follow_memory(&mut self, hub: Entity<Hub>, cx: &mut Context<Self>) {
        let line = cx.new(|cx| LearnedLine::new(&self.store, hub, cx));
        self._subs.push(cx.observe(&line, |_, _, cx| cx.notify()));
        self.learned = Some(Fitted::new(line, cx));
    }

    pub fn learned_state(&self, cx: &App) -> serde_json::Value {
        let line = self.learned.as_ref().map(|l| l.view.read(cx).bridge_state());
        line.unwrap_or_default()
    }

    pub fn row_count(&self) -> usize {
        self.rows.len()
    }

    #[cfg(test)]
    pub fn flow(&self) -> Entity<Flow> {
        self.flow.view.clone()
    }

    pub fn flow_state(&self, cx: &App) -> serde_json::Value {
        self.flow.view.read(cx).bridge_state(cx)
    }

    fn follow(&mut self, changed: &Changed, cx: &mut Context<Self>) {
        let grew = changed.grown.iter().all(|id| self.grow(id, cx));
        if !grew || changed.chat() || changed.link || !changed.events.is_empty() {
            self.sync(changed, cx);
        }
        if changed.all || changed.link || !changed.events.is_empty() || !changed.grown.is_empty() {
            self.refind(cx);
        }
        self.offer_retry(cx);
        if changed.pending || changed.live {
            let pending = &self.store.read(cx).chats.pending;
            self.picks.retain(|id, _| pending.iter().any(|p| p.id() == id));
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

    fn measure(&self, key: &str, cx: &mut Context<Self>) {
        if let Some(ix) = self.rows.iter().rposition(|r| r.key == key) {
            self.remeasure(ix, cx);
        }
    }

    fn remeasure(&self, ix: usize, cx: &mut Context<Self>) {
        self.scroller.update(cx, |s, cx| s.remeasure_items(ix..ix + 1, cx));
    }

    // The element of a row, whose view is made when it first comes near the screen.
    fn row(&mut self, ix: usize, cx: &mut Context<Self>) -> AnyElement {
        let Some(row) = self.rows.get(ix) else {
            return div().into_any_element();
        };
        if !self.views.contains_key(&row.key) {
            let store = self.store.clone();
            let Some(event) = store.read(cx).chats.events.get(row.event).cloned() else {
                return div().into_any_element();
            };
            let list = cx.weak_entity();
            let view = cx.new(|cx| RowView::new(list, row, &event, cx));
            self.views.insert(row.key.clone(), Fitted::new(view, cx));
        }
        self.views[&row.key].element(self.room)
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
        let left = (chat != self.chat).then(|| self.leave(&chat, cx));
        let session = &store.chats.session;
        let running = session.running == Some(true);
        let shown = (running, session.provider.clone(), session.cwd.clone());
        let new = rows(&store.chats.events, running, &self.open);
        let unpaged = store.unpaged().map(str::to_owned);
        let ops = if chat == self.chat {
            plan(&self.rows, &new)
        } else {
            None
        };
        let count = new.len();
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
            self.picks.clear();
            self.views.clear();
            self.find = None;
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
        self.views.retain(|key, _| self.rows.iter().any(|r| r.key == *key));
        let events = &entity.read(cx).chats.events;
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
        let empty = self.empty(cx);
        self.setup.update(cx, |s, cx| s.set_empty_chat(empty, cx));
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
            self.open.remove(&fold::fold_key(id));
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

    fn send(&self, msg: ClientMessage, cx: &mut Context<Self>) {
        self.store.update(cx, |s, cx| s.send(msg, cx));
    }

    fn choose(&mut self, req: &str, q: usize, label: &str, cx: &mut Context<Self>) {
        let Some(PendingRequest::Question { questions, .. }) = self
            .store
            .read(cx)
            .chats
            .pending
            .iter()
            .find(|p| p.id() == req)
            .cloned()
        else {
            return;
        };
        let picks = self.picks.entry(req.to_owned()).or_default();
        pick(picks, &questions, q, label);
        if sends_on_click(&questions) {
            self.submit(req, cx);
        }
        cx.notify();
    }

    fn submit(&mut self, req: &str, cx: &mut Context<Self>) {
        let Some(PendingRequest::Question { questions, .. }) =
            self.store.read(cx).chats.pending.iter().find(|p| p.id() == req)
        else {
            return;
        };
        let Some(answers) = self.picks.get(req).and_then(|p| answers(questions, p)) else {
            return;
        };
        self.send(
            ClientMessage::Answer {
                id: req.to_owned(),
                answers,
            },
            cx,
        );
    }

    // Over the first row: the older events did not load, with Retry.
    fn unpaged(this: &Entity<Self>, why: &str, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let store = this.read(cx).store.clone();
        let retry = kit::button("earlier-retry", "Retry", &c)
            .on_click(move |_, _, cx| store.update(cx, |s, cx| s.load_earlier(cx)));
        div()
            .px(tokens::SPACE_16)
            .pb(tokens::SPACE_8)
            .child(kit::failed(why.to_owned(), Some(retry), &c))
    }

    fn pending(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let c = Theme::of(cx).c;
        let this = cx.entity();
        let requests = self.store.read(cx).chats.pending.clone();
        requests
            .into_iter()
            .map(|req| {
                let card = div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_8)
                    .mx(tokens::SPACE_24)
                    .mb(tokens::SPACE_8)
                    .p(tokens::SPACE_12)
                    .rounded(tokens::R_DIALOG)
                    .bg(c.surf_panel)
                    .border_1()
                    .border_color(c.border_strong);
                match req {
                    PendingRequest::Permission {
                        id,
                        title,
                        detail,
                        can_always_allow,
                        tool_name,
                        input,
                        ..
                    } => {
                        let plan = tool_name == "ExitPlanMode";
                        let text = asked(&tool_name, &input);
                        let body = (!text.is_empty()).then(|| {
                            div()
                                .id(ElementId::Name(format!("asked-{id}").into()))
                                .max_h(px(240.))
                                .overflow_y_scroll()
                                .p(tokens::SPACE_8)
                                .rounded(tokens::R_CONTROL)
                                .bg(c.field)
                                .text_color(c.fg)
                                .child(if plan {
                                    timeline::markdown(&format!("plan-{id}"), &text).into_any_element()
                                } else {
                                    div()
                                        .font_family(tokens::FONT_CODE)
                                        .text_size(tokens::TEXT_SMALL)
                                        .line_height(px(18.))
                                        .child(text)
                                        .into_any_element()
                                })
                        });
                        let answer = |label: &'static str, allow: bool, always: bool| {
                            let (id, this) = (id.clone(), this.clone());
                            Button::new(ElementId::Name(format!("{label}-{id}").into()))
                                .label(label)
                                .when(allow && !always, |b| b.primary())
                                .on_click(move |_, _, cx| {
                                    let id = id.clone();
                                    this.update(cx, |t, cx| {
                                        t.send(ClientMessage::Permission { id, allow, always }, cx)
                                    });
                                })
                        };
                        card.child(div().text_color(c.fg_strong).child(title))
                            .children(body)
                            .children(detail.map(|d| note(d, c.fg_muted)))
                            .child(
                                div()
                                    .flex()
                                    .gap(tokens::SPACE_8)
                                    .child(answer(if plan { "Approve" } else { "Allow" }, true, false))
                                    .when(can_always_allow && !plan, |d| {
                                        d.child(answer("Always allow", true, true))
                                    })
                                    .child(answer(if plan { "Keep planning" } else { "Deny" }, false, false)),
                            )
                            .into_any_element()
                    }
                    PendingRequest::Question { id, questions } => {
                        let picks = self.picks.get(&id);
                        let once = sends_on_click(&questions);
                        let ready = picks.and_then(|p| answers(&questions, p)).is_some();
                        let blocks = questions.iter().enumerate().map(|(q, question)| {
                            let options = question.options.iter().map(|o| {
                                let on = picks.and_then(|p| p.get(&q)).is_some_and(|p| p.contains(&o.label));
                                let (id, label, this) = (id.clone(), o.label.clone(), this.clone());
                                Button::new(ElementId::Name(format!("{id}-{q}-{}", o.label).into()))
                                    .label(o.label.clone())
                                    // Selected, so the hover colours do not hide the pick.
                                    .selected(on)
                                    .when(on, |b| b.bg(c.accent_soft).border_color(c.accent).text_color(c.accent))
                                    .when(!o.description.is_empty(), |b| b.tooltip(o.description.clone()))
                                    .on_click(move |_, _, cx| {
                                        this.update(cx, |t, cx| t.choose(&id, q, &label, cx));
                                    })
                            });
                            div()
                                .flex()
                                .flex_col()
                                .gap(tokens::SPACE_6)
                                .child(div().text_color(c.fg_strong).child(question.question.clone()))
                                .child(div().flex().flex_wrap().gap(tokens::SPACE_6).children(options))
                        });
                        let submit = (!once).then(|| {
                            let (id, this) = (id.clone(), this.clone());
                            Button::new(ElementId::Name(format!("submit-{id}").into()))
                                // The kit draws a disabled label too faint to read in dark.
                                .map(|b| match ready {
                                    true => b.label("Send answers"),
                                    false => b.child(div().text_color(c.fg_muted).child("Send answers")),
                                })
                                .primary()
                                .disabled(!ready)
                                .on_click(move |_, _, cx| this.update(cx, |t, cx| t.submit(&id, cx)))
                        });
                        card.children(blocks)
                            .children(submit.map(|b| div().flex().child(b)))
                            .into_any_element()
                    }
                }
            })
            .collect()
    }
}

fn note(text: String, color: Hsla) -> AnyElement {
    div()
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text)
        .into_any_element()
}

// The line under a running turn. Its clock ticks each second and redraws this line alone.
struct Working {
    store: Entity<Store>,
    tick: Option<Ticking>,
    _sub: Subscription,
}

impl Working {
    fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        let sub = cx.subscribe(&store, |w: &mut Self, _, changed: &Changed, cx| {
            if changed.chat() {
                w.follow(cx);
            }
        });
        Self {
            store,
            tick: None,
            _sub: sub,
        }
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let running = self.store.read(cx).chats.session.running == Some(true);
        if running != self.tick.is_some() {
            self.tick = running.then(|| wake::ticking(cx, |_, cx| cx.notify()));
        }
        cx.notify();
    }
}

impl Render for Working {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("working", cx);
        let (started, out) = head::turn(&self.store.read(cx).chats.session).unzip();
        let now = jiff::Timestamp::now().as_millisecond();
        div()
            .px(tokens::SPACE_16)
            .child(timeline::working(started, out.unwrap_or(0), now, &Theme::of(cx).c))
    }
}

impl Render for Transcript {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if std::mem::take(&mut self.resized) {
            cx.on_next_frame(window, |t, _, cx| {
                t.seek.take_if(|s| s.landed);
                t.scroller.update(cx, |_, cx| cx.notify());
            });
        }
        let c = Theme::of(cx).c;
        let tall = window.viewport_size().height * flow::SHARE;
        if self
            .flow
            .view
            .update(cx, |f, _| std::mem::replace(&mut f.tall, tall) != tall)
        {
            self.flow.refit();
        }
        let flow = self.flow.view.read(cx).shows().then(|| self.flow.element(self.room));
        // At the top of the list the page before the first held event loads.
        let store = self.store.read(cx);
        if store.chats.earlier > 0
            && !store.paging
            && store.unpaged().is_none()
            && self.scroller.read(cx).logical_scroll_top().item_ix == 0
        {
            let store = self.store.clone();
            cx.defer(move |cx| store.update(cx, |s, cx| s.load_earlier(cx)));
        }
        let this = cx.entity();
        // Pinned to the latest message the list has no scrollbar: it would fade in, at the display's full rate, each time
        // a line is added.
        let scrollbar = self.scroller.read(cx).is_scrolled_up();
        let list = MessageScroller::new("transcript", self.scroller.clone(), move |ix, _, cx| {
            this.update(cx, |t, cx| t.row(ix, cx))
        })
        .scrollbar(scrollbar)
        .with_row_style(StyleRefinement::default().px_0().pb_0())
        .with_bottom_fade(c.surf_bg);
        let start = self.empty(cx).then(|| start::start(&self.setup, window, cx)).flatten();
        let learned = self.learned.as_ref().filter(|l| l.view.read(cx).shows());
        let learned = learned.map(|l| l.element(self.room));
        let working = self.shown.0.then(|| self.working.clone());
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .child(head::header(&self.store, &self.saved, &c, cx))
            .children(flow)
            .children(self.find_bar(&c, cx))
            .child(div().flex_1().min_h_0().pt(tokens::SPACE_12).child(list))
            .children(working)
            .children(learned)
            .children(self.pending(cx))
            .children(start)
            .child(self.box_.element(self.room))
    }
}

#[cfg(test)]
mod tests;
