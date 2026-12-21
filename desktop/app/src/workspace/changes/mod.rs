// Source Control: the chat folder's staged and unstaged files with stage, unstage and the commit box in the side pane,
// and the history graph with compare between refs in the main area. A file opens as an inline diff against HEAD,
// where the editor stages, unstages or reverts one block.
pub mod history;
mod lanes;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::files::fetch;
use crate::net::{Api, GitFile, GitStatus};
use crate::theme::{Theme, tokens};

// Asks to show a changed file as a diff.
pub struct OpenDiff(pub String);
// Asks to show the history graph in the main area.
pub struct ShowHistory;

pub struct Changes {
    api: Api,
    chat: String,
    pub status: Option<GitStatus>,
    message: Entity<InputState>,
    note: Option<String>,
    busy: bool,
    // A commit went through, so the next render empties the message.
    committed: bool,
    _sub: Subscription,
}

impl EventEmitter<OpenDiff> for Changes {}
impl EventEmitter<ShowHistory> for Changes {}

impl Changes {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let message = cx.new(|cx| InputState::new(window, cx).placeholder("Message (Enter to commit)"));
        let sub = cx.subscribe(&message, |c, _, ev: &InputEvent, cx| {
            if let InputEvent::PressEnter { .. } = ev {
                c.commit(cx);
            }
        });
        Self {
            api,
            chat: String::new(),
            status: None,
            message,
            note: None,
            busy: false,
            committed: false,
            _sub: sub,
        }
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.status = None;
        self.note = None;
        self.refresh(cx);
    }

    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        fetch(
            cx,
            move || api.git_status(&chat),
            |c, r, cx| {
                match r {
                    Ok(s) => c.status = Some(s),
                    Err(e) => c.note = Some(e.to_string()),
                }
                cx.notify();
            },
        );
    }

    // Runs a git write, then reads the status again; a refusal shows its text.
    fn write(
        &mut self,
        done: &'static str,
        work: impl FnOnce(&Api, &str) -> crate::net::NetResult<()> + Send + 'static,
        cx: &mut Context<Self>,
    ) {
        let (api, chat) = (self.api.clone(), self.chat.clone());
        self.busy = true;
        fetch(
            cx,
            move || work(&api, &chat).map_err(|e| e.to_string()),
            move |c, r, cx| {
                c.busy = false;
                c.committed = r.is_ok() && done == "Committed";
                c.note = Some(r.map_or_else(|e| e, |_| done.to_owned()));
                c.refresh(cx);
            },
        );
    }

    fn stage(&mut self, paths: Vec<String>, on: bool, cx: &mut Context<Self>) {
        if paths.is_empty() {
            return;
        }
        let done = if on { "Staged" } else { "Unstaged" };
        self.write(done, move |api, chat| api.stage(chat, &paths, on), cx);
    }

    fn commit(&mut self, cx: &mut Context<Self>) {
        let text = self.message.read(cx).value().to_string();
        if text.trim().is_empty() || self.busy {
            return;
        }
        self.write("Committed", move |api, chat| api.commit(chat, &text), cx);
    }

    fn files(&self, staged: bool) -> Vec<&GitFile> {
        self.status
            .iter()
            .flat_map(|s| &s.files)
            .filter(|f| f.staged == staged)
            .collect()
    }

    fn section(&self, staged: bool, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let files = self.files(staged);
        let all: Vec<String> = files.iter().map(|f| f.path.clone()).collect();
        let (title, action, tip) = if staged {
            ("Staged Changes", "Unstage All", "−")
        } else {
            ("Changes", "Stage All", "+")
        };
        let header = div()
            .flex()
            .items_center()
            .justify_between()
            .px(tokens::SPACE_8)
            .pt(tokens::SPACE_8)
            .text_size(tokens::TEXT_META)
            .text_color(c.fg_muted)
            .child(format!("{} ({})", title.to_uppercase(), files.len()))
            .child(
                Button::new(("all", staged as usize))
                    .label(action)
                    .ghost()
                    .xsmall()
                    .disabled(files.is_empty() || self.busy)
                    .on_click(cx.listener(move |ch, _, _, cx| ch.stage(all.clone(), !staged, cx))),
            );
        let rows = files.into_iter().enumerate().map(|(i, f)| {
            let (open, one) = (f.path.clone(), vec![f.path.clone()]);
            let (dir, name) = f.path.rsplit_once('/').map_or(("", f.path.as_str()), |(d, n)| (d, n));
            let tone = match f.status.as_str() {
                _ if f.conflict => c.err,
                "A" | "?" => c.ok,
                "D" => c.err,
                _ => c.warn,
            };
            div()
                .id((if staged { "staged" } else { "work" }, i))
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .h(tokens::H_TREE)
                .px(tokens::SPACE_8)
                .hover(|d| d.bg(c.list_hover))
                .child(div().flex_none().text_color(c.fg_strong).child(name.to_owned()))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(dir.to_owned()),
                )
                .child(
                    Button::new((if staged { "unstage" } else { "stage" }, i))
                        .label(tip)
                        .ghost()
                        .xsmall()
                        .disabled(self.busy)
                        .on_click(cx.listener(move |ch, _, _, cx| {
                            cx.stop_propagation();
                            ch.stage(one.clone(), !staged, cx)
                        })),
                )
                .child(div().flex_none().w(px(12.)).text_color(tone).child(if f.conflict {
                    "!".into()
                } else {
                    f.status.clone()
                }))
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenDiff(open.clone()))))
        });
        div().flex().flex_col().child(header).children(rows)
    }

    pub fn bridge_state(&self) -> serde_json::Value {
        let paths = |staged| self.files(staged).iter().map(|f| f.path.clone()).collect::<Vec<_>>();
        serde_json::json!({
            "branch": self.status.as_ref().map(|s| &s.branch),
            "staged": paths(true),
            "unstaged": paths(false),
            "note": self.note,
        })
    }
}

impl Render for Changes {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if std::mem::take(&mut self.committed) {
            self.message.update(cx, |m, cx| m.set_value("", window, cx));
        }
        let c = Theme::of(cx).c;
        let branch = self.status.as_ref().map(|s| {
            let mut t = s.branch.clone();
            if s.ahead > 0 {
                t.push_str(&format!(" ↑{}", s.ahead));
            }
            if s.behind > 0 {
                t.push_str(&format!(" ↓{}", s.behind));
            }
            t
        });
        let can_commit = !self.busy && !self.files(true).is_empty();
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .h(tokens::H_HEADER)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .overflow_hidden()
                            .text_ellipsis()
                            .text_color(c.fg_strong)
                            .child(branch.unwrap_or_default()),
                    )
                    .child(
                        Button::new("scm-refresh")
                            .label("Refresh")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|ch, _, _, cx| ch.refresh(cx))),
                    )
                    .child(
                        Button::new("scm-history")
                            .label("History")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(ShowHistory))),
                    ),
            )
            .child(
                div()
                    .flex()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .child(div().flex_1().child(Input::new(&self.message)))
                    .child(
                        Button::new("scm-commit")
                            .label("Commit")
                            .primary()
                            .xsmall()
                            .disabled(!can_commit)
                            .on_click(cx.listener(|ch, _, _, cx| ch.commit(cx))),
                    ),
            )
            .children(self.note.clone().map(|n| {
                div()
                    .px(tokens::SPACE_8)
                    .pt(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(n)
            }))
            .child(
                div()
                    .id("scm-files")
                    .flex_1()
                    .overflow_y_scroll()
                    .child(self.section(true, cx))
                    .child(self.section(false, cx)),
            )
    }
}
