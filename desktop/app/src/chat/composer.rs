// The message box under the transcript: Enter sends, Shift+Enter adds a line, Escape stops the turn.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, InputEvent, Paste, Textarea, TextareaState};
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::head::{
    can, context_percent, effort_choices, effort_label, mode_choices, mode_icon, mode_label, model_choices, model_row,
    provider_label, settings_label,
};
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
        self.upload(
            vec![(format!("pasted.{ext}"), mime.to_owned(), image.bytes().to_vec())],
            window,
            cx,
        );
    }

    // The attach button: picks files, uploads each and adds its mark.
    fn attach(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let pick = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Attach".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            let Ok(Ok(Some(paths))) = pick.await else { return };
            let files = cx
                .background_spawn(async move {
                    paths
                        .iter()
                        .filter_map(|p| {
                            let name = p.file_name()?.to_string_lossy().into_owned();
                            let bytes = std::fs::read(p).ok()?;
                            Some((name.clone(), mime_for(&name).to_owned(), bytes))
                        })
                        .collect::<Vec<_>>()
                })
                .await;
            let _ = this.update_in(cx, |c, window, cx| c.upload(files, window, cx));
        })
        .detach();
    }

    // Uploads each (name, mime, bytes) through /api/paste and adds its "[Image: path]" or "[File: path]" mark.
    fn upload(&mut self, files: Vec<(String, String, Vec<u8>)>, window: &mut Window, cx: &mut Context<Self>) {
        let api = Api::new(server());
        let input = self.input.clone();
        cx.spawn_in(window, async move |_, cx| {
            let marks = cx
                .background_spawn(async move {
                    files
                        .iter()
                        .filter_map(|(name, mime, bytes)| {
                            let path = api.paste(name, mime, bytes).ok().filter(|p| !p.is_empty())?;
                            Some(attach_mark(mime, &path))
                        })
                        .collect::<String>()
                })
                .await;
            if !marks.is_empty() {
                let _ = input.update_in(cx, |i, window, cx| i.insert(marks, window, cx));
            }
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

    // The settings pill's menu: permission mode, model and effort, each a submenu as web's chat settings.
    fn settings_menu(&self, label: String, mode_icon: &'static str, cx: &App) -> impl IntoElement + use<> {
        let c = Theme::of(cx).c;
        let session = &self.store.read(cx).chats.session;
        let provider = session.provider.clone();
        let mode = session.permission_mode.clone().unwrap_or_else(|| "default".into());
        let models = model_choices(session);
        let model = model_row(session);
        let efforts = can(session, "effort").then(|| effort_choices(session));
        let effort = session.effort.clone();
        let store = self.store.clone();
        let send = move |store: &Entity<Store>, msg: ClientMessage| {
            let store = store.clone();
            move |_: &ClickEvent, _: &mut Window, cx: &mut App| store.update(cx, |s, cx| s.send(msg.clone(), cx))
        };
        Button::new("chat-settings")
            .ghost()
            .small()
            .text_color(c.fg_muted)
            .child(icon(mode_icon, px(16.), c.fg_muted))
            .child(div().text_size(tokens::TEXT_SMALL).child(label))
            .child(icon("chevron-down", px(16.), c.fg_muted))
            .dropdown_menu_with_anchor(Anchor::BottomLeft, move |m, window, cx| {
                let (to_mode, to_model, to_effort) = (store.clone(), store.clone(), store.clone());
                let (mode, provider) = (mode.clone(), provider.clone());
                let mut m = m.min_w(px(200.)).label("Chat settings");
                m = m.submenu("Permission mode", window, cx, move |mut m, _, _| {
                    for v in mode_choices(provider.as_deref()) {
                        let msg = ClientMessage::SetPermissionMode { mode: (*v).into() };
                        m = m.item(
                            PopupMenuItem::new(mode_label(Some(v)))
                                .checked(mode == *v)
                                .on_click(send(&to_mode, msg)),
                        );
                    }
                    m
                });
                let (models, model) = (models.clone(), model.clone());
                if !models.is_empty() {
                    m = m.submenu("Model", window, cx, move |mut m, _, _| {
                        m = m.max_h(px(420.)).scrollable(true);
                        for (v, name) in &models {
                            let msg = ClientMessage::SetModel { model: v.clone() };
                            let checked = model.as_deref() == Some(v.as_str());
                            m = m.item(
                                PopupMenuItem::new(name.clone())
                                    .checked(checked)
                                    .on_click(send(&to_model, msg)),
                            );
                        }
                        m
                    });
                }
                if let Some(efforts) = efforts.clone() {
                    let effort = effort.clone();
                    m = m.submenu("Effort", window, cx, move |mut m, _, _| {
                        for v in &efforts {
                            let msg = ClientMessage::SetEffort { effort: (*v).into() };
                            let checked = effort.as_deref() == Some(*v);
                            m = m.item(
                                PopupMenuItem::new(effort_label(v))
                                    .checked(checked)
                                    .on_click(send(&to_effort, msg)),
                            );
                        }
                        m
                    });
                }
                m
            })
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
            .child(self.settings_menu(settings, mode, cx))
            .child(div().flex_1())
            .child(toolbar("attach", "file-add").on_click(cx.listener(|c, _, window, cx| c.attach(window, cx))))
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

// Shared `attachMark` with the space the composer adds after it.
pub fn attach_mark(mime: &str, path: &str) -> String {
    let kind = if mime.starts_with("image/") { "Image" } else { "File" };
    format!("[{kind}: {path}] ")
}

// The upload's mime type from its extension: images by type, anything else as bytes.
pub fn mime_for(name: &str) -> &'static str {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        _ => "application/octet-stream",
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
