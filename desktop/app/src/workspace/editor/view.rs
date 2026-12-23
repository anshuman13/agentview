// The editor's view: per group a tab strip over the editor, the "Changed on disk" banner, the close prompt and the
// Go to Line input.
use crate::theme::kit::Tip as _;
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Editor as CodeEditor, EditorState, GutterStyle, Input, RopeExt};
use gpui_kit::prelude::*;
use gpui_kit::*;

use gpui_kit::component::text::{TextView, TextViewStyle};

use super::blocks::BlockAction;
use super::spec::{is_spec_path, spec_progress, spec_tasks};
use super::{
    CLOSING, CONTEXT, DropAndClose, Editor, KeepOpen, Problem, SaveAndClose, code_lang, csv, grammar, is_doc,
    tab_folders,
};
use crate::diff::{DiffMode, diff_view};
use crate::shell::swipe::watch_editor;
use crate::theme::{Theme, file_icon, icons, kit, tokens};
use crate::workspace::wide::{editor_width, wide_diff};

fn name_of(path: &str) -> String {
    path.rsplit('/').next().unwrap_or(path).to_owned()
}

fn icon(name: &str, size: Pixels, color: Hsla) -> Svg {
    svg().path(icons::path(name)).size(size).flex_none().text_color(color)
}

// A small button with its key after the label.
fn keyed(id: impl Into<ElementId>, label: &'static str, key: &'static str) -> Button {
    Button::new(id)
        .label(label)
        .xsmall()
        .child(div().opacity(0.6).child(key))
}

// A centred notice in place of the editor, as web's line EmptyState.
fn notice(text: &'static str, c: &crate::theme::tokens::Colors) -> AnyElement {
    div()
        .size_full()
        .flex()
        .items_center()
        .justify_center()
        .text_color(c.fg_muted)
        .child(text)
        .into_any_element()
}

// A CSV or TSV file as a table: dividers only, the first row as the semibold header, at most 2,000 rows.
fn table(g: usize, scroll: &ScrollHandle, path: &str, text: &str, c: &crate::theme::tokens::Colors) -> AnyElement {
    const MAX: usize = 2_000;
    let rows = csv::parse_csv(text, csv::sniff_delimiter(text, path));
    let cols = rows.iter().map(Vec::len).max().unwrap_or(0);
    let more = rows.len().saturating_sub(MAX + 1);
    let row = |i: usize, cells: &Vec<String>| {
        div()
            .flex()
            .border_b_1()
            .border_color(c.border)
            .when(i == 0, |d| d.font_weight(FontWeight::MEDIUM))
            .children((0..cols).map(|k| {
                div()
                    .w(px(160.))
                    .flex_none()
                    .px(tokens::SPACE_8)
                    .py(tokens::SPACE_4)
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .child(cells.get(k).cloned().unwrap_or_default())
            }))
    };
    kit::sideways(div().id(("csv", g)), scroll)
        .size_full()
        .overflow_scroll()
        .p(tokens::SPACE_16)
        .text_size(tokens::TEXT_BODY)
        .text_color(c.fg)
        .children(rows.iter().take(MAX + 1).enumerate().map(|(i, r)| row(i, r)))
        .when(more > 0, |d| {
            d.child(
                div()
                    .pt(tokens::SPACE_8)
                    .text_color(c.fg_muted)
                    .child(format!("{more} more rows; show the raw text to see them")),
            )
        })
        .into_any_element()
}

// Doc headings as web's .doc: 16px to h3, body size below, a 16px gap between blocks.
fn doc_style() -> TextViewStyle {
    TextViewStyle {
        paragraph_gap: rems(1.),
        ..Default::default()
    }
    .heading_font_size(|level, _| if level <= 3 { px(16.) } else { tokens::TEXT_BODY })
}

impl Editor {
    fn tab_strip(&self, g: usize, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let c = Theme::of(cx).c;
        let tabs = &self.groups[g];
        let folders = tab_folders(&tabs.files);
        kit::sideways(div().id(("tabs", g)), &self.strip[g])
            .flex()
            .flex_none()
            .h(tokens::H_HEADER)
            .overflow_x_scroll()
            .bg(c.surf_sidebar)
            .children(tabs.files.iter().enumerate().map(|(i, path)| {
                let shown = tabs.active == Some(i);
                let dirty = self.docs.get(path).is_some_and(|d| d.dirty);
                let preview = tabs.preview.as_deref() == Some(path.as_str());
                let (p, q) = (path.clone(), path.clone());
                let group = SharedString::from(format!("tab-{g}-{i}"));
                div()
                    .id(("tab", g * 10_000 + i))
                    .group(group.clone())
                    .relative()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .h_full()
                    .px(tokens::SPACE_12)
                    .whitespace_nowrap()
                    .text_size(tokens::TEXT_BODY)
                    .text_color(if shown { c.fg } else { c.fg_muted })
                    .hover(|d| d.text_color(c.fg))
                    .when(shown, |d| {
                        d.bg(c.surf_bg).child(
                            div()
                                .absolute()
                                .left_0()
                                .right_0()
                                .bottom_0()
                                .h(tokens::SPACE_2)
                                .bg(c.accent),
                        )
                    })
                    .child(file_icon::icon(path, false, false))
                    .child(div().when(preview, |d| d.italic()).child(name_of(path)))
                    .children(Some(&folders[i]).filter(|f| !f.is_empty()).map(|folder| {
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(folder.clone())
                    }))
                    .child(
                        div()
                            .id(("tab-close", g * 10_000 + i))
                            .flex()
                            .items_center()
                            .justify_center()
                            .size(px(22.))
                            .mr(-tokens::SPACE_4)
                            .rounded(tokens::R_CONTROL)
                            .when(!shown && !dirty, |d| d.invisible())
                            .group_hover(group, |s| s.visible())
                            .hover(|d| d.bg(c.list_selected))
                            .child(if dirty {
                                icon("circle-filled", px(14.), c.fg_muted)
                            } else {
                                icon("close", px(14.), c.fg_muted)
                            })
                            .on_click(cx.listener(move |e, _, _, cx| {
                                cx.stop_propagation();
                                e.focused = g;
                                e.close(&q, cx);
                            })),
                    )
                    .on_click(cx.listener(move |e, ev: &ClickEvent, _, cx| {
                        e.focused = g;
                        e.groups[g].open(&p);
                        if ev.click_count() > 1 {
                            e.groups[g].pin(&p);
                        }
                        e.take_focus = true;
                        e.schedule_keep(cx);
                        cx.notify();
                    }))
            }))
    }

    // The row under the tabs: the path as breadcrumbs, then the view toggles.
    fn bar(&self, g: usize, path: &str, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let c = Theme::of(cx).c;
        let tabs = &self.groups[g];
        let parts: Vec<&str> = path.split('/').collect();
        let last = parts.len() - 1;
        let crumbs = parts.iter().enumerate().flat_map(|(i, p)| {
            let sep = (i > 0).then(|| icon("chevron-right", px(14.), c.fg_muted).into_any_element());
            let crumb = div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_4)
                .min_w_0()
                .when(i == last, |d| {
                    d.flex_none().text_color(c.fg).child(file_icon::icon(p, false, false))
                })
                .child(div().overflow_hidden().text_ellipsis().child(p.to_string()))
                .into_any_element();
            sep.into_iter().chain([crumb])
        });
        let toggle = |id: &'static str, name: &'static str, on: bool, tip: &'static str| {
            div()
                .id((id, g))
                .flex()
                .items_center()
                .justify_center()
                .size(px(22.))
                .rounded(tokens::R_CONTROL)
                .hover(|d| d.bg(c.list_selected))
                .tip(tip)
                .child(icon(name, px(16.), if on { c.accent } else { c.fg_muted }))
        };
        let doc = is_doc(path);
        let rendered = !tabs.shows_source(path) && tabs.diff.is_none();
        // An image or binary file has no lines to compare.
        let plain = self.docs.get(path).is_some_and(|d| d.binary || d.picture);
        let in_diff = tabs.diff.is_some() && g == self.focused && !plain;
        let block = |id: &'static str, name: &'static str, tip: &'static str, a: BlockAction| {
            toggle(id, name, false, tip).on_click(cx.listener(move |e, _, window, cx| e.block_action(a, window, cx)))
        };
        let p1 = path.to_owned();
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(tokens::H_TREE)
            .pl(tokens::SPACE_16)
            .pr(tokens::SPACE_8)
            .bg(c.surf_bg)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_w_0()
                    .items_center()
                    .gap(tokens::SPACE_2)
                    .whitespace_nowrap()
                    .overflow_hidden()
                    .children(crumbs),
            )
            .child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_2)
                    .children(
                        self.git_note
                            .clone()
                            .filter(|_| g == self.focused)
                            .map(|n| div().child(n)),
                    )
                    .when(in_diff, |d| {
                        d.child(block(
                            "stage-block",
                            "add",
                            "Stage this change block",
                            BlockAction::Stage,
                        ))
                        .child(block(
                            "unstage-block",
                            "remove",
                            "Unstage this change block",
                            BlockAction::Unstage,
                        ))
                        .child(block(
                            "revert-block",
                            "discard",
                            "Revert this change block in the editor",
                            BlockAction::Revert,
                        ))
                    })
                    .when(csv::is_table(path), |d| {
                        let p = path.to_owned();
                        let tip = if rendered {
                            "Show the raw text"
                        } else {
                            "Show as a table"
                        };
                        d.child(toggle("csv-table", "table", rendered, tip).on_click(cx.listener(
                            move |e, _, window, cx| {
                                e.focused = g;
                                e.groups[g].diff = None;
                                e.groups[g].toggle_source(&p);
                                e.take_focus = true;
                                e.show_views(window, cx);
                                cx.notify();
                            },
                        )))
                    })
                    .when(doc, |d| {
                        let tip = if rendered {
                            "Show the Markdown source"
                        } else {
                            "Show the rendered document"
                        };
                        d.child(
                            toggle("md-preview", "open-preview", rendered, tip).on_click(cx.listener(
                                move |e, _, window, cx| {
                                    e.focused = g;
                                    e.groups[g].diff = None;
                                    e.groups[g].toggle_source(&p1);
                                    e.take_focus = true;
                                    e.show_views(window, cx);
                                    cx.notify();
                                },
                            )),
                        )
                    })
                    .when(!plain, |d| {
                        d.child(
                            toggle(
                                "diff-toggle",
                                "diff",
                                tabs.diff.is_some(),
                                "Show the change against the last commit (⌥⌘D)",
                            )
                            .on_click(cx.listener(move |e, _, window, cx| {
                                e.focused = g;
                                let on = e.groups[g].diff.is_none();
                                e.set_diff(on.then_some(DiffMode::Inline), window, cx);
                            })),
                        )
                    })
                    .when(tabs.diff.is_some() && !plain, |d| {
                        let split = tabs.diff == Some(DiffMode::Split);
                        let tip = if split {
                            "Show the change inline"
                        } else {
                            "Show the change side by side"
                        };
                        d.child(
                            toggle("diff-split", "split-horizontal", split, tip).on_click(cx.listener(
                                move |e, _, window, cx| {
                                    e.focused = g;
                                    let mode = if split { DiffMode::Inline } else { DiffMode::Split };
                                    e.set_diff(Some(mode), window, cx);
                                },
                            )),
                        )
                    }),
            )
    }

    // A rendered Markdown file, with the Tasks header and its count over a spec.
    fn rendered(&self, path: &str, text: String, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let tasks = is_spec_path(path).then(|| spec_tasks(&text)).filter(|t| !t.is_empty());
        let Some((_, state)) = self.docs.get(path).and_then(|d| d.md.as_ref()) else {
            return div().into_any_element();
        };
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(c.surf_bg)
            .children(tasks.map(|t| {
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .min_h(tokens::H_TREE)
                    .px(tokens::SPACE_16)
                    .text_color(c.fg)
                    .child(
                        div()
                            .flex_1()
                            .text_size(tokens::TEXT_META)
                            .font_weight(FontWeight::MEDIUM)
                            .child("TASKS"),
                    )
                    .child(
                        div()
                            .flex_none()
                            .h(px(18.))
                            .px(tokens::SPACE_6)
                            .rounded(px(9.))
                            .bg(c.list_selected)
                            .text_size(tokens::TEXT_META)
                            .line_height(px(18.))
                            .child(spec_progress(&t)),
                    )
            }))
            .child(
                div().flex_1().min_h_0().flex().justify_center().child(
                    div()
                        .h_full()
                        .flex_1()
                        .max_w(px(900.))
                        .min_w_0()
                        .text_size(tokens::TEXT_BODY)
                        .text_color(c.fg)
                        .child(
                            TextView::new(state)
                                .scrollable(true)
                                .selectable(true)
                                .size_full()
                                .px(px(40.))
                                .pt(tokens::H_CONTROL)
                                .pb(px(96.))
                                .style(doc_style()),
                        ),
                ),
            )
            .into_any_element()
    }

    // The code view with what lies over it: the change peek, the completion list and the signature.
    fn code(&self, g: usize, view: &Entity<EditorState>, cx: &mut Context<Self>) -> AnyElement {
        let pressed = view.clone();
        let width = editor_width(view.read(cx).text().lines_len(), cx);
        div()
            .relative()
            .size_full()
            .overflow_hidden()
            .capture_any_mouse_down(cx.listener(move |e, ev: &MouseDownEvent, window, cx| {
                if ev.button == MouseButton::Left && e.press_gutter(g, &pressed, ev.position, window, cx) {
                    cx.stop_propagation();
                }
            }))
            .child(
                CodeEditor::new(view)
                    .bordered(false)
                    .h_full()
                    .when_some(width, |e, w| e.max_w(w))
                    .font_family(tokens::FONT_CODE)
                    .text_size(crate::settings::prefs::code_size())
                    .line_height(px(18.))
                    .pl(px(18.))
                    .gutter_style(GutterStyle::default().with_gap(px(0.))),
            )
            .child(watch_editor(view))
            .children(self.peek_layer(g, view, cx))
            .children(self.assist_layers(view, cx))
            .into_any_element()
    }

    fn group(&self, g: usize, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let body = match self.groups[g].shown().map(|p| (p, self.docs.get(p))) {
            None => div()
                .flex()
                .size_full()
                .items_center()
                .justify_center()
                .text_color(c.fg_muted)
                .child("No file open. ⌘P finds one")
                .into_any_element(),
            Some((p, Some(d))) if d.error.is_some() => {
                let path = p.to_owned();
                let retry = kit::button(("open-retry", g), "Retry", &c)
                    .on_click(cx.listener(move |e, _, _, cx| e.load_again(&path, cx)));
                let why = d.error.clone().unwrap_or_default();
                div()
                    .p(tokens::SPACE_16)
                    .child(kit::failed(format!("Could not open the file: {why}"), Some(retry), &c))
                    .into_any_element()
            }
            Some((p, Some(d))) if d.loaded && self.groups[g].diff.is_some() && !d.binary && !d.picture => {
                let (mode, text) = (self.groups[g].diff.unwrap(), d.text(cx));
                let diff = diff_view(
                    ("diff", g),
                    &d.head,
                    &text,
                    grammar(code_lang(p)),
                    mode,
                    &self.diff_panes[g],
                    (g == self.focused).then_some(self.diff_at[g]),
                    cx,
                );
                wide_diff(("diff-wide", g), diff, &d.head, &text, mode, &self.wide[g], cx)
            }
            Some((_, Some(d))) if d.binary => notice("Binary file", &c),
            Some((p, Some(d))) if d.picture => match &d.image {
                Some(image) => div()
                    .size_full()
                    .flex()
                    .items_center()
                    .justify_center()
                    .p(tokens::SPACE_16)
                    .child(
                        img(image.clone())
                            .max_w_full()
                            .max_h_full()
                            .object_fit(ObjectFit::ScaleDown),
                    )
                    .id(SharedString::from(format!("image-{p}")))
                    .into_any_element(),
                None => notice("Loading…", &c),
            },
            Some((p, Some(d))) if d.loaded && csv::is_table(p) && !self.groups[g].shows_source(p) => {
                table(g, &self.wide[g], p, &d.text(cx), &c)
            }
            Some((p, Some(d))) if d.loaded && !self.groups[g].shows_source(p) => self.rendered(p, d.text(cx), cx),
            Some((_, Some(d))) if d.views[g].is_some() => self.code(g, d.views[g].as_ref().unwrap(), cx),
            Some(_) => div()
                .p(tokens::SPACE_16)
                .text_color(c.fg_muted)
                .child("Loading…")
                .into_any_element(),
        };
        let shows_source = self.groups[g].shown().is_none_or(|p| self.groups[g].shows_source(p));
        let conflict = self.groups[g]
            .shown()
            .filter(|p| self.docs.get(*p).is_some_and(|d| d.conflict))
            .map(str::to_owned)
            .map(|path| {
                let (a, b) = (path.clone(), path);
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_12)
                    .py(tokens::SPACE_4)
                    .bg(c.surf_panel)
                    .border_b_1()
                    .border_color(c.border)
                    .child(div().flex_1().min_w_0().text_color(c.warn).child("Changed on disk"))
                    .child(
                        keyed(("reload", g), "Reload", "⌥⌘R")
                            .tooltip("Show the file on disk and drop your edits")
                            .ghost()
                            .on_click(cx.listener(move |e, _, window, cx| e.reload(&a, false, window, cx))),
                    )
                    .child(
                        keyed(("overwrite", g), "Overwrite", "⌥⌘S")
                            .tooltip("Save yours over the file on disk")
                            .ghost()
                            .on_click(cx.listener(move |e, _, _, cx| e.save(&b, true, false, cx))),
                    )
            });
        let problem = self.groups[g]
            .shown()
            .and_then(|p| Some((p.to_owned(), self.docs.get(p)?.problem.clone()?)))
            .map(|(path, problem)| {
                let (text, save) = match problem {
                    Problem::Save(e) => (format!("Not saved: {e}"), true),
                    Problem::Read(e) => (format!("Could not read the file again: {e}"), false),
                };
                let retry =
                    kit::button(("problem-retry", g), "Retry", &c).on_click(cx.listener(move |e, _, window, cx| {
                        if save {
                            e.save(&path, false, false, cx);
                        } else {
                            e.reload(&path, true, window, cx);
                        }
                    }));
                kit::failed(text, Some(retry), &c).flex_none().mx(tokens::SPACE_8)
            });
        div()
            .id(("group", g))
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .when(g > 0, |d| d.border_l_1().border_color(c.border))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |e, _, _, cx| {
                    if e.focused != g {
                        e.focused = g;
                        cx.notify();
                    }
                }),
            )
            .child(self.tab_strip(g, cx))
            .children(self.groups[g].shown().map(str::to_owned).map(|p| self.bar(g, &p, cx)))
            .children(conflict)
            .children(problem)
            .child(div().flex_1().min_h_0().child(body))
            .children(self.blame_label(g, cx).filter(|_| shows_source).map(|label| {
                div()
                    .flex_none()
                    .px(tokens::SPACE_12)
                    .py(tokens::SPACE_2)
                    .border_t_1()
                    .border_color(c.border)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .whitespace_nowrap()
                    .overflow_hidden()
                    .text_ellipsis()
                    .child(label)
            }))
            .into_any_element()
    }

    fn close_prompt(&self, cx: &mut Context<Self>) -> Option<impl IntoElement + use<>> {
        let c = Theme::of(cx).c;
        let path = self.closing.first()?;
        Some(
            div()
                .key_context(CLOSING)
                .track_focus(&self.ask)
                .on_action(cx.listener(|e, _: &SaveAndClose, _, cx| e.save_and_close(cx)))
                .on_action(cx.listener(|e, _: &DropAndClose, _, cx| e.drop_and_close(cx)))
                .on_action(cx.listener(|e, _: &KeepOpen, _, cx| e.keep_open(cx)))
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_4)
                .bg(c.surf_panel)
                .border_b_1()
                .border_color(c.border)
                .child(div().flex_1().min_w_0().child(format!("Save the changes to {path}?")))
                .child(
                    keyed("close-save", "Save", "↩")
                        .primary()
                        .on_click(cx.listener(|e, _, _, cx| e.save_and_close(cx))),
                )
                .child(
                    keyed("close-drop", "Don't Save", "⌘D")
                        .ghost()
                        .on_click(cx.listener(|e, _, _, cx| e.drop_and_close(cx))),
                )
                .child(
                    keyed("close-cancel", "Cancel", "Esc")
                        .ghost()
                        .on_click(cx.listener(|e, _, _, cx| e.keep_open(cx))),
                ),
        )
    }
}

impl Render for Editor {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.follow_wrap(window, cx);
        self.follow_closing(window, cx);
        self.show_views(window, cx);
        self.follow_caret(cx);
        self.show_markdown(cx);
        for (g, tabs) in self.groups.iter().enumerate() {
            if self.strip_shown[g].as_deref() != tabs.shown() {
                self.strip_shown[g] = tabs.shown().map(str::to_owned);
                self.strip[g].scroll_to_item(tabs.active.unwrap_or(0));
                // Another file starts at its left edge.
                self.wide[g].set_offset(point(px(0.), self.wide[g].offset().y));
            }
        }
        let c = Theme::of(cx).c;
        let groups: Vec<AnyElement> = (0..self.groups.len()).map(|g| self.group(g, cx)).collect();
        let go_to = self.go_to_open.then(|| {
            div()
                .absolute()
                .top(px(40.))
                .left_0()
                .right_0()
                .flex()
                .justify_center()
                .child(
                    div()
                        .w(px(360.))
                        .p(tokens::SPACE_8)
                        .bg(c.surf_overlay)
                        .border_1()
                        .border_color(c.border_strong)
                        .rounded(tokens::R_DIALOG)
                        .shadow_lg()
                        .capture_key_down(cx.listener(|e, ev: &KeyDownEvent, window, cx| {
                            if ev.keystroke.key == "escape" {
                                cx.stop_propagation();
                                e.close_go_to(window, cx);
                            }
                        }))
                        .child(Input::new(&self.go_to)),
                )
        });
        Self::assist_keys(div(), cx)
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .relative()
            .flex()
            .flex_col()
            .size_full()
            .on_action(cx.listener(Self::on_save))
            .on_action(cx.listener(Self::on_close))
            .on_action(cx.listener(Self::on_reload))
            .on_action(cx.listener(Self::on_overwrite))
            .on_action(cx.listener(Self::on_split))
            .on_action(cx.listener(Self::on_go_to))
            .on_action(cx.listener(Self::on_format))
            .on_action(cx.listener(Self::on_toggle_diff))
            .on_action(cx.listener(Self::on_next_change))
            .on_action(cx.listener(Self::on_previous_change))
            .on_action(cx.listener(Self::on_next_edit))
            .on_action(cx.listener(Self::on_previous_edit))
            .on_action(cx.listener(Self::on_go_back))
            .on_action(cx.listener(Self::on_go_forward))
            .children(self.close_prompt(cx))
            .child(div().flex().flex_1().min_h_0().children(groups))
            .children(go_to)
    }
}
