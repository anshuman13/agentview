// All memories: one search and a filter over what new chats are told, what waits, the folders and what was retired. A row
// is the memory alone, on one line, and opens its page.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};

use super::groups::{Folder, Groups, name_of};
use super::page::COLUMN_W;
use super::rules::twins;
use super::{Filter, Memory, Place, ROWS};
use crate::hub::rows::key;
use crate::hub::tasks::actions::profile_label;
use crate::shell::history::Top;
use crate::theme::menu::{self, Entry};
use crate::theme::press::{Look, press};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const GAP: Pixels = px(24.);
const ROW_H: Pixels = px(42.);

#[derive(Clone, Copy, PartialEq)]
enum Group {
    Yours,
    Waiting,
    Retired,
}

#[derive(Clone, Copy, PartialEq)]
enum Item {
    Empty,
    Section(&'static str),
    Claim(Group, usize),
    Folder(usize),
    More,
    Folders,
}

impl Item {
    fn is_row(self) -> bool {
        matches!(self, Self::Claim(..) | Self::Folder(_))
    }
}

fn folder_key(path: &str) -> String {
    format!("folder:{path}")
}

// What the row with this key opens.
pub fn place_of(k: &str) -> Place {
    match k.strip_prefix("folder:") {
        Some(path) => Place::Folder(path.to_owned()),
        None => Place::One(k.to_owned()),
    }
}

const FILTERS: [Filter; 6] = [
    Filter::All,
    Filter::Work,
    Filter::Personal,
    Filter::Waiting,
    Filter::Folders,
    Filter::Retired,
];

impl Filter {
    pub fn name(self) -> &'static str {
        match self {
            Self::All => "All",
            Self::Work => "Work",
            Self::Personal => "Personal",
            Self::Waiting => "Waiting for you",
            Self::Folders => "Folders",
            Self::Retired => "Retired",
        }
    }
}

// One line of text with a rule under it, for what opens on a press.
pub(super) fn line_row(id: String, words: String, c: &Colors) -> Stateful<Div> {
    let name = id.clone();
    div()
        .id(SharedString::from(id))
        .debug_selector(|| name)
        .role(Role::ListItem)
        .aria_label(words.clone())
        .flex()
        .items_center()
        .gap(tokens::SPACE_16)
        .min_h(ROW_H)
        .px(tokens::SPACE_8)
        .border_b_1()
        .border_color(c.border)
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
        .child(kit::cut(words).flex_1().min_w_0().text_color(c.fg_strong))
}

fn in_page(row: impl IntoElement, above: Pixels) -> Div {
    let row = div()
        .w_full()
        .max_w(COLUMN_W)
        .mx_auto()
        .px(px(32.))
        .pt(above)
        .child(row);
    div().child(row)
}

impl Memory {
    // The title, the search and the filter over the list.
    pub(super) fn list_page(&self, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let away = self.hub.read(cx).unsynced.is_some();
        let away = away.then(|| self.away_el(c, cx).mb(px(0.)));
        let search = kit::search(&self.search, c).flex_1();
        let tools = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .child(search)
            .child(self.filter_el(cx));
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(kit::title("All memories", c))
            .children(away)
            .child(tools);
        let list = self.list_el(cx);
        // The edge the rows go under, once they do.
        let edge = if self.list.at() == Top::default() {
            transparent_black()
        } else {
            c.border_strong
        };
        let list = div().flex_1().min_h_0().border_t_1().border_color(edge).child(list);
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(in_page(head, px(32.)).flex_none().pb(tokens::SPACE_16))
            .child(list)
            .into_any_element()
    }

    fn filter_el(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let me = cx.entity();
        let entry = |f: Filter| {
            let me = me.clone();
            let icon = if self.filter == f { "check" } else { "blank" };
            Entry::new(f.name(), icon, move |_, cx| {
                me.update(cx, |m, cx| {
                    m.filter = f;
                    m.cursor = None;
                    m.list.top();
                    m.rows = ROWS;
                    cx.notify();
                });
            })
        };
        menu::select("memory-filter", self.filter.name(), Rc::new(FILTERS.map(entry).into()))
    }

    fn empty_el(&self, query: &str, c: &Colors, cx: &mut Context<Self>) -> Div {
        let hub = self.hub.read(cx);
        if hub.unread() {
            return div();
        }
        if !query.is_empty() {
            return div()
                .flex()
                .flex_col()
                .items_start()
                .gap(tokens::SPACE_12)
                .text_color(c.fg_muted)
                .child("No memories with those words.")
                .child(press(
                    "memory-clear",
                    "Clear search",
                    Look::Outlined,
                    false,
                    c,
                    cx,
                    |m, window, cx| {
                        m.search.update(cx, |i, cx| i.set_value("", window, cx));
                    },
                ));
        }
        let (icon, title, text) = match self.filter {
            Filter::Waiting => (
                "pass",
                "No memory waits for you",
                "What a chat wants to remember shows up here for your OK.",
            ),
            Filter::Retired => (
                "archive",
                "Nothing retired",
                "A memory you retire is kept here, and chats no longer get it.",
            ),
            Filter::Folders => (
                "folder",
                "No folders",
                "A folder with rules or memory files shows up here.",
            ),
            _ => (
                "lightbulb",
                "Nothing is remembered yet",
                "Tell a chat how you like to work, or add a memory with the +.",
            ),
        };
        hub.empty_state(icon, title, text, c)
    }

    fn row_el(&self, k: String, words: String, end: Option<String>, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let on = self.cursor.as_ref() == Some(&k);
        line_row(format!("memory-row-{k}"), words, &c)
            .when(on, |d| kit::at(d, Some(&self.focus), &c).aria_active_descendant())
            .children(end.map(|t| kit::meta(t, c.fg_muted)))
            .on_click(cx.listener(move |m, _, window, cx| {
                m.cursor = Some(k.clone());
                m.go(place_of(&k), window, cx);
            }))
    }

    fn claim_el(&self, f: &Row, group: Group, twins: &[String], cx: &mut Context<Self>) -> Stateful<Div> {
        let k = key(f);
        // Work and personal ones with the same words look alike without it.
        let side = twins.contains(&k).then(|| profile_label(text(f, "profile")).to_owned());
        self.row_el(k, text(f, "text").to_owned(), side, cx)
            .when(group == Group::Waiting, |d| {
                d.aria_description("A approves, R rejects").aria_keyshortcuts("A R")
            })
    }

    fn folder_el(&self, f: &Folder, all: &[Folder], cx: &mut Context<Self>) -> Stateful<Div> {
        let name = name_of(&f.path);
        let same = all.iter().filter(|o| name_of(&o.path) == name).count() > 1;
        self.row_el(folder_key(&f.path), name.to_owned(), same.then(|| f.path.clone()), cx)
    }

    // Projects while there are none to show: still loading, or why they did not load.
    fn folders_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(why) = self.folders.error.clone() else {
            return kit::loading("memory-folders", 3);
        };
        let retry = kit::button("memory-retry", "Retry", &c).on_click(cx.listener(|m, _, _, cx| m.load(cx)));
        kit::failed(why, Some(retry), &c)
    }

    // The list's rows from the top, each with its key. A search under All looks through everything, and then names what is
    // no memory that chats are told.
    fn items(&self, g: &Groups, cx: &App) -> Vec<(Item, String)> {
        let everything = self.filter == Filter::All && !self.query(cx).is_empty();
        let claims = |group: Group, rows: &[Row]| {
            let rows = rows.iter().enumerate();
            rows.map(|(i, f)| (Item::Claim(group, i), key(f))).collect::<Vec<_>>()
        };
        let folders = g.projects.iter().enumerate();
        let folders: Vec<_> = folders.map(|(i, f)| (Item::Folder(i), folder_key(&f.path))).collect();
        let told = matches!(self.filter, Filter::All | Filter::Work | Filter::Personal);
        let mut items: Vec<(Item, String)> = Vec::new();
        for (on, title, rows) in [
            (told, "", claims(Group::Yours, &g.yours)),
            (
                self.filter == Filter::Waiting,
                Filter::Waiting.name(),
                claims(Group::Waiting, &g.waiting),
            ),
            (self.filter == Filter::Folders, Filter::Folders.name(), folders),
            (
                self.filter == Filter::Retired,
                Filter::Retired.name(),
                claims(Group::Retired, &g.retired),
            ),
        ] {
            if !(on || everything) || rows.is_empty() {
                continue;
            }
            if everything && !title.is_empty() {
                items.push((Item::Section(title), title.into()));
            }
            items.extend(rows);
        }
        // The first row that does not show yet ends the list.
        let rows = items.iter().enumerate().filter(|(_, (item, _))| item.is_row());
        let cut = rows.map(|(i, _)| i).nth(self.rows);
        if let Some(at) = cut {
            items.truncate(at);
            items.push((Item::More, "more".into()));
            return items;
        }
        let reads = everything || self.filter == Filter::Folders;
        if reads && (self.folders.error.is_some() || !self.folders.loaded) {
            items.push((Item::Folders, "folders".into()));
        }
        if items.is_empty() {
            items.push((Item::Empty, "empty".into()));
        }
        items
    }

    // The keys of the rows ↑ and ↓ go through, from the top.
    pub fn order(&self, cx: &App) -> Vec<String> {
        let items = self.items(&self.shown(cx), cx).into_iter();
        items.filter(|(item, _)| item.is_row()).map(|(_, k)| k).collect()
    }

    pub fn list_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let q = self.query(cx);
        let g = self.shown(cx);
        let items = self.items(&g, cx);
        let cursor = self
            .cursor
            .as_ref()
            .and_then(|at| items.iter().position(|(_, k)| k == at));
        let (items, keys): (Vec<Item>, Vec<String>) = items.into_iter().unzip();
        self.list.set(keys.into_iter().map(|k| (k, None)).collect(), cursor);
        let twins = twins(&g.yours);
        let row = move |m: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let c = Theme::of(cx).c;
            // The first of its rows has a rule over it too.
            let first = i == 0 || !items[i - 1].is_row();
            let line = |el: Stateful<Div>| in_page(el.when(first, |d| d.border_t_1()), px(0.));
            let el = match items[i] {
                Item::Empty => in_page(m.empty_el(&q, &c, cx), tokens::SPACE_16),
                Item::Section(title) => in_page(kit::section(title, &c), GAP),
                Item::Claim(group, i) => {
                    let rows = match group {
                        Group::Waiting => &g.waiting,
                        Group::Yours => &g.yours,
                        Group::Retired => &g.retired,
                    };
                    line(m.claim_el(&rows[i], group, &twins, cx))
                }
                Item::Folder(i) => line(m.folder_el(&g.projects[i], &g.projects, cx)),
                Item::More => {
                    let more = press(
                        "memory-show-more",
                        "Show more",
                        Look::Plain,
                        false,
                        &c,
                        cx,
                        |m, _, cx| {
                            m.rows += ROWS;
                            cx.notify();
                        },
                    );
                    in_page(div().flex().ml(-tokens::SPACE_12).child(more), tokens::SPACE_12)
                }
                Item::Folders => in_page(m.folders_el(cx), tokens::SPACE_16),
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        self.list.view(cx.processor(row)).into_any_element()
    }

    // What the last action did, with its Undo.
    pub fn note_el(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let close = cx.listener(|m, undo: &bool, _, cx| m.close_note(*undo, cx));
        self.note.el("memory-note", close, &c)
    }
}
