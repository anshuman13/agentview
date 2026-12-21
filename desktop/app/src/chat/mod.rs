// The open chat's transcript: a virtualized list of its events, pinned to the bottom while there, paging older
// events in at the top, with answer buttons for pending questions and permissions.
mod composer;
mod pending;
mod review;
mod rows;

pub use composer::{Composer, message};
pub use pending::{Picks, answers, pick, sends_on_click};
pub use rows::{Row, plan, rows};

use std::collections::{HashMap, HashSet};

use gpui_kit::component::Disableable;
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::message_scroller::{MessageScroller, MessageScrollerState};
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::protocol::{ChatEvent, ClientMessage, PendingRequest};
use crate::shell::RunInTerminal;
use crate::store::Store;
use crate::theme::{Colors, Theme, tokens};
use crate::workspace::terminal::rules::runs_in_terminal;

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
    _subs: Vec<Subscription>,
}

impl Transcript {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let scroller = cx.new(|cx| MessageScrollerState::new(0, cx));
        let composer = cx.new(|cx| Composer::new(store.clone(), window, cx));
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
        let new = rows(&store.chats.events);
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
        }
        let pending = &self.store.read(cx).chats.pending;
        self.picks.retain(|id, _| pending.iter().any(|p| p.id() == id));
        self.rows = new;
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

    fn row(this: &Entity<Self>, ix: usize, cx: &App) -> AnyElement {
        let t = this.read(cx);
        let c = Theme::of(cx).c;
        let events = &t.store.read(cx).chats.events;
        let Some((row, event)) = t.rows.get(ix).and_then(|r| Some((r, events.get(r.event)?))) else {
            return div().into_any_element();
        };
        let open = t.open.contains(&row.key);
        let result = row.result.and_then(|i| events.get(i));
        let body =
            match event {
                ChatEvent::User { text, queued, .. } => div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_4)
                    .p(tokens::SPACE_8)
                    .rounded(tokens::R_MENU)
                    .bg(c.surf_panel)
                    .border_1()
                    .border_color(c.border)
                    .child(div().whitespace_normal().child(text.clone()))
                    .when(*queued, |d| {
                        d.child(
                            div()
                                .text_size(tokens::TEXT_META)
                                .text_color(c.fg_muted)
                                .child("Queued"),
                        )
                    })
                    .into_any_element(),
                ChatEvent::Assistant { id, text, .. } => {
                    TextView::markdown(ElementId::Name(id.clone().into()), text.clone())
                        .selectable(true)
                        .code_block_actions(|block, _, _| {
                            let run = block.lang().is_some_and(|l| runs_in_terminal(&l));
                            let cmd = block.code().trim().to_owned();
                            div().when(run, |d| {
                                d.child(Button::new("run").label("Run").ghost().xsmall().on_click(
                                    move |_, window, cx| {
                                        window.dispatch_action(Box::new(RunInTerminal { cmd: cmd.clone() }), cx);
                                    },
                                ))
                            })
                        })
                        .into_any_element()
                }
                ChatEvent::ToolUse {
                    name, summary, input, ..
                } => {
                    let (error, detail) = match result {
                        Some(ChatEvent::ToolResult { is_error, text, .. }) => (*is_error, Some(text.as_str())),
                        _ => (false, None),
                    };
                    let tone = if error {
                        c.err
                    } else if result.is_none() {
                        c.agent
                    } else {
                        c.fg_muted
                    };
                    let head = fold_line(this, &row.key, open, name.clone(), summary.clone(), tone, &c);
                    let input = (!input.is_null()).then(|| serde_json::to_string_pretty(input).unwrap_or_default());
                    div()
                        .flex()
                        .flex_col()
                        .child(head)
                        .when(open, |d| {
                            d.children(input.map(|i| code_block(&i, c.fg_muted, &c)))
                                .children(detail.filter(|t| !t.is_empty()).map(|t| code_block(t, c.fg, &c)))
                        })
                        .into_any_element()
                }
                ChatEvent::Thinking { text, .. } => {
                    let head = fold_line(this, &row.key, open, "Thinking".into(), String::new(), c.fg_muted, &c);
                    div()
                        .flex()
                        .flex_col()
                        .child(head)
                        .when(open, |d| {
                            d.child(div().pl(tokens::SPACE_16).text_color(c.fg_muted).child(text.clone()))
                        })
                        .into_any_element()
                }
                ChatEvent::System { text, error, .. } => note(text.clone(), if *error { c.err } else { c.fg_muted }),
                ChatEvent::Status { text, done, .. } => note(
                    done.clone().filter(|d| !d.is_empty()).unwrap_or_else(|| text.clone()),
                    c.fg_muted,
                ),
                ChatEvent::Result {
                    is_error, text, model, ..
                } => {
                    if *is_error {
                        note(text.clone(), c.err)
                    } else {
                        note(
                            format!(
                                "Done{}",
                                model.as_deref().map(|m| format!(" · {m}")).unwrap_or_default()
                            ),
                            c.fg_muted,
                        )
                    }
                }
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
                ChatEvent::Agent(a) => note(
                    format!("{}: {} ({})", a.subagent_type, a.description, a.status),
                    c.fg_muted,
                ),
                ChatEvent::ToolResult { .. } | ChatEvent::Other => div().into_any_element(),
            };
        div()
            .px(tokens::SPACE_24)
            .py(tokens::SPACE_4)
            .child(body)
            .into_any_element()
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
                        ..
                    } => {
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
                            .children(detail.map(|d| code_block(&d, c.fg_muted, &c)))
                            .child(
                                div()
                                    .flex()
                                    .gap(tokens::SPACE_8)
                                    .child(answer("Allow", true, false))
                                    .when(can_always_allow, |d| d.child(answer("Always allow", true, true)))
                                    .child(answer("Deny", false, false)),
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
                                    .when(on, |b| b.primary())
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
                                .label("Send answers")
                                .primary()
                                .disabled(!ready)
                                .on_click(move |_, _, cx| this.update(cx, |t, cx| t.submit(&id, cx)))
                        });
                        card.children(blocks).children(submit).into_any_element()
                    }
                }
            })
            .collect()
    }
}

// A one-line row that opens to show more: chevron, name and a muted summary.
fn fold_line(
    this: &Entity<Transcript>,
    key: &str,
    open: bool,
    name: String,
    summary: String,
    tone: Hsla,
    c: &Colors,
) -> AnyElement {
    let (entity, key_owned) = (this.clone(), key.to_owned());
    div()
        .id(ElementId::Name(format!("fold-{key}").into()))
        .flex()
        .items_center()
        .gap(tokens::SPACE_6)
        .h(tokens::H_TREE)
        .px(tokens::SPACE_4)
        .rounded(tokens::R_CONTROL)
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
        .text_color(tone)
        .child(if open { "▾" } else { "▸" })
        .child(div().text_color(c.fg).child(name))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .child(summary.lines().next().unwrap_or_default().to_owned()),
        )
        .on_click(move |_, _, cx| entity.update(cx, |t, cx| t.toggle(&key_owned, cx)))
        .into_any_element()
}

fn note(text: String, color: Hsla) -> AnyElement {
    div()
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text)
        .into_any_element()
}

fn code_block(text: &str, color: Hsla, c: &Colors) -> AnyElement {
    let text = match text.char_indices().nth(DETAIL_MAX) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_owned(),
    };
    div()
        .mt(tokens::SPACE_4)
        .ml(tokens::SPACE_16)
        .p(tokens::SPACE_8)
        .rounded(tokens::R_CONTROL)
        .bg(c.field)
        .font_family(tokens::FONT_CODE)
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
        if store.chats.earlier > 0 && !store.paging && self.scroller.read(cx).logical_scroll_top().item_ix == 0 {
            let store = self.store.clone();
            cx.defer(move |cx| store.update(cx, |s, cx| s.load_earlier(cx)));
        }
        let this = cx.entity();
        let list = MessageScroller::new("transcript", self.scroller.clone(), move |ix, _, cx| {
            Transcript::row(&this, ix, cx)
        })
        .with_row_style(StyleRefinement::default().px_0().pb_0())
        .with_bottom_fade(c.surf_bg);
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(div().flex_1().min_h_0().child(list))
            .children(self.pending(cx))
            .child(self.composer.clone())
    }
}

#[cfg(test)]
mod tests;
