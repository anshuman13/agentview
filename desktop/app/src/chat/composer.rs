// The message box under the transcript: Enter sends, Shift+Enter adds a line, Escape stops the turn.
use gpui_kit::component::input::{Escape, InputEvent, Paste, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::head::{context_percent, mode_icon, provider_label, settings_label};
use super::timeline::icon;
use crate::net::{Api, server};
use crate::protocol::ClientMessage;
use crate::shell::RunInTerminal;
use crate::store::Store;
use crate::theme::{Theme, tokens};
use crate::workspace::terminal::rules::shell_command;

// What sending `text` posts: a new turn when idle, a queued message while a turn runs.
pub fn message(text: &str, running: bool, id: String) -> Option<ClientMessage> {
    let text = text.trim().to_owned();
    if text.is_empty() {
        return None;
    }
    let id = Some(id);
    Some(if running {
        ClientMessage::Queue { text, id }
    } else {
        ClientMessage::Prompt { text, id }
    })
}

pub struct Composer {
    store: Entity<Store>,
    input: Entity<TextareaState>,
    hint: String,
    _subs: Vec<Subscription>,
}

impl Composer {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| {
            TextareaState::new(window, cx)
                .submit_on_enter(true)
                .auto_grow(1, 10)
                .placeholder("Ask anything · / commands · @ files · @chat: chats")
        });
        let subs = vec![
            cx.subscribe_in(&input, window, |c, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { shift: false, .. } = ev {
                    c.submit(window, cx);
                }
            }),
            cx.observe(&store, |_, _, cx| cx.notify()),
        ];
        Self {
            store,
            input,
            hint: String::new(),
            _subs: subs,
        }
    }

    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |i, cx| i.focus(window, cx));
    }

    pub fn set_text(&self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |i, cx| {
            i.set_value(text, window, cx);
            i.focus(window, cx);
        });
    }

    pub fn text(&self, cx: &App) -> String {
        self.input.read(cx).value().to_string()
    }

    fn running(&self, cx: &App) -> bool {
        self.store.read(cx).chats.session.running == Some(true)
    }

    // Cmd+V with an image on the clipboard uploads it and adds its "[Image: path]" mark, as on the web.
    fn paste_image(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let image = cx.read_from_clipboard().and_then(|c| {
            c.into_entries().find_map(|e| match e {
                ClipboardEntry::Image(i) => Some(i),
                _ => None,
            })
        });
        let Some(image) = image else { return };
        cx.stop_propagation();
        let (mime, ext) = (image.format().mime_type(), image.format().extension());
        let api = Api::new(server());
        let input = self.input.clone();
        cx.spawn_in(window, async move |_, cx| {
            let name = format!("pasted.{ext}");
            let res = cx
                .background_spawn(async move { api.paste(&name, mime, image.bytes()) })
                .await;
            let mark = match res {
                Ok(path) if !path.is_empty() => format!("[Image: {path}] "),
                _ => return,
            };
            let _ = input.update_in(cx, |i, window, cx| i.insert(mark, window, cx));
        })
        .detach();
    }

    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.text(cx);
        if let Some(cmd) = shell_command(&text) {
            window.dispatch_action(Box::new(RunInTerminal { cmd: cmd.to_owned() }), cx);
            self.input.update(cx, |i, cx| i.set_value("", window, cx));
            return;
        }
        let Some(msg) = message(&text, self.running(cx), uuid::Uuid::new_v4().to_string()) else {
            return;
        };
        self.store.update(cx, |s, cx| s.send(msg, cx));
        self.input.update(cx, |i, cx| i.set_value("", window, cx));
    }

    fn stop(&mut self, cx: &mut Context<Self>) {
        if self.running(cx) {
            self.store.update(cx, |s, cx| s.send(ClientMessage::Interrupt, cx));
        }
    }
}

impl Render for Composer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let running = self.running(cx);
        let chats = &self.store.read(cx).chats;
        let session = &chats.session;
        let hint = placeholder(
            provider_label(session.provider.as_deref()),
            !chats.pending.is_empty(),
            session.compacting == Some(true),
            running,
        );
        let settings = settings_label(session);
        let mode = mode_icon(session.permission_mode.as_deref());
        let context = context_percent(session);
        if self.hint != hint {
            self.hint = hint.clone();
            self.input.update(cx, |i, cx| i.set_placeholder(hint, window, cx));
        }
        let this = cx.entity();
        let toolbar = |id: &'static str, name: &'static str| {
            div()
                .id(id)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(22.))
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .child(icon(name, px(16.), c.fg))
        };
        let action = div()
            .id(if running { "stop" } else { "send" })
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .size(px(26.))
            .ml(px(2.))
            .rounded(tokens::R_CONTROL)
            .bg(c.list_selected)
            .cursor_pointer()
            .hover(|d| d.bg(c.border))
            .child(icon(if running { "debug-stop" } else { "arrow-up" }, px(14.), c.fg))
            .on_click(move |_, window, cx| {
                this.update(cx, |c, cx| if running { c.stop(cx) } else { c.submit(window, cx) })
            });
        let foot = div()
            .flex()
            .items_center()
            .gap(px(2.))
            .pt(px(2.))
            .pr(tokens::SPACE_4)
            .pb(tokens::SPACE_4)
            .pl(px(2.))
            .child(
                div()
                    .id("chat-settings")
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .h(px(22.))
                    .px(tokens::SPACE_6)
                    .rounded(tokens::R_CONTROL)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .text_size(tokens::TEXT_SMALL)
                    .line_height(px(16.))
                    .text_color(c.fg_muted)
                    .child(icon(mode, px(16.), c.fg_muted))
                    .child(settings)
                    .child(icon("chevron-down", px(16.), c.fg_muted)),
            )
            .child(div().flex_1())
            .child(toolbar("attach", "file-add"))
            .child(toolbar("voice", "mic"))
            .child(action);
        div()
            .flex()
            .flex_col()
            .flex_none()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_16)
            .pt(tokens::SPACE_8)
            .pb(tokens::SPACE_12)
            .on_action(cx.listener(|c, _: &Escape, _, cx| c.stop(cx)))
            .capture_action(cx.listener(|c, _: &Paste, window, cx| c.paste_image(window, cx)))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .rounded(tokens::R_MENU)
                    .border_1()
                    .border_color(c.border)
                    .bg(c.field)
                    .child(
                        Textarea::new(&self.input)
                            .appearance(false)
                            .min_h(px(50.))
                            .text_size(tokens::TEXT_BODY)
                            .line_height(px(20.)),
                    )
                    .child(foot),
            )
            .child(
                div()
                    .flex()
                    .justify_end()
                    .h(px(16.))
                    .text_size(tokens::TEXT_META)
                    .line_height(px(16.))
                    .text_color(c.fg_muted)
                    .children(context.map(|p| format!("{p}% context"))),
            )
            .text_color(c.fg)
    }
}

// The empty field's hint, as shared `composerPlaceholder` words it on the desktop.
pub fn placeholder(label: &str, waiting: bool, compacting: bool, running: bool) -> String {
    if waiting {
        format!("Answer above, or message {label} to stop and send")
    } else if compacting {
        "Sends when compacting is done".into()
    } else if running {
        format!("{label} reads this at its next step · ⌘Enter stops and sends")
    } else {
        "Ask anything · / commands · @ files · @chat: chats".into()
    }
}
