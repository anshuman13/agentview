// The Sessions list: first the chats that need you, then the projects with their chats, and the Bin.
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::menu::{ContextMenuExt, DropdownMenu};
use gpui_kit::component::{Icon, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::folders::is_default;
use super::projects::{self, Group};
use super::rules::{self, Mark, NEEDS_ROWS, NeedsRow, RowState, short};
use super::{OpenSelected, Page, Sidebar, Stand, live_of, now, parts, row_menu};
use crate::needs;
use crate::net::{Binned, SavedSession};
use crate::protocol::LiveChat;
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::{Colors, Theme, icons, kit, tokens};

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
    // Whether the projects shown are personal, when there are others than those.
    pub personal: Option<bool>,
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
        // A project by its name has all its chats.
        let rest = self.saved.iter();
        let rest = rest.filter(|s| hit(&s.title) || hit(self.project_of(&s.cwd)));
        let rest: Vec<&SavedSession> = rest
            .filter(|s| !waiting.iter().any(|w| w.row == s.session_id))
            .collect();
        let mut groups = projects::groups(&rest, |cwd| self.places.home(cwd), |s| self.stand(s, live));
        let mut personal = None;
        if q.is_empty() {
            let own = |g: &Group| self.places.is_personal(g.cwd);
            if groups.iter().any(own) && !groups.iter().all(own) {
                personal = Some(self.personal);
                groups.retain(|g| own(g) == self.personal);
            }
            groups.iter_mut().for_each(Group::shorten);
        }
        Listing {
            groups,
            personal,
            needs: waiting.into_iter().filter(|w| hit(w.title)).collect(),
        }
    }

    // The name of the project a folder belongs to.
    pub(super) fn project_of<'a>(&'a self, cwd: &'a str) -> &'a str {
        projects::name(self.places.home(cwd))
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
        let groups = projects::groups(&saved, |cwd| self.places.home(cwd), |s| self.stand(s, &live));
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
        let busy = live.iter().any(|l| self.places.home(&l.cwd) == g.cwd);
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
        let id = &chat.session_id;
        let busy = |id: &str| live_of(live, id).is_some_and(rules::busy);
        row_menu::Menu {
            id: id.clone(),
            title: chat.title.clone(),
            pinned: self.pins.contains(id),
            muted: self.mutes.contains(id),
            busy: !projects::at_rest(chat, &self.saved, busy),
            build: projects::started(chat, &self.saved),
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
    fn clicked(id: String, cx: &Context<Self>) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
        cx.listener(move |s, _, window, cx| {
            s.focus.focus(window, cx);
            s.cursor = Some(id.clone());
            window.dispatch_action(Box::new(OpenSelected), cx);
        })
    }

    // What it asks under the title, and how long it waits.
    fn needs_row(
        &self,
        row: &NeedsRow,
        live: &[(&str, &LiveChat)],
        (viewing, focused): (Option<&str>, bool),
        cx: &Context<Self>,
    ) -> AnyElement {
        let c = Theme::of(cx).c;
        let id = row.row.to_owned();
        let base = parts::chat_row(SharedString::from(format!("waits-{id}")), parts::INSET, tokens::SPACE_8);
        let title = parts::chat_title(row.title).text_color(c.fg_strong);
        let waits = projects::ago(now() - row.last_active);
        let line = self
            .lit(base, row.row, viewing, focused, &c)
            .debug_selector(|| format!("waits-{id}"))
            .child(parts::chat_state(&id, Some(RowState::Needs), row.last_active, &c))
            .child(parts::chat_lines(title, Some(needs::asks(row)), &c))
            .on_click(Self::clicked(id, cx));
        // One that is not saved yet has nothing to rename or pin.
        let Some(chat) = self.saved.iter().find(|s| s.session_id == row.row) else {
            return line.child(parts::chat_time(waits, &c)).into_any_element();
        };
        let menu = self.menu(chat, live);
        line.child(self.row_end(&menu, waits, true, cx))
            .context_menu(menu.build(cx.entity()))
            .into_any_element()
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
        let mark = Mark::of(Some(chat), live);
        let state = mark.state;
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
        let title = parts::chat_title(&chat.title).when(mark.news(), |d| {
            d.font_weight(FontWeight::MEDIUM).text_color(c.fg_strong)
        });
        self.lit(base, &chat.session_id, viewing, focused, &c)
            .child(parts::chat_state(&id, state, last, &c))
            .child(match (doing, answer) {
                (Some(at), Some(answer)) => parts::chat_lines(title, None, &c).child(
                    div()
                        .flex()
                        .gap(tokens::SPACE_8)
                        .child(parts::doing_line(at, &c))
                        .child(answer),
                ),
                (doing, _) => parts::chat_lines(title, doing, &c),
            })
            .children(fold)
            .child(self.row_end(&menu, projects::ago(now() - last), false, cx))
            .on_click(Self::clicked(id, cx))
            .context_menu(menu.build(cx.entity()))
            .into_any_element()
    }

    // When it was used, or a pin and a crossed out bell in its place, and the menu over it while you point at the row.
    // One that waits says how long (`timed`), also when it is muted.
    fn row_end(&self, menu: &row_menu::Menu, when: String, timed: bool, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let open = self.menu_of.as_ref() == Some(&menu.id);
        let sign = |name: &'static str, says: &'static str| {
            div()
                .id(SharedString::from(format!("{name}-{}", menu.id)))
                .child(parts::icon(name, px(14.), c.fg_muted))
                .tip(says)
        };
        let pin = (menu.pinned && !timed).then(|| sign("pinned", "Pinned"));
        let mute = menu.muted.then(|| sign("bell-slash", "Muted"));
        let time = timed || (pin.is_none() && mute.is_none());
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
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .when(open, |d| d.opacity(0.))
                    .group_hover(kit::ROW_GROUP, |s| s.opacity(0.))
                    .children(pin)
                    .children(mute)
                    .when(time, |d| d.child(parts::chat_time(when, &c))),
            )
            .child(menu.clone().button(open, cx.entity()))
    }

    // A project's row, which folds its chats. Over its end while you point at it: a new chat in it, and its menu.
    fn project_row(&self, g: &Group, open: bool, c: &Colors, cx: &Context<Self>) -> AnyElement {
        let (key, start) = (g.cwd.to_owned(), g.cwd.to_owned());
        // A folded project only tells that a chat in it stopped.
        let stopped = !open && g.stopped;
        let entries = Rc::new(self.project_menu(g, cx));
        let new = parts::act(SharedString::from(format!("group-new-{key}")), "add", c)
            .tip("New chat in this project")
            .opacity(0.)
            .group_hover(kit::ROW_GROUP, |s| s.opacity(1.))
            .on_click(cx.listener(move |s, _, _, cx| {
                cx.stop_propagation();
                s.new_in(&start, cx);
            }));
        let sign = stopped.then(|| {
            div()
                .group_hover(kit::ROW_GROUP, |s| s.opacity(0.))
                .child(parts::sign(RowState::Failed, c))
        });
        let end = div()
            .relative()
            .flex()
            .flex_none()
            .items_center()
            .justify_end()
            .min_w(px(46.))
            .children(sign)
            .child(
                div()
                    .absolute()
                    .right_0()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_2)
                    .child(new)
                    .child(menu::button(&format!("project-{key}"), entries.clone())),
            );
        let row = div()
            .id(SharedString::from(format!("group-{key}")))
            .group(kit::ROW_GROUP)
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(px(32.))
            .mx(parts::ROW_INSET)
            .px(parts::INSET - parts::ROW_INSET)
            .rounded(tokens::R_CONTROL)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .child(parts::icon(
                if open { "folder-opened" } else { "folder" },
                px(16.),
                c.fg_muted,
            ))
            .child(
                kit::cut(g.name.to_owned())
                    .flex_1()
                    .min_w_0()
                    .font_weight(FontWeight::MEDIUM),
            )
            .child(end)
            .on_click(cx.listener(move |s, _, _, cx| {
                s.folds.insert(key.clone(), open);
                cx.notify();
            }));
        menu::on_right_click(&format!("project-{}", g.cwd), row, entries)
    }

    // The folder of a project and its worktrees: each starts a chat there.
    fn project_menu(&self, g: &Group, cx: &Context<Self>) -> Vec<Entry> {
        let dirty = |n: u32| (n > 0).then(|| format!("{n} uncommitted"));
        let repo = self.places.repo(g.cwd);
        let branch = repo.map(|r| r.branch.clone()).filter(|b| !is_default(b));
        let note = [branch, repo.and_then(|r| dirty(r.dirty))];
        let note = note.into_iter().flatten().collect::<Vec<_>>().join(" · ");
        let folder = Self::starts(format!("New chat in {}", g.name), "folder", g.cwd, cx).note(note);
        let trees = self.places.trees_of(g.cwd).into_iter().enumerate().map(|(i, w)| {
            let note = dirty(w.dirty).or_else(|| w.merged.map(|_| "Merged".to_owned()));
            let name = projects::name(&w.name).to_owned();
            let entry = Self::starts(name, "git-branch", &w.cwd, cx).note(note.unwrap_or_default());
            if i == 0 { entry.apart() } else { entry }
        });
        std::iter::once(folder).chain(trees).collect()
    }

    // A line of a menu that starts a chat in a folder.
    fn starts(label: String, icon: &'static str, cwd: &str, cx: &Context<Self>) -> Entry {
        let (bar, cwd) = (cx.entity(), cwd.to_owned());
        Entry::new(label, icon, move |_, cx| bar.update(cx, |s, cx| s.new_in(&cwd, cx)))
    }

    // Behind the plus: a chat here, in a project without chats, or in any other folder.
    fn new_menu(&self, cx: &Context<Self>) -> Vec<Entry> {
        let (bar, other) = (cx.entity(), cx.entity());
        let here = Entry::new("New chat here", "add", move |_, cx| {
            bar.update(cx, |s, cx| s.new_here(cx));
        });
        let unused = self.places.unused(&self.saved).into_iter().enumerate().map(|(i, r)| {
            let entry = Self::starts(projects::name(&r.cwd).to_owned(), "folder", &r.cwd, cx);
            if i == 0 { entry.apart() } else { entry }
        });
        let folder = Entry::new("Other folder…", "new-folder", move |_, cx| {
            other.update(cx, |_, cx| {
                parts::pick_folder(cx, |s: &mut Self, cwd, cx| s.new_in(&cwd, cx));
            });
        });
        std::iter::once(here.note("⌘N"))
            .chain(unused)
            .chain([folder.apart()])
            .collect()
    }

    // Work or Personal, beside the name of the group.
    fn switch(personal: bool, c: &Colors, cx: &Context<Self>) -> Div {
        let one = |id: &'static str, label: &'static str, own: bool| {
            kit::seg_item(id, label, own == personal, c).on_click(cx.listener(move |s, _, _, cx| {
                s.personal = own;
                cx.notify();
            }))
        };
        let items = [
            one("projects-work", "Work", false),
            one("projects-personal", "Personal", true),
        ];
        kit::segmented(items, c)
    }

    pub(super) fn sessions_view(&self, focused: bool, cx: &Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let now = now();
        let viewing = self.viewing(cx);
        let live = self.live_rows(cx);
        let q = self.query(cx);
        let Listing {
            needs,
            groups,
            personal,
        } = self.listing(&live, &q, cx);
        let (first, more) = short(&needs, Self::needs_shown(&q));
        let view = viewing.as_deref();
        let needs = (!first.is_empty()).then(|| {
            let rows = first.iter().map(|r| self.needs_row(r, &live, (view, focused), cx));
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
            list = list.child(self.project_row(g, open, &c, cx));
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
        let starts = self.new_menu(cx);
        let title = parts::title("Sessions", &c)
            .child(div().flex_1())
            .child(
                parts::act("sessions-search", "search", &c)
                    .debug_selector(|| "sessions-search".into())
                    .tip("Search chats")
                    .on_click(cx.listener(|s, _, window, cx| s.toggle_search(window, cx))),
            )
            .child(
                Button::new("projects-new")
                    .icon(Icon::empty().path(icons::path("add")))
                    .ghost()
                    .xsmall()
                    .tooltip("New chat")
                    .dropdown_menu_with_anchor(Anchor::TopRight, move |m, _, _| {
                        menu::fill(m.max_h(px(520.)).scrollable(true), &starts)
                    }),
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
            .child(parts::heading("Projects", &c).children(personal.map(|p| Self::switch(p, &c, cx))))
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
