// One transcript row as its own view, so new content redraws the row it belongs to and no other.
use gpui_kit::component::button::Button;
use gpui_kit::component::text::{RangeHighlight, TextViewState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::found::{Mark, Reveal};
use super::output::Whole;
use super::rows::{Kind, LOOK_TOOL, Row, looked_at, plan_step, said, step_label};
use super::sketch::Sketch;
use super::{answered, timeline, undone};
use crate::chat::build::lines;
use crate::chat::{Transcript, head, note};
use crate::hub::board::pictures::Pictures;
use crate::protocol::{ChatEvent, ClientMessage};
use crate::shell::frames;
use crate::theme::{Theme, tokens};

// How many bytes of text under a found line come into view with it.
const UNDER: usize = 300;

pub struct RowView {
    pub(super) list: WeakEntity<Transcript>,
    key: String,
    // What an open step printed, once you asked for all of it.
    pub(super) whole: Whole,
    // A reply's or a plan's text, parsed off the foreground thread as it grows. The row draws again when that is done.
    text: Option<Entity<TextViewState>>,
    // The text is longer than the list last measured.
    grew: bool,
    // The search whose line or word stands out in it, and that it has yet to come into view.
    lit: Option<Mark>,
    reveal: Reveal,
    // The keys of a reply's Copy.
    copy: FocusHandle,
    // The file the chat opened, when it is a sketch.
    sketch: Option<Sketch>,
    _subs: Vec<Subscription>,
}

impl RowView {
    // `chat` is the one the row belongs to.
    pub fn new(
        list: WeakEntity<Transcript>,
        row: &Row,
        event: &ChatEvent,
        chat: &str,
        pictures: &Entity<Pictures>,
        cx: &mut Context<Self>,
    ) -> Self {
        let text = match event {
            ChatEvent::Assistant { text, .. } if row.fold.is_none() => {
                Some(cx.new(|cx| TextViewState::markdown(&said(text), cx)))
            }
            ChatEvent::ToolUse { input, .. } if row.kind == Kind::Plan => {
                let plan = input.get("plan").and_then(|p| p.as_str()).unwrap_or_default();
                Some(cx.new(|cx| TextViewState::markdown(plan, cx)))
            }
            _ => None,
        };
        let sub = text
            .as_ref()
            .map(|text| cx.observe(text, |r: &mut Self, _, cx| r.parsed(cx)));
        let sketch = (row.kind == Kind::File)
            .then(|| Sketch::of(event, chat, pictures))
            .flatten();
        let drawn = sketch.as_ref().map(|_| cx.observe(pictures, |_, _, cx| cx.notify()));
        Self {
            list,
            key: row.key.clone(),
            whole: Whole::default(),
            text,
            grew: false,
            lit: None,
            reveal: Reveal::default(),
            copy: cx.focus_handle(),
            sketch,
            _subs: sub.into_iter().chain(drawn).collect(),
        }
    }

    // Takes over the reply's text as it is now.
    pub fn read(&mut self, event: &ChatEvent, cx: &mut Context<Self>) {
        if let (Some(state), ChatEvent::Assistant { text, .. }) = (&self.text, event) {
            self.grew = true;
            state.update(cx, |s, cx| s.set_text(&said(text), cx));
        }
    }

    // The row draws at another height.
    pub(super) fn resized(&self, cx: &mut Context<Self>) {
        cx.notify();
        let _ = self.list.update(cx, |t, cx| t.measure(&self.key, cx));
    }

    // Reads the sketch and takes its picture again.
    pub fn sketch_again(&mut self, cx: &mut Context<Self>) {
        if let Some(sketch) = &mut self.sketch {
            sketch.again(cx);
        }
        cx.notify();
    }

    // Marks what a search found and brings it into view, or takes the mark away.
    pub fn light(&mut self, query: Option<Mark>, cx: &mut Context<Self>) {
        self.reveal.set(query.is_some());
        self.lit = query;
        if self.lit.is_some() {
            self.mark_line(cx);
        } else if let Some(text) = &self.text {
            text.update(cx, |t, cx| t.clear_range_highlights(cx));
        }
        cx.notify();
    }

    // Text that is not parsed yet is marked when it is.
    fn mark_line(&mut self, cx: &mut Context<Self>) {
        let (Some((query, finds)), Some(text)) = (&self.lit, &self.text) else {
            return;
        };
        let shown = text.read(cx).rendered_text();
        let Some(line) = finds(shown.as_str(), query).filter(|_| self.reveal.take()) else {
            return;
        };
        // A little under where it starts, so that the line is not the last one on screen.
        let under = shown
            .as_str()
            .floor_char_boundary((line.start + UNDER).min(shown.len().saturating_sub(1)));
        let color = Theme::of(cx).c.selection;
        text.update(cx, |t, cx| {
            let _ = t.set_range_highlights([RangeHighlight::new(line, color)], cx);
            let _ = t.reveal_range(under..under, cx);
        });
    }

    // For the tests over the bridge.
    pub fn lit_line(&self, cx: &App) -> Option<String> {
        let shown = self.text.as_ref()?.read(cx).rendered_text();
        let (query, finds) = self.lit.as_ref()?;
        let line = finds(shown.as_str(), query)?;
        Some(shown.as_str()[line].to_owned())
    }

    fn parsed(&mut self, cx: &mut Context<Self>) {
        cx.notify();
        self.mark_line(cx);
        if std::mem::take(&mut self.grew) {
            let _ = self.list.update(cx, |t, cx| t.measure(&self.key, cx));
        }
    }
}

impl Render for RowView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        frames::drew("row", cx);
        let c = Theme::of(cx).c;
        let Some(this) = self.list.upgrade() else { return div() };
        if let Some(sketch) = &mut self.sketch {
            sketch.want(this.read(cx).store.read(cx).api(), window, cx);
        }
        let t = this.read(cx);
        let store = t.store.read(cx);
        let events = store.chats.shown();
        let Some(ix) = t.rows.iter().rposition(|r| r.key == self.key) else {
            return div();
        };
        let row = &t.rows[ix];
        let Some(event) = events.get(row.event) else {
            return div();
        };
        let open = t.open.contains(&row.key);
        let result = row.result.and_then(|i| events.get(i));
        let session = &store.chats.session;
        let label = head::provider_label(session.provider.as_deref());
        let named = |name: &str, input, summary: &str| {
            step_label(name, input, summary, session.cwd.as_deref().unwrap_or_default())
        };
        let mark = t.marked.on(&self.key, window);
        let body = match event {
            _ if let Some(fold) = &row.fold => timeline::fold(&this, &row.key, fold, mark, &c),
            ChatEvent::User {
                text,
                already_read,
                sending,
                ..
            } => {
                let line = self.lit.as_ref().and_then(|(query, finds)| finds(text, query));
                let line = line.map(|r| (&text[r], &self.reveal));
                timeline::user(text, *already_read, *sending, line, &c)
            }
            ChatEvent::Assistant { id, text, at, .. } => match &self.text {
                Some(state) if row.kind == Kind::Note => timeline::note(state, &c).into_any_element(),
                Some(state) => {
                    let shows = row.newest || self.copy.is_focused(window);
                    let text = said(text);
                    let menu = Transcript::reply_menu(&this, store, row.event, id, &text);
                    timeline::reply(
                        &timeline::Said {
                            id,
                            text: &text,
                            at: *at,
                        },
                        state,
                        menu,
                        shows,
                        &self.copy,
                        &c,
                    )
                }
                None => div().into_any_element(),
            },
            _ if row.kind == Kind::File
                && let Some(sketch) = &self.sketch =>
            {
                sketch.element(&t.store, &row.key, mark, &c, cx)
            }
            _ if row.kind == Kind::File => {
                let file = timeline::file_of(event).unwrap_or_default();
                let cwd = session.cwd.as_deref().unwrap_or_default();
                timeline::file(&t.store, &row.key, file, cwd, mark, &c)
            }
            ChatEvent::ToolUse { input, .. } if row.kind == Kind::Plan => {
                let plan = input.get("plan").and_then(|p| p.as_str()).unwrap_or_default();
                let answer = result.and_then(|r| match r {
                    ChatEvent::ToolResult { is_error, text, .. } => Some((*is_error, text.as_str())),
                    _ => None,
                });
                let text = self.text.as_ref().filter(|_| open);
                timeline::plan(&this, &row.key, &plan_step(plan, answer), text, mark, &c)
            }
            _ if row.kind == Kind::Answers => answered::answers(answered::answers_of(event, result), &c),
            ChatEvent::ToolUse { input, .. } if row.kind == Kind::Denied => {
                let cwd = session.cwd.as_deref().unwrap_or_default();
                let words = answered::denied_words(event, result, cwd).unwrap_or_default();
                let input = open.then(|| serde_json::to_string_pretty(input).unwrap_or_default());
                answered::denied(&this, &row.key, (words, result), input, mark, &c)
            }
            ChatEvent::ToolUse {
                id,
                name,
                summary,
                input,
                ..
            } => {
                let label = if name == LOOK_TOOL {
                    looked_at(result.and_then(|r| match r {
                        ChatEvent::ToolResult { text, .. } => Some(text.as_str()),
                        _ => None,
                    }))
                } else {
                    named(name, input, summary)
                };
                let input = (!input.is_null()).then(|| serde_json::to_string_pretty(input).unwrap_or_default());
                let output = result.filter(|_| open).and_then(|r| match r {
                    ChatEvent::ToolResult { text, cut, .. } => self.output(id, text, *cut, &c, cx),
                    _ => None,
                });
                timeline::step(&this, row, open, label, result, input, output, mark, &c)
            }
            ChatEvent::System { id, text, at, .. } if let Some(said) = t.said_by_build(id, text, cx) => {
                if said.is_plan() {
                    lines::plan_card(&said, t.page.clone(), &c, cx)
                } else {
                    lines::card(said, *at, t.page.clone(), &c)
                }
            }
            ChatEvent::System { text, starts: true, .. } => timeline::day_line(text, &c).into_any_element(),
            ChatEvent::System { text, error, .. } => note(text.clone(), if *error { c.err } else { c.fg_muted }),
            ChatEvent::Result { stopped: true, .. } => timeline::stopped(&c),
            ChatEvent::Result { id, text, .. } => Transcript::failed(&this, id, text, label, &c, cx),
            ChatEvent::Blocked {
                id,
                reason,
                allowed,
                dir,
                ..
            } => {
                let id = id.clone();
                let label = if dir.is_some() { "Add folder" } else { "Allow" };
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
                                .label(label)
                                .on_click(move |_, _, cx| {
                                    let id = id.clone();
                                    entity.update(cx, |t, cx| t.send(ClientMessage::AllowBlocked { id }, cx));
                                }),
                        )
                    })
                    .into_any_element()
            }
            ChatEvent::Review { .. } => undone::review(&this, event, store, &c),
            ChatEvent::ToolResult { .. }
            | ChatEvent::Thinking { .. }
            | ChatEvent::Status { .. }
            | ChatEvent::Agent(_)
            | ChatEvent::Other => div().into_any_element(),
        };
        let gap = match event {
            _ if row.fold.is_some() || row.kind.timeline() => px(0.),
            ChatEvent::User { .. } => px(0.),
            _ => tokens::SPACE_4,
        };
        let unpaged = store.unpaged().filter(|_| ix == 0);
        div()
            .w_full()
            .children(unpaged.map(|why| Transcript::unpaged(&this, why, cx)))
            .child(div().relative().px(tokens::SPACE_16).py(gap).child(body))
    }
}
