// What shows at the caret while typing: the completion list with the picked name's details, and the signature of the
// call the caret is in. Taking a name from another file adds its import.
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::component::input::{
    EditorState, Enter, Escape, IndentInline, InputEditsEvent, MoveDown, MoveUp, Redo, Rope, RopeExt, Undo,
};
use gpui_kit::component::text::{TextView, TextViewStyle};
use gpui_kit::prelude::*;
use gpui_kit::*;
use lsp_types::{Range, TextEdit};

use super::Editor;
use super::language::{completion_item, hover_markdown, is_word, lang_id, matching, word_start};
use crate::net::{TsCompletion, TsDetails, TsEdit, TsSignature, has_language};
use crate::theme::{Colors, Theme, kit, tokens};
use crate::workspace::files::char_ranges;

const ROW: f32 = 24.;
const MAX_ROWS: usize = 9;

struct List {
    items: Rc<Vec<TsCompletion>>,
    // The entries that fit the typed word, best first.
    rows: Rc<Vec<usize>>,
    // The typed word, from byte `start` to the caret.
    start: usize,
    typed: String,
    picked: usize,
    details: Option<TsDetails>,
    // The text and caret the server answered for.
    asked: (Rope, usize),
    scroll: UniformListScrollHandle,
}

impl List {
    fn item(&self, row: usize) -> Option<&TsCompletion> {
        self.items.get(*self.rows.get(row)?)
    }
}

#[derive(Default)]
pub struct Assist {
    view: Option<Entity<EditorState>>,
    path: String,
    list: Option<List>,
    signature: Option<TsSignature>,
    // The caret the signature was last asked for, while one shows or is on its way.
    signature_at: Option<usize>,
    // The next edit is an accepted name, an undo or a redo, which opens no list.
    quiet: bool,
    ask_list: Option<Task<()>>,
    ask_details: Option<Task<()>>,
    ask_signature: Option<Task<()>>,
}

// What an edit typed: one character, or the first of a pair the editor closed.
fn typed_char(new: &str) -> Option<char> {
    let mut chars = new.chars();
    let first = chars.next()?;
    match (chars.next(), chars.next()) {
        (None, _) | (Some(')' | ']' | '}' | '"' | '\'' | '`'), None) => Some(first),
        _ => None,
    }
}

// The server's edits as the editor's, or none when they would touch the typed word or what follows it.
fn import_edits(text: &Rope, start: usize, edits: &[TsEdit]) -> Vec<TextEdit> {
    let at = |n: usize| text.offset_utf16_to_offset(n);
    if edits.iter().any(|e| at(e.to) > start) {
        return Vec::new();
    }
    edits
        .iter()
        .map(|e| {
            let range = Range::new(text.offset_to_position(at(e.from)), text.offset_to_position(at(e.to)));
            TextEdit::new(range, e.insert.clone())
        })
        .collect()
}

impl Editor {
    // After an edit in the view with the keys: a word or a dot asks for completions, "(" and "," for the signature.
    pub(super) fn typed(
        &mut self,
        path: &str,
        view: &Entity<EditorState>,
        ev: &InputEditsEvent,
        window: &Window,
        cx: &mut Context<Self>,
    ) {
        if !has_language(path) || !view.read(cx).focus_handle(cx).is_focused(window) {
            return;
        }
        if std::mem::take(&mut self.assist.quiet) {
            return;
        }
        let [(edit, after)] = ev.edits() else {
            return;
        };
        if self.assist.view.as_ref() != Some(view) {
            self.assist = Assist {
                view: Some(view.clone()),
                path: path.to_owned(),
                ..Default::default()
            };
        }
        let new = after.slice(edit.start_byte..edit.new_end_byte).to_string();
        match typed_char(&new) {
            Some('(' | ',') => self.ask_signature(cx),
            Some(c) if c == '.' || is_word(c) => self.ask_list(cx),
            None if new.is_empty() && self.assist.list.is_some() => self.ask_list(cx),
            _ => {}
        }
    }

    // A caret that left the typed word closes the list; the signature follows the caret.
    pub(super) fn assist_moved(&mut self, view: &Entity<EditorState>, cx: &mut Context<Self>) {
        if self.assist.view.as_ref() != Some(view) {
            return;
        }
        let v = view.read(cx);
        let caret = v.cursor();
        if let Some(l) = &self.assist.list {
            let inside =
                caret >= l.start && caret <= v.text().len() && v.text().slice(l.start..caret).chars().all(is_word);
            if !inside {
                self.close_list(cx);
            }
        }
        if self.assist.signature_at.is_some_and(|at| at != caret) {
            self.ask_signature(cx);
        }
    }

    fn close_list(&mut self, cx: &mut Context<Self>) -> bool {
        self.assist.ask_list = None;
        self.assist.ask_details = None;
        let open = self.assist.list.take().is_some();
        if open {
            cx.notify();
        }
        open
    }

    fn close_signature(&mut self, cx: &mut Context<Self>) -> bool {
        self.assist.ask_signature = None;
        self.assist.signature_at = None;
        let open = self.assist.signature.take().is_some();
        if open {
            cx.notify();
        }
        open
    }

    pub(super) fn close_assist(&mut self, view: &Entity<EditorState>, cx: &mut Context<Self>) {
        if self.assist.view.as_ref() == Some(view) {
            self.assist = Assist::default();
            cx.notify();
        }
    }

    fn ask_list(&mut self, cx: &mut Context<Self>) {
        let Some(view) = self.assist.view.clone() else {
            return;
        };
        let (text, caret) = (view.read(cx).text().clone(), view.read(cx).cursor());
        let start = word_start(&text.slice(..caret).to_string());
        let typed = text.slice(start..caret).to_string();
        let after_dot = start > 0 && text.byte(start - 1) == b'.';
        if typed.starts_with(|c: char| c.is_ascii_digit()) || (typed.is_empty() && !after_dot) {
            self.close_list(cx);
            return;
        }
        // The held names narrow at once; the server's answer for the longer word replaces them.
        if let Some(l) = &mut self.assist.list {
            l.rows = Rc::new(matching(&l.items, &typed));
            l.typed.clone_from(&typed);
            l.picked = 0;
            l.details = None;
            if l.start != start || l.rows.is_empty() {
                self.assist.list = None;
            }
            cx.notify();
        }
        self.assist.ask_details = None;
        let (api, chat, path) = (self.api.clone(), self.chat.clone(), self.assist.path.clone());
        self.assist.ask_list = Some(cx.spawn(async move |this, cx| {
            let (sent, pos) = (text.clone(), text.offset_to_offset_utf16(caret));
            let reply = cx
                .background_spawn(async move { api.ts(&chat, &path, &sent.to_string(), "completions", pos) })
                .await;
            let items = reply.ok().and_then(|r| r.completions).unwrap_or_default();
            let _ = this.update(cx, |e, cx| {
                let v = view.read(cx);
                if v.cursor() != caret || *v.text() != text {
                    return;
                }
                let rows = matching(&items, &typed);
                let was = e.assist.list.take().filter(|l| l.picked > 0);
                let was = was.and_then(|l| l.item(l.picked).cloned());
                let same = |r: &usize| {
                    was.as_ref()
                        .is_some_and(|w| items[*r].name == w.name && items[*r].source == w.source)
                };
                let picked = rows.iter().position(same).unwrap_or(0);
                if !rows.is_empty() {
                    let scroll = UniformListScrollHandle::new();
                    scroll.scroll_to_item(picked, ScrollStrategy::Nearest);
                    e.assist.list = Some(List {
                        items: Rc::new(items),
                        rows: Rc::new(rows),
                        start,
                        typed,
                        picked,
                        details: None,
                        asked: (text, caret),
                        scroll,
                    });
                    e.ask_details(cx);
                }
                cx.notify();
            });
        }));
    }

    // Reads the picked name's details once the pick has rested a moment.
    fn ask_details(&mut self, cx: &mut Context<Self>) {
        let Some(l) = &mut self.assist.list else {
            return;
        };
        l.details = None;
        let Some(entry) = l.item(l.picked).map(TsCompletion::entry) else {
            return;
        };
        let (text, caret) = l.asked.clone();
        let (api, chat, path) = (self.api.clone(), self.chat.clone(), self.assist.path.clone());
        self.assist.ask_details = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(80)).await;
            let pos = text.offset_to_offset_utf16(caret);
            let details = cx
                .background_spawn(async move { api.ts_details(&chat, &path, &text.to_string(), pos, entry) })
                .await;
            let _ = this.update(cx, |e, cx| {
                if let Some(l) = &mut e.assist.list {
                    l.details = details.ok().flatten();
                    cx.notify();
                }
            });
        }));
    }

    fn ask_signature(&mut self, cx: &mut Context<Self>) {
        let Some(view) = self.assist.view.clone() else {
            return;
        };
        let (text, caret) = (view.read(cx).text().clone(), view.read(cx).cursor());
        self.assist.signature_at = Some(caret);
        let (api, chat, path) = (self.api.clone(), self.chat.clone(), self.assist.path.clone());
        self.assist.ask_signature = Some(cx.spawn(async move |this, cx| {
            let pos = text.offset_to_offset_utf16(caret);
            let reply = cx
                .background_spawn(async move { api.ts(&chat, &path, &text.to_string(), "signatureHelp", pos) })
                .await;
            let _ = this.update(cx, |e, cx| {
                e.assist.signature = reply.ok().and_then(|r| r.signature);
                if e.assist.signature.is_none() {
                    e.assist.signature_at = None;
                }
                cx.notify();
            });
        }));
    }

    // The list has the keys: it shows, and its editor has the focus.
    fn listing(&self, window: &Window, cx: &App) -> bool {
        self.assist.list.is_some() && self.has_keys(window, cx)
    }

    fn has_keys(&self, window: &Window, cx: &App) -> bool {
        self.focused_view()
            .is_some_and(|v| v.read(cx).focus_handle(cx).is_focused(window))
    }

    fn turn(&mut self, up: bool, window: &Window, cx: &mut Context<Self>) {
        if !self.listing(window, cx) {
            return;
        }
        cx.stop_propagation();
        if let Some(l) = &mut self.assist.list {
            let n = l.rows.len();
            l.picked = (l.picked + if up { n - 1 } else { 1 }) % n;
            l.scroll.scroll_to_item(l.picked, ScrollStrategy::Nearest);
        }
        self.ask_details(cx);
        cx.notify();
    }

    // Puts the name at `row`, or the picked one, in place of the typed word, with its import when it has one.
    fn accept(&mut self, row: Option<usize>, window: &mut Window, cx: &mut Context<Self>) {
        let (Some(view), Some(l)) = (self.assist.view.clone(), self.assist.list.take()) else {
            return;
        };
        self.assist.ask_list = None;
        self.assist.ask_details = None;
        cx.notify();
        let row = row.unwrap_or(l.picked);
        let Some(item) = l.item(row).cloned() else {
            return;
        };
        let (text, caret) = (view.read(cx).text().clone(), view.read(cx).cursor());
        let known = l.details.filter(|_| row == l.picked && l.asked.0 == text);
        let edits = known.as_ref().map(|d| import_edits(&text, l.start, &d.edits));
        let range = Range::new(text.offset_to_position(l.start), text.offset_to_position(caret));
        let done = completion_item(&item, range, edits.unwrap_or_default());
        self.assist.quiet = true;
        view.update(cx, |s, cx| s.insert_completion(&done, l.start..caret, window, cx));
        if !item.action || known.is_some() {
            return;
        }
        // The import comes after the name when its details were not read yet, as long as the text before it stands.
        let (api, chat, path) = (self.api.clone(), self.chat.clone(), self.assist.path.clone());
        let start = l.start;
        cx.spawn_in(window, async move |this, cx| {
            let (sent, pos) = (text.clone(), text.offset_to_offset_utf16(caret));
            let entry = item.entry();
            let details = cx
                .background_spawn(async move { api.ts_details(&chat, &path, &sent.to_string(), pos, entry) })
                .await;
            let edits = match details {
                Ok(Some(d)) => import_edits(&text, start, &d.edits),
                _ => Vec::new(),
            };
            let _ = this.update_in(cx, |e, window, cx| {
                let now = view.read(cx).text();
                if edits.is_empty() || now.len() < start || now.slice(..start) != text.slice(..start) {
                    return;
                }
                let caret = view.read(cx).cursor();
                let at = now.offset_to_position(caret);
                let mut import = completion_item(&item, Range::new(at, at), edits);
                import.text_edit = Some(TextEdit::new(Range::new(at, at), String::new()).into());
                e.assist.quiet = true;
                view.update(cx, |s, cx| s.insert_completion(&import, caret..caret, window, cx));
            });
        })
        .detach();
    }

    // The keys the list, the signature and the change peek take before the editor.
    pub(super) fn assist_keys(d: Div, cx: &mut Context<Self>) -> Div {
        d.capture_action(cx.listener(|e, _: &MoveUp, window, cx| e.turn(true, window, cx)))
            .capture_action(cx.listener(|e, _: &MoveDown, window, cx| e.turn(false, window, cx)))
            .capture_action(cx.listener(|e, key: &Enter, window, cx| {
                if !key.shift && !key.secondary && e.listing(window, cx) {
                    cx.stop_propagation();
                    e.accept(None, window, cx);
                }
            }))
            .capture_action(cx.listener(|e, _: &IndentInline, window, cx| {
                if e.listing(window, cx) {
                    cx.stop_propagation();
                    e.accept(None, window, cx);
                }
            }))
            .capture_action(cx.listener(|e, _: &Escape, window, cx| {
                if e.has_keys(window, cx) && (e.close_list(cx) || e.close_signature(cx) || e.close_peek(cx)) {
                    cx.stop_propagation();
                }
            }))
            .capture_action(cx.listener(|e, _: &Undo, _, _| e.assist.quiet = true))
            .capture_action(cx.listener(|e, _: &Redo, _, _| e.assist.quiet = true))
    }

    // The list under the caret and the signature over it.
    pub(super) fn assist_layers(&self, view: &Entity<EditorState>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        if self.assist.view.as_ref() != Some(view) {
            return Vec::new();
        }
        let c = Theme::of(cx).c;
        let list = self.assist.list.as_ref().map(|l| {
            let details = l.details.as_ref().map(|d| {
                let plain = StyleRefinement::default()
                    .bg(gpui_kit::transparent_black())
                    .p_0()
                    .border_0()
                    .text_size(tokens::TEXT_SMALL);
                let text = hover_markdown(&d.text, &d.docs, lang_id(&self.assist.path));
                card(&c)
                    .id("completion-details")
                    .max_w(px(420.))
                    .max_h(px(ROW * MAX_ROWS as f32))
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .p(tokens::SPACE_8)
                    .child(
                        TextView::markdown("completion-docs", text)
                            .code_block_actions(|_, _, _| Empty)
                            .style(TextViewStyle::default().paragraph_gap(rems(0.5)).code_block(plain)),
                    )
            });
            div()
                .flex()
                .items_start()
                .gap(tokens::SPACE_4)
                .on_mouse_down_out(cx.listener(|e, _, _, cx| {
                    e.close_list(cx);
                }))
                .child(names(l, &c, cx))
                .children(details)
                .into_any_element()
        });
        let signature = self.assist.signature.as_ref().map(|s| signature_card(s, &c));
        list.map(|l| at_caret(view, l, false))
            .into_iter()
            .chain(signature.map(|s| at_caret(view, s, true)))
            .collect()
    }

    pub(super) fn assist_state(&self) -> serde_json::Value {
        let list = self.assist.list.as_ref().map(|l| {
            let rows = l.rows.iter().take(20).map(|&i| {
                let c = &l.items[i];
                serde_json::json!([c.name, c.module])
            });
            serde_json::json!({
                "count": l.rows.len(),
                "rows": rows.collect::<Vec<_>>(),
                "picked": l.picked,
                "details": l.details.as_ref().map(|d| serde_json::json!({ "text": d.text, "docs": d.docs, "edits": d.edits.len() })),
            })
        });
        let signature = self.assist.signature.as_ref();
        serde_json::json!({
            "completions": list,
            "signature": signature.map(|s| serde_json::json!({ "text": s.text, "active": s.active().map(|r| &s.text[r]) })),
        })
    }
}

fn card(c: &Colors) -> Div {
    div()
        .flex_none()
        .rounded(tokens::R_MENU)
        .border_1()
        .border_color(c.border)
        .bg(c.surf_overlay)
        .shadow_md()
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg)
        .occlude()
}

fn names(l: &List, c: &Colors, cx: &mut Context<Editor>) -> impl IntoElement + use<> {
    let (items, rows, picked, typed, c) = (l.items.clone(), l.rows.clone(), l.picked, l.typed.to_lowercase(), *c);
    let rows_shown = rows.len().min(MAX_ROWS);
    let render = cx.processor(move |_, range: std::ops::Range<usize>, _, cx| {
        range
            .map(|i| {
                let item = &items[rows[i]];
                let mut typed = typed.chars().peekable();
                let hits: Vec<usize> = (item.name.chars().enumerate())
                    .filter(|(_, ch)| typed.next_if(|t| ch.to_lowercase().eq([*t])).is_some())
                    .map(|(n, _)| n)
                    .collect();
                div()
                    .id(("completion", i))
                    .flex()
                    .items_center()
                    .w_full()
                    .gap(tokens::SPACE_8)
                    .h(px(ROW))
                    .px(tokens::SPACE_8)
                    .rounded(tokens::R_CONTROL)
                    .map(|d| {
                        if i == picked {
                            kit::at(d, None, &c)
                        } else {
                            d.hover(|d| d.bg(c.list_hover))
                        }
                    })
                    .child(div().flex_none().max_w(relative(0.7)).truncate().child(
                        StyledText::new(item.name.clone()).with_highlights(char_ranges(&item.name, &hits, c.accent)),
                    ))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .text_right()
                            .text_color(c.fg_muted)
                            .children(item.module.clone()),
                    )
                    // On the press, so the text keeps the keys.
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |e, _, window, cx| {
                            window.prevent_default();
                            cx.stop_propagation();
                            e.accept(Some(i), window, cx);
                        }),
                    )
            })
            .collect::<Vec<_>>()
    });
    card(&c).w(px(320.)).p(tokens::SPACE_4).child(
        uniform_list("completions", l.rows.len(), render)
            .track_scroll(&l.scroll)
            .h(px(ROW * rows_shown as f32)),
    )
}

fn signature_card(s: &TsSignature, c: &Colors) -> AnyElement {
    let bold = HighlightStyle {
        color: Some(c.accent),
        font_weight: Some(FontWeight::BOLD),
        ..Default::default()
    };
    let docs = [&s.param, &s.docs].into_iter().filter(|d| !d.is_empty());
    let card = card(c)
        .max_w(px(560.))
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_4)
        .child(
            div()
                .font_family(tokens::FONT_CODE)
                .child(StyledText::new(s.text.clone()).with_highlights(s.active().map(|r| (r, bold)))),
        )
        .children(docs.map(|d| div().text_color(c.fg_muted).child(d.clone())));
    // Alone at the root the card would take the window's width.
    div().flex().items_start().child(card).into_any_element()
}

// Draws `content` under or over the caret, on the other side when it does not fit, once the editor is laid out.
fn at_caret(view: &Entity<EditorState>, mut content: AnyElement, over: bool) -> AnyElement {
    const GAP: Pixels = tokens::SPACE_4;
    let view = view.clone();
    let layer = canvas(
        move |_, window, cx| {
            let caret = view.read(cx).prepaint_caret_geometry()?;
            let room = window.viewport_size();
            let box_size = content.layout_as_root(room.map(AvailableSpace::Definite), window, cx);
            let top = caret.cursor_bounds().origin.y + caret.scroll_offset().y;
            let (above, below) = (top - GAP - box_size.height, top + caret.line_height() + GAP);
            let fits_below = below + box_size.height <= room.height;
            let y = if (over && above >= px(0.)) || !fits_below {
                above
            } else {
                below
            };
            let x = (caret.cursor_bounds().origin.x - GAP).min(room.width - box_size.width);
            content.prepaint_at(point(x.max(px(0.)), y.max(px(0.))), window, cx);
            Some(content)
        },
        |_, content, window, cx| {
            if let Some(mut content) = content {
                content.paint(window, cx);
            }
        },
    );
    deferred(layer.absolute().size_0()).with_priority(1).into_any_element()
}

#[cfg(test)]
mod tests {
    use super::{Rope, TsEdit, import_edits, typed_char};

    #[test]
    fn a_typed_key_counts_with_the_pair_the_editor_closed() {
        assert_eq!(typed_char("("), Some('('));
        assert_eq!(typed_char("()"), Some('('));
        assert_eq!(typed_char("ab"), None);
        assert_eq!(typed_char("a.b"), None);
        assert_eq!(typed_char(""), None);
    }

    #[test]
    fn an_import_is_placed_by_utf16_offsets_and_never_after_the_word() {
        let text = Rope::from("// 😀\nimport { a } from './l';\nadd");
        let edit = |from, to| TsEdit {
            from,
            to,
            insert: ", add".into(),
        };
        let start = text.len() - 3;
        let got = import_edits(&text, start, &[edit(16, 16)]);
        assert_eq!((got[0].range.start.line, got[0].range.start.character), (1, 10));
        assert!(import_edits(&text, start, &[edit(16, 16), edit(34, 34)]).is_empty());
    }
}
