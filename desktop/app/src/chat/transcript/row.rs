// One transcript row as its own view, so new content redraws the row it belongs to and no other.
use gpui_kit::component::button::Button;
use gpui_kit::component::text::TextViewState;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rows::{Kind, Row, plan_step, said, step_label};
use super::sketch::Sketch;
use super::{review, timeline};
use crate::chat::build::lines;
use crate::chat::{Transcript, head, note};
use crate::hub::board::pictures::Pictures;
use crate::protocol::{ChatEvent, ClientMessage};
use crate::shell::frames;
use crate::theme::menu::Entry;
use crate::theme::{Theme, tokens};

pub struct RowView {
    list: WeakEntity<Transcript>,
    key: String,
    // A reply's or a plan's text, parsed off the foreground thread as it grows. The row draws again when that is done.
    text: Option<Entity<TextViewState>>,
    // The text is longer than the list last measured.
    grew: bool,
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
            text,
            grew: false,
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

    // Reads the sketch and takes its picture again.
    pub fn sketch_again(&mut self, cx: &mut Context<Self>) {
        if let Some(sketch) = &mut self.sketch {
            sketch.again(cx);
        }
        cx.notify();
    }

    fn parsed(&mut self, cx: &mut Context<Self>) {
        cx.notify();
        if std::mem::take(&mut self.grew) {
            let _ = self.list.update(cx, |t, cx| t.measure(&self.key, cx));
        }
    }
}

// The menu of an answer that knew memories; the others have Copy alone.
fn reply_menu(list: WeakEntity<Transcript>, id: &str, text: &str) -> Vec<Entry> {
    let (answer, copy) = (id.to_owned(), text.to_owned());
    vec![
        Entry::new("What it remembered", "lightbulb", move |window, cx| {
            let _ = list.update(cx, |t, cx| t.show_used(&answer, window, cx));
        }),
        Entry::new("Copy the answer", "copy", move |_, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(copy.clone()));
        }),
    ]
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
        let events = &store.chats.events;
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
            _ if let Some(fold) = &row.fold => {
                let doing = fold.doing.and_then(|i| match events.get(i)? {
                    ChatEvent::ToolUse {
                        name, summary, input, ..
                    } => {
                        let (tool, object) = named(name, input, summary);
                        Some(if object.is_empty() { tool } else { object })
                    }
                    _ => None,
                });
                timeline::fold(&this, &row.key, fold, doing, mark, &c)
            }
            ChatEvent::User {
                text,
                already_read,
                sending,
                ..
            } => timeline::user(text, *already_read, *sending, &c),
            ChatEvent::Assistant { id, text, at, .. } => match &self.text {
                Some(state) if row.kind == Kind::Note => timeline::note(state, &c).into_any_element(),
                Some(state) => {
                    let shows = row.newest || self.copy.is_focused(window);
                    let menu = t.knew(*at, cx).then(|| reply_menu(self.list.clone(), id, &said(text)));
                    timeline::reply(id, state, &said(text), *at, (shows, &self.copy), menu, &c)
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
            ChatEvent::ToolUse {
                name, summary, input, ..
            } => {
                let label = named(name, input, summary);
                let input = (!input.is_null()).then(|| serde_json::to_string_pretty(input).unwrap_or_default());
                timeline::step(&this, row, open, label, result, input, mark, &c)
            }
            ChatEvent::System { id, text, at, .. } if let Some(said) = t.said_by_build(id, text, cx) => {
                if said.is_plan() {
                    lines::plan_card(&said, t.page.clone(), &c, cx)
                } else {
                    lines::card(said, *at, t.page.clone(), &c)
                }
            }
            ChatEvent::System { text, error, .. } => note(text.clone(), if *error { c.err } else { c.fg_muted }),
            ChatEvent::Result { stopped: true, .. } => note("Stopped".into(), c.fg_muted),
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
            ChatEvent::Review { id, files, result, .. } => review::card(&this, id, files, result.as_deref(), &c),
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
        let hit = t.find.as_ref().is_some_and(|f| f.hit.as_ref() == Some(&self.key));
        let unpaged = store.unpaged().filter(|_| ix == 0);
        div()
            .w_full()
            .children(unpaged.map(|why| Transcript::unpaged(&this, why, cx)))
            .child(
                div()
                    .relative()
                    .px(tokens::SPACE_16)
                    .py(gap)
                    .child(body)
                    // Over the row, so the outline takes no room.
                    .when(hit, |d| {
                        d.child(
                            div()
                                .absolute()
                                .top_0()
                                .bottom_0()
                                .left(tokens::SPACE_8)
                                .right(tokens::SPACE_8)
                                .rounded(tokens::R_DIALOG)
                                .border_2()
                                .border_color(c.accent),
                        )
                    }),
            )
    }
}
