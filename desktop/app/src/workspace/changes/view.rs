// The Source Control pane as the web draws it: the title row, the sync bar (branch, last fetch, Fetch, Pull, Push),
// the commit box, then Staged Changes and Changes with hover actions and the status letter on each row.
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::Textarea;
use gpui_kit::component::menu::{ContextMenuExt, DropdownMenu, PopupMenuItem};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{Disableable, Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{self, ROW_CAP, SUBJECT_MAX};
use super::{Changes, OpenDiff, ShowHistory};
use crate::net::GitFile;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, file_icon, icons, tokens};
use crate::workspace::files::OpenFile;

fn icon(name: &str, color: Hsla) -> Svg {
    svg()
        .path(icons::path(name))
        .size(px(16.))
        .flex_none()
        .text_color(color)
}

fn codicon(name: &str) -> Icon {
    Icon::empty().path(icons::path(name))
}

// A 22px icon button; `on` false greys it out and drops the click.
fn act(id: impl Into<ElementId>, name: &str, on: bool, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(22.))
        .rounded(tokens::R_CONTROL)
        .child(icon(name, c.fg))
        .when(on, |d| d.cursor_pointer().hover(move |d| d.bg(hover)))
        .when(!on, |d| d.opacity(0.4))
}

fn tone(letter: &str, c: &Colors) -> Hsla {
    match letter {
        "M" => c.modified,
        "A" | "U" => c.ok,
        "D" | "!" => c.err,
        "R" => c.accent,
        _ => c.fg,
    }
}

impl Changes {
    fn title_row(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let me = cx.entity().downgrade();
        let idle = self.busy.is_none();
        div()
            .flex()
            .flex_none()
            .items_center()
            .h(tokens::H_HEADER)
            .pl(tokens::SPACE_12)
            .pr(tokens::SPACE_8)
            .gap(tokens::SPACE_2)
            .child(
                div()
                    .flex_1()
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(c.fg)
                    .child("Source control"),
            )
            .child(act("scm-refresh", "refresh", true, c).on_click(cx.listener(|ch, _, _, cx| ch.refresh(cx))))
            .child(
                Button::new("scm-more")
                    .icon(codicon("ellipsis"))
                    .ghost()
                    .xsmall()
                    .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                        let item = |label: &'static str, run: fn(&mut Changes, &mut Context<Changes>)| {
                            let me = me.clone();
                            PopupMenuItem::new(label).disabled(!idle).on_click(move |_, _, cx| {
                                let _ = me.update(cx, run);
                            })
                        };
                        m.min_w(px(180.))
                            .item(item("View History", |_, cx| cx.emit(ShowHistory)))
                            .separator()
                            .item(item("Fetch", |ch, cx| ch.sync("fetch", cx)))
                            .item(item("Pull", |ch, cx| ch.sync("pull", cx)))
                            .item(item("Push", |ch, cx| ch.sync("push", cx)))
                    }),
            )
    }

    fn sync_bar(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let status = self.status.as_ref();
        let branch = status.map_or(String::new(), |s| s.branch.clone());
        let (ahead, behind) = status.map_or((0, 0), |s| (s.ahead, s.behind));
        let idle = self.busy.is_none();
        let sync = |id: &'static str, name: &'static str, route: &'static str, count: i64, cx: &mut Context<Self>| {
            let running = self.busy == Some(route);
            div()
                .flex()
                .flex_none()
                .items_center()
                .child(
                    act(id, if running { "loading" } else { name }, idle, c)
                        .size(px(26.))
                        .when(idle, |d| {
                            d.on_click(cx.listener(move |ch, _, _, cx| ch.sync(route, cx)))
                        }),
                )
                .when(count > 0, |d| {
                    d.child(
                        div()
                            .pr(tokens::SPACE_4)
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg)
                            .child(count.to_string()),
                    )
                })
        };
        div()
            .flex()
            .flex_none()
            .items_center()
            .h(px(26.))
            .pl(tokens::SPACE_12 - tokens::SPACE_2)
            .pr(tokens::SPACE_4)
            .gap(tokens::SPACE_2)
            .child(
                div()
                    .id("scm-branch")
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .h(px(22.))
                    .px(tokens::SPACE_2)
                    .rounded(tokens::R_CONTROL)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .child(icon("source-control", c.fg))
                    .child(
                        div()
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .child(if branch.is_empty() { "No branch".into() } else { branch }),
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(ShowHistory))),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .whitespace_nowrap()
                    .text_ellipsis()
                    .pl(tokens::SPACE_4)
                    .text_size(tokens::TEXT_META)
                    .text_color(c.fg_muted)
                    .child(rules::fetched_text(self.last_fetch, crate::hub::now_ms() as f64)),
            )
            .child(sync("scm-fetch", "repo-fetch", "fetch", 0, cx))
            .child(sync("scm-pull", "repo-pull", "pull", behind, cx))
            .child(sync("scm-push", "repo-push", "push", ahead, cx))
    }

    fn commit_box(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let me = cx.entity().downgrade();
        let text = self.text(cx);
        let changed = self.status.as_ref().map_or(0, |s| s.files.len());
        let can_commit =
            self.busy.is_none() && self.ask.is_none() && !text.trim().is_empty() && (changed > 0 || self.amend);
        let count = rules::subject_len(&text);
        let verb = if self.amend { "Amend" } else { "Commit" };
        let writing = self.busy == Some("message");
        let message = div()
            .relative()
            .rounded(tokens::R_CONTROL)
            .bg(c.field)
            .border_1()
            .border_color(c.field)
            .pl(px(5.))
            .pr(tokens::SPACE_24)
            .py(px(3.))
            .child(
                Textarea::new(&self.message)
                    .appearance(false)
                    .xsmall()
                    .text_size(tokens::TEXT_BODY)
                    .line_height(px(20.)),
            )
            .child(
                div().absolute().top(tokens::SPACE_2).right(tokens::SPACE_2).child(
                    act(
                        "scm-generate",
                        if writing { "loading" } else { "sparkle" },
                        self.busy.is_none() && changed > 0,
                        c,
                    )
                    .when(self.busy.is_none() && changed > 0, |d| {
                        d.on_click(cx.listener(|ch, _, _, cx| ch.generate(cx)))
                    }),
                ),
            )
            .when(count > SUBJECT_MAX, |d| {
                d.child(
                    div()
                        .absolute()
                        .right(tokens::SPACE_4)
                        .bottom(tokens::SPACE_2)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.err)
                        .child(format!("{count}/{SUBJECT_MAX}")),
                )
            });
        let has_head = self.status.as_ref().is_some_and(|s| !s.branch.is_empty());
        let amend = div()
            .flex()
            .items_center()
            .justify_between()
            .h(px(22.))
            .text_color(c.fg)
            .child("Amend")
            .child({
                let on = self.amend;
                div()
                    .id("scm-amend")
                    .flex()
                    .items_center()
                    .w(px(32.))
                    .h(px(16.))
                    .px(px(2.))
                    .rounded(px(8.))
                    .bg(if on { c.accent_fill } else { c.border_strong })
                    .when(on, |d| d.justify_end())
                    .when(!has_head, |d| d.opacity(0.4))
                    .child(div().size(px(12.)).rounded(px(6.)).bg(white()))
                    .when(has_head, |d| {
                        d.cursor_pointer().on_click(cx.listener(|ch, _, _, cx| {
                            ch.amend = !ch.amend;
                            cx.notify();
                        }))
                    })
            });
        let (fill, ink) = if can_commit {
            (c.accent_fill, c.on_accent)
        } else {
            (c.list_selected, c.fg_muted)
        };
        let button = div()
            .flex()
            .h(px(26.))
            .rounded(tokens::R_CONTROL)
            .overflow_hidden()
            .bg(fill)
            .text_color(ink)
            .child(
                div()
                    .id("scm-commit")
                    .flex_1()
                    .flex()
                    .items_center()
                    .justify_center()
                    .gap(tokens::SPACE_4)
                    .rounded_l(tokens::R_CONTROL)
                    .child(icon("check", ink))
                    .child(verb)
                    .when(can_commit, |d| {
                        d.cursor_pointer()
                            .hover(|d| d.bg(white().opacity(0.08)))
                            .on_click(cx.listener(|ch, _, _, cx| ch.commit(cx)))
                    }),
            )
            .child(div().w(px(1.)).my(tokens::SPACE_4).bg(ink.opacity(0.3)))
            .child(
                Button::new("scm-commit-more")
                    .icon(codicon("chevron-down"))
                    .text_color(ink)
                    .ghost()
                    .small()
                    .w(px(26.))
                    .rounded_none()
                    .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                        let item = |label: String, sync: bool| {
                            let me = me.clone();
                            PopupMenuItem::new(label)
                                .icon(codicon(if sync { "refresh" } else { "repo-push" }))
                                .on_click(move |_, _, cx| {
                                    let _ = me.update(cx, |ch, cx| ch.commit_then(Some(sync), cx));
                                })
                        };
                        m.min_w(px(180.))
                            .item(item(format!("{verb} & Push"), false))
                            .item(item(format!("{verb} & Sync"), true))
                    }),
            );
        div()
            .flex()
            .flex_none()
            .flex_col()
            .gap(tokens::SPACE_6)
            .px(tokens::SPACE_12)
            .pt(tokens::SPACE_4)
            .pb(tokens::SPACE_8)
            .child(message)
            .child(amend)
            .child(button)
    }

    fn ask_bar(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let ask = self.ask.as_ref()?;
        Some(
            div()
                .flex()
                .flex_col()
                .flex_none()
                .gap(tokens::SPACE_6)
                .mx(tokens::SPACE_12)
                .mb(tokens::SPACE_8)
                .p(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .bg(c.surf_overlay)
                .border_1()
                .border_color(c.border)
                .child(div().text_color(c.fg).child(ask.title.clone()))
                .when(matches!(ask.run, super::AskRun::Discard(_)), |d| {
                    d.child(
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child("This cannot be undone."),
                    )
                })
                .child(
                    div()
                        .flex()
                        .justify_end()
                        .gap(tokens::SPACE_6)
                        .child(
                            Button::new("scm-ask-cancel")
                                .label("Cancel")
                                .ghost()
                                .xsmall()
                                .on_click(cx.listener(|ch, _, _, cx| {
                                    ch.ask = None;
                                    cx.notify();
                                })),
                        )
                        .child({
                            let b = Button::new("scm-ask-ok").label(ask.action).xsmall();
                            let b = if matches!(ask.run, super::AskRun::Discard(_)) {
                                b.danger()
                            } else {
                                b.primary()
                            };
                            b.on_click(cx.listener(|ch, _, _, cx| ch.confirm(cx)))
                        }),
                ),
        )
    }

    fn section(&self, staged: bool, c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let files = self.files(staged);
        if files.is_empty() {
            return vec![];
        }
        let i = staged as usize;
        let idle = self.busy.is_none();
        let open = self.open[1 - i];
        let all: Vec<String> = files.iter().map(|f| f.path.clone()).collect();
        let (id, label) = if staged {
            ("scm-staged", "Staged Changes")
        } else {
            ("scm-changes", "Changes")
        };
        let group: SharedString = format!("{id}-head").into();
        let mut out = vec![];
        let stage_all = all.clone();
        let mut header = div()
            .id(id)
            .group(group.clone())
            .flex()
            .flex_none()
            .items_center()
            .h(tokens::H_TREE)
            .pl(tokens::SPACE_12)
            .pr(tokens::SPACE_8)
            .gap(tokens::SPACE_4)
            .cursor_pointer()
            .text_size(tokens::TEXT_META)
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(c.fg)
            .child(icon(if open { "chevron-down" } else { "chevron-right" }, c.fg))
            .child(div().flex_1().child(label.to_uppercase()))
            .on_click(cx.listener(move |ch, _, _, cx| {
                ch.open[1 - i] = !ch.open[1 - i];
                cx.notify();
            }));
        let acts = div()
            .flex()
            .items_center()
            .invisible()
            .group_hover(group, |s| s.visible());
        let acts = if staged {
            acts.child(
                act("scm-unstage-all", "remove", idle, c)
                    .tooltip(|w, cx| Tooltip::new("Unstage All Changes").build(w, cx))
                    .on_click(cx.listener(move |ch, _, _, cx| {
                        cx.stop_propagation();
                        ch.stage(stage_all.clone(), false, cx)
                    })),
            )
        } else {
            let discard_all = all.clone();
            acts.child(
                act("scm-discard-all", "discard", idle, c)
                    .tooltip(|w, cx| Tooltip::new("Discard All Changes").build(w, cx))
                    .on_click(cx.listener(move |ch, _, _, cx| {
                        cx.stop_propagation();
                        ch.ask_discard(discard_all.clone(), cx)
                    })),
            )
            .child(
                act("scm-stage-all", "add", idle, c)
                    .tooltip(|w, cx| Tooltip::new("Stage All Changes").build(w, cx))
                    .on_click(cx.listener(move |ch, _, _, cx| {
                        cx.stop_propagation();
                        ch.stage(stage_all.clone(), true, cx)
                    })),
            )
        };
        header = header.child(acts).child(
            div()
                .px(tokens::SPACE_6)
                .h(px(18.))
                .flex()
                .items_center()
                .rounded(px(9.))
                .bg(c.list_selected)
                .font_weight(FontWeight::NORMAL)
                .child(files.len().to_string()),
        );
        out.push(header.into_any_element());
        if !open {
            return out;
        }
        if !staged && let Some(folder) = rules::crowded_folder(&files) {
            let ignore = folder.clone();
            out.push(
                div()
                    .flex_none()
                    .pl(tokens::SPACE_24)
                    .pr(tokens::SPACE_8)
                    .h(tokens::H_TREE)
                    .flex()
                    .items_center()
                    .text_color(c.fg_muted)
                    .child(format!("Most new files are in {folder}"))
                    .into_any_element(),
            );
            out.push(
                div()
                    .flex_none()
                    .flex()
                    .pl(tokens::SPACE_16)
                    .child(
                        Button::new("scm-ignore-folder")
                            .label("Add folder to .gitignore")
                            .ghost()
                            .xsmall()
                            .disabled(!idle)
                            .on_click(cx.listener(move |ch, _, _, cx| ch.post("ignore", vec![ignore.clone()], cx))),
                    )
                    .into_any_element(),
            );
        }
        let limit = self.limit[i];
        for (n, f) in files.iter().take(limit).enumerate() {
            out.push(self.row(staged, n, f, c, cx).into_any_element());
        }
        if files.len() > limit {
            let more = (files.len() - limit).min(ROW_CAP);
            out.push(
                div()
                    .id((id, usize::MAX))
                    .flex_none()
                    .h(tokens::H_TREE)
                    .flex()
                    .items_center()
                    .pl(tokens::SPACE_24 + tokens::SPACE_4)
                    .cursor_pointer()
                    .text_color(c.accent)
                    .hover(|d| d.bg(c.list_hover))
                    .child(format!("Show {more} more"))
                    .on_click(cx.listener(move |ch, _, _, cx| {
                        ch.limit[i] += ROW_CAP;
                        cx.notify();
                    }))
                    .into_any_element(),
            );
        }
        out
    }

    fn row(&self, staged: bool, n: usize, f: &GitFile, c: &Colors, cx: &mut Context<Self>) -> impl IntoElement {
        let idle = self.busy.is_none();
        let letter = rules::letter(f);
        let tint = tone(&letter, c);
        let (dir, name) = f.path.rsplit_once('/').unwrap_or(("", f.path.as_str()));
        let key = if staged { "scm-s" } else { "scm-w" };
        let group: SharedString = format!("{key}-{n}").into();
        let on = self
            .selected
            .as_ref()
            .is_some_and(|(s, p)| *s == staged && *p == f.path);
        let path = f.path.clone();
        let deleted = letter == "D";
        let hover_acts = {
            let (open, flip, gone) = (path.clone(), path.clone(), path.clone());
            div()
                .flex()
                .flex_none()
                .items_center()
                .invisible()
                .group_hover(group.clone(), |s| s.visible())
                .when(!deleted, |d| {
                    d.child(
                        act((key, n * 3), "go-to-file", true, c)
                            .tooltip(|w, cx| Tooltip::new("Open File").build(w, cx))
                            .on_click(cx.listener(move |_, _, _, cx| {
                                cx.stop_propagation();
                                cx.emit(OpenFile {
                                    path: open.clone(),
                                    line: None,
                                })
                            })),
                    )
                })
                .when(!staged, |d| {
                    d.child(
                        act((key, n * 3 + 1), "discard", idle, c)
                            .tooltip(|w, cx| Tooltip::new("Discard Changes").build(w, cx))
                            .on_click(cx.listener(move |ch, _, _, cx| {
                                cx.stop_propagation();
                                ch.ask_discard(vec![gone.clone()], cx)
                            })),
                    )
                })
                .child(
                    act((key, n * 3 + 2), if staged { "remove" } else { "add" }, idle, c)
                        .tooltip(move |w, cx| {
                            Tooltip::new(if staged { "Unstage Changes" } else { "Stage Changes" }).build(w, cx)
                        })
                        .on_click(cx.listener(move |ch, _, _, cx| {
                            cx.stop_propagation();
                            ch.stage(vec![flip.clone()], !staged, cx)
                        })),
                )
        };
        let me = cx.entity().downgrade();
        let menu_path = path.clone();
        div()
            .id((key, n))
            .group(group)
            .flex()
            .flex_none()
            .items_center()
            .h(tokens::H_TREE)
            .pl(tokens::SPACE_12 + tokens::SPACE_16)
            .pr(tokens::SPACE_8)
            .whitespace_nowrap()
            .cursor_pointer()
            .when(on, |d| d.bg(c.list_selected))
            .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
            .child(file_icon::icon(name, false, false))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_w_0()
                    .items_baseline()
                    .gap(tokens::SPACE_6)
                    .pl(tokens::SPACE_6)
                    .overflow_hidden()
                    .child(
                        div()
                            .flex_none()
                            .max_w_full()
                            .overflow_hidden()
                            .text_ellipsis()
                            .text_color(tint)
                            .when(deleted, |d| d.line_through())
                            .child(name.to_owned()),
                    )
                    .child(
                        div()
                            .min_w_0()
                            .overflow_hidden()
                            .text_ellipsis()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(dir.to_owned()),
                    ),
            )
            .child(hover_acts)
            .child(
                div()
                    .flex_none()
                    .w(tokens::SPACE_16)
                    .flex()
                    .justify_center()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(tint)
                    .child(letter.clone()),
            )
            .tooltip({
                let tip = format!("{} • {}", f.path, rules::status_name(&letter));
                move |w, cx| Tooltip::new(tip.clone()).build(w, cx)
            })
            .on_click(cx.listener(move |ch, _, _, cx| {
                ch.selected = Some((staged, path.clone()));
                cx.emit(OpenDiff(path.clone()));
                cx.notify();
            }))
            .context_menu(move |m, _, _| {
                let item = |label: &'static str, run: fn(&mut Changes, bool, String, &mut Context<Changes>)| {
                    let (me, p) = (me.clone(), menu_path.clone());
                    PopupMenuItem::new(label)
                        .disabled(!idle && label != "Open File" && label != "Open Changes")
                        .on_click(move |_, _, cx| {
                            let _ = me.update(cx, |ch, cx| run(ch, staged, p.clone(), cx));
                        })
                };
                let m = m
                    .item(item("Open Changes", |ch, staged, p, cx| {
                        ch.selected = Some((staged, p.clone()));
                        cx.emit(OpenDiff(p))
                    }))
                    .item(item("Open File", |_, _, p, cx| {
                        cx.emit(OpenFile { path: p, line: None })
                    }))
                    .separator();
                let m = if staged {
                    m.item(item("Unstage Changes", |ch, _, p, cx| ch.stage(vec![p], false, cx)))
                } else {
                    m.item(item("Stage Changes", |ch, _, p, cx| ch.stage(vec![p], true, cx)))
                        .item(item("Discard Changes...", |ch, _, p, cx| ch.ask_discard(vec![p], cx)))
                };
                m.separator().item(item("Copy Relative Path", |_, _, p, cx| {
                    cx.write_to_clipboard(ClipboardItem::new_string(p))
                }))
            })
    }
}

impl Render for Changes {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if std::mem::take(&mut self.committed) {
            self.message.update(cx, |m, cx| m.set_value("", window, cx));
        }
        if let Some(text) = self.drafted.take() {
            self.message.update(cx, |m, cx| m.set_value(text, window, cx));
        }
        let branch = self.status.as_ref().map(|s| s.branch.clone()).unwrap_or_default();
        let placeholder = rules::placeholder(self.amend, &branch);
        if self.placeholder != placeholder {
            self.placeholder = placeholder.clone();
            self.message
                .update(cx, |m, cx| m.set_placeholder(placeholder, window, cx));
        }
        let c = Theme::of(cx).c;
        let staged = self.section(true, &c, cx);
        let changes = self.section(false, &c, cx);
        let empty = self.status.as_ref().is_some_and(|s| s.files.is_empty());
        div()
            .flex()
            .flex_col()
            .size_full()
            .text_size(tokens::TEXT_BODY)
            .child(self.title_row(&c, cx))
            .child(self.sync_bar(&c, cx))
            .child(self.commit_box(&c, cx))
            .children(self.ask_bar(&c, cx))
            .child(
                div()
                    .id("scm-files")
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_h_0()
                    .pt(tokens::SPACE_12)
                    .pb(tokens::SPACE_8)
                    .overflow_y_scroll()
                    .children(staged)
                    .children(changes)
                    .when(empty, |d| {
                        d.child(
                            div()
                                .px(tokens::SPACE_12)
                                .h(tokens::H_TREE)
                                .flex()
                                .items_center()
                                .text_color(c.fg_muted)
                                .child("No changes"),
                        )
                    }),
            )
            // Under the files, so a refused write does not move the buttons the pointer is on.
            .children(self.problem().map(|e| {
                div()
                    .id("scm-error")
                    .flex_none()
                    .max_h(px(160.))
                    .overflow_y_scroll()
                    .px(tokens::SPACE_12)
                    .py(tokens::SPACE_6)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.err)
                    .child(e)
            }))
    }
}
