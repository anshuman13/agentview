// The change peek: the lines at HEAD under a changed block, with Stage, Unstage and Revert. A click on a change bar
// opens it, ⌥F5 and ⇧⌥F5 go to the next and previous change. The editor leaves blank rows for it, and it is drawn there.
use std::ops::Range;
use std::rc::Rc;

use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{EditorState, GutterColumn, InputHitArea, Spacer, SpacerProvider};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::blocks::BlockAction;
use super::gutter::{ChangeKind, ChangeRange, old_lines, step_change};
use super::{Editor, NextEdit, PreviousEdit, reveal};
use crate::theme::{Theme, kit, tokens};

const LINE: f32 = 18.;
const BAR_ROWS: usize = 2;
const MAX_OLD_ROWS: usize = 12;

pub struct Peek {
    path: String,
    group: usize,
    pub block: usize,
    range: ChangeRange,
    old: Vec<String>,
}

impl Peek {
    fn rows(&self) -> usize {
        BAR_ROWS + self.old.len().min(MAX_OLD_ROWS)
    }

    // The 0-based line it stands under, or over for lines removed at the start.
    fn line(&self) -> usize {
        self.range.to - 1
    }
}

struct Room(Spacer);

impl SpacerProvider for Room {
    fn spacers(&self, lines: Range<usize>, _: &App) -> Vec<Spacer> {
        lines
            .contains(&self.0.line())
            .then(|| self.0.clone())
            .into_iter()
            .collect()
    }
}

impl Editor {
    pub(super) fn close_peek(&mut self, cx: &mut Context<Self>) -> bool {
        let Some(old) = self.peek.take() else {
            return false;
        };
        if let Some(view) = self.docs.get(&old.path).and_then(|d| d.views[old.group].clone()) {
            view.update(cx, |s, cx| s.set_spacer_provider(None, cx));
        }
        cx.notify();
        true
    }

    // Puts the caret on the focused file's change `k`, and shows its peek when asked.
    fn show_change(&mut self, k: usize, peek: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.close_peek(cx);
        let (Some(path), Some(view)) = (self.shown().map(str::to_owned), self.focused_view()) else {
            return;
        };
        let doc = &self.docs[&path];
        let Some(&range) = doc.ranges.get(k) else {
            return;
        };
        let mut below = 3;
        if peek {
            let text = view.read(cx).text().to_string();
            let peek = Peek {
                old: old_lines(&doc.head, &text, k),
                path,
                group: self.focused,
                block: k,
                range,
            };
            let room = if range.top {
                Spacer::above(0, peek.rows())
            } else {
                Spacer::below(peek.line(), peek.rows())
            };
            below = range.to - range.from + peek.rows() + 1;
            view.update(cx, |s, cx| s.set_spacer_provider(Some(Rc::new(Room(room))), cx));
            self.peek = Some(peek);
        }
        view.update(cx, |s, cx| reveal(s, range.from, 1, below, window, cx));
        cx.notify();
    }

    // The next or previous change from the caret; in a diff it moves as F7 does.
    fn go_to_change(&mut self, forward: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.groups[self.focused].diff.is_some() {
            return self.step_change(forward, cx);
        }
        let (Some(doc), Some(view)) = (self.shown().and_then(|p| self.docs.get(p)), self.focused_view()) else {
            return;
        };
        let line = view.read(cx).cursor_position().line as usize + 1;
        if let Some(k) = step_change(&doc.ranges, line, forward) {
            self.show_change(k, self.peek.is_some(), window, cx);
        }
    }

    pub(super) fn on_next_edit(&mut self, _: &NextEdit, window: &mut Window, cx: &mut Context<Self>) {
        self.go_to_change(true, window, cx);
    }

    pub(super) fn on_previous_edit(&mut self, _: &PreviousEdit, window: &mut Window, cx: &mut Context<Self>) {
        self.go_to_change(false, window, cx);
    }

    // A press on a change bar in group `g` opens that change's peek, or closes it.
    pub(super) fn press_gutter(
        &mut self,
        g: usize,
        view: &Entity<EditorState>,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some(hit) = view.read(cx).hit_test(at).filter(|h| !h.spacer) else {
            return false;
        };
        let bar = matches!(
            hit.area,
            InputHitArea::Gutter {
                column: None | Some(GutterColumn::Decorations),
                ..
            }
        );
        let (true, Some(row)) = (bar, hit.row) else {
            return false;
        };
        let Some(doc) = self.groups[g].shown().and_then(|p| self.docs.get(p)) else {
            return false;
        };
        let Some(k) = doc.ranges.iter().position(|r| (r.from..=r.to).contains(&(row + 1))) else {
            return false;
        };
        self.focused = g;
        if self.peek.as_ref().is_some_and(|p| p.group == g && p.block == k) {
            self.close_peek(cx);
        } else {
            self.show_change(k, true, window, cx);
        }
        view.update(cx, |s, cx| s.focus(window, cx));
        true
    }

    // The peek over the blank rows group `g`'s editor keeps for it.
    pub(super) fn peek_layer(
        &self,
        g: usize,
        view: &Entity<EditorState>,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let peek = self.peek.as_ref()?;
        if peek.group != g || self.groups[g].shown() != Some(peek.path.as_str()) {
            return None;
        }
        let c = Theme::of(cx).c;
        let count = self.docs[&peek.path].ranges.len();
        let (label, tint) = match peek.range.kind {
            ChangeKind::Add => ("Added lines", c.ok),
            ChangeKind::Delete => ("Deleted lines", c.err),
            ChangeKind::Modify => ("Changed lines", c.modified),
        };
        let action = |id: &'static str, label: &'static str, tip: &'static str, a: BlockAction| {
            Button::new(id)
                .label(label)
                .ghost()
                .xsmall()
                .tooltip(tip)
                .on_click(cx.listener(move |e, _, window, cx| {
                    e.focused = g;
                    if let Some(k) = e.peek.as_ref().map(|p| p.block) {
                        e.act_on_block(k, a, window, cx);
                    }
                }))
        };
        let step = |id: &'static str, icon: &'static str, tip: &'static str, forward: bool| {
            kit::icon_button(id, icon, &c)
                .size(px(22.))
                .tooltip(move |window, cx| gpui_kit::component::tooltip::Tooltip::new(tip).build(window, cx))
                .on_click(cx.listener(move |e, _, window, cx| {
                    let (Some(k), n) = (e.peek.as_ref().map(|p| p.block), count) else {
                        return;
                    };
                    e.focused = g;
                    e.show_change(if forward { k + 1 } else { k + n - 1 } % n, true, window, cx);
                }))
        };
        let height = px(LINE * peek.rows() as f32);
        let panel = div()
            .id("change-peek")
            .occlude()
            .flex()
            .flex_col()
            .w_full()
            .h(height)
            .bg(c.surf_panel)
            .border_y_1()
            .border_color(tint)
            .text_color(c.fg)
            .child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .h(px(LINE * BAR_ROWS as f32 - 6.))
                    .px(tokens::SPACE_8)
                    .text_size(tokens::TEXT_SMALL)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .text_color(c.fg_muted)
                            .child(format!("{label}, {} of {count}", peek.block + 1)),
                    )
                    .child(action("peek-stage", "Stage", "Stage this change", BlockAction::Stage))
                    .child(action(
                        "peek-unstage",
                        "Unstage",
                        "Unstage this change",
                        BlockAction::Unstage,
                    ))
                    .child(action(
                        "peek-revert",
                        "Revert",
                        "Revert this change in the editor",
                        BlockAction::Revert,
                    ))
                    .child(step("peek-previous", "arrow-up", "Previous change (⇧⌥F5)", false))
                    .child(step("peek-next", "arrow-down", "Next change (⌥F5)", true))
                    .child(
                        kit::icon_button("peek-close", "close", &c)
                            .size(px(22.))
                            .on_click(cx.listener(|e, _, _, cx| {
                                e.close_peek(cx);
                            })),
                    ),
            )
            .child(
                div()
                    .id("peek-old")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .font_family(tokens::FONT_CODE)
                    .text_size(crate::settings::prefs::code_size())
                    .line_height(px(LINE))
                    .children(peek.old.iter().map(|l| {
                        div()
                            .h(px(LINE))
                            .px(tokens::SPACE_8)
                            .bg(c.err.opacity(0.16))
                            .whitespace_nowrap()
                            .child(l.replace('\t', "    "))
                    })),
            )
            .into_any_element();
        let (view, line, top) = (view.clone(), peek.line(), peek.range.top);
        // Placed when the editor has laid out this frame, so it scrolls with the text.
        let layer = canvas(
            move |_, window, cx| {
                let v = view.read(cx);
                let row = v.row_bounds(if top { 0 } else { line })?;
                let gutter = v.line_number_width();
                let y = if top { row.top() - height } else { row.bottom() };
                let mut panel = panel;
                let space = size(row.size.width - gutter, height).map(AvailableSpace::Definite);
                panel.prepaint_as_root(point(row.left() + gutter, y), space, window, cx);
                Some(panel)
            },
            |_, panel, window, cx| {
                if let Some(mut panel) = panel {
                    panel.paint(window, cx);
                }
            },
        );
        Some(layer.absolute().inset_0().into_any_element())
    }

    pub(super) fn peek_state(&self) -> serde_json::Value {
        match &self.peek {
            Some(p) => serde_json::json!({ "block": p.block, "line": p.range.from, "old": p.old }),
            None => serde_json::Value::Null,
        }
    }
}
