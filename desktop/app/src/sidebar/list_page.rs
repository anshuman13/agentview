// The pages behind the links in the Sessions list: every chat that needs you.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{NeedsRow, Page, Sidebar, now, projects};
use crate::needs;
use crate::shell::history::{Spot, Top};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};

const COLUMN_W: Pixels = px(727.);
const HEAD_H: Pixels = px(49.);
// The table's columns after the chat's name.
const ASKS_CHAT_W: Pixels = px(170.);
const PROJECT_W: Pixels = px(82.);
const WAITS_W: Pixels = px(44.);

pub struct ListPage {
    sidebar: Entity<Sidebar>,
    pub focus: FocusHandle,
    scroll: ScrollHandle,
    _sub: Subscription,
}

// The table's line of column names.
fn names(c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_16)
        .h(px(32.))
        .px(tokens::SPACE_8)
        .border_y_1()
        .border_color(c.border)
        .text_size(tokens::TEXT_META)
        .text_color(c.fg_muted)
}

fn line(id: String, c: &Colors) -> Stateful<Div> {
    let hover = c.list_hover;
    div()
        .id(SharedString::from(id))
        .relative()
        .flex()
        .items_center()
        .gap(tokens::SPACE_16)
        .min_h(px(42.))
        .px(tokens::SPACE_8)
        .border_b_1()
        .border_color(c.border)
        .cursor_pointer()
        .hover(move |d| d.bg(hover))
}

fn named(title: &str) -> SharedString {
    if title.is_empty() { "New chat" } else { title }.to_owned().into()
}

impl ListPage {
    pub fn new(sidebar: Entity<Sidebar>, cx: &mut Context<Self>) -> Self {
        Self {
            _sub: cx.observe(&sidebar, |_, sidebar, cx| {
                if sidebar.read(cx).page.lists_chats() {
                    cx.notify();
                }
            }),
            sidebar,
            focus: cx.focus_handle(),
            scroll: ScrollHandle::new(),
        }
    }

    // Where it is scrolled to, for Back and Forward.
    pub fn place(&self) -> Spot {
        Spot::new(&[], Top::of(&self.scroll))
    }

    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    // The way back to the chat, then the page's name.
    fn head(&self, name: &str, c: &Colors, cx: &Context<Self>) -> Div {
        let back = kit::crumb("chats-back", "Sessions", c)
            .flex_none()
            .on_click(cx.listener(|p, _, _, cx| {
                p.sidebar.update(cx, |s, cx| s.open_page(Page::Chat, cx));
            }));
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_12)
            .h(HEAD_H)
            .px(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .child(back)
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(name.to_owned()),
            )
    }

    fn opens(id: &str, cx: &Context<Self>) -> impl Fn(&ClickEvent, &mut Window, &mut App) + use<> {
        let id = id.to_owned();
        cx.listener(move |p, _, _, cx| p.sidebar.update(cx, |s, cx| s.open_saved(&id, cx)))
    }

    fn needs_line(row: &NeedsRow, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let project = row.cwd.trim_end_matches('/').rsplit('/').next().unwrap_or_default();
        let quiet = |text: String| kit::cut(text).text_color(c.fg_muted);
        let line = line(format!("needs-{}", row.row), c)
            .child(kit::cut(named(row.title)).flex_none().w(ASKS_CHAT_W))
            .child(quiet(needs::asks(row)).flex_1().min_w_0())
            .child(quiet(project.to_owned()).flex_none().w(PROJECT_W))
            .child(quiet(projects::ago(now() - row.last_active)).flex_none().w(WAITS_W))
            .on_click(Self::opens(row.row, cx));
        kit::stop(line, c, cx)
    }

    // Every chat that waits, longest first.
    fn needs_table(&self, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let sidebar = self.sidebar.read(cx);
        let rows = sidebar.waiting(cx);
        if rows.is_empty() {
            return if sidebar.read {
                kit::empty("Nothing needs you", c).into_any_element()
            } else {
                kit::loading("needs-loading", 4).into_any_element()
            };
        }
        let head = names(c)
            .child(div().flex_none().w(ASKS_CHAT_W).child("Chat"))
            .child(div().flex_1().child("Asks"))
            .child(div().flex_none().w(PROJECT_W).child("Project"))
            .child(div().flex_none().w(WAITS_W).child("Waits"));
        div()
            .flex()
            .flex_col()
            .child(head)
            .children(rows.iter().map(|r| Self::needs_line(r, c, cx)))
            .into_any_element()
    }
}

impl Render for ListPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let name = "Needs you";
        let column = div()
            .flex()
            .flex_col()
            .w_full()
            .max_w(COLUMN_W + tokens::SPACE_24 * 2.)
            .mx_auto()
            .px(tokens::SPACE_24)
            .pt(px(32.))
            .pb(px(48.))
            .child(
                div()
                    .mb(tokens::SPACE_8)
                    .text_size(px(24.))
                    .line_height(px(32.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(name),
            )
            .child(self.needs_table(&c, cx));
        let page = kit::page("chats-scroll", column).track_scroll(&self.scroll);
        keys::over(div().id("chats-page"), "ChatLists", Some(&self.scroll))
            .track_focus(&self.focus)
            .flex()
            .flex_col()
            .size_full()
            .child(self.head(name, &c, cx))
            .child(div().flex_1().min_h_0().child(page))
    }
}
