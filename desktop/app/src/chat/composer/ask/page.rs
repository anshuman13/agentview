// A change or a plan that is read whole before it is allowed, on a page beside its chat. The card has a button that opens it,
// and Allow or Start comes once the end was on screen. Going back leaves the request open. A click on a paragraph of a plan
// opens the field for a comment on it. The comments go out together, which keeps it planning.
use gpui_kit::component::ElementExt;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::super::pending::{change_name, plan_feedback};
use super::{AskCard, KEPT, STEP, field, note};
use crate::chat::head::title;
use crate::chat::transcript::timeline::markdown;
use crate::diff::Snippet;
use crate::protocol::PendingRequest;
use crate::theme::{Colors, kit, tokens};

const HEAD_H: Pixels = tokens::H_BAR;
// The column of a change, and of a plan.
const WIDE: Pixels = tokens::W_READING;
const PLAN_W: Pixels = tokens::W_READING;
// How far past the window the page is laid out.
const AHEAD: Pixels = px(600.);

// A row of the page.
#[derive(Debug, Clone, Copy)]
enum Line {
    // What it is for.
    Why,
    // The path of a file, and a line of a file.
    Path(usize),
    Code(usize, usize),
    // A paragraph of a plan.
    Part(usize),
}

fn lines(files: &[(String, Snippet)], parts: usize, why: bool) -> Vec<Line> {
    let mut all: Vec<Line> = why.then_some(Line::Why).into_iter().collect();
    for (f, (path, snippet)) in files.iter().enumerate() {
        // The page is named after a single file.
        if files.len() > 1 && (f == 0 || files[f - 1].0 != *path) {
            all.push(Line::Path(f));
        }
        all.extend((0..snippet.rows()).map(|r| Line::Code(f, r)));
    }
    all.extend((0..parts).map(Line::Part));
    all
}

pub(super) fn list_of(files: &[(String, Snippet)], parts: usize, why: bool) -> ListState {
    ListState::new(lines(files, parts, why).len(), ListAlignment::Top, AHEAD)
}

impl AskCard {
    pub fn reading(&self) -> bool {
        self.reading
    }

    pub(super) fn read(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.reading = true;
        self.reader.focus(window, cx);
        cx.notify();
    }

    fn go_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.reading = false;
        self.reader.focus(window, cx);
        cx.notify();
    }

    // The keys of the page: Escape goes back, the others scroll.
    pub(super) fn page_key(&mut self, stroke: &Keystroke, window: &mut Window, cx: &mut Context<Self>) -> bool {
        if self.fields.iter().any(|f| f.focus_handle(cx).is_focused(window)) {
            let closes = stroke.key == "escape";
            if closes {
                self.close_comment(window, cx);
            }
            return closes;
        }
        let page = (self.list.viewport_bounds().size.height - KEPT).max(STEP);
        match stroke.key.as_str() {
            "escape" => self.go_back(window, cx),
            "pageup" => self.list.scroll_by(-page),
            "pagedown" => self.list.scroll_by(page),
            "space" if stroke.modifiers.shift => self.list.scroll_by(-page),
            "space" => self.list.scroll_by(page),
            "up" => self.list.scroll_by(-STEP),
            "down" => self.list.scroll_by(STEP),
            "home" => self.list.scroll_to(ListOffset::default()),
            "end" => self.list.scroll_to_end(),
            _ => return false,
        }
        cx.notify();
        true
    }

    // The last line of the page is on screen.
    pub(super) fn at_end(&self) -> bool {
        let end = self.list.viewport_bounds().bottom() + px(1.);
        match self.list.item_count().checked_sub(1) {
            Some(last) => self.list.bounds_for_item(last).is_some_and(|b| b.bottom() <= end),
            None => true,
        }
    }

    // The change can't be read, so it can't be allowed.
    pub(super) fn broken(&self) -> bool {
        self.page && self.files.is_empty() && self.parts.is_empty()
    }

    // Opens or closes the field under a paragraph.
    fn comment(&mut self, part: usize, window: &mut Window, cx: &mut Context<Self>) {
        if self.commenting == Some(part) {
            return self.close_comment(window, cx);
        }
        self.commenting = Some(part);
        // The clicked text takes the keys as the button comes up.
        let field = self.fields[part].clone();
        window.defer(cx, move |window, cx| field.update(cx, |f, cx| f.focus(window, cx)));
        self.list.remeasure();
        cx.notify();
    }

    pub(super) fn close_comment(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.commenting = None;
        self.reader.focus(window, cx);
        self.list.remeasure();
        cx.notify();
    }

    // The paragraph the button at the foot takes: the first that shows whole.
    fn in_view(&self) -> usize {
        let top = self.list.logical_scroll_top();
        let next = usize::from(top.offset_in_item > px(0.));
        (top.item_ix + next).min(self.parts.len().saturating_sub(1))
    }

    // The comments on a plan as one text, empty without any.
    pub(super) fn comments(&self) -> String {
        let notes = self.replies.iter().map(|r| r.typed.as_str());
        plan_feedback(self.parts.iter().map(String::as_str).zip(notes))
    }

    // Says no with the reason in one go. True once the server has it, false after an Undo.
    pub fn say(&mut self, text: &str, cx: &mut Context<Self>) -> Task<bool> {
        let (told, heard) = async_channel::bounded(1);
        self.told = Some(told);
        self.deny_with(Some(text.to_owned()), cx);
        // The card goes once the request is answered.
        cx.background_spawn(async move { heard.recv().await.unwrap_or(true) })
    }

    // On the card: one line of a long plan.
    pub(super) fn plan_row(&self, line: String, c: &Colors) -> Div {
        div()
            .track_focus(&self.reader)
            .truncate()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .child(line)
    }

    // On the card: each file with how many lines it is, which opens the page.
    pub(super) fn file_rows(&self, id: &str, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let mut rows: Vec<(&str, usize)> = Vec::new();
        for (path, lines) in self.files.iter() {
            match rows.last_mut().filter(|(last, _)| last == path) {
                Some(row) => row.1 += lines.rows(),
                None => rows.push((path.as_str(), lines.rows())),
            }
        }
        let rows = rows.into_iter().enumerate().map(|(i, (path, count))| {
            let count = if count == 1 {
                "1 line".to_owned()
            } else {
                format!("{count} lines")
            };
            div()
                .id(ElementId::Name(format!("file-{id}-{i}").into()))
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_12)
                .py(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .border_1()
                .border_color(c.border_card)
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .child(kit::icon("file", tokens::ICON, c.fg_muted))
                .child(div().flex_1().min_w_0().truncate().child(path.to_owned()))
                .child(div().flex_none().child(note(count, c.fg_muted)))
                .on_click(cx.listener(|a, _, window, cx| a.open_page(window, cx)))
        });
        div()
            .id(ElementId::Name(format!("files-{id}").into()))
            .track_focus(&self.reader)
            .flex()
            .flex_col()
            .gap(tokens::SPACE_4)
            .max_h(super::TEXT_H)
            .overflow_y_scroll()
            .children(rows)
    }

    // Its page stands beside its own chat, so from another one that chat opens first.
    pub(super) fn open_page(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.opens(cx) {
            self.open_chat(cx);
        } else {
            self.read(window, cx);
        }
    }

    fn page_name(&self) -> String {
        match &self.request {
            PendingRequest::Permission { tool_name, input, .. } if !self.is_plan() => change_name(tool_name, input),
            _ => "Plan".into(),
        }
    }

    fn page_head(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let back = div()
            .id("read-back")
            .debug_selector(|| "read-back".into())
            .flex_none()
            .max_w(px(280.))
            .truncate()
            .cursor_pointer()
            .text_color(c.fg_muted)
            .hover(|d| d.text_color(c.fg_strong))
            .child(title(self.store.read(cx)))
            .on_click(cx.listener(|a, _, window, cx| a.go_back(window, cx)));
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_4)
            .h(HEAD_H)
            .px(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .child(back)
            .child(kit::icon("chevron-right", tokens::ICON, c.fg_muted))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(self.page_name()),
            )
    }

    fn page_body(&self, why: Option<String>, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let (files, all) = (self.files.clone(), lines(&self.files, self.parts.len(), why.is_some()));
        let (parts, fields, on) = (self.parts.clone(), self.fields.clone(), self.commenting);
        let notes: Vec<String> = self.replies.iter().map(|r| r.typed.trim().to_owned()).collect();
        let (card, id, wide) = (cx.entity().downgrade(), self.key.clone(), self.wide());
        let c = *c;
        list(self.list.clone(), move |ix, _, cx| {
            let row = match all[ix] {
                Line::Why => div()
                    .pb(tokens::SPACE_12)
                    .children(why.clone().map(|w| note(w, c.fg_muted))),
                Line::Path(f) => super::path_line(&files[f].0, &c)
                    .pt(if f > 0 { tokens::SPACE_12 } else { px(0.) })
                    .pb(tokens::SPACE_4),
                Line::Code(f, r) => {
                    let (first, last) = (r == 0, r + 1 == files[f].1.rows());
                    div()
                        .bg(c.surf_panel)
                        .border_color(c.border_card)
                        .border_l_1()
                        .border_r_1()
                        .when(first, |d| {
                            d.border_t_1().rounded_t(tokens::R_CONTROL).pt(tokens::SPACE_8)
                        })
                        .when(last, |d| {
                            d.border_b_1().rounded_b(tokens::R_CONTROL).pb(tokens::SPACE_8)
                        })
                        .child(files[f].1.row(r, cx))
                }
                Line::Part(p) => {
                    let card = card.clone();
                    let text = div()
                        .id(("plan-part", p))
                        .debug_selector(move || format!("read-part-{p}"))
                        .px(tokens::SPACE_8)
                        .py(tokens::SPACE_4)
                        .rounded(tokens::R_CONTROL)
                        .cursor_pointer()
                        .hover(|d| d.bg(c.list_hover))
                        .text_color(c.fg)
                        .on_click(move |_, window, cx| {
                            let _ = card.update(cx, |a, cx| a.comment(p, window, cx));
                        })
                        .child(markdown(&format!("plan-{id}-{p}"), &parts[p]));
                    let open = (on == Some(p)).then(|| div().flex().pl(tokens::SPACE_8).child(field(&fields[p])));
                    let said = Some(&notes[p]).filter(|n| on != Some(p) && !n.is_empty());
                    let said = said.map(|n| {
                        div()
                            .ml(tokens::SPACE_8)
                            .pl(tokens::SPACE_12)
                            .border_l_2()
                            .border_color(c.border_strong)
                            .text_color(c.fg_strong)
                            .child(n.clone())
                    });
                    div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_4)
                        .pb(tokens::SPACE_4)
                        .child(text)
                        .children(open)
                        .children(said)
                }
            };
            let (top, bottom) = (ix == 0, ix + 1 == all.len());
            column(wide)
                .when(top, |d| d.pt(tokens::SPACE_16))
                .when(bottom, |d| d.pb(tokens::SPACE_16))
                .child(row)
                .into_any_element()
        })
        .size_full()
        .into_any_element()
    }

    fn wide(&self) -> Pixels {
        if self.is_plan() { PLAN_W } else { WIDE }
    }

    // Deny is there all the time, Allow from the end on. A plan has the comments in the place of Deny.
    fn page_foot(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let row = if self.is_plan() {
            self.plan_foot(c, cx)
        } else {
            let said = if self.waits() { "" } else { "You have read all of it" };
            let deny = quiet("read-deny", "Deny", c).on_click(cx.listener(|a, _, _, cx| {
                a.refuse(cx);
            }));
            let go = if self.waits() {
                Self::to_end(c, cx)
            } else {
                filled("read-allow", "Allow", c).on_click(cx.listener(|a, _, _, cx| a.press(false, cx)))
            };
            foot_row(said.into(), c)
                .child(deny)
                .children((!self.broken()).then_some(go))
        };
        let failed = self.failed(cx).map(|e| note(e, c.err));
        div()
            .flex_none()
            .py(tokens::SPACE_12)
            .border_t_1()
            .border_color(c.border)
            .child(column(self.wide()).children(failed).child(row))
    }

    fn to_end(c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        filled("read-end", "Go to the end", c).on_click(cx.listener(|a, _, _, cx| {
            a.list.scroll_to_end();
            cx.notify();
        }))
    }

    fn plan_foot(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let count = self.replies.iter().filter(|r| !r.typed.trim().is_empty()).count();
        if count > 0 {
            let said = if count == 1 {
                "1 comment".to_owned()
            } else {
                format!("{count} comments")
            };
            let send = filled("read-send", "Send and keep planning", c).on_click(cx.listener(|a, _, _, cx| {
                a.refuse(cx);
            }));
            return foot_row(said, c).child(send);
        }
        if self.waits() {
            let comment = quiet("read-comment", "Comment", c).on_click(cx.listener(|a, _, window, cx| {
                a.comment(a.in_view(), window, cx);
            }));
            return foot_row(String::new(), c).child(comment).child(Self::to_end(c, cx));
        }
        let keep = quiet("read-deny", "Keep planning", c).on_click(cx.listener(|a, _, _, cx| {
            a.refuse(cx);
        }));
        let start = filled("read-allow", "Start", c).on_click(cx.listener(|a, _, _, cx| a.press(false, cx)));
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(div().flex_1().children(self.goes_on(c, cx)))
            .child(keep)
            .child(start)
    }

    // Beside Start: whether it asks before it changes files. The chat's own setting is chosen already.
    pub(super) fn goes_on(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let now = self.changes?;
        let choices = [("goes-ask", "Ask me", false), ("goes-change", "Allow changes", true)];
        let items = choices.map(|(id, label, to)| {
            kit::seg_item(id, label, now == to, c)
                .debug_selector(move || id.into())
                .on_click(cx.listener(move |a, _, _, cx| {
                    a.changes = Some(to);
                    cx.notify();
                }))
        });
        Some(
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(note("While it works".to_owned(), c.fg_muted))
                .child(kit::segmented(items, c)),
        )
    }

    // In the place of a change that can't be read.
    fn unread(c: &Colors, cx: &mut Context<Self>) -> Div {
        let retry = kit::button("read-retry", "Retry", c)
            .debug_selector(|| "read-retry".into())
            .on_click(cx.listener(|a, _, _, cx| a.open_chat(cx)));
        let line = "This change could not be loaded. Allow waits until you can read it.";
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_12)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .rounded(tokens::R_CARD)
            .bg(c.background_quiet)
            .child(div().flex_1().min_w_0().text_color(c.fg_muted).child(line))
            .child(retry)
    }

    pub(super) fn draw_page(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let body = if !self.store.read(cx).chats.settled {
            column(self.wide())
                .pt(tokens::SPACE_16)
                .child(kit::loading_lines("read-loading", 6))
                .into_any_element()
        } else if self.broken() {
            column(self.wide())
                .pt(tokens::SPACE_16)
                .child(Self::unread(c, cx))
                .into_any_element()
        } else {
            self.page_body(self.why(), c, cx)
        };
        let this = cx.entity().downgrade();
        div()
            .track_focus(&self.keys)
            .relative()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .text_size(tokens::TEXT_BODY)
            .child(self.page_head(c, cx))
            .child(div().flex_1().min_h_0().track_focus(&self.reader).child(body))
            .child(self.page_foot(c, cx))
            .on_prepaint(move |_, window, cx| {
                window.defer(cx, move |_, cx| {
                    let _ = this.update(cx, |a, cx| a.look(cx));
                });
            })
    }
}

fn column(wide: Pixels) -> Div {
    div()
        .w_full()
        .max_w(wide + tokens::SPACE_16 * 2.)
        .mx_auto()
        .px(tokens::SPACE_16)
}

fn quiet(id: &'static str, label: &'static str, c: &Colors) -> Stateful<Div> {
    kit::button(id, label, c).debug_selector(move || id.into())
}

fn filled(id: &'static str, label: &'static str, c: &Colors) -> Stateful<Div> {
    kit::primary(id, label, "", c).debug_selector(move || id.into())
}

// A muted text at the left, and the buttons after it.
fn foot_row(said: String, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .child(div().flex_1().min_w_0().child(note(said, c.fg_muted)))
}
