// How the Memory page draws: the head (filter, Remember, search), then a card of rows per group. A row shows the memory
// over where it came from and when, with the chat as a link; a click shows its other actions.
use gpui_kit::component::button::Button;
use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, num, text};

use super::groups::{Folder, file_hit, name_of};
use super::rules::{can_undo, chat_title, is_said, reach_line};
use super::{Memory, OpenSession};
use crate::hub::long::{card_row, in_column};
use crate::hub::meetings::list::muted;
use crate::hub::now_ms;
use crate::hub::rows::key;
use crate::hub::tasks::actions::profile_label;
use crate::hub::time::when;
use crate::hub::wiki::claims::{chat_of, proposal_source, state};
use crate::hub::wiki::index::{plural, small};
use crate::hub::wiki::rules::{contest_of, replaced_claim};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

const TOP: Pixels = px(36.);
const GAP: Pixels = px(24.);
const INSET: Pixels = px(14.);

#[derive(Clone, Copy, PartialEq)]
enum Group {
    Waiting,
    Yours,
    Stale,
    Retired,
}

#[derive(Clone, Copy)]
enum Item {
    Head,
    Draft,
    Empty,
    Section(&'static str, usize),
    Claim(Group, usize),
    Folder(usize),
    Folders,
    Retired,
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

impl Memory {
    pub fn reach(&self, cx: &App) -> Option<String> {
        let both = ["work", "personal"];
        let shown: Vec<&str> = both
            .into_iter()
            .filter(|p| self.filter.is_none_or(|f| f == *p))
            .collect();
        reach_line(self.facts(cx), &shown)
    }

    fn head_el(&self, waiting: bool, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        // A memory that waits has the page's filled button.
        let remember = if waiting {
            kit::action("memory-add", "Remember", "add", &c)
        } else {
            kit::primary("memory-add", "Remember", "add", &c)
        };
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(
                kit::title_bar("Memory", self.reach(cx), &c)
                    .child(
                        kit::action(
                            "memory-show",
                            self.filter.map_or("All", profile_label),
                            "list-filter",
                            &c,
                        )
                        .on_click(cx.listener(|m, _, _, cx| m.next_filter(cx))),
                    )
                    .child(remember.on_click(cx.listener(|m, _, window, cx| m.start_draft(window, cx)))),
            )
            .child(field(kit::icon("search", px(14.), c.fg_muted), &self.search, &c))
    }

    // Where a memory came from and when, with its chat as a link.
    fn meta_el(&self, f: &Row, group: Group, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (at, now) = (num(f, "at"), now_ms());
        let mut parts: Vec<String> = Vec::new();
        if self.filter.is_none() {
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
        let chat = chat_of(f).map(|id| {
            let id = id.to_string();
            div()
                .id(ElementId::Name(format!("memory-chat-{}", key(f)).into()))
                .min_w_0()
                .truncate()
                .text_color(c.accent)
                .cursor_pointer()
                .hover(|d| d.underline())
                .child(chat_title(f))
                .on_click(cx.listener(move |_, _, _, cx| {
                    cx.stop_propagation();
                    cx.emit(OpenSession(id.clone()));
                }))
        });
        div()
            .flex()
            .gap(tokens::SPACE_4)
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg_muted)
            .child(div().flex_none().child(parts.join(" · ")))
            .children(chat.map(|chat| div().flex().min_w_0().gap(tokens::SPACE_4).child("·").child(chat)))
            .children(contest.map(|t| div().min_w_0().truncate().text_color(c.warn).child(format!("· {t}"))))
    }

    // The one or two things a memory asks for, at the end of its row.
    fn asked_el(&self, f: &Row, group: Group, cx: &mut Context<Self>) -> Vec<Stateful<Div>> {
        let c = Theme::of(cx).c;
        let k = key(f);
        let btn = |name: &str, label: &'static str| {
            let id = ElementId::Name(format!("memory-{name}-{k}").into());
            kit::button(id, label, &c)
        };
        let (a, b) = (f.clone(), f.clone());
        match group {
            Group::Waiting => vec![
                btn("reject", "Reject").on_click(cx.listener(move |m, _, _, cx| {
                    cx.stop_propagation();
                    m.act(cx, |d, cx| d.reject(std::slice::from_ref(&a), None, cx));
                })),
                kit::primary(
                    SharedString::from(format!("memory-approve-{k}")),
                    "Approve",
                    "check",
                    &c,
                )
                .on_click(cx.listener(move |m, _, _, cx| {
                    cx.stop_propagation();
                    m.act(cx, |d, cx| d.approve(std::slice::from_ref(&b), cx));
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
        }
    }

    // The other actions, under the memory that was clicked.
    fn actions_el(&self, f: &Row, group: Group, cx: &mut Context<Self>) -> Div {
        let k = key(f);
        let btn = |name: &str, label: &str| small(format!("memory-{name}-{k}"), label.to_string());
        let mut out: Vec<Button> = Vec::new();
        let row = f.clone();
        out.push(btn("edit", "Edit").on_click(cx.listener(move |m, _, window, cx| m.start_edit(&row, window, cx))));
        if group == Group::Waiting
            && let Some(old) = self.desk.similar(cx).get(&k).cloned()
        {
            let row = f.clone();
            out.push(
                btn("replace", "Replace it")
                    .on_click(cx.listener(move |m, _, _, cx| m.act(cx, |d, cx| d.replace(&row, &old, cx)))),
            );
        }
        if matches!(group, Group::Yours | Group::Stale) {
            let row = f.clone();
            let label = if num(f, "pinned") > 0 { "Unpin" } else { "Pin" };
            out.push(btn("pin", label).on_click(cx.listener(move |m, _, _, cx| m.pin(&row, cx))));
            if contest_of(f).is_some() {
                let row = f.clone();
                out.push(
                    btn("resolve", "Resolve")
                        .on_click(cx.listener(move |m, _, _, cx| m.act(cx, |d, cx| d.resolve(&row, cx)))),
                );
            }
        }
        if group == Group::Yours {
            let row = f.clone();
            out.push(
                btn("retire", "Retire")
                    .on_click(cx.listener(move |m, _, _, cx| m.act(cx, |d, cx| d.set_state(&row, true, cx)))),
            );
        }
        if let Some(chat) = chat_of(f).map(str::to_string) {
            out.push(
                btn("open", "Open chat").on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenSession(chat.clone())))),
            );
        }
        div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .pt(tokens::SPACE_4)
            .px(px(10.))
            .children(out)
    }

    fn claim_el(&self, f: &Row, group: Group, (first, last): (bool, bool), cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let k = key(f);
        let editing = self.desk.editing.as_deref() == Some(k.as_str());
        let on = self.cursor.as_deref() == Some(k.as_str()) && !editing;
        let settle = cx.listener(|m, mine, window, cx| m.act(cx, |d, cx| d.settle(*mine, window, cx)));
        let old = replaced_claim(f, self.facts(cx)).filter(|_| state(f) == Some("proposed"));
        let old: Vec<&Row> = old.into_iter().collect();
        let mut under = self.desk.under(f, &old, settle, &c, cx);
        if on {
            under.push(self.actions_el(f, group, cx));
        }
        // Your words, for a rule that waits: they show what the learner made of them.
        let why = Some(text(f, "why")).filter(|w| group == Group::Waiting && !w.is_empty());
        div()
            .flex()
            .flex_col()
            .when(!under.is_empty(), |d| d.pb(tokens::SPACE_6))
            .child(
                kit::round_ends(div(), first, last && under.is_empty())
                    .id(ElementId::Name(format!("memory-{k}").into()))
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .px(INSET)
                    .py(tokens::SPACE_8)
                    .cursor_pointer()
                    .hover(|d| d.bg(c.card_hover))
                    .on_click(cx.listener(move |m, _, _, cx| {
                        m.cursor = (m.cursor.as_deref() != Some(k.as_str())).then(|| k.clone());
                        cx.notify();
                    }))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_w_0()
                            .gap(px(3.))
                            .child(self.desk.text_el(f, &c))
                            .children(why.map(|w| {
                                div()
                                    .text_size(tokens::TEXT_SMALL)
                                    .text_color(c.fg_muted)
                                    .child(format!("“{w}”"))
                            }))
                            .child(self.meta_el(f, group, cx)),
                    )
                    .children((!editing).then(|| {
                        div()
                            .flex()
                            .flex_none()
                            .gap(tokens::SPACE_6)
                            .children(self.asked_el(f, group, cx))
                    })),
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
        kit::row(SharedString::from(format!("memory-folder-{path}")), &c)
            .child(kit::icon("folder", px(15.), c.fg_muted))
            .child(kit::lines(name_of(&path).to_string(), Some(meta), &c))
            .child(kit::meta(path.clone(), c.fg_muted))
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
            .on_click(cx.listener(move |m, _, window, cx| m.open_folder(&path, window, cx)))
    }

    // Projects while there are none to show: still loading, or why they did not load.
    fn folders_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let Some(why) = self.folders.error.clone() else {
            return muted("Loading folders…", &c);
        };
        let retry = kit::button("memory-retry", "Retry", &c).on_click(cx.listener(|m, _, _, cx| m.load(cx)));
        kit::failed(why, Some(retry), &c)
    }

    pub fn list_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let q = self.query(cx);
        let g = self.shown(cx);
        let field = |k: &String| {
            let open = self.desk.editing.as_ref() == Some(k);
            open.then(|| self.desk.edit.input.focus_handle(cx))
        };
        let mut items = vec![(Item::Head, "head".to_string(), Some(self.search.focus_handle(cx)))];
        if self.drafting {
            items.push((Item::Draft, "draft".into(), Some(self.draft.input.focus_handle(cx))));
        }
        let none = g.waiting.is_empty() && g.yours.is_empty() && g.stale.is_empty();
        if none && (q.is_empty() || (g.projects.is_empty() && g.retired.is_empty())) {
            items.push((Item::Empty, "empty".into(), None));
        }
        let mut add = |group: Group, title: &'static str, rows: &[Row]| {
            if rows.is_empty() {
                return;
            }
            items.push((Item::Section(title, rows.len()), title.into(), None));
            for (i, f) in rows.iter().enumerate() {
                let k = key(f);
                let focus = field(&k);
                items.push((Item::Claim(group, i), k, focus));
            }
        };
        add(Group::Waiting, "Needs your OK", &g.waiting);
        add(Group::Yours, "You", &g.yours);
        add(Group::Stale, "Still true?", &g.stale);
        let folders = &self.folders;
        let waits = folders.error.is_some() || !folders.loaded;
        if waits || !g.projects.is_empty() {
            items.push((Item::Section("Projects", g.projects.len()), "Projects".into(), None));
        }
        if waits {
            items.push((Item::Folders, "folders".into(), None));
        }
        let rows = g.projects.iter().enumerate();
        items.extend(rows.map(|(i, f)| (Item::Folder(i), format!("folder:{}", f.path), None)));
        let open = self.retired_open || !q.is_empty();
        if !g.retired.is_empty() {
            items.push((Item::Retired, "retired".into(), None));
            for (i, f) in g.retired.iter().enumerate().filter(|_| open) {
                let k = key(f);
                let focus = field(&k);
                items.push((Item::Claim(Group::Retired, i), k, focus));
            }
        }
        let cursor = self
            .cursor
            .as_ref()
            .and_then(|k| items.iter().position(|(_, i, _)| i == k));
        let (items, rows): (Vec<Item>, Vec<_>) = items.into_iter().map(|(i, k, f)| (i, (k, f))).unzip();
        self.list.set(rows, cursor);
        let row = move |m: &mut Self, i: usize, _: &mut Window, cx: &mut Context<Self>| {
            let c = Theme::of(cx).c;
            let ends = |i: usize, n: usize| (i == 0, i + 1 == n);
            let card = |el: AnyElement, (first, last): (bool, bool), inset: Pixels| {
                let above = if first { tokens::SPACE_8 } else { px(0.) };
                in_column(card_row(el, first, last, Some(inset), &c), above)
            };
            let el = match items[i] {
                Item::Head => in_column(m.head_el(!g.waiting.is_empty(), cx), TOP),
                Item::Draft => {
                    let icon = kit::icon("lightbulb", px(14.), c.fg_muted);
                    in_column(self::field(icon, &m.draft.input, &c), GAP)
                }
                Item::Empty => {
                    let empty = if q.is_empty() {
                        "Nothing remembered yet. Use Remember to add one".to_string()
                    } else {
                        format!("Nothing in Memory matches “{q}”")
                    };
                    in_column(kit::empty(empty, &c), GAP)
                }
                Item::Section(title, n) => {
                    let n = (n > 0).then(|| kit::pill(n.to_string(), c.fg_muted));
                    in_column(kit::section(title, &c).children(n), GAP)
                }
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
                Item::Folders => in_column(m.folders_el(cx), tokens::SPACE_8),
                Item::Retired => {
                    let fold = small("memory-retired", if open { "Hide" } else { "Show" }).on_click(cx.listener(
                        |m, _, _, cx| {
                            m.retired_open = !m.retired_open;
                            cx.notify();
                        },
                    ));
                    in_column(
                        kit::section("Retired", &c)
                            .child(kit::pill(g.retired.len().to_string(), c.fg_muted))
                            .children(q.is_empty().then_some(fold)),
                        GAP,
                    )
                }
            };
            el.when(i + 1 == items.len(), |d| d.pb(px(48.))).into_any_element()
        };
        self.list.view(cx.processor(row)).into_any_element()
    }

    // What the last action did, with its Undo.
    pub fn note_el(&self, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let close = cx.listener(|m, undo: &bool, _, cx| m.act(cx, |d, cx| d.close_note(*undo, cx)));
        self.desk.note.el("memory-note", close, &c)
    }
}

fn field(icon: Svg, input: &Entity<gpui_kit::component::input::InputState>, c: &Colors) -> Div {
    kit::field(c).child(icon).child(
        div()
            .flex_1()
            .child(gpui_kit::component::input::Input::new(input).appearance(false)),
    )
}
