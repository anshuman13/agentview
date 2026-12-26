// The Source Control pane as the web draws it: the title row, the sync bar (branch, last fetch, Fetch, Pull, Push),
// the commit box, then Staged Changes and Changes with hover actions and the status letter on each row.
use crate::theme::kit::Tip as _;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, Textarea};
use gpui_kit::component::menu::{ContextMenuExt, DropdownMenu, PopupMenuItem};
use gpui_kit::component::{Disableable, Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::rules::{self, Next, SUBJECT_MAX, Stopped};
use super::{AskRun, CONTEXT, Changes, Draft, Keys, NextChange, OpenDiff, PreviousChange, ShowHistory, StepDiff};
use crate::net::GitFile;
use crate::sidebar::parts;
use crate::theme::dialog::Dialog;
use crate::theme::in_view::rows_in_view;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, file_icon, icons, kit, tokens};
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
    if on {
        parts::act(id, name, c)
    } else {
        parts::act_off(id, name, c)
    }
}

fn tone(letter: &str, c: &Colors) -> Hsla {
    match letter {
        "M" => c.modified,
        "A" | "U" => c.ok,
        "D" | "!" => c.err,
        "R" => c.hue_teal,
        _ => c.fg,
    }
}

// Amend's entry in the menu, whose tooltip says why it is off.
fn amend_item(why: Option<&'static str>) -> PopupMenuItem {
    let Some(why) = why else {
        return kit::menu_item("Amend Last Commit", "A", false);
    };
    PopupMenuItem::element(move |_, cx| kit::menu_row("Amend Last Commit", "A", cx).id("scm-amend").tip(why))
        .accessibility_label("Amend Last Commit")
        .disabled(true)
}

impl Changes {
    fn title_row(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let me = cx.entity().downgrade();
        let idle = self.busy.is_none();
        let halted = self.stopped.is_some();
        let amend = self.amend.is_some();
        let why = self.last.blocked.filter(|_| !amend);
        let has_head = self.status.as_ref().is_some_and(|s| !s.branch.is_empty());
        parts::title("Source control", c)
            .child(div().flex_1())
            .child(
                parts::act("scm-refresh", "refresh", c)
                    .tip("Refresh")
                    .on_click(cx.listener(|ch, _, _, cx| ch.refresh(cx))),
            )
            .child(
                Button::new("scm-more")
                    .icon(codicon("ellipsis"))
                    .tooltip("More")
                    .ghost()
                    .xsmall()
                    .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                        let run = |item: PopupMenuItem, run: fn(&mut Changes, &mut Context<Changes>)| {
                            let me = me.clone();
                            item.on_click(move |_, _, cx| {
                                let _ = me.update(cx, run);
                            })
                        };
                        let item = |label: &'static str, key: &'static str, act| {
                            run(kit::menu_item(label, key, false).disabled(!idle), act)
                        };
                        let amends = amend_item(why);
                        let amends = if !idle || !has_head || halted {
                            amends.disabled(true)
                        } else {
                            amends
                        };
                        m.min_w(px(180.))
                            .item(item("View History", "H", |_, cx| cx.emit(ShowHistory)))
                            .separator()
                            .item(item("Fetch", "", Changes::fetch_remote))
                            .item(item("Pull", "U", Changes::pull).disabled(!idle || halted))
                            .item(item("Push", "P", Changes::push).disabled(!idle || halted))
                            .separator()
                            .item(
                                run(amends, |ch, cx| {
                                    if ch.amend.is_some() {
                                        ch.end_amend(cx);
                                    } else {
                                        ch.start_amend(cx);
                                    }
                                })
                                .checked(amend),
                            )
                    }),
            )
    }

    fn sync_bar(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let status = self.status.as_ref();
        let branch = status.map_or(String::new(), |s| s.branch.clone());
        // A stopped merge is ended first.
        let (unpushed, behind) = if self.stopped.is_some() {
            (0, 0)
        } else {
            (self.unpushed(), status.map_or(0, |s| s.behind))
        };
        let idle = self.busy.is_none();
        type Run = fn(&mut Changes, &mut Context<Changes>);
        let sync = |route: &'static str, count: i64, run: Run, cx: &mut Context<Self>| {
            let (id, name) = match route {
                "fetch" => ("scm-fetch", "repo-fetch"),
                "pull" => ("scm-pull", "repo-pull"),
                _ => ("scm-push", "repo-push"),
            };
            let running = self.busy == Some(route);
            let tip = rules::sync_tip(route, count, unpushed);
            div()
                .flex()
                .flex_none()
                .items_center()
                .child(
                    act(id, if running { "loading" } else { name }, idle, c)
                        .size(px(26.))
                        .tip(tip)
                        .when(idle, |d| d.on_click(cx.listener(move |ch, _, _, cx| run(ch, cx)))),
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
            .pr(tokens::SPACE_8)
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
                    .tip(rules::fetched_text(self.last_fetch, crate::time::now_ms() as f64))
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(ShowHistory))),
            )
            .child(div().flex_1())
            .children((self.busy == Some("fetch")).then(|| sync("fetch", 0, Changes::fetch_remote, cx)))
            .children((behind > 0).then(|| sync("pull", behind, Changes::pull, cx)))
            .children((unpushed > 0).then(|| sync("push", unpushed, Changes::push, cx)))
    }

    fn commit_box(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let me = cx.entity().downgrade();
        let text = self.text(cx);
        let changed = self.has_changes();
        let can_commit =
            self.busy.is_none() && self.ask.is_none() && !text.trim().is_empty() && (changed || self.amend.is_some());
        let count = rules::subject_len(&text);
        let amend = self.amend.is_some();
        let verb = if amend { "Amend" } else { "Commit" };
        let writing = self.busy == Some("message");
        let message = div()
            .relative()
            .rounded(tokens::R_CONTROL)
            .border_1()
            .border_color(c.border_card)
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
                        self.busy.is_none() && changed,
                        c,
                    )
                    .tip("Write the message (G)")
                    .when(self.busy.is_none() && changed, |d| {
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
        let (fill, ink) = if can_commit {
            (c.primary, c.on_primary)
        } else {
            (c.list_selected, c.fg_muted)
        };
        let button = div()
            .flex()
            .h(px(28.))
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
                    .tip(if amend { "Amend (⌘Enter)" } else { "Commit (⌘Enter)" })
                    .when(can_commit, |d| {
                        d.cursor_pointer()
                            .hover(|d| d.bg(ink.opacity(0.12)))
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
                        let item = |label: &'static str, key: &'static str, sync: bool| {
                            let me = me.clone();
                            kit::menu_item(label, key, false)
                                .disabled(!can_commit)
                                .icon(codicon(if sync { "refresh" } else { "repo-push" }))
                                .on_click(move |_, _, cx| {
                                    let _ = me.update(cx, |ch, cx| ch.commit_then(Some(sync), cx));
                                })
                        };
                        let (push, sync) = if amend {
                            ("Amend & Push", "Amend & Sync")
                        } else {
                            ("Commit & Push", "Commit & Sync")
                        };
                        m.min_w(px(200.))
                            .item(item(push, "⇧⌘Enter", false))
                            .item(item(sync, "", true))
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
            .children(self.amend_line(c, cx))
            .child(message)
            .child(button)
            .children(self.also_line(c).filter(|_| changed || amend))
    }

    // The files staged outside the chat's folder that the commit takes too, by name in the tooltip.
    fn also_line(&self, c: &Colors) -> Option<Stateful<Div>> {
        let line = div()
            .id("scm-also-commits")
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .child(self.also_commits()?);
        let staged = self.staged_outside();
        Some(if staged.len() > 1 {
            line.tip(rules::some_names(staged))
        } else {
            line
        })
    }

    // Which commit the message in the box belongs to, with the way back.
    fn amend_line(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let a = self.amend.as_ref()?;
        let hash = a.hash.get(..7).unwrap_or(&a.hash);
        Some(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(
                    div()
                        .id("scm-amends")
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(c.fg)
                        .child(format!("Amending “{}”", a.title))
                        .tip(format!("{hash} • {}", a.title)),
                )
                .child(
                    kit::button("scm-amend-cancel", "Cancel", c)
                        .tip("Cancel (Escape)")
                        .on_click(cx.listener(|ch, _, window, cx| ch.cancel_amend(window, cx))),
                ),
        )
    }

    // What git stopped in and how many files are left, with the way back, and the button that goes on once none is.
    fn stopped_box(&self, s: Stopped, c: &Colors, cx: &mut Context<Self>) -> Div {
        let left = self.left();
        let outside = self
            .status
            .as_ref()
            .and_then(|s| rules::outside_text(&s.outside.conflicts));
        let idle = self.busy.is_none();
        let finish = |d: Div| {
            d.child(
                div()
                    .id("scm-finish")
                    .flex()
                    .items_center()
                    .justify_center()
                    .h(px(28.))
                    .gap(tokens::SPACE_4)
                    .rounded(tokens::R_CONTROL)
                    .bg(if idle { c.primary } else { c.list_selected })
                    .text_color(if idle { c.on_primary } else { c.fg_muted })
                    .child(icon("check", if idle { c.on_primary } else { c.fg_muted }))
                    .child(s.finish)
                    .tip(format!("{} (⌘Enter)", s.finish))
                    .when(idle, |d| {
                        d.cursor_pointer()
                            .hover(|d| d.opacity(0.9))
                            .on_click(cx.listener(|ch, _, _, cx| ch.end("continue", false, cx)))
                    }),
            )
        };
        div()
            .flex()
            .flex_none()
            .flex_col()
            .gap(tokens::SPACE_6)
            .px(tokens::SPACE_12)
            .pt(tokens::SPACE_4)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_color(c.fg)
                            .child(rules::stopped_text(s, left)),
                    )
                    .child(
                        kit::button("scm-abort", "Abort", c)
                            .tip(format!("{} (A)", s.abort))
                            .on_click(cx.listener(|ch, _, _, cx| ch.ask_abort(cx))),
                    ),
            )
            .children(outside.map(|line| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(line)))
            .when(left == 0, finish)
    }

    // How the last commit, push or pull went, or what runs now, with the step that comes after it.
    fn note(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let doing = if self.queued.is_some() {
            Some("Commits when staging is done")
        } else {
            self.busy.and_then(|what| rules::doing(what, self.publishes))
        };
        let (line, ink, next) = if let Some(e) = &self.error {
            (e.line.clone(), c.err, e.next)
        } else if let Some(doing) = doing {
            (doing.to_owned(), c.fg_muted, None)
        } else if let Some((copy, back)) = self.undone.get(&self.chat) {
            let (line, _) = rules::undone_text(&copy.files, *back);
            (line, c.fg, Some(Next::BringBack))
        } else {
            let (line, push) = rules::done_text(self.done?, self.unpushed());
            (line, c.fg, push.then_some(Next::Push))
        };
        // A label this long would leave the line a narrow column, so it goes under the file names.
        let below = next == Some(Next::PullKeeping);
        let next = next.and_then(|next| {
            let (label, tip) = match next {
                Next::Pull => ("Pull & Merge", "Merge their commits with yours (U)"),
                Next::PullKeeping => (
                    "Pull & keep my changes",
                    "Set your changes aside, pull and put them back (U)",
                ),
                Next::Push => ("Push", "Push (P)"),
                Next::Undo => ("Retry", "Try to undo the changes again"),
                Next::BringBack => {
                    let (copy, back) = self.undone.get(&self.chat)?;
                    let tip = if *back {
                        "Undo the changes again"
                    } else {
                        "Bring the changes back"
                    };
                    (rules::undone_text(&copy.files, *back).1, tip)
                }
            };
            Some(
                kit::button("scm-next", label, c)
                    .tip(tip)
                    .on_click(cx.listener(move |ch, _, _, cx| match next {
                        Next::Pull | Next::PullKeeping => ch.pull(cx),
                        Next::Push => ch.push(cx),
                        Next::Undo => ch.undo(ch.undoing.get(&ch.chat).cloned().unwrap_or_default(), cx),
                        Next::BringBack => ch.bring_back(false, cx),
                    })),
            )
        });
        let (beside, under) = if below { (None, next) } else { (next, None) };
        let raw = self.error.as_ref().and_then(|e| e.raw.clone());
        let marked = self.error.as_ref().and_then(|e| e.marks.clone()).map(|m| {
            // The app opens no file outside the chat's folder.
            let go = (!m.file.starts_with("../")).then(|| {
                kit::button("scm-marked-line", format!("Go to line {}", m.line), c)
                    .on_click(cx.listener(move |ch, _, _, cx| ch.open_marked(m.clone(), cx)))
            });
            let anyway = kit::button("scm-marked-commit", "Commit anyway", c)
                .on_click(cx.listener(|ch, _, _, cx| ch.ask_marked(cx)));
            div()
                .flex()
                .gap(tokens::SPACE_8)
                .pt(tokens::SPACE_4)
                .children(go)
                .child(anyway)
        });
        Some(
            div()
                .flex()
                .flex_none()
                .flex_col()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_6)
                .text_size(tokens::TEXT_SMALL)
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_8)
                        .min_h(px(28.))
                        .child(div().flex_1().min_w_0().text_color(ink).child(line))
                        .children(beside),
                )
                .children(raw.map(|raw| {
                    div()
                        .id("scm-error")
                        .max_h(px(160.))
                        .overflow_y_scroll()
                        .track_scroll(&self.error_scroll)
                        .restrict_scroll_to_axis()
                        .text_color(c.fg_muted)
                        .child(raw)
                }))
                .children(under.map(|b| div().flex().pt(tokens::SPACE_4).child(b)))
                .children(marked),
        )
    }

    // The copy of the user's changes that a clash left in the stash, once the files are solved.
    fn kept_line(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        self.left_over()?;
        let remove = kit::button("scm-remove-kept", "Remove the kept copy", c)
            .tip("Remove the copy of your changes from the stash (X)")
            .on_click(cx.listener(|ch, _, _, cx| ch.ask_remove_kept(cx)));
        Some(
            div()
                .flex()
                .flex_none()
                .flex_col()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_6)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg)
                .child("The stash still has a copy of your changes from before the pull.")
                .child(div().flex().child(remove)),
        )
    }

    fn question(&self, cx: &mut Context<Self>) -> Option<Dialog> {
        let ask = self.ask.as_ref()?;
        let discards = matches!(ask.run, AskRun::Take(..) | AskRun::Abort | AskRun::RemoveKept(_));
        let dialog = kit::dialog(
            "scm-ask",
            ask.title.clone(),
            ask.text.clone(),
            ask.action,
            cx.listener(|ch, _, _, cx| ch.confirm(cx)),
            cx.listener(|ch, _, _, cx| {
                ch.ask = None;
                cx.notify();
            }),
        );
        Some(if discards { dialog.deletes() } else { dialog })
    }

    fn section(&self, staged: bool, keys: bool, c: &Colors, cx: &mut Context<Self>) -> Vec<AnyElement> {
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
        let mut header = parts::section(id, label, Some(open), c)
            .group(group.clone())
            .on_click(cx.listener(move |ch, _, _, cx| ch.fold(staged, !open, cx)));
        // Folded, it is the row the keys stop at.
        if self
            .selected
            .as_ref()
            .is_some_and(|(s, p)| *s == staged && p.is_empty())
        {
            header = self.reveal.mark(kit::picked(header, keys, c));
        }
        let acts = div()
            .flex()
            .items_center()
            .invisible()
            .group_hover(group, |s| s.visible());
        let acts = if staged {
            acts.child(
                act("scm-unstage-all", "remove", idle, c)
                    .tip("Unstage All Changes")
                    .on_click(cx.listener(move |ch, _, _, cx| {
                        cx.stop_propagation();
                        ch.stage(stage_all.clone(), false, cx)
                    })),
            )
        } else {
            acts.when(files.iter().any(|f| !f.conflict), |d| {
                d.child(
                    act("scm-undo-all", "discard", idle, c)
                        .tip("Undo All Changes")
                        .on_click(cx.listener(|ch, _, _, cx| {
                            cx.stop_propagation();
                            ch.ask_undo_all(cx)
                        })),
                )
            })
            .child(
                act("scm-stage-all", "add", idle, c)
                    .tip("Stage All Changes")
                    .on_click(cx.listener(move |ch, _, _, cx| {
                        cx.stop_propagation();
                        ch.stage(stage_all.clone(), true, cx)
                    })),
            )
        };
        header = header.child(acts).child(parts::count_pill(files.len(), c));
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
        let rows: Vec<GitFile> = files.into_iter().cloned().collect();
        let row = cx.processor(move |ch, n: usize, window, cx| {
            let c = Theme::of(cx).c;
            let keys = ch.focus.is_focused(window);
            ch.row(staged, n, &rows[n], keys, &c, cx).into_any_element()
        });
        out.push(rows_in_view(all.len(), tokens::H_TREE, row).into_any_element());
        out
    }

    fn row(
        &self,
        staged: bool,
        n: usize,
        f: &GitFile,
        keys: bool,
        c: &Colors,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let idle = self.busy.is_none();
        let letter = rules::letter(f);
        let tint = tone(&letter, c);
        let name = f.path.rsplit('/').next().unwrap_or(&f.path);
        let all = self.status.iter().flat_map(|s| &s.files).map(|f| f.path.as_str());
        let (folder, twin) = rules::short_folder(&f.path, all);
        let key = if staged { "scm-s" } else { "scm-w" };
        let group: SharedString = format!("{key}-{n}").into();
        let on = self
            .selected
            .as_ref()
            .is_some_and(|(s, p)| *s == staged && *p == f.path);
        let mark = if keys { c.list_focus_selected } else { c.list_selected };
        let path = f.path.clone();
        let deleted = letter == "D";
        let torn = f.conflict;
        let sides = torn && self.halted().is_some_and(|s| s.sides);
        let hover_acts = {
            let (open, flip, gone) = (path.clone(), path.clone(), path.clone());
            // Over the end of the folder, which has the room until the pointer comes.
            div()
                .absolute()
                .top_0()
                .right(tokens::SPACE_8 + tokens::SPACE_16)
                .h_full()
                .flex()
                .items_center()
                .bg(if on { mark } else { c.list_hover })
                .invisible()
                .group_hover(group.clone(), |s| s.visible())
                .when(!deleted, |d| {
                    d.child(
                        act((key, n * 3), "go-to-file", true, c)
                            .tip("Open File")
                            .on_click(cx.listener(move |_, _, _, cx| {
                                cx.stop_propagation();
                                cx.emit(OpenFile {
                                    path: open.clone(),
                                    line: None,
                                })
                            })),
                    )
                })
                .when(!staged && !torn, |d| {
                    d.child(
                        act((key, n * 3 + 1), "discard", idle, c)
                            .tip("Undo Changes (Delete)")
                            .on_click(cx.listener(move |ch, _, _, cx| {
                                cx.stop_propagation();
                                ch.undo(vec![gone.clone()], cx)
                            })),
                    )
                })
                .child(
                    act((key, n * 3 + 2), if staged { "remove" } else { "add" }, idle, c)
                        .tip(if staged {
                            "Unstage Changes (Space)"
                        } else {
                            "Stage Changes (Space)"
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
            .relative()
            .flex()
            .flex_none()
            .items_center()
            .h(tokens::H_TREE)
            .pl(tokens::SPACE_12 + tokens::SPACE_16)
            .pr(tokens::SPACE_8)
            .whitespace_nowrap()
            .cursor_pointer()
            .when(on, |d| self.reveal.mark(kit::picked(d, keys, c)))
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
                            // A long name leaves room for the folder that tells it from its twin.
                            .map(|d| if twin { d.min_w_0() } else { d.flex_none().max_w_full() })
                            .overflow_hidden()
                            .text_ellipsis()
                            .text_color(c.fg)
                            .when(deleted, |d| d.line_through())
                            .child(name.to_owned()),
                    )
                    .child(
                        div()
                            .map(|d| {
                                if twin {
                                    d.flex_none().max_w(relative(0.6))
                                } else {
                                    d.min_w_0()
                                }
                            })
                            .overflow_hidden()
                            .text_ellipsis_middle()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(folder),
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
            .tip(format!("{} • {}", f.path, rules::status_name(&letter)))
            .on_click(cx.listener(move |ch, _, _, cx| {
                ch.selected = Some((staged, path.clone()));
                cx.notify();
                if torn {
                    return ch.open_torn(path.clone(), cx);
                }
                cx.emit(OpenDiff {
                    path: path.clone(),
                    stay: false,
                });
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
                        cx.emit(OpenDiff { path: p, stay: false })
                    }))
                    .item(item("Open File", |ch, _, p, cx| {
                        if ch.is_torn(&p) {
                            return ch.open_torn(p, cx);
                        }
                        cx.emit(OpenFile { path: p, line: None })
                    }))
                    .separator();
                let side = |label: &'static str, key: &'static str, side: &'static str| {
                    let (me, p) = (me.clone(), menu_path.clone());
                    kit::menu_item(label, key, false)
                        .disabled(!idle)
                        .on_click(move |_, _, cx| {
                            let _ = me.update(cx, |ch, cx| ch.take(p.clone(), side, false, cx));
                        })
                };
                let m = if sides {
                    m.item(side("Keep mine", "M", "ours"))
                        .item(side("Take theirs", "T", "theirs"))
                } else {
                    m
                };
                let m = if staged {
                    m.item(item("Unstage Changes", |ch, _, p, cx| ch.stage(vec![p], false, cx)))
                } else {
                    m.item(item("Stage Changes", |ch, _, p, cx| ch.stage(vec![p], true, cx)))
                };
                let m = m.item(item("Copy Relative Path", |_, _, p, cx| {
                    cx.write_to_clipboard(ClipboardItem::new_string(p))
                }));
                if staged || torn {
                    return m;
                }
                m.separator()
                    .item(item("Undo Changes", |ch, _, p, cx| ch.undo(vec![p], cx)))
            })
    }
}

impl Render for Changes {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if std::mem::take(&mut self.committed) {
            // The list hears p for Push, and the box may be gone.
            if self.message.focus_handle(cx).is_focused(window) {
                self.focus.focus(window, cx);
            }
        }
        if let Some(Draft { text, keys }) = self.drafted.take() {
            let takes = match keys {
                Keys::Stay => false,
                Keys::End => self.focus.contains_focused(window, cx),
                Keys::Title => true,
            };
            self.message.update(cx, |m, cx| {
                let title = text.find('\n').filter(|_| keys == Keys::Title);
                let end = title.unwrap_or(text.len());
                m.set_value(text, window, cx);
                m.set_selected_range(end..end, cx);
                if takes {
                    m.focus(window, cx);
                }
            });
        }
        let placeholder = rules::placeholder(self.amend.is_some());
        if self.placeholder != placeholder {
            self.placeholder = placeholder.clone();
            self.message
                .update(cx, |m, cx| m.set_placeholder(placeholder, window, cx));
        }
        let c = Theme::of(cx).c;
        let keys = self.focus.is_focused(window);
        let staged = self.section(true, keys, &c, cx);
        let changes = self.section(false, keys, &c, cx);
        // Nothing to commit has no commit box, unless a message was typed or the last commit is amended.
        let halted = self.halted();
        let commits =
            halted.is_none() && (self.amend.is_some() || !self.text(cx).trim().is_empty() || self.has_changes());
        let empty = self.status.as_ref().filter(|s| s.files.is_empty()).map(|s| {
            if s.outside.conflicts.is_empty() {
                "No changes"
            } else {
                "No changes in this folder"
            }
        });
        div()
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|ch, _: &super::NextFile, _, cx| ch.step(1, cx)))
            .on_action(cx.listener(|ch, _: &super::PrevFile, _, cx| ch.step(-1, cx)))
            .on_action(cx.listener(Self::fold_list))
            .on_action(cx.listener(Self::open_list))
            .on_action(cx.listener(Self::show_diff))
            .on_action(cx.listener(Self::stage_file))
            .on_action(cx.listener(Self::undo_file))
            .on_action(cx.listener(Self::write_message))
            .on_action(cx.listener(|ch, _: &super::GenerateMessage, _, cx| ch.generate(cx)))
            .on_action(cx.listener(|ch, _: &super::CommitAndPush, _, cx| ch.commit_then(Some(false), cx)))
            .on_action(cx.listener(Self::push_branch))
            .on_action(cx.listener(|ch, _: &super::PullBranch, _, cx| ch.pull(cx)))
            .on_action(cx.listener(|_, _: &super::ViewHistory, _, cx| cx.emit(ShowHistory)))
            .on_action(cx.listener(|ch, _: &super::KeepMine, _, cx| ch.take_picked("ours", cx)))
            .on_action(cx.listener(|ch, _: &super::TakeTheirs, _, cx| ch.take_picked("theirs", cx)))
            .on_action(cx.listener(Self::abort_or_amend))
            .on_action(cx.listener(Self::escape))
            .on_action(cx.listener(|ch, _: &super::RemoveKept, _, cx| ch.ask_remove_kept(cx)))
            .on_action(cx.listener(|ch, _: &super::FinishStopped, _, cx| ch.end("continue", false, cx)))
            .on_action(cx.listener(|ch, _: &Escape, window, cx| ch.cancel_amend(window, cx)))
            .on_action(cx.listener(|_, _: &NextChange, _, cx| cx.emit(StepDiff(true))))
            .on_action(cx.listener(|_, _: &PreviousChange, _, cx| cx.emit(StepDiff(false))))
            .flex()
            .flex_col()
            .size_full()
            .text_size(tokens::TEXT_BODY)
            .child(self.title_row(&c, cx))
            .children((self.status.is_some() || self.unread.is_none()).then(|| self.sync_bar(&c, cx)))
            .children(self.unread().map(|e| {
                let retry = kit::button("scm-retry", "Retry", &c).on_click(cx.listener(|s, _, _, cx| s.refresh(cx)));
                kit::failed(e, Some(retry), &c).flex_none().m(tokens::SPACE_8)
            }))
            .children(commits.then(|| self.commit_box(&c, cx)))
            .children(halted.map(|s| self.stopped_box(s, &c, cx)))
            .children(self.question(cx))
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
                    .track_scroll(&self.reveal.scroll)
                    .restrict_scroll_to_axis()
                    .children(staged)
                    .children(changes)
                    .when_some(empty, |d, text| {
                        d.child(
                            div()
                                .px(tokens::SPACE_12)
                                .h(tokens::H_TREE)
                                .flex()
                                .items_center()
                                .text_color(c.fg_muted)
                                .child(text),
                        )
                    }),
            )
            // Under the files, so a note does not move the buttons the pointer is on.
            .children(self.kept_line(&c, cx))
            .children(self.note(&c, cx))
    }
}
