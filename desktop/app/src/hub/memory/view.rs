// How the Memory page draws. Overview: a card of rows for what waits and what is old, then what new chats get. A
// profile: its memories, with the card that adds one. A row shows the memory over where it came from and when, with
// the chat as a link; its actions show while it is hovered or has the keys.
use std::rc::Rc;

use gpui_kit::component::input::{Input, InputState, Textarea};
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::groups::{Folder, Groups, file_hit, name_of};
use super::rules::{can_undo, chat_title, is_said, reach_line};
use super::{Memory, OpenSession, Place};
use crate::format::plural;
use crate::hub::long::{card_row, in_column};
use crate::hub::rows::key;
use crate::hub::tasks::actions::profile_label;
use crate::hub::wiki::claims::{chat_of, proposal_source, state};
use crate::hub::wiki::rules::{contest_of, replaced_claim};
use crate::theme::kit::Tip;
use crate::theme::menu::{self, Entry};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::{now_ms, when};

const GAP: Pixels = px(24.);
const INSET: Pixels = px(14.);
const REACH: &str = "What new chats are told";

#[derive(Clone, Copy, PartialEq)]
enum Group {
    Waiting,
    Yours,
    Stale,
    Retired,
}

#[derive(Clone, Copy)]
enum Item {
    Draft,
    Reach,
    Empty,
    Section(&'static str),
    Claim(Group, usize),
    Folder(usize),
    Folders,
}

const REACHED: [&str; 2] = ["work", "personal"];

fn reach_key(profile: &str) -> String {
    format!("reach:{profile}")
}

fn folder_key(path: &str) -> String {
    format!("folder:{path}")
}

// What the row with this key opens; a memory opens nothing.
pub fn place_of(k: &str) -> Option<Place> {
    let reached = REACHED.into_iter().find(|p| reach_key(p) == k);
    let folder = || k.strip_prefix("folder:").map(|path| Place::Folder(path.to_string()));
    reached.map(Place::Profile).or_else(folder)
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

// "Work chats" or "Personal chats", with its icon in the side list.
fn chats_of(profile: &str) -> (&'static str, &'static str) {
    if profile == "personal" {
        ("person", "Personal chats")
    } else {
        ("briefcase", "Work chats")
    }
}

impl Memory {
    pub fn reach(&self, cx: &App) -> Option<String> {
        let shown = self.profile().map_or_else(|| vec!["work", "personal"], |p| vec![p]);
        reach_line(self.facts(cx), &shown)
    }

    pub fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let search = field(kit::icon("search", px(14.), c.fg_muted), &self.search, &c).flex_1();
        let (head, tools) = match self.profile() {
            None => (kit::title_bar("Overview", None, &c), div().flex().child(search)),
            Some(p) => {
                let add = kit::primary("memory-add", "Add memory", "add", &c)
                    .on_click(cx.listener(|m, _, window, cx| m.start_draft(window, cx)));
                (
                    kit::title_bar(profile_label(p), None, &c).child(add),
                    div()
                        .flex()
                        .items_center()
                        .gap(tokens::SPACE_8)
                        .child(search)
                        .child(self.kind_el(cx)),
                )
            }
        };
        div().flex().flex_col().gap(GAP).child(head).child(tools)
    }

    // Active or Retired.
    fn kind_el(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let me = cx.entity();
        let entry = |label: &'static str, retired: bool| {
            let me = me.clone();
            let icon = if self.retired == retired { "check" } else { "blank" };
            Entry::new(label, icon, move |_, cx| {
                me.update(cx, |m, cx| {
                    m.retired = retired;
                    m.drafting = false;
                    m.list.top();
                    cx.notify();
                });
            })
        };
        let shown = if self.retired { "Retired" } else { "Active" };
        menu::select(
            "memory-kind",
            shown,
            Rc::new(vec![entry("Active", false), entry("Retired", true)]),
        )
    }

    // The card that adds a memory.
    fn draft_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let save = if self.draft.text(cx).trim().is_empty() {
            kit::primary_off("memory-save", "Save", "check", &c)
        } else {
            kit::primary("memory-save", "Save", "check", &c)
                .on_click(cx.listener(|m, _, window, cx| m.save_draft(window, cx)))
        };
        let cancel = kit::action("memory-cancel", "Cancel", "close", &c)
            .on_click(cx.listener(|m, _, window, cx| m.close_draft(window, cx)));
        kit::card(&c)
            .bg(c.card)
            .gap(tokens::SPACE_12)
            .p(tokens::SPACE_16)
            .child(Textarea::new(&self.draft.input))
            .child(
                foot("One fact, in a sentence. Never paste keys or passwords.", &c)
                    .child(cancel)
                    .child(save),
            )
    }

    // How many memories new chats of each profile get.
    fn reach_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let row = |p: &'static str| {
            let (icon, title) = chats_of(p);
            let line = reach_line(self.facts(cx), &[p]).unwrap_or_else(|| "Nothing remembered yet".into());
            let k = reach_key(p);
            kit::row(SharedString::from(format!("memory-reach-{p}")), &c)
                .when(self.cursor.as_ref() == Some(&k), |d| kit::at(d, Some(&self.focus), &c))
                .py(tokens::SPACE_12)
                .child(kit::icon(icon, px(16.), c.fg_muted))
                .child(kit::lines(title, Some(line), &c))
                .child(kit::icon("chevron-right", px(14.), c.fg_muted))
                .on_click(cx.listener(move |m, _, window, cx| {
                    m.cursor = Some(k.clone());
                    m.go(Place::Profile(p), window, cx);
                }))
                .into_any_element()
        };
        kit::list(REACHED.map(row).into(), kit::LEAD_INSET, &c)
    }

    fn empty_el(&self, query: &str, c: &Colors, cx: &App) -> Div {
        let hub = self.hub.read(cx);
        if hub.unread() {
            return div();
        }
        if !query.is_empty() {
            let text = "Try fewer words, or look in another part of Memory.";
            return kit::empty_state("search", format!("Nothing matches “{query}”"), text, c);
        }
        match self.profile() {
            None => hub.empty_state(
                "pass",
                "No memories to review",
                "What a chat wants to remember shows up here for your OK.",
                c,
            ),
            Some(_) if self.retired => hub.empty_state(
                "archive",
                "Nothing retired",
                "A memory you retire is kept here, and chats no longer get it.",
                c,
            ),
            Some(_) => hub.empty_state(
                "lightbulb",
                "Nothing remembered yet",
                "Tell a chat how you like to work, or add a memory here.",
                c,
            ),
        }
    }

    // Where a memory came from and when, with its chat as a link.
    fn meta_el(&self, f: &Row, group: Group, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (at, now) = (num(f, "at"), now_ms());
        let mut parts: Vec<String> = Vec::new();
        if self.profile().is_none() {
            parts.push(profile_label(text(f, "profile")).into());
        }
        if num(f, "pinned") > 0 {
            parts.push("Pinned".into());
        }
        if group == Group::Stale {
            let months = (now - at) / (30 * 86_400_000);
            parts.push(format!("Saved {} ago", plural(months as usize, "month")));
        } else {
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
        let old = self.desk.similar(cx).get(&k).cloned();
        let replace = old.filter(|_| group == Group::Waiting).map(|old| {
            let row = f.clone();
            btn("replace", "Replace")
                .tip("Save it in place of the similar one")
                .when(rests, |b| b.opacity(0.4))
                .on_click(cx.listener(move |m, _, _, cx| m.replace(&row, &old, cx)))
        });
        let live = matches!(group, Group::Yours | Group::Stale);
        let resolve = contest_of(f).filter(|_| live).map(|_| {
            let row = f.clone();
            btn("resolve", "Resolve").on_click(cx.listener(move |m, _, _, cx| m.act(cx, |d, cx| d.resolve(&row, cx))))
        });
        let mut out: Vec<Stateful<Div>> = replace.into_iter().chain(resolve).collect();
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
            Group::Stale => vec![
                btn("retire", "Retire").on_click(cx.listener(move |m, _, _, cx| {
                    cx.stop_propagation();
                    m.act(cx, |d, cx| d.set_state(&a, true, cx));
                })),
                btn("confirm", "Confirm").on_click(cx.listener(move |m, _, _, cx| {
                    cx.stop_propagation();
                    m.act(cx, |d, cx| d.confirm(&b, cx));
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
        if matches!(group, Group::Yours | Group::Stale) {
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
                    .on_click(cx.listener(move |m, _, _, cx| m.act(cx, |d, cx| d.set_state(&row, true, cx)))),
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
        let settle = cx.listener(|m, mine, window, cx| m.act(cx, |d, cx| d.settle(*mine, window, cx)));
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
                            .child(self.meta_el(f, group, cx).flex_1().min_w(px(160.)))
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

    // The page's rows from the top, each with its key.
    fn items(&self, g: &Groups, cx: &App) -> Vec<(Item, String)> {
        let q = self.query(cx);
        let mut items: Vec<(Item, String)> = vec![];
        let (over, none) = (
            self.profile().is_none(),
            g.waiting.is_empty() && g.yours.is_empty() && g.stale.is_empty(),
        );
        if self.drafting {
            items.push((Item::Draft, "draft".into()));
        }
        let empty = match (over, q.is_empty()) {
            (true, true) => g.waiting.is_empty() && g.stale.is_empty(),
            (true, false) => none && g.projects.is_empty() && g.retired.is_empty(),
            (false, _) if self.retired => g.retired.is_empty(),
            (false, _) => none,
        };
        if empty && !self.drafting {
            items.push((Item::Empty, "empty".into()));
        }
        let mut add = |group: Group, title: &'static str, rows: &[Row]| {
            if rows.is_empty() {
                return;
            }
            items.push((Item::Section(title), title.into()));
            let rows = rows.iter().enumerate();
            items.extend(rows.map(|(i, f)| (Item::Claim(group, i), key(f))));
        };
        // A profile says how many of its memories wait on Overview, in the side list.
        if over {
            add(Group::Waiting, "Needs your OK", &g.waiting);
        }
        let live = over || !self.retired;
        if live && !(over && q.is_empty()) {
            add(Group::Yours, "Remembered", &g.yours);
        }
        if live {
            add(Group::Stale, "Still true?", &g.stale);
        }
        if if over { !q.is_empty() } else { self.retired } {
            add(Group::Retired, "Retired", &g.retired);
        }
        // After what waits for an answer.
        if over && q.is_empty() && !self.hub.read(cx).unread() {
            items.push((Item::Section(REACH), "reach-label".into()));
            items.push((Item::Reach, "reach".into()));
        }
        let folders = &self.folders;
        if over && !q.is_empty() && !g.projects.is_empty() {
            items.push((Item::Section("Projects"), "Projects".into()));
            let rows = g.projects.iter().enumerate();
            items.extend(rows.map(|(i, f)| (Item::Folder(i), folder_key(&f.path))));
        }
        if over && (folders.error.is_some() || !folders.loaded) {
            items.push((Item::Folders, "folders".into()));
        }
        items
    }

    // The keys of the rows ↑ and ↓ go through, from the top.
    pub fn order(&self, cx: &App) -> Vec<String> {
        let items = self.items(&self.shown(cx), cx).into_iter();
        items
            .flat_map(|(item, k)| match item {
                Item::Claim(..) | Item::Folder(_) => vec![k],
                Item::Reach => REACHED.map(reach_key).into(),
                _ => Vec::new(),
            })
            .collect()
    }

    pub fn list_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let q = self.query(cx);
        let g = self.shown(cx);
        let items = self.items(&g, cx);
        let cursor = self.cursor.as_ref().and_then(|at| {
            // Both of its rows are one item of the list.
            let reach = REACHED.iter().any(|p| reach_key(p) == *at);
            let at = if reach { "reach" } else { at.as_str() };
            items.iter().position(|(_, k)| k == at)
        });
        let field = |item: Item, k: &String| match item {
            Item::Draft => Some(self.draft.input.focus_handle(cx)),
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
                in_column(card_row(el, first, last, Some(inset), &c), above)
            };
            let el = match items[i] {
                Item::Draft => in_column(m.draft_el(cx), tokens::SPACE_16),
                Item::Reach => in_column(m.reach_el(cx), tokens::SPACE_8),
                Item::Empty => in_column(m.empty_el(&q, &c, cx), tokens::SPACE_16),
                Item::Section(title) => in_column(kit::section(title, &c), GAP),
                Item::Claim(group, i) => {
                    let rows = match group {
                        Group::Waiting => &g.waiting,
                        Group::Yours => &g.yours,
                        Group::Stale => &g.stale,
                        Group::Retired => &g.retired,
                    };
                    let ends = ends(i, rows.len());
                    card(m.claim_el(&rows[i], group, ends, cx).into_any_element(), ends, INSET)
                }
                Item::Folder(i) => {
                    let el = m.folder_el(&g.projects[i], &q, cx).into_any_element();
                    card(el, ends(i, g.projects.len()), px(41.))
                }
                Item::Folders => in_column(m.folders_el(cx), tokens::SPACE_16),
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

fn field(icon: Svg, input: &Entity<InputState>, c: &Colors) -> Div {
    kit::field(c)
        .child(icon)
        .child(div().flex_1().child(Input::new(input).appearance(false)))
}
