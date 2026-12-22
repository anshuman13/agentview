// The open chat's transcript: a virtualized list of its events, pinned to the bottom while there, paging older
// events in at the top, with answer buttons for pending questions and permissions.
mod composer;
mod head;
mod pending;
mod review;
mod rows;
mod timeline;
mod voice;

pub use composer::{Composer, message};
pub use pending::{Picks, answers, asked, pick, sends_on_click};
pub use rows::{Kind, Row, line_count, plan, rows, step_label};

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::message_scroller::{MessageScroller, MessageScrollerState};
use gpui_kit::component::{Disableable, Selectable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::net::SavedSession;
use crate::protocol::{ChatEvent, ClientMessage, PendingRequest};
use crate::shell::frames;
use crate::store::{Drafts, Store};
use crate::theme::{Theme, kit, tokens};

// Longest tool input or result text an open tool row shows.
const DETAIL_MAX: usize = 4000;

pub struct Transcript {
    store: Entity<Store>,
    scroller: Entity<MessageScrollerState>,
    pub composer: Entity<Composer>,
    rows: Vec<Row>,
    chat: String,
    // Tool and thinking rows shown open.
    open: HashSet<String>,
    // Options picked per pending question request.
    picks: HashMap<String, Picks>,
    // Whether the first row was last measured with the line for older events that did not load.
    unpaged: bool,
    // Repaints the working line's clock each second while a turn runs.
    tick: Option<Task<()>>,
    // Saved chats, read on each chat switch for the "Started from" line.
    saved: Vec<SavedSession>,
    _subs: Vec<Subscription>,
}

impl Transcript {
    pub fn new(store: Entity<Store>, drafts: Entity<Drafts>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let scroller = cx.new(|cx| MessageScrollerState::new(0, cx));
        let composer = cx.new(|cx| Composer::new(store.clone(), drafts, window, cx));
        let subs = vec![
            cx.observe(&store, |t, _, cx| t.sync(cx)),
            cx.observe(&scroller, |t, scroller, cx| {
                let latest = !scroller.read(cx).is_scrolled_up();
                t.store.update(cx, |s, _| s.chats.at_latest = latest);
                cx.notify();
            }),
        ];
        let mut t = Self {
            store,
            scroller,
            composer,
            rows: Vec::new(),
            chat: String::new(),
            open: HashSet::new(),
            picks: HashMap::new(),
            unpaged: false,
            tick: None,
            saved: Vec::new(),
            _subs: subs,
        };
        t.sync(cx);
        t
    }

    pub fn row_count(&self) -> usize {
        self.rows.len()
    }

    // Brings the list in line with the held events: a new chat starts over, the same chat splices.
    fn sync(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        if !store.chats.settled {
            return;
        }
        let chat = store.chat_id().to_owned();
        let running = store.chats.session.running == Some(true);
        let new = rows(&store.chats.events, running);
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
        if chat != self.chat {
            self.open.clear();
            self.picks.clear();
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
        let pending = &self.store.read(cx).chats.pending;
        self.picks.retain(|id, _| pending.iter().any(|p| p.id() == id));
        self.rows = new;
        let unpaged = self.store.read(cx).unpaged().is_some();
        if std::mem::replace(&mut self.unpaged, unpaged) != unpaged && !self.rows.is_empty() {
            self.scroller.update(cx, |s, cx| s.remeasure_items(0..1, cx));
        }
        if running != self.tick.is_some() {
            self.tick = running.then(|| {
                cx.spawn(async move |this, cx| {
                    loop {
                        cx.background_executor().timer(Duration::from_secs(1)).await;
                        let shown = this.update(cx, |_, cx| {
                            frames::clock(cx);
                            cx.notify();
                        });
                        if shown.is_err() {
                            break;
                        }
                    }
                })
            });
        }
        cx.notify();
    }

    fn toggle(&mut self, key: &str, cx: &mut Context<Self>) {
        if !self.open.remove(key) {
            self.open.insert(key.to_owned());
        }
        if let Some(i) = self.rows.iter().position(|r| r.key == key) {
            self.scroller.update(cx, |s, cx| s.remeasure_items(i..i + 1, cx));
        }
        cx.notify();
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

    fn row(this: &Entity<Self>, ix: usize, cx: &App) -> AnyElement {
        let t = this.read(cx);
        let c = Theme::of(cx).c;
        let events = &t.store.read(cx).chats.events;
        let Some((row, event)) = t.rows.get(ix).and_then(|r| Some((r, events.get(r.event)?))) else {
            return div().into_any_element();
        };
        let open = t.open.contains(&row.key);
        let result = row.result.and_then(|i| events.get(i));
        let session = &t.store.read(cx).chats.session;
        let label = head::provider_label(session.provider.as_deref());
        let body = match event {
            ChatEvent::User { id, text, queued, .. } => {
                return div()
                    .px(tokens::SPACE_16)
                    .child(timeline::user(this, id, text, *queued, label, &c))
                    .into_any_element();
            }
            ChatEvent::Assistant { id, text, .. } if row.kind == Kind::Note => timeline::note(row, id, text, &c),
            ChatEvent::Assistant { id, text, at, .. } => timeline::reply(id, text, *at, &c),
            ChatEvent::ToolUse {
                name, summary, input, ..
            } => {
                let cwd = session.cwd.as_deref().unwrap_or_default();
                let label = step_label(name, input, summary, cwd);
                let input = (!input.is_null()).then(|| serde_json::to_string_pretty(input).unwrap_or_default());
                timeline::step(this, row, open, label, result, input, &c)
            }
            ChatEvent::System { text, error, .. } => note(text.clone(), if *error { c.err } else { c.fg_muted }),
            ChatEvent::Result { text, .. } => note(text.clone(), c.err),
            ChatEvent::Blocked {
                id, reason, allowed, ..
            } => {
                let id = id.clone();
                let entity = this.clone();
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .text_color(c.warn)
                    .child(div().flex_1().child(format!("Blocked: {reason}")))
                    .when(!allowed, |d| {
                        d.child(
                            Button::new(ElementId::Name(format!("allow-{id}").into()))
                                .label("Allow")
                                .on_click(move |_, _, cx| {
                                    let id = id.clone();
                                    entity.update(cx, |t, cx| t.send(ClientMessage::AllowBlocked { id }, cx));
                                }),
                        )
                    })
                    .into_any_element()
            }
            ChatEvent::Review { id, files, result, .. } => review::card(this, id, files, result.as_deref(), &c),
            ChatEvent::ToolResult { .. }
            | ChatEvent::Thinking { .. }
            | ChatEvent::Status { .. }
            | ChatEvent::Agent(_)
            | ChatEvent::Other => div().into_any_element(),
        };
        let gap = if row.kind.timeline() { px(0.) } else { tokens::SPACE_4 };
        div().px(tokens::SPACE_16).py(gap).child(body).into_any_element()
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

impl Render for Transcript {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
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
        let list = MessageScroller::new("transcript", self.scroller.clone(), move |ix, _, cx| {
            let row = Transcript::row(&this, ix, cx);
            match this.read(cx).store.read(cx).unpaged().filter(|_| ix == 0) {
                Some(why) => div()
                    .child(Transcript::unpaged(&this, why, cx))
                    .child(row)
                    .into_any_element(),
                None => row,
            }
        })
        .with_row_style(StyleRefinement::default().px_0().pb_0())
        .with_bottom_fade(c.surf_bg);
        let session = &self.store.read(cx).chats.session;
        let working = (session.running == Some(true)).then(|| {
            let (started, out) = head::turn(session).unzip();
            let now = jiff::Timestamp::now().as_millisecond();
            div()
                .px(tokens::SPACE_16)
                .child(timeline::working(started, out.unwrap_or(0), now, &c))
        });
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .child(head::header(&self.store, &self.saved, &c, cx))
            .child(div().flex_1().min_h_0().pt(tokens::SPACE_12).child(list))
            .children(working)
            .children(self.pending(cx))
            .child(self.composer.clone())
    }
}

#[cfg(test)]
mod tests;
