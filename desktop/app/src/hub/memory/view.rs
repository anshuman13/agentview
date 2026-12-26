// All memories: one search and a filter over what new chats are told, what waits, the folders and what was retired. A row
// shows the memory over where it came from and when, with the chat as a link; its actions show while it is hovered or
// has the keys.
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::ask::retired;
use super::groups::{Folder, Groups, file_hit, name_of};
use super::page::COLUMN_W;
use super::rules::{can_undo, chat_title, is_said};
use super::{Filter, Memory, OpenSession, Place};
use crate::format::plural;
use crate::hub::long::card_row;
use crate::hub::rows::key;
use crate::hub::tasks::actions::profile_label;
use crate::hub::wiki::claims::{chat_of, proposal_source, state};
use crate::hub::wiki::rules::{contest_of, replaced_claim};
use crate::shell::history::Top;
use crate::theme::kit::Tip;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{now_ms, when};

const GAP: Pixels = px(24.);
const INSET: Pixels = px(14.);

#[derive(Clone, Copy, PartialEq)]
enum Group {
    Waiting,
    Yours,
    Retired,
}

#[derive(Clone, Copy)]
enum Item {
    Empty,
    Section(&'static str),
    Claim(Group, usize),
    Folder(usize),
    Folders,
}

fn folder_key(path: &str) -> String {
    format!("folder:{path}")
}

// The folder that the row with this key opens; a memory opens nothing.
pub fn folder_of(k: &str) -> Option<Place> {
    k.strip_prefix("folder:").map(|path| Place::Folder(path.to_owned()))
}

// "Rules and 6 memory files" of a folder.
pub fn folder_line(f: &Folder) -> String {
    let own = |path: &str| path.rsplit_once('/').is_some_and(|(dir, _)| dir == f.path);
    let rules = f.files.iter().filter(|x| own(&x.path)).count();
    match (rules, f.files.len() - rules) {
        (_, 0) => "Rules".into(),
        (0, n) => plural(n, "memory file"),
        (_, n) => format!("Rules and {}", plural(n, "memory file")),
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
                    cx.notify();
                });
            })
        };
        menu::select("memory-filter", self.filter.name(), Rc::new(FILTERS.map(entry).into()))
    }

    fn empty_el(&self, query: &str, c: &Colors, cx: &App) -> Div {
        let hub = self.hub.read(cx);
        if hub.unread() {
            return div();
        }
        if !query.is_empty() {
            let text = "Try fewer words, or another filter.";
            return kit::empty_state("search", format!("Nothing matches “{query}”"), text, c);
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
                "Tell a chat how you like to work, or add a memory with the + on the page before.",
            ),
        };
        hub.empty_state(icon, title, text, c)
    }

    // Where a memory came from and when, with its chat as a link.
    fn meta_el(&self, f: &Row, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (at, now) = (num(f, "at"), now_ms());
        let mut parts: Vec<String> = Vec::new();
        if self.filter.profile().is_none() {
            parts.push(profile_label(text(f, "profile")).into());
        }
        if num(f, "pinned") > 0 {
            parts.push("Pinned".into());
        }
        let from = if is_said(f) {
            Some("You said it")
        } else {
            match proposal_source(f) {
                Some("You") => Some("Added by you"),
                from => from,
            }
        };
        parts.extend(from.map(str::to_string));
        if at > 0 {
            parts.push(when(at, now));
        }
        let contest = contest_of(f).map(|c| match c.note.as_str() {
            "" => format!("Contested by {}, so chats do not get it", c.by),
            note => format!("Contested by {}: {note}", c.by),
        });
        let chat = chat_of(f).zip(chat_title(f)).map(|(id, title)| {
            let id = id.to_string();
            div()
                .id(ElementId::Name(format!("memory-chat-{}", key(f)).into()))
                .max_w_full()
                .truncate()
                .cursor_pointer()
                .hover(|d| d.underline())
                .child(title)
                .on_click(cx.listener(move |_, _, _, cx| {
                    cx.stop_propagation();
                    cx.emit(OpenSession(id.clone()));
                }))
        });
        // In a narrow page the chat goes under the rest, whole, so no dot stands between them.
        div()
            .flex()
            .flex_wrap()
            .gap_x(tokens::SPACE_8)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .child(div().max_w_full().child(parts.join(" · ")))
            .children(chat)
            .children(contest.map(|t| div().max_w_full().truncate().text_color(c.warn).child(t)))
    }

    // The one or two things a memory asks for, at the end of its last line.
    fn asked_el(&self, f: &Row, group: Group, cx: &mut Context<Self>) -> Vec<Stateful<Div>> {
        let c = Theme::of(cx).c;
        let k = key(f);
        let btn = |name: &str, label: &'static str| {
            let id = ElementId::Name(format!("memory-{name}-{k}").into());
            kit::button(id, label, &c).role(Role::Button).aria_label(label)
        };
        let (a, b) = (f.clone(), f.clone());
        let rests = self.rest.now(cx);
        let resolve = contest_of(f).filter(|_| group == Group::Yours).map(|_| {
            let row = f.clone();
            btn("resolve", "Resolve").on_click(cx.listener(move |m, _, _, cx| m.act(cx, |d, cx| d.resolve(&row, cx))))
        });
        let mut out: Vec<Stateful<Div>> = resolve.into_iter().collect();
        out.extend(match group {
            Group::Waiting => vec![
                btn("reject", "Reject")
                    .when(rests, |b| b.opacity(0.4))
                    .on_click(cx.listener(move |m, _, _, cx| {
                        cx.stop_propagation();
                        m.decide(&a, false, cx);
                    })),
                btn("approve", "Approve")
                    .when(rests, |b| b.opacity(0.4))
                    .on_click(cx.listener(move |m, _, _, cx| {
                        cx.stop_propagation();
                        m.decide(&b, true, cx);
                    })),
            ],
            Group::Retired => vec![btn("restore", "Restore").on_click(cx.listener(move |m, _, _, cx| {
                cx.stop_propagation();
                m.act(cx, |d, cx| d.set_state(&a, false, cx));
            }))],
            Group::Yours if can_undo(f, now_ms()) => {
                vec![btn("undo", "Undo").on_click(cx.listener(move |m, _, _, cx| {
                    cx.stop_propagation();
                    m.take_back(&a, cx);
                }))]
            }
            Group::Yours => Vec::new(),
        });
        out
    }

    // Pin, Edit and Retire.
    fn more_el(&self, f: &Row, group: Group, cx: &mut Context<Self>) -> Vec<Stateful<Div>> {
        let c = Theme::of(cx).c;
        let k = key(f);
        let btn = |name: &str, icon: &str, label: &'static str| {
            kit::icon_button(SharedString::from(format!("memory-{name}-{k}")), icon, &c)
                .role(Role::Button)
                .aria_label(label)
                .tip(label)
        };
        let mut out = Vec::new();
        if group == Group::Yours {
            let (row, pinned) = (f.clone(), num(f, "pinned") > 0);
            out.push(
                btn("pin", "pinned", if pinned { "Unpin" } else { "Pin to the top" })
                    .on_click(cx.listener(move |m, _, _, cx| m.pin(&row, cx))),
            );
        }
        let row = f.clone();
        out.push(
            btn("edit", "edit", "Edit").on_click(cx.listener(move |m, _, window, cx| m.start_edit(&row, window, cx))),
        );
        if group == Group::Yours {
            let row = f.clone();
            out.push(
                btn("retire", "archive", "Retire")
                    .on_click(cx.listener(move |m, _, _, cx| m.answer(vec![retired(&row, now_ms())], "Retired", cx))),
            );
        }
        out
    }

    fn edit_foot(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        foot("Enter saves, Escape leaves it as it was.", &c)
            .px(INSET)
            .pb(tokens::SPACE_6)
            .child(
                kit::action("memory-edit-cancel", "Cancel", "close", &c)
                    .on_click(cx.listener(|m, _, window, cx| m.close_edit(window, cx))),
            )
            .child(
                kit::primary("memory-edit-save", "Save", "check", &c)
                    .on_click(cx.listener(|m, _, window, cx| m.save_edit(window, cx))),
            )
    }

    fn claim_el(&self, f: &Row, group: Group, (first, last): (bool, bool), cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let k = key(f);
        let editing = self.desk.editing.as_deref() == Some(k.as_str());
        let on = self.cursor.as_deref() == Some(k.as_str()) && !editing;
        let at = k.clone();
        let settle = cx.listener(|m, pick, window, cx| m.act(cx, |d, cx| d.settle(*pick, window, cx)));
        let old = replaced_claim(f, self.facts(cx)).filter(|_| state(f) == Some("proposed"));
        let old: Vec<&Row> = old.into_iter().collect();
        let mut under = self.desk.under(f, &old, settle, &c, cx);
        if editing {
            under.push(self.edit_foot(cx));
        }
        // Your words, for a rule that waits: they show what the learner made of them.
        let why = Some(text(f, "why")).filter(|w| group == Group::Waiting && !w.is_empty());
        // At the end of the last line, so that the text has the row's width. They are higher than that line, and the margin
        // keeps the row as low as without them. Hidden they keep their space, so nothing moves when they show.
        let buttons = (!editing).then(|| {
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_6)
                .my(-tokens::SPACE_4)
                .ml_auto()
                .when(!on, |d| d.opacity(0.).group_hover(kit::ROW_GROUP, |s| s.opacity(1.)))
                .children(self.more_el(f, group, cx))
                .children(self.asked_el(f, group, cx))
        });
        kit::round_ends(div(), first, last)
            .id(ElementId::Name(format!("memory-{k}").into()))
            .group(kit::ROW_GROUP)
            .role(Role::ListItem)
            .aria_label(text(f, "text").to_string())
            .when(group == Group::Waiting, |d| {
                d.aria_description("A approves, R rejects").aria_keyshortcuts("A R")
            })
            .flex()
            .flex_col()
            .when(!under.is_empty(), |d| d.pb(tokens::SPACE_6))
            .when(on, |d| kit::at(d, Some(&self.focus), &c).aria_active_descendant())
            .hover(|d| d.bg(c.card_hover))
            .on_click(cx.listener(move |m, _, _, cx| {
                m.cursor = Some(at.clone());
                cx.notify();
            }))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .px(INSET)
                    .py(px(10.))
                    .child(self.desk.text_el(f, &c))
                    .children(why.map(|w| {
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(format!("“{w}”"))
                    }))
                    .child(
                        div()
                            .flex()
                            .flex_wrap()
                            .items_end()
                            .gap_x(tokens::SPACE_12)
                            .gap_y(tokens::SPACE_8)
                            .child(self.meta_el(f, cx).flex_1().min_w(px(160.)))
                            .children(buttons),
                    ),
            )
            .children(under)
    }

    fn folder_el(&self, f: &Folder, query: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let path = f.path.clone();
        let mut meta = folder_line(f);
        // What the search found in it.
        let hits: Vec<&str> = f
            .files
            .iter()
            .filter(|x| file_hit(x, query))
            .map(|x| x.name.as_str())
            .collect();
        if !hits.is_empty() {
            meta = hits.join(", ");
        }
        let k = folder_key(&path);
        kit::row(SharedString::from(format!("memory-folder-{path}")), &c)
            .when(self.cursor.as_ref() == Some(&k), |d| kit::at(d, Some(&self.focus), &c))
            .child(kit::icon("folder", px(15.), c.fg_muted))
            .child(kit::lines(name_of(&path).to_string(), Some(meta), &c))
            .child(kit::meta(path.clone(), c.fg_muted))
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
            .on_click(cx.listener(move |m, _, window, cx| {
                m.cursor = Some(k.clone());
                m.go(Place::Folder(path.clone()), window, cx);
            }))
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

    // The list's rows from the top, each with its key. A search under All looks through everything.
    fn items(&self, g: &Groups, cx: &App) -> Vec<(Item, String)> {
        let everything = self.filter == Filter::All && !self.query(cx).is_empty();
        let mut items: Vec<(Item, String)> = vec![];
        let mut add = |on: bool, title: &'static str, rows: Vec<(Item, String)>| {
            if (on || everything) && !rows.is_empty() {
                if everything {
                    items.push((Item::Section(title), title.into()));
                }
                items.extend(rows);
            }
        };
        let claims = |group: Group, rows: &[Row]| {
            let rows = rows.iter().enumerate();
            rows.map(|(i, f)| (Item::Claim(group, i), key(f))).collect::<Vec<_>>()
        };
        let folders = g.projects.iter().enumerate();
        let folders = folders.map(|(i, f)| (Item::Folder(i), folder_key(&f.path))).collect();
        add(
            self.filter == Filter::Waiting,
            "Waiting for you",
            claims(Group::Waiting, &g.waiting),
        );
        let told = matches!(self.filter, Filter::All | Filter::Work | Filter::Personal);
        add(told, "Remembered", claims(Group::Yours, &g.yours));
        add(self.filter == Filter::Folders, "Folders", folders);
        add(
            self.filter == Filter::Retired,
            "Retired",
            claims(Group::Retired, &g.retired),
        );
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
        items
            .flat_map(|(item, k)| match item {
                Item::Claim(..) | Item::Folder(_) => vec![k],
                _ => Vec::new(),
            })
            .collect()
    }

    pub fn list_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let q = self.query(cx);
        let g = self.shown(cx);
        let items = self.items(&g, cx);
        let cursor = self
            .cursor
            .as_ref()
            .and_then(|at| items.iter().position(|(_, k)| k == at));
        let field = |item: Item, k: &String| match item {
            Item::Claim(..) if self.desk.editing.as_ref() == Some(k) => Some(self.desk.edit.input.focus_handle(cx)),
            _ => None,
        };
        let rows = items.into_iter().map(|(i, k)| {
            let focus = field(i, &k);
            (i, (k, focus))
        });
        let (items, rows): (Vec<Item>, Vec<_>) = rows.unzip();
        self.list.set(rows, cursor);
        let row = move |m: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let c = Theme::of(cx).c;
            let ends = |i: usize, n: usize| (i == 0, i + 1 == n);
            let card = |el: AnyElement, (first, last): (bool, bool), inset: Pixels| {
                let above = if first { tokens::SPACE_8 } else { px(0.) };
                in_page(card_row(el, first, last, Some(inset), &c), above)
            };
            let el = match items[i] {
                Item::Empty => in_page(m.empty_el(&q, &c, cx), tokens::SPACE_16),
                Item::Section(title) => in_page(kit::section(title, &c), GAP),
                Item::Claim(group, i) => {
                    let rows = match group {
                        Group::Waiting => &g.waiting,
                        Group::Yours => &g.yours,
                        Group::Retired => &g.retired,
                    };
                    let ends = ends(i, rows.len());
                    card(m.claim_el(&rows[i], group, ends, cx).into_any_element(), ends, INSET)
                }
                Item::Folder(i) => {
                    let el = m.folder_el(&g.projects[i], &q, cx).into_any_element();
                    card(el, ends(i, g.projects.len()), px(41.))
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
        self.desk.note.el("memory-note", close, &c)
    }
}

// The foot of a card with a field: what to know on the left, its buttons after it.
fn foot(hint: &'static str, c: &Colors) -> Div {
    div().flex().items_center().gap(tokens::SPACE_8).child(
        div()
            .flex_1()
            .min_w_0()
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg)
            .child(hint),
    )
}
