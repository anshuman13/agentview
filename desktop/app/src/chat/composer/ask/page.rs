// What is read whole before it is allowed, on a page beside its chat. The card has a button that opens it, and Allow comes
// once the end was on screen. Going back leaves the request open.
use gpui_kit::component::ElementExt;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{AskCard, KEPT, STEP, note};
use crate::chat::head::title;
use crate::diff::Snippet;
use crate::protocol::ClientMessage;
use crate::theme::{Colors, kit, tokens};

const HEAD_H: Pixels = px(48.);
// The column of a change.
const WIDE: Pixels = px(727.);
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
}

fn lines(files: &[(String, Snippet)], why: bool) -> Vec<Line> {
    let mut all: Vec<Line> = why.then_some(Line::Why).into_iter().collect();
    for (f, (path, snippet)) in files.iter().enumerate() {
        // The page is named after a single file.
        if files.len() > 1 && (f == 0 || files[f - 1].0 != *path) {
            all.push(Line::Path(f));
        }
        all.extend((0..snippet.rows()).map(|r| Line::Code(f, r)));
    }
    all
}

pub(super) fn list_of(files: &[(String, Snippet)], why: bool) -> ListState {
    ListState::new(lines(files, why).len(), ListAlignment::Top, AHEAD)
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
        self.page && self.files.is_empty()
    }

    // Says no with the reason in one go. True once the server has it.
    pub fn say(&mut self, text: &str, cx: &mut Context<Self>) -> Task<bool> {
        let msg = ClientMessage::Permission {
            id: self.request.id().to_owned(),
            allow: false,
            always: false,
            note: Some(text.to_owned()),
            read: false,
        };
        self.send(msg, cx)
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
                .child(kit::icon("file", px(14.), c.fg_muted))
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
            .max_h(super::PLAN_H)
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
        match &self.files[..] {
            [] => "Change".into(),
            [(first, _), rest @ ..] => {
                let more = rest.iter().filter(|(path, _)| path != first).count();
                if more > 0 {
                    return format!("{} files", more + 1);
                }
                first.rsplit('/').next().unwrap_or(first).to_owned()
            }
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
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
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
        let (files, all) = (self.files.clone(), lines(&self.files, why.is_some()));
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
            };
            let (top, bottom) = (ix == 0, ix + 1 == all.len());
            column()
                .when(top, |d| d.pt(tokens::SPACE_16))
                .when(bottom, |d| d.pb(tokens::SPACE_16))
                .child(row)
                .into_any_element()
        })
        .size_full()
        .into_any_element()
    }

    // Deny is there all the time, Allow from the end on.
    fn page_foot(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let button =
            |id: &'static str, label: &'static str| kit::button(id, label, c).debug_selector(move || id.into());
        let main =
            |id: &'static str, label: &'static str| kit::primary(id, label, "", c).debug_selector(move || id.into());
        let said = if self.waits() { "" } else { "You have read all of it" };
        let go = if self.waits() {
            main("read-end", "Go to the end").on_click(cx.listener(|a, _, _, cx| {
                a.list.scroll_to_end();
                cx.notify();
            }))
        } else {
            main("read-allow", "Allow").on_click(cx.listener(|a, _, _, cx| a.press(false, cx)))
        };
        let row = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(div().flex_1().min_w_0().child(note(said.into(), c.fg_muted)))
            .child(button("read-deny", "Deny").on_click(cx.listener(|a, _, _, cx| {
                a.refuse(cx);
            })))
            .children((!self.broken()).then_some(go));
        let failed = self.failed.clone().map(|e| note(e, c.err));
        div()
            .flex_none()
            .py(tokens::SPACE_12)
            .border_t_1()
            .border_color(c.border)
            .child(column().children(failed).child(row))
    }

    pub(super) fn draw_page(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let body = if !self.store.read(cx).chats.settled {
            column()
                .pt(tokens::SPACE_16)
                .child(kit::loading("read-loading", 5))
                .into_any_element()
        } else if self.broken() {
            let retry = kit::button("read-retry", "Retry", c)
                .debug_selector(|| "read-retry".into())
                .on_click(cx.listener(|a, _, _, cx| a.open_chat(cx)));
            let line = "This change could not be loaded. Allow waits until you can read it.";
            column()
                .pt(tokens::SPACE_16)
                .child(kit::failed(line, Some(retry), c))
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

fn column() -> Div {
    div()
        .w_full()
        .max_w(WIDE + tokens::SPACE_16 * 2.)
        .mx_auto()
        .px(tokens::SPACE_16)
}
