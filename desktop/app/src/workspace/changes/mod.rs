// Source Control: the chat folder's staged and unstaged files with stage, unstage and the commit box in the side pane,
// and the history graph with compare between refs in the main area. A file opens as an inline diff against HEAD,
// where the editor stages, unstages or reverts one block.
pub mod history;
mod lanes;

use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::switch::Switch;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use super::files::fetch;
use crate::net::{Api, GitFile, GitStatus};
use crate::theme::{Theme, file_icon, icons, tokens};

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
    amend: bool,
    hint: String,
    // Push once the running commit goes through.
    push_after: bool,
    // Staged and unstaged sections folded shut.
    folded: [bool; 2],
    // A generated message waiting for the next render to put it in the box.
    generated: Option<String>,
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
            amend: false,
            hint: String::new(),
            push_after: false,
            folded: [false; 2],
            generated: None,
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
                if std::mem::take(&mut c.push_after) && c.committed {
                    c.sync("push", "Pushed", cx);
                } else {
                    c.refresh(cx);
                }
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
        if text.trim().is_empty() || self.busy || !(self.amend || !self.files(true).is_empty()) {
            return;
        }
        let amend = std::mem::take(&mut self.amend);
        self.write("Committed", move |api, chat| api.commit(chat, &text, amend), cx);
    }

    fn sync(&mut self, route: &'static str, done: &'static str, cx: &mut Context<Self>) {
        self.write(done, move |api, chat| api.git_post(chat, route, json!({})), cx);
    }

    fn generate(&mut self, cx: &mut Context<Self>) {
        let (api, chat, amend) = (self.api.clone(), self.chat.clone(), self.amend);
        self.busy = true;
        self.note = Some("Writing a message…".into());
        fetch(
            cx,
            move || api.commit_message(&chat, amend).map_err(|e| e.to_string()),
            |c, r, cx| {
                c.busy = false;
                match r {
                    Ok(m) => {
                        c.note = None;
                        c.generated = Some(m);
                    }
                    Err(e) => c.note = Some(e),
                }
                cx.notify();
            },
        );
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
        let k = staged as usize;
        let folded = self.folded[k];
        let (title, act_icon, act_tip) = if staged {
            ("Staged Changes", "remove", "Unstage All Changes")
        } else {
            ("Changes", "add", "Stage All Changes")
        };
        let group = SharedString::from(format!("sh-{k}"));
        let header = div()
            .id(("scm-sh", k))
            .group(group.clone())
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .h(tokens::H_TREE)
            .px(tokens::SPACE_12)
            .text_color(c.fg)
            .child(icon(if folded { "chevron-right" } else { "chevron-down" }, c.fg))
            .child(
                div()
                    .flex_1()
                    .text_size(tokens::TEXT_META)
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(title.to_uppercase()),
            )
            .child(div().invisible().group_hover(group, |s| s.visible()).child(
                icon_button(("scm-all", k), act_icon, act_tip, &c).on_click(cx.listener(move |ch, _, _, cx| {
                    cx.stop_propagation();
                    ch.stage(all.clone(), !staged, cx)
                })),
            ))
            .child(count_pill(files.len(), &c))
            .on_click(cx.listener(move |ch, _, _, cx| {
                ch.folded[k] = !ch.folded[k];
                cx.notify();
            }));
        let rows = files.into_iter().enumerate().filter(|_| !folded).map(|(i, f)| {
            let (open, one) = (f.path.clone(), vec![f.path.clone()]);
            let (dir, name) = f.path.rsplit_once('/').map_or(("", f.path.as_str()), |(d, n)| (d, n));
            let letter = if f.conflict { "C" } else { f.status.as_str() };
            let letter = if letter == "?" { "U" } else { letter };
            let tone = match letter {
                "M" => rgb(0xe0b94d).into(),
                "A" | "U" => c.ok,
                "D" | "C" => c.err,
                "R" => c.accent,
                _ => c.fg,
            };
            let row_group = SharedString::from(format!("scm-row-{k}-{i}"));
            div()
                .id((if staged { "staged" } else { "work" }, i))
                .group(row_group.clone())
                .flex()
                .items_center()
                .h(tokens::H_TREE)
                .pl(px(28.))
                .pr(tokens::SPACE_12)
                .hover(|d| d.bg(c.list_hover))
                .child(file_icon::icon(name, false, false))
                .child(
                    div()
                        .flex_none()
                        .ml(tokens::SPACE_6)
                        .text_color(tone)
                        .when(letter == "D", |d| d.line_through())
                        .child(name.to_owned()),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .pl(tokens::SPACE_6)
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(dir.to_owned()),
                )
                .child(
                    div().invisible().group_hover(row_group, |s| s.visible()).child(
                        icon_button(
                            (if staged { "unstage" } else { "stage" }, i),
                            if staged { "remove" } else { "add" },
                            if staged { "Unstage Changes" } else { "Stage Changes" },
                            &c,
                        )
                        .on_click(cx.listener(move |ch, _, _, cx| {
                            cx.stop_propagation();
                            ch.stage(one.clone(), !staged, cx)
                        })),
                    ),
                )
                .child(
                    div()
                        .flex_none()
                        .w(tokens::SPACE_16)
                        .text_center()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(tone)
                        .child(letter.to_owned()),
                )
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
        if let Some(text) = self.generated.take() {
            self.message.update(cx, |m, cx| m.set_value(text, window, cx));
        }
        let c = Theme::of(cx).c;
        let branch = self.status.as_ref().map(|s| s.branch.clone()).unwrap_or_default();
        let hint = format!("Message (Enter to commit on {branch})");
        if self.hint != hint {
            self.hint = hint.clone();
            self.message.update(cx, |m, cx| m.set_placeholder(hint, window, cx));
        }
        let (ahead, behind) = self.status.as_ref().map_or((0, 0), |s| (s.ahead, s.behind));
        let can_commit = !self.busy && (self.amend || !self.files(true).is_empty());
        let staged = !self.files(true).is_empty();
        let sync = |id: &'static str, name: &'static str, tip: &'static str, count: i64| {
            div()
                .id(id)
                .flex()
                .items_center()
                .gap(tokens::SPACE_2)
                .h(px(22.))
                .px(tokens::SPACE_6)
                .rounded(tokens::R_CONTROL)
                .text_size(tokens::TEXT_SMALL)
                .hover(|d| d.bg(c.list_selected))
                .tooltip(move |window, cx| Tooltip::new(tip).build(window, cx))
                .child(icon(name, c.fg))
                .when(count > 0, |d| d.child(count.to_string()))
        };
        let commit_fg = if can_commit {
            c.on_accent
        } else {
            c.on_accent.opacity(0.55)
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .h(tokens::H_HEADER)
                    .px(tokens::SPACE_12)
                    .child(
                        div()
                            .flex_1()
                            .text_size(tokens::TEXT_TITLE)
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Source control"),
                    )
                    .child(
                        icon_button("scm-refresh", "refresh", "Refresh", &c)
                            .on_click(cx.listener(|ch, _, _, cx| ch.refresh(cx))),
                    )
                    .child(
                        icon_button("scm-history", "ellipsis", "Show the history graph", &c)
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(ShowHistory))),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .h(px(26.))
                    .pl(tokens::SPACE_6)
                    .pr(tokens::SPACE_4)
                    .pb(tokens::SPACE_4)
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(tokens::SPACE_4)
                            .h(px(22.))
                            .px(tokens::SPACE_6)
                            .text_size(tokens::TEXT_SMALL)
                            .child(icon("source-control", c.fg))
                            .child(branch),
                    )
                    .child(div().flex_1())
                    .child(
                        sync("scm-fetch", "repo-fetch", "Fetch from all remotes", 0)
                            .on_click(cx.listener(|ch, _, _, cx| ch.sync("fetch", "Fetched", cx))),
                    )
                    .child(
                        sync("scm-pull", "repo-pull", "Pull", behind)
                            .on_click(cx.listener(|ch, _, _, cx| ch.sync("pull", "Pulled", cx))),
                    )
                    .child(
                        sync("scm-push", "repo-push", "Push", ahead)
                            .on_click(cx.listener(|ch, _, _, cx| ch.sync("push", "Pushed", cx))),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_none()
                    .gap(tokens::SPACE_6)
                    .px(tokens::SPACE_12)
                    .pb(tokens::SPACE_8)
                    .child(
                        div()
                            .relative()
                            .h(px(30.))
                            .rounded(tokens::R_DIALOG)
                            .bg(c.field)
                            .pl(tokens::SPACE_8)
                            .pr(tokens::SPACE_24)
                            .flex()
                            .items_center()
                            .child(Input::new(&self.message).appearance(false))
                            .child(
                                div().absolute().top(px(5.)).right(px(2.)).child(
                                    icon_button("scm-generate", "sparkle", "Write a commit message", &c)
                                        .on_click(cx.listener(|ch, _, _, cx| ch.generate(cx))),
                                ),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .h(px(18.))
                            .text_size(tokens::TEXT_SMALL)
                            .child(div().flex_1().child("Amend"))
                            .child(Switch::new("scm-amend").checked(self.amend).on_click(cx.listener(
                                |ch, on: &bool, _, cx| {
                                    ch.amend = *on;
                                    cx.notify();
                                },
                            ))),
                    )
                    .child(
                        div()
                            .flex()
                            .h(px(26.))
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(commit_fg)
                            .child(
                                div()
                                    .id("scm-commit")
                                    .flex()
                                    .flex_1()
                                    .items_center()
                                    .justify_center()
                                    .gap(tokens::SPACE_4)
                                    .rounded_l(tokens::R_CONTROL)
                                    .bg(c.accent_fill)
                                    .child(icon("check", commit_fg))
                                    .child(if self.amend { "Amend" } else { "Commit" })
                                    .on_click(cx.listener(|ch, _, _, cx| ch.commit(cx))),
                            )
                            .child(div().w(px(1.)).bg(c.surf_sidebar))
                            .child(
                                div()
                                    .id("scm-commit-push")
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .w(px(26.))
                                    .rounded_r(tokens::R_CONTROL)
                                    .bg(c.accent_fill)
                                    .tooltip(|window, cx| Tooltip::new("Commit and Push").build(window, cx))
                                    .child(icon("chevron-down", c.on_accent))
                                    .on_click(cx.listener(|ch, _, _, cx| {
                                        ch.commit(cx);
                                        if ch.busy {
                                            ch.push_after = true;
                                        }
                                    })),
                            ),
                    ),
            )
            .children(self.note.clone().map(|n| {
                div()
                    .px(tokens::SPACE_12)
                    .pb(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(n)
            }))
            .child(
                div()
                    .id("scm-files")
                    .flex_1()
                    .overflow_y_scroll()
                    .when(staged, |d| d.child(self.section(true, cx)))
                    .child(self.section(false, cx)),
            )
    }
}

fn icon(name: &str, color: Hsla) -> Svg {
    svg()
        .path(icons::path(name))
        .size(px(16.))
        .flex_none()
        .text_color(color)
}

fn icon_button(
    id: impl Into<ElementId>,
    name: &'static str,
    tip: &'static str,
    c: &crate::theme::tokens::Colors,
) -> Stateful<Div> {
    let hover = c.list_selected;
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(20.))
        .rounded(tokens::R_CONTROL)
        .hover(move |d| d.bg(hover))
        .tooltip(move |window, cx| Tooltip::new(tip).build(window, cx))
        .child(icon(name, c.fg))
}

fn count_pill(n: usize, c: &crate::theme::tokens::Colors) -> Div {
    div()
        .flex_none()
        .min_w(px(18.))
        .h(px(18.))
        .px(tokens::SPACE_6)
        .rounded(px(9.))
        .bg(c.list_selected)
        .text_size(tokens::TEXT_META)
        .line_height(px(18.))
        .text_center()
        .child(n.to_string())
}
