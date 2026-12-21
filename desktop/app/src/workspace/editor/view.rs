// The editor's view: per group a tab strip over the editor, the "Changed on disk" banner, the close prompt and the
// Go to Line input.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Editor as CodeEditor, Input};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::blocks::BlockAction;
use super::{CONTEXT, Editor, ToggleDiff};
use crate::diff::{DiffMode, diff_view};
use crate::theme::{Theme, tokens};

fn name_of(path: &str) -> String {
    path.rsplit('/').next().unwrap_or(path).to_owned()
}

impl Editor {
    fn tab_strip(&self, g: usize, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let c = Theme::of(cx).c;
        let tabs = &self.groups[g];
        let focused = g == self.focused;
        div()
            .id(("tabs", g))
            .flex()
            .flex_none()
            .h(tokens::H_HEADER)
            .overflow_x_scroll()
            .bg(c.surf_chrome)
            .border_b_1()
            .border_color(c.border)
            .children(tabs.files.iter().enumerate().map(|(i, path)| {
                let shown = tabs.active == Some(i);
                let dirty = self.docs.get(path).is_some_and(|d| d.dirty);
                let (p, q) = (path.clone(), path.clone());
                div()
                    .id(("tab", g * 10_000 + i))
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .px(tokens::SPACE_12)
                    .border_r_1()
                    .border_color(c.border)
                    .whitespace_nowrap()
                    .text_color(if shown { c.fg_strong } else { c.fg_muted })
                    .when(shown, |d| d.bg(c.surf_bg))
                    .when(shown && focused, |d| d.border_t_1().border_color(c.accent))
                    .child(name_of(path))
                    .child(
                        div()
                            .id(("tab-close", g * 10_000 + i))
                            .w(px(14.))
                            .text_color(c.fg_muted)
                            .child(if dirty { "●" } else { "×" })
                            .on_click(cx.listener(move |e, _, _, cx| {
                                cx.stop_propagation();
                                e.focused = g;
                                e.close(&q, cx);
                            })),
                    )
                    .on_click(cx.listener(move |e, _, _, cx| {
                        e.focused = g;
                        e.groups[g].open(&p);
                        e.schedule_keep(cx);
                        cx.notify();
                    }))
            }))
    }

    fn group(&self, g: usize, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let body = match self.groups[g].shown().map(|p| (p, self.docs.get(p))) {
            None => div()
                .p(tokens::SPACE_16)
                .text_color(c.fg_muted)
                .child("No file open")
                .into_any_element(),
            Some((_, Some(d))) if d.error.is_some() => div()
                .p(tokens::SPACE_16)
                .text_color(c.err)
                .child(d.error.clone().unwrap_or_default())
                .into_any_element(),
            Some((_, Some(d))) if d.loaded && self.groups[g].diff.is_some() => diff_view(
                ("diff", g),
                &d.head,
                &d.text(cx),
                self.groups[g].diff.unwrap(),
                &self.diff_scroll[g],
                cx,
            ),
            Some((_, Some(d))) if d.views[g].is_some() => CodeEditor::new(d.views[g].as_ref().unwrap())
                .bordered(false)
                .h_full()
                .font_family(tokens::FONT_CODE)
                .text_size(crate::settings::prefs::code_size())
                .into_any_element(),
            Some(_) => div()
                .p(tokens::SPACE_16)
                .text_color(c.fg_muted)
                .child("Loading…")
                .into_any_element(),
        };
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
                    .child(div().flex_1().text_color(c.warn).child("Changed on disk"))
                    .child(
                        Button::new(("reload", g))
                            .label("Reload")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(move |e, _, window, cx| e.reload(&a, window, cx))),
                    )
                    .child(
                        Button::new(("overwrite", g))
                            .label("Overwrite")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(move |e, _, _, cx| e.save(&b, true, false, cx))),
                    )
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
            .child(
                div()
                    .flex()
                    .bg(c.surf_chrome)
                    .child(div().flex_1().min_w_0().child(self.tab_strip(g, cx)))
                    .when(self.groups[g].shown().is_some(), |d| {
                        let label = match self.groups[g].diff {
                            None => "Diff",
                            Some(DiffMode::Inline) => "Inline",
                            Some(DiffMode::Split) => "Split",
                        };
                        let in_diff = self.groups[g].diff.is_some() && g == self.focused;
                        let block = |id: &'static str, label: &'static str, tip: &'static str, a: BlockAction| {
                            Button::new((id, g))
                                .label(label)
                                .ghost()
                                .xsmall()
                                .tooltip(tip)
                                .on_click(cx.listener(move |e, _, window, cx| e.block_action(a, window, cx)))
                        };
                        d.child(
                            div()
                                .flex()
                                .items_center()
                                .gap(tokens::SPACE_4)
                                .px(tokens::SPACE_4)
                                .border_b_1()
                                .border_color(c.border)
                                .when(in_diff, |d| {
                                    d.children(
                                        self.git_note.clone().map(|n| {
                                            div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(n)
                                        }),
                                    )
                                    .child(block(
                                        "stage-block",
                                        "Stage",
                                        "Stage this change block",
                                        BlockAction::Stage,
                                    ))
                                    .child(block(
                                        "unstage-block",
                                        "Unstage",
                                        "Unstage this change block",
                                        BlockAction::Unstage,
                                    ))
                                    .child(block(
                                        "revert-block",
                                        "Revert",
                                        "Revert this change block in the editor",
                                        BlockAction::Revert,
                                    ))
                                })
                                .child(
                                    Button::new(("diff-mode", g))
                                        .label(label)
                                        .ghost()
                                        .xsmall()
                                        .tooltip("Diff against HEAD: editor, inline, split (⌥⌘D)")
                                        .on_click(cx.listener(move |e, _, window, cx| {
                                            e.focused = g;
                                            e.on_toggle_diff(&ToggleDiff, window, cx);
                                        })),
                                ),
                        )
                    }),
            )
            .children(conflict)
            .child(div().flex_1().min_h_0().child(body))
            .children(self.blame_label(g, cx).map(|label| {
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
        let path = self.closing.clone()?;
        let (a, b) = (path.clone(), path.clone());
        Some(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_4)
                .bg(c.surf_panel)
                .border_b_1()
                .border_color(c.border)
                .child(div().flex_1().child(format!("Save the changes to {}?", name_of(&path))))
                .child(
                    Button::new("close-save")
                        .label("Save")
                        .primary()
                        .xsmall()
                        .on_click(cx.listener(move |e, _, _, cx| e.save(&a, false, true, cx))),
                )
                .child(
                    Button::new("close-drop")
                        .label("Don't Save")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(move |e, _, _, cx| e.drop_tab(&b, cx))),
                )
                .child(
                    Button::new("close-cancel")
                        .label("Cancel")
                        .ghost()
                        .xsmall()
                        .on_click(cx.listener(|e, _, _, cx| {
                            e.closing = None;
                            cx.notify();
                        })),
                ),
        )
    }
}

impl Render for Editor {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.show_views(window, cx);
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
        div()
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .relative()
            .flex()
            .flex_col()
            .size_full()
            .on_action(cx.listener(Self::on_save))
            .on_action(cx.listener(Self::on_close))
            .on_action(cx.listener(Self::on_split))
            .on_action(cx.listener(Self::on_go_to))
            .on_action(cx.listener(Self::on_format))
            .on_action(cx.listener(Self::on_toggle_diff))
            .on_action(cx.listener(Self::on_next_change))
            .on_action(cx.listener(Self::on_previous_change))
            .children(self.close_prompt(cx))
            .child(div().flex().flex_1().min_h_0().children(groups))
            .children(go_to)
    }
}
