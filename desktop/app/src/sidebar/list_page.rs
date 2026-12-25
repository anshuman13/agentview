// The pages behind the links in the Sessions list: every chat that needs you, and every chat of a project.
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{NeedsRow, Page, RowState, Sidebar, now, parts, projects};
use crate::needs;
use crate::page_text::PageText;
use crate::shell::history::{Spot, Top};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};

const COLUMN_W: Pixels = px(727.);
const HEAD_H: Pixels = px(49.);
// The table's columns after the chat's name.
const ASKS_CHAT_W: Pixels = px(170.);
const PROJECT_W: Pixels = px(82.);
const WAITS_W: Pixels = px(44.);
const STATE_W: Pixels = px(130.);
const USED_W: Pixels = px(72.);

pub struct ListPage {
    sidebar: Entity<Sidebar>,
    pub focus: FocusHandle,
    scroll: ScrollHandle,
    // Of the project page, by title.
    pub search: Entity<InputState>,
    // The project that shows.
    project: String,
    _subs: [Subscription; 2],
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

// Its sign and the word for it. A quiet chat has neither, and one with a new reply is ready to read.
fn state_el(state: Option<RowState>, c: &Colors) -> Div {
    let shown = state.map(|s| match s {
        RowState::Finished => (Some(parts::icon("sign-ready", px(16.), c.ok)), "Ready"),
        RowState::Later => (None, s.says()),
        _ => (Some(parts::sign(s, c)), s.says()),
    });
    let cell = div().flex().flex_none().items_center().gap(tokens::SPACE_8).w(STATE_W);
    match shown {
        Some((sign, says)) => cell.children(sign).child(div().text_color(c.fg_muted).child(says)),
        None => cell,
    }
}

// The way back to the chat, then the page's name, and a new chat in the project.
pub(super) fn head(sidebar: &Entity<Sidebar>, name: &str, new: Option<Stateful<Div>>, c: &Colors) -> Div {
    let sidebar = sidebar.clone();
    let back = kit::crumb("chats-back", "Sessions", c)
        .flex_none()
        .on_click(move |_, _, cx| sidebar.update(cx, |s, cx| s.open_page(Page::Chat, cx)));
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(tokens::SPACE_12)
        .h(HEAD_H)
        .pl(px(22.))
        .pr(tokens::SPACE_16)
        .text_size(tokens::TEXT_SMALL)
        .border_b_1()
        .border_color(c.border)
        .child(back)
        .child(kit::icon("chevron-right", px(12.), c.fg_muted))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .font_weight(FontWeight::MEDIUM)
                .text_color(c.fg_strong)
                .child(name.to_owned()),
        )
        .children(new)
}

// The page's title over what it lists.
pub(super) fn column(name: &str, body: impl IntoElement, c: &Colors) -> Div {
    div()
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
                .child(name.to_owned()),
        )
        .child(body)
}

impl ListPage {
    pub fn new(sidebar: Entity<Sidebar>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx));
        Self {
            _subs: [
                cx.observe_in(&sidebar, window, |p, sidebar, window, cx| {
                    let (page, project) = {
                        let s = sidebar.read(cx);
                        (s.page, s.project.clone())
                    };
                    if page == Page::Project && p.project != project {
                        p.show(project, window, cx);
                        Top::default().put(&p.scroll);
                    }
                    if matches!(page, Page::Needs | Page::Project) {
                        cx.notify();
                    }
                }),
                cx.subscribe(&search, |_, _, e: &InputEvent, cx| {
                    if matches!(e, InputEvent::Change) {
                        cx.notify();
                    }
                }),
            ],
            sidebar,
            focus: cx.focus_handle(),
            scroll: ScrollHandle::new(),
            search,
            project: String::new(),
        }
    }

    // Another project starts without a search.
    fn show(&mut self, project: String, window: &mut Window, cx: &mut Context<Self>) {
        self.project = project;
        let hint = format!("Search in {}", projects::name(&self.project));
        self.search.update(cx, |f, cx| {
            f.set_value("", window, cx);
            f.set_placeholder(hint, window, cx);
        });
    }

    // The project it shows and where it is scrolled to, for Back and Forward.
    pub fn place(&self, cx: &App) -> Spot {
        let sidebar = self.sidebar.read(cx);
        match sidebar.page {
            Page::Project => Spot::new(&["project", &sidebar.project], Top::of(&self.scroll)),
            _ => Spot::new(&[], Top::of(&self.scroll)),
        }
    }

    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        if let ["project", cwd] = spot.parts()[..] {
            if self.project != cwd {
                self.show(cwd.to_owned(), window, cx);
            }
            self.sidebar.update(cx, |s, cx| s.open_project(cwd, cx));
        }
        spot.top.put(&self.scroll);
        cx.notify();
        true
    }

    fn opens(id: &str, cx: &Context<Self>) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
        let id = id.to_owned();
        cx.listener(move |p, _, _, cx| p.sidebar.update(cx, |s, cx| s.open_saved(&id, cx)))
    }

    // What a chat reads of it: the chats that need you, or those of the project.
    pub fn page_text(&self, cx: &App) -> PageText {
        let sidebar = self.sidebar.read(cx);
        if sidebar.page != Page::Project {
            let line = |r: &NeedsRow| [r.title, r.row, &needs::asks(r), sidebar.project_of(r.cwd)].join(" | ");
            return PageText::new("Needs you").list("Chats", sidebar.waiting(cx).iter().map(line));
        }
        let cwd = &sidebar.project;
        let chats = sidebar.in_project(cwd, cx).into_iter();
        let line = chats.map(|(c, state, _)| {
            [
                c.title.as_str(),
                c.session_id.as_str(),
                state.map_or("", RowState::says),
            ]
            .join(" | ")
        });
        PageText::new("Project")
            .on(projects::name(cwd))
            .fact("Folder", cwd)
            .fact("Search", self.search.read(cx).value())
            .list("Chats", line)
    }

    fn needs_line(row: &NeedsRow, project: String, c: &Colors, cx: &Context<Self>) -> Stateful<Div> {
        let quiet = |text: String| kit::cut(text).text_color(c.fg_muted);
        let line = line(format!("needs-{}", row.row), c)
            .child(kit::cut(named(row.title)).flex_none().w(ASKS_CHAT_W))
            .child(quiet(needs::asks(row)).flex_1().min_w_0())
            .child(quiet(project).flex_none().w(PROJECT_W))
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
            .children(
                rows.iter()
                    .map(|r| Self::needs_line(r, sidebar.project_of(r.cwd).to_owned(), c, cx)),
            )
            .into_any_element()
    }

    // Every chat of the project that matches the search, the last used first.
    fn project_table(&self, cwd: &str, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let sidebar = self.sidebar.read(cx);
        let all = sidebar.in_project(cwd, cx);
        if all.is_empty() {
            return if sidebar.read {
                kit::empty("No chats yet", c).into_any_element()
            } else {
                kit::loading("project-loading", 8).into_any_element()
            };
        }
        let q = self.search.read(cx).value().trim().to_lowercase();
        let rows = all
            .into_iter()
            .filter(|(chat, ..)| chat.title.to_lowercase().contains(&q));
        let rows: Vec<Stateful<Div>> = rows
            .map(|(chat, state, last)| {
                let line = line(format!("project-{}", chat.session_id), c)
                    .child(kit::cut(named(&chat.title)).flex_1().min_w_0())
                    .child(state_el(state, c))
                    .child(
                        div()
                            .flex_none()
                            .w(USED_W)
                            .text_color(c.fg_muted)
                            .child(projects::ago(now() - last)),
                    )
                    .on_click(Self::opens(&chat.session_id, cx));
                kit::stop(line, c, cx)
            })
            .collect();
        let head = names(c)
            .child(div().flex_1().child("Chat"))
            .child(div().flex_none().w(STATE_W).child("State"))
            .child(div().flex_none().w(USED_W).child("Last used"));
        let table = div().flex().flex_col().mt(tokens::SPACE_12);
        let none = rows.is_empty();
        div()
            .child(kit::list_search(&self.search, c))
            .child(if none {
                table.child(kit::empty("No chat matches", c))
            } else {
                table.child(head).children(rows)
            })
            .into_any_element()
    }
}

impl Render for ListPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let project = {
            let s = self.sidebar.read(cx);
            (s.page == Page::Project).then(|| s.project.clone())
        };
        let name = project.as_deref().map_or("Needs you", projects::name).to_owned();
        let table = match &project {
            Some(cwd) => self.project_table(cwd, &c, cx),
            None => self.needs_table(&c, cx),
        };
        let new = project.map(|cwd| {
            kit::primary("project-new", "New chat", "", &c)
                .on_click(cx.listener(move |p, _, _, cx| p.sidebar.update(cx, |s, cx| s.new_in(&cwd, cx))))
        });
        let page = kit::page("chats-scroll", column(&name, table, &c)).track_scroll(&self.scroll);
        keys::over(div().id("chats-page"), "ChatLists", Some(&self.scroll))
            .track_focus(&self.focus)
            .flex()
            .flex_col()
            .size_full()
            .child(head(&self.sidebar, &name, new, &c))
            .child(div().flex_1().min_h_0().child(page))
    }
}
