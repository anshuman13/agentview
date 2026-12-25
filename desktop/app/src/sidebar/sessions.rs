// The Sessions list: first the chats that need you, then the projects with their chats, and the Bin.
use gpui_kit::component::menu::ContextMenuExt;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::projects::{self, Group};
use super::rules::{self, Mark, NEEDS_ROWS, NeedsRow, RowState, short};
use super::{OpenSelected, Page, Sidebar, Stand, live_of, now, parts, row_menu};
use crate::needs;
use crate::net::{Binned, SavedSession};
use crate::protocol::LiveChat;
use crate::theme::kit::Tip as _;
use crate::theme::{Colors, Theme, kit, tokens};

struct ChatRow<'a> {
    chat: &'a SavedSession,
    live: Option<&'a LiveChat>,
    // How many chats it started.
    under: usize,
    // Another chat started it.
    started: bool,
    menu: row_menu::Menu,
}

// What the list holds, top to bottom. A chat that needs you stands in no project.
pub(super) struct Listing<'a> {
    pub needs: Vec<NeedsRow<'a>>,
    pub groups: Vec<Group<'a>>,
}

fn last_used(chat: &SavedSession, live: Option<&LiveChat>) -> f64 {
    live.map_or(0.0, |l| l.last_active as f64).max(chat.last_modified)
}

impl Sidebar {
    // Every chat that waits for you, longest first.
    pub fn waiting<'a>(&'a self, cx: &'a App) -> Vec<NeedsRow<'a>> {
        let rows = self.needs_you(cx).into_iter();
        rows.filter(|(_, state)| *state == RowState::Needs)
            .map(|(row, _)| row)
            .collect()
    }

    // The search in lower case.
    pub(super) fn query(&self, cx: &App) -> String {
        self.filter.read(cx).value().to_lowercase()
    }

    pub(super) fn listing<'a>(&'a self, live: &[(&'a str, &'a LiveChat)], q: &str, cx: &'a App) -> Listing<'a> {
        let hit = |title: &str| q.is_empty() || title.to_lowercase().contains(q);
        let waiting = self.waiting(cx);
        let rest = self.saved.iter().filter(|s| hit(&s.title));
        let rest: Vec<&SavedSession> = rest
            .filter(|s| !waiting.iter().any(|w| w.row == s.session_id))
            .collect();
        let mut groups = projects::groups(&rest, |s| self.stand(s, live));
        if q.is_empty() {
            groups.iter_mut().for_each(Group::shorten);
        }
        Listing {
            groups,
            needs: waiting.into_iter().filter(|w| hit(w.title)).collect(),
        }
    }

    fn stand(&self, chat: &SavedSession, live: &[(&str, &LiveChat)]) -> Stand {
        let open = live_of(live, &chat.session_id);
        Stand {
            pinned: self.pins.contains(&chat.session_id),
            stopped: Mark::of(Some(chat), open).state == Some(RowState::Failed),
            last: last_used(chat, open),
        }
    }

    // Every chat of a project, the last used first.
    pub(super) fn in_project<'a>(&'a self, cwd: &str, cx: &'a App) -> Vec<(&'a SavedSession, Option<RowState>, f64)> {
        let live = self.live_rows(cx);
        let saved: Vec<&SavedSession> = self.saved.iter().collect();
        let groups = projects::groups(&saved, |s| self.stand(s, &live));
        let rows = groups.into_iter().filter(|g| g.cwd == cwd).flat_map(|g| g.rows);
        let mut rows: Vec<_> = rows
            .map(|r| {
                let open = live_of(&live, &r.chat.session_id);
                let state = Mark::of(Some(r.chat), open).state;
                (r.chat, state, last_used(r.chat, open))
            })
            .collect();
        rows.sort_by(|a, b| b.2.total_cmp(&a.2));
        rows
    }

    // The page with every chat of a project.
    pub fn open_project(&mut self, cwd: &str, cx: &mut Context<Self>) {
        cwd.clone_into(&mut self.project);
        self.open_page(Page::Project, cx);
    }

    // How many waiting chats stand on top: all that match a search, else the first few.
    pub(super) fn needs_shown(q: &str) -> usize {
        if q.is_empty() { NEEDS_ROWS } else { usize::MAX }
    }

    pub(super) fn group_open(&self, g: &Group, q: &str, now: f64, cx: &App) -> bool {
        let live = &self.store.read(cx).chats.live;
        let busy = live.iter().any(|l| projects::inside(&l.cwd, g.cwd));
        let folded = self.folds.get(g.cwd).copied();
        !q.is_empty() || !folded.unwrap_or_else(|| projects::idle(busy, g.last(), now))
    }

    // Lies over the cursor's row and scrolls the list just enough to show it after an arrow key.
    fn revealer(&self) -> impl IntoElement + use<> {
        let (reveal, scroll) = (self.reveal.clone(), self.scroll.clone());
        let place = move |row: Bounds<Pixels>, window: &mut Window, _: &mut App| {
            let view = scroll.bounds();
            let by = if row.top() < view.top() {
                view.top() - row.top()
            } else {
                (view.bottom() - row.bottom()).min(px(0.))
            };
            if reveal.take() && by != px(0.) {
                scroll.set_offset(scroll.offset() + point(px(0.), by));
                window.refresh();
            }
        };
        canvas(place, |_, (), _, _| {}).absolute().inset_0()
    }

    fn menu(&self, chat: &SavedSession, live: &[(&str, &LiveChat)]) -> row_menu::Menu {
        let of = |id: &str| live_of(live, id);
        row_menu::Menu {
            id: chat.session_id.clone(),
            title: chat.title.clone(),
            mark: Mark::of(Some(chat), of(&chat.session_id)),
            alone: projects::started(chat, &self.saved),
            deletable: projects::deletable(chat, &self.saved, |id| of(id).is_some_and(rules::busy)),
        }
    }

    // A row's fill: the open chat, or the one the arrow keys are on.
    fn lit(&self, row: Stateful<Div>, id: &str, viewing: Option<&str>, focused: bool, c: &Colors) -> Stateful<Div> {
        let on = viewing == Some(id) && self.page == Page::Chat;
        let cursor = focused && self.cursor.as_deref() == Some(id);
        row.relative()
            .cursor_pointer()
            .when(on, |d| d.bg(c.list_selected))
            .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
            .when(cursor, |d| kit::at(d, Some(&self.focus), c).child(self.revealer()))
    }

    // As Enter on the row, so the chat takes the keys.
    fn clicked(id: String, cx: &Context<Self>) -> impl Fn(&ClickEvent, &mut Window, &mut App) + use<> {
        cx.listener(move |s, _, window, cx| {
            s.focus.focus(window, cx);
            s.cursor = Some(id.clone());
            window.dispatch_action(Box::new(OpenSelected), cx);
        })
    }

    // What it asks under the title, and how long it waits.
    fn needs_row(&self, row: &NeedsRow, viewing: Option<&str>, focused: bool, cx: &Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let id = row.row.to_owned();
        let base = parts::chat_row(SharedString::from(format!("waits-{id}")), parts::INSET, tokens::SPACE_8);
        let title = parts::chat_title(row.title).text_color(c.fg_strong);
        self.lit(base, row.row, viewing, focused, &c)
            .debug_selector(|| format!("waits-{id}"))
            .child(parts::chat_state(&id, Some(RowState::Needs), row.last_active, &c))
            .child(parts::chat_lines(title, Some(needs::asks(row)), &c))
            .child(parts::chat_time(projects::ago(now() - row.last_active), &c))
            .on_click(Self::clicked(id, cx))
    }

    // Opens the page with every chat that waits.
    pub fn open_waiting(&mut self, cx: &mut Context<Self>) {
        self.open_page(Page::Needs, cx);
    }

    fn chat_row(&self, row: ChatRow, viewing: Option<&str>, focused: bool, cx: &Context<Self>) -> AnyElement {
        let ChatRow {
            chat,
            live,
            under,
            started,
            menu,
        } = row;
        let c = Theme::of(cx).c;
        let mark = menu.mark;
        let state = mark.state;
        let renaming = self.renaming.as_ref().filter(|r| r.id == chat.session_id);
        // Only one you put off has a second line.
        let later = state == Some(RowState::Later);
        let doing = live.filter(|_| later).and_then(|l| rules::doing(l, state));
        let put_off = live.filter(|_| later).map(|l| l.id.clone());
        let answer = put_off.map(|chat| {
            parts::answer_now(SharedString::from(format!("answer-{chat}")), &c).on_click(cx.listener(
                move |s, _, _, cx| {
                    cx.stop_propagation();
                    s.store.update(cx, |s, cx| s.answer_now(Some(&chat), cx));
                    s.open_chat(&chat, cx);
                },
            ))
        });
        let last = last_used(chat, live);
        let open = self.unfolded.contains(&chat.session_id);
        let indent = if started { tokens::SPACE_16 } else { px(0.) };
        let id = chat.session_id.clone();
        let fold_id = id.clone();
        let menu_open = self.menu_of.as_ref() == Some(&id);
        // The chats it started, behind an arrow after its title.
        let fold = (under > 0).then(|| {
            let name = if open { "chevron-down" } else { "chevron-right" };
            div()
                .id(SharedString::from(format!("fold-{id}")))
                .flex()
                .flex_none()
                .items_center()
                .h(parts::CHAT_LINE)
                .child(parts::icon(name, px(14.), c.fg_muted))
                .on_click(cx.listener(move |s, _, _, cx| {
                    cx.stop_propagation();
                    if let Some(i) = s.unfolded.iter().position(|x| *x == fold_id) {
                        s.unfolded.remove(i);
                    } else {
                        s.unfolded.push(fold_id.clone());
                    }
                    cx.notify();
                }))
        });
        let base = parts::chat_row(
            SharedString::from(format!("chat-{id}")),
            parts::INSET + indent,
            tokens::SPACE_8,
        );
        let row = self
            .lit(base, &chat.session_id, viewing, focused, &c)
            .child(parts::chat_state(&id, state, last, &c))
            .child(match renaming {
                Some(r) => parts::chat_lines(r.field(cx), doing, &c),
                None => {
                    let title = parts::chat_title(&chat.title).when(mark.news(), |d| {
                        d.font_weight(FontWeight::MEDIUM).text_color(c.fg_strong)
                    });
                    match (doing, answer) {
                        (Some(at), Some(answer)) => parts::chat_lines(title, None, &c).child(
                            div()
                                .flex()
                                .gap(tokens::SPACE_8)
                                .child(parts::doing_line(at, &c))
                                .child(answer),
                        ),
                        (doing, _) => parts::chat_lines(title, doing, &c),
                    }
                }
            })
            .children(fold)
            .child(
                div()
                    .relative()
                    .flex()
                    .flex_none()
                    .items_center()
                    .justify_end()
                    .h(parts::CHAT_LINE)
                    .min_w(px(22.))
                    .pr(tokens::SPACE_4)
                    .child(
                        parts::chat_time(projects::ago(now() - last), &c)
                            .when(menu_open, |d| d.opacity(0.))
                            .group_hover(kit::ROW_GROUP, |s| s.opacity(0.)),
                    )
                    .child(menu.clone().button(menu_open, cx.entity())),
            );
        if renaming.is_some() {
            return row.into_any_element();
        }
        row.on_click(Self::clicked(id, cx))
            .context_menu(menu.build(cx.entity()))
            .into_any_element()
    }

    pub(super) fn sessions_view(&self, focused: bool, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now();
        let viewing = self.viewing(cx);
        let live = self.live_rows(cx);
        let q = self.query(cx);
        let Listing { needs, groups } = self.listing(&live, &q, cx);
        let (first, more) = short(&needs, Self::needs_shown(&q));
        let view = viewing.as_deref();
        let needs = (!first.is_empty()).then(|| {
            let rows = first.iter().map(|r| self.needs_row(r, view, focused, cx));
            let link = more.then(|| {
                parts::link("needs-all", "All that need you", &c)
                    .on_click(cx.listener(|s, _, _, cx| s.open_waiting(cx)))
            });
            div()
                .flex()
                .flex_col()
                .child(parts::heading("Needs you", &c))
                .children(rows)
                .children(link)
        });
        let mut list = div().flex().flex_col();
        for g in &groups {
            let open = self.group_open(g, &q, now, cx);
            // A folded project only tells that a chat in it stopped.
            let stopped = !open && g.stopped;
            let key = g.cwd.to_owned();
            let start = key.clone();
            let group: SharedString = format!("group-{key}").into();
            list = list.child(
                div()
                    .id(group.clone())
                    .group(group.clone())
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_6)
                    .h(tokens::H_NAV)
                    .mt(tokens::SPACE_2)
                    .mx(parts::ROW_INSET)
                    .px(parts::INSET - parts::ROW_INSET)
                    .rounded(tokens::R_ROW)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .child(parts::icon(
                        if open { "folder-opened" } else { "folder" },
                        px(16.),
                        c.fg_muted,
                    ))
                    .child(div().flex_1().font_weight(FontWeight::MEDIUM).child(g.name.to_owned()))
                    .children(stopped.then(|| parts::sign(RowState::Failed, &c)))
                    .child(
                        div().invisible().group_hover(group, |s| s.visible()).child(
                            parts::act(SharedString::from(format!("group-new-{key}")), "add", &c)
                                .tip("New chat in this project")
                                .on_click(cx.listener(move |s, _, _, cx| {
                                    cx.stop_propagation();
                                    s.new_in(&start, cx);
                                })),
                        ),
                    )
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.folds.insert(key.clone(), open);
                        cx.notify();
                    })),
            );
            if !open {
                continue;
            }
            for row in &g.rows {
                let of = |id: &str| live_of(&live, id);
                let row_live = of(&row.chat.session_id);
                let first = ChatRow {
                    chat: row.chat,
                    live: row_live,
                    under: row.under.len(),
                    started: false,
                    menu: self.menu(row.chat, &live),
                };
                list = list.child(self.chat_row(first, view, focused, cx));
                for u in projects::under(row, &self.unfolded, |id| self.calls(id, &live)) {
                    let row = ChatRow {
                        chat: u,
                        live: of(&u.session_id),
                        under: 0,
                        started: true,
                        menu: self.menu(u, &live),
                    };
                    list = list.child(self.chat_row(row, view, focused, cx));
                }
            }
            if g.more {
                let cwd = g.cwd.to_owned();
                let id = SharedString::from(format!("all-{cwd}"));
                list = list.child(
                    parts::link(id, format!("All in {}", g.name), &c)
                        .on_click(cx.listener(move |s, _, _, cx| s.open_project(&cwd, cx))),
                );
            }
        }
        let title = parts::title("Sessions", &c)
            .child(div().flex_1())
            .child(
                parts::act("sessions-search", "search", &c)
                    .debug_selector(|| "sessions-search".into())
                    .tip("Search chats")
                    .on_click(cx.listener(|s, _, window, cx| s.toggle_search(window, cx))),
            )
            .child(
                parts::act("projects-folder", "new-folder", &c)
                    .tip("Start a chat in a folder")
                    .on_click(cx.listener(|_, _, _, cx| parts::pick_folder(cx, |s, cwd, cx| s.new_in(&cwd, cx)))),
            )
            .child(
                parts::act("projects-new", "add", &c)
                    .tip("New chat here (⌘N)")
                    .on_click(cx.listener(|s, _, _, cx| s.new_here(cx))),
            );
        let search = self
            .searching
            .then(|| parts::search(&self.filter, &c).mb(tokens::SPACE_4));
        let base = div().flex().flex_col().child(title).children(search);
        if self.saved.is_empty() && needs.is_none() {
            return base
                .children(self.nothing_el(&c, cx))
                .children(self.bin_el(&q, now, &c, cx));
        }
        base.children(needs)
            .child(parts::heading("Projects", &c))
            .child(list)
            .children(self.bin_el(&q, now, &c, cx))
    }

    // Without chats: they are on their way, there are none, or they did not load.
    fn nothing_el(&self, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        if self.failed {
            let retry = kit::button("sessions-retry", "Retry", c).on_click(cx.listener(|s, _, _, cx| s.load_saved(cx)));
            return Some(parts::nothing("The chats could not be loaded.", retry, c));
        }
        self.read.then(|| {
            let new = kit::primary("sessions-first", "New chat", "", c)
                .debug_selector(|| "sessions-first".into())
                .on_click(cx.listener(|s, _, _, cx| s.new_here(cx)));
            parts::nothing("No chats yet", new, c)
        })
    }

    // The field over the list. Closing it shows every chat again.
    fn toggle_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.searching = !self.searching;
        let on = self.searching;
        self.filter.update(cx, |f, cx| {
            if on {
                f.focus(window, cx);
            } else {
                f.set_value("", window, cx);
            }
        });
        cx.notify();
    }

    // The Bin fold: binned chats with the time left and a Restore button.
    fn bin_el(&self, q: &str, now: f64, c: &Colors, cx: &Context<Self>) -> Option<Div> {
        let shown: Vec<&Binned> = self
            .bin
            .iter()
            .filter(|b| q.is_empty() || b.title.to_lowercase().contains(q))
            .collect();
        if shown.is_empty() {
            return None;
        }
        let open = self.bin_open;
        let rows = shown.into_iter().filter(|_| open).map(|b| {
            let id = b.session_id.clone();
            parts::chat_row(SharedString::from(format!("bin-{id}")), px(30.), tokens::SPACE_6)
                .hover(|d| d.bg(c.list_hover))
                .child(parts::chat_lines(
                    parts::chat_title(&b.title).text_color(c.fg_muted),
                    None,
                    c,
                ))
                .child(
                    div()
                        .relative()
                        .flex_none()
                        .child(
                            parts::chat_time(projects::bin_left(b.deleted_at, now), c)
                                .group_hover(kit::ROW_GROUP, |s| s.opacity(0.)),
                        )
                        .child(
                            div()
                                .absolute()
                                .right_0()
                                .top(px(1.))
                                .invisible()
                                .group_hover(kit::ROW_GROUP, |s| s.visible())
                                .child(
                                    parts::act(SharedString::from(format!("bin-restore-{id}")), "discard", c)
                                        .tip("Restore")
                                        .on_click(cx.listener(move |s, _, _, cx| s.restore(id.clone(), cx))),
                                ),
                        ),
                )
        });
        Some(
            div()
                .flex()
                .flex_col()
                .mt(tokens::SPACE_8)
                .pt(tokens::SPACE_4)
                .border_t_1()
                .border_color(c.border)
                .child(
                    parts::section("bin", "Bin", Some(open), c)
                        .text_color(c.fg_muted)
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.bin_open = !s.bin_open;
                            cx.notify();
                        })),
                )
                .children(rows),
        )
    }

    pub(super) fn restore(&mut self, id: String, cx: &mut Context<Self>) {
        let api = self.store.read(cx).api();
        cx.spawn(async move |this, cx| {
            let done = cx.background_spawn(async move { api.restore(&id).map(|_| id) }).await;
            let _ = this.update(cx, |s, cx| match done {
                Ok(id) => {
                    s.bin.retain(|b| b.session_id != id);
                    s.edited(cx);
                }
                Err(e) => s.say(format!("Not restored: {e}"), None, cx),
            });
        })
        .detach();
    }
}
