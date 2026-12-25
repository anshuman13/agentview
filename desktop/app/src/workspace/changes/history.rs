// The history over all refs: the graph, paged, with a search over the messages, and behind Compare the files that differ
// between two refs. A row opens its commit (commit.rs) and "← History" leads back to the same row.
// The page has the keys: ↑ and ↓ move over the commits or the files of the open one, Enter opens a commit, Page Up and Page
// Down read on, / and ⌘F search, and Escape takes one step back, at last to Source control's list.
use std::ops::Range;
use std::rc::Rc;
use std::time::Duration;

use crate::page_text::PageText;
use crate::theme::kit::Tip as _;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::component::{ElementExt, Selectable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::commit::{Shown, What};
use super::lanes::{Half, Laid, LaneRow, layout};
use super::rules::step_to;
use crate::diff::{DiffMode, DiffPane};
use crate::net::{Api, GraphCommit};
use crate::shell::FindInChat;
use crate::sidebar::parts;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{clock, day, day_start, now_ms, stamp};
use crate::workspace::files::fetch;

actions!(history, [NextRow, PrevRow, NextPage, PrevPage, OpenRow, StepBack]);

const CONTEXT: &str = "History";
// Typing in a field is left to it.
const PAGE_ONLY: &str = "History && !Input";

const PAGE: usize = 200;
// How long the typing rests before a search goes out.
const REST: Duration = Duration::from_millis(200);
const ROW_H: Pixels = px(24.);
const LANE_W: Pixels = px(12.);
const AUTHOR_W: Pixels = px(112.);
const HASH_W: Pixels = px(64.);
// Room for "22 Dec 2025".
const WHEN_W: Pixels = px(84.);
// A narrower page has the hash in the row's tooltip.
const NARROW: Pixels = px(720.);
// The branches and tags a row of a narrow page names; the rest are in its tooltip.
const NARROW_REFS: usize = 2;
// The rows Page Up and Page Down go over.
const ROWS: isize = 20;

pub fn init(cx: &mut App) {
    cx.bind_keys([
        // From a field too, where it leads to the rows.
        KeyBinding::new("down", NextRow, Some(CONTEXT)),
        KeyBinding::new("up", PrevRow, Some(PAGE_ONLY)),
        KeyBinding::new("pagedown", NextPage, Some(PAGE_ONLY)),
        KeyBinding::new("pageup", PrevPage, Some(PAGE_ONLY)),
        KeyBinding::new("enter", OpenRow, Some("History && !Input && !Control")),
        KeyBinding::new("/", FindInChat, Some(PAGE_ONLY)),
        KeyBinding::new("escape", StepBack, Some(PAGE_ONLY)),
    ]);
}

// Asks to show the changes list again.
pub struct CloseHistory;

// The commits a search found.
#[derive(Default)]
struct Found {
    commits: Vec<GraphCommit>,
    more: bool,
    at: usize,
    // The words the commits are for; none before the first answer.
    text: Option<String>,
    // The commit the search did not load from, and why.
    failed: Option<(usize, String)>,
    scroll: UniformListScrollHandle,
}

pub struct History {
    pub focus: FocusHandle,
    pub(super) api: Api,
    pub(super) chat: String,
    rows: Rc<Vec<(GraphCommit, LaneRow)>>,
    lanes: Vec<Option<String>>,
    more: bool,
    loaded: bool,
    // The row the keys act on.
    at: usize,
    // The commit the graph did not load from, and why.
    unpaged: Option<(usize, String)>,
    // An answer about the graph to an earlier request is dropped.
    asked: u64,
    scroll: UniformListScrollHandle,
    query: Entity<InputState>,
    found: Option<Found>,
    searches: u64,
    search_soon: Option<Task<()>>,
    // Enter was pressed before the commits were here.
    opens_first: bool,
    a: Entity<InputState>,
    b: Entity<InputState>,
    three: bool,
    // The fields of Compare show.
    pub(super) comparing: bool,
    note: Option<&'static str>,
    pub(super) shown: Option<Shown>,
    pub(super) reads: u64,
    pub(super) mode: DiffMode,
    pub(super) diff_pane: DiffPane,
    // Where the diff is scrolled to with word wrap off.
    pub(super) wide: ScrollHandle,
    pub(super) message_scroll: ScrollHandle,
    // The message is longer than its part of the page, and shows in full.
    pub(super) long: bool,
    pub(super) whole: bool,
    pub(super) files_scroll: ScrollHandle,
    // The width of the page.
    room: Pixels,
    _subs: Vec<Subscription>,
}

impl EventEmitter<CloseHistory> for History {}

fn is_stash(c: &GraphCommit) -> bool {
    c.refs.iter().any(|r| r.kind == "stash")
}

// The time of a commit of today, else its day.
fn when(at: i64, now: i64) -> String {
    if day_start(at) == day_start(now) {
        clock(at)
    } else {
        day(at, now)
    }
}

impl History {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut input = |hint: &'static str| cx.new(|cx| InputState::new(window, cx).placeholder(hint));
        let query = input("Search commits");
        let a = input("From: branch or hash");
        let b = input("To: HEAD when empty");
        let mut subs: Vec<Subscription> = [&a, &b]
            .into_iter()
            .map(|i| {
                cx.subscribe(i, |h, _, ev: &InputEvent, cx| {
                    if let InputEvent::PressEnter { .. } = ev {
                        h.compare(cx);
                    }
                })
            })
            .collect();
        subs.push(
            cx.subscribe_in(&query, window, |h, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::Change => h.typed(cx),
                InputEvent::PressEnter { .. } => h.enter_query(window, cx),
                _ => {}
            }),
        );
        Self {
            focus: cx.focus_handle(),
            api,
            chat: String::new(),
            rows: Rc::default(),
            lanes: Vec::new(),
            more: false,
            loaded: false,
            at: 0,
            unpaged: None,
            asked: 0,
            scroll: UniformListScrollHandle::new(),
            query,
            found: None,
            searches: 0,
            search_soon: None,
            opens_first: false,
            a,
            b,
            three: false,
            comparing: false,
            note: None,
            shown: None,
            reads: 0,
            mode: DiffMode::Inline,
            diff_pane: DiffPane::default(),
            wide: ScrollHandle::new(),
            message_scroll: ScrollHandle::new(),
            long: false,
            whole: false,
            files_scroll: ScrollHandle::new(),
            room: px(0.),
            _subs: subs,
        }
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.shown = None;
        self.found = None;
        self.search_soon = None;
        self.unpaged = None;
        self.lanes.clear();
        self.rows = Rc::default();
        self.more = false;
        self.loaded = false;
        self.at = 0;
        self.reload(cx);
    }

    // Shows the graph from its newest commit, with the keys on it.
    pub fn open(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.shown = None;
        self.comparing = false;
        self.at = 0;
        self.scroll.scroll_to_item(0, ScrollStrategy::Top);
        self.clear_search(window, cx);
        self.focus.focus(window, cx);
        self.reload(cx);
    }

    // The rows stay until the new ones are here.
    pub fn reload(&mut self, cx: &mut Context<Self>) {
        self.load_page(0, cx);
    }

    fn load_page(&mut self, skip: usize, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            return;
        }
        self.asked += 1;
        let (api, chat, asked) = (self.api.clone(), self.chat.clone(), self.asked);
        fetch(
            cx,
            move || api.graph(&chat, skip, PAGE),
            move |h, r, cx| {
                if h.asked != asked {
                    return;
                }
                match r {
                    Ok(page) => {
                        h.unpaged = None;
                        h.loaded = true;
                        h.more = page.more;
                        let on = h.rows.get(h.at).map(|r| r.0.hash.clone());
                        if skip == 0 {
                            h.lanes.clear();
                            h.rows = Rc::default();
                        }
                        h.append(page.commits);
                        if skip == 0 {
                            h.at = on.and_then(|hash| h.row_of(&hash)).unwrap_or(0);
                        }
                    }
                    Err(e) => h.unpaged = Some((skip, e.to_string())),
                }
                cx.notify();
            },
        );
    }

    fn append(&mut self, page: Vec<GraphCommit>) {
        let laid: Vec<Laid> = page
            .iter()
            .map(|c| Laid {
                hash: &c.hash,
                parents: &c.parents,
                stash: is_stash(c),
            })
            .collect();
        let (rows, lanes) = layout(&self.lanes, &laid);
        self.lanes = lanes;
        let mut all = (*self.rows).clone();
        all.extend(page.into_iter().zip(rows));
        self.rows = Rc::new(all);
    }

    // The next page of the graph or of what was found. A page has its stashes on top of its commits.
    fn load_more(&mut self, cx: &mut Context<Self>) {
        match &self.found {
            Some(f) => self.search(f.commits.len(), cx),
            None => self.load_page(self.rows.iter().filter(|r| !is_stash(&r.0)).count(), cx),
        }
    }

    fn row_of(&self, hash: &str) -> Option<usize> {
        self.rows.iter().position(|r| r.0.hash == hash)
    }

    // The words in the search field changed.
    fn typed(&mut self, cx: &mut Context<Self>) {
        self.searches += 1;
        if self.query.read(cx).value().trim().is_empty() {
            self.found = None;
            self.search_soon = None;
            return cx.notify();
        }
        self.found.get_or_insert_default();
        self.search_soon = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(REST).await;
            let _ = this.update(cx, |h, cx| h.search(0, cx));
        }));
        cx.notify();
    }

    fn search(&mut self, skip: usize, cx: &mut Context<Self>) {
        let text = self.query.read(cx).value().trim().to_owned();
        if text.is_empty() || self.chat.is_empty() {
            return;
        }
        self.searches += 1;
        let (api, chat, asked) = (self.api.clone(), self.chat.clone(), self.searches);
        let q = text.clone();
        fetch(
            cx,
            move || api.search_commits(&chat, &q, skip, PAGE),
            move |h, r, cx| {
                let Some(f) = h.found.as_mut().filter(|_| h.searches == asked) else {
                    return;
                };
                match r {
                    Ok(page) => {
                        if skip == 0 {
                            f.commits.clear();
                            f.at = 0;
                            f.scroll.scroll_to_item(0, ScrollStrategy::Top);
                        }
                        f.commits.extend(page.commits);
                        f.more = page.more;
                        f.text = Some(text);
                        f.failed = None;
                    }
                    Err(e) => f.failed = Some((skip, e.to_string())),
                }
                if std::mem::take(&mut h.opens_first) {
                    h.open_row(cx);
                }
                cx.notify();
            },
        );
    }

    // Enter opens the first commit found, also when it is pressed before the answer is here.
    fn enter_query(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.query.read(cx).value().trim().to_owned();
        if typed.is_empty() {
            return;
        }
        self.focus.focus(window, cx);
        // The last letters may not have been told yet.
        let found = self.found.as_ref().and_then(|f| f.text.as_ref());
        if found == Some(&typed) {
            self.open_row(cx);
        } else {
            self.opens_first = true;
        }
    }

    fn clear_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.found = None;
        self.search_soon = None;
        self.searches += 1;
        self.opens_first = false;
        self.query.update(cx, |q, cx| q.set_value("", window, cx));
    }

    fn focus_search(&mut self, _: &FindInChat, window: &mut Window, cx: &mut Context<Self>) {
        self.leave_shown();
        self.opens_first = false;
        self.query.update(cx, |q, cx| {
            q.focus(window, cx);
            q.select_all(window, cx);
        });
        cx.notify();
    }

    fn compare(&mut self, cx: &mut Context<Self>) {
        let a = self.a.read(cx).value().trim().to_owned();
        let b = match self.b.read(cx).value().trim() {
            "" => "HEAD".to_owned(),
            b => b.to_owned(),
        };
        if a.is_empty() {
            self.note = Some("Type a branch, tag or hash to compare from");
            return cx.notify();
        }
        self.note = None;
        let three = self.three;
        self.show(What::Range { a, b, three }, None, cx);
    }

    fn toggle_compare(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.comparing = !self.comparing;
        self.note = None;
        if self.comparing {
            self.a.update(cx, |a, cx| a.focus(window, cx));
        } else {
            self.focus.focus(window, cx);
        }
        cx.notify();
    }

    // What the commit changed against its first parent, with `file` open.
    pub fn show_commit(&mut self, c: &GraphCommit, file: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        self.comparing = false;
        self.focus.focus(window, cx);
        self.show(What::Commit(c.clone()), file, cx);
    }

    pub fn show_range(&mut self, from: &str, to: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.a.update(cx, |s, cx| s.set_value(from.to_owned(), window, cx));
        self.b.update(cx, |s, cx| s.set_value(to.to_owned(), window, cx));
        self.three = false;
        self.focus.focus(window, cx);
        self.compare(cx);
    }

    // How many rows the list has, with "Load more", and the one the keys act on.
    fn list(&self) -> (usize, usize) {
        match &self.found {
            Some(f) => (f.commits.len() + usize::from(f.more), f.at),
            None => (self.rows.len() + usize::from(self.more), self.at),
        }
    }

    fn set_at(&mut self, i: usize) {
        let (at, scroll) = match &mut self.found {
            Some(f) => (&mut f.at, &f.scroll),
            None => (&mut self.at, &self.scroll),
        };
        *at = i;
        scroll.scroll_to_item(i, ScrollStrategy::Nearest);
    }

    fn is_typing(&self, window: &Window, cx: &App) -> bool {
        let fields = [&self.query, &self.a, &self.b];
        fields.into_iter().any(|i| i.focus_handle(cx).is_focused(window))
    }

    fn step(&mut self, by: isize, window: &mut Window, cx: &mut Context<Self>) {
        let typing = self.is_typing(window, cx);
        self.focus.focus(window, cx);
        if typing {
            return cx.notify();
        }
        if self.shown.is_some() {
            return self.step_file(by, cx);
        }
        let (n, at) = self.list();
        if let Some(next) = step_to(n, Some(at), by) {
            self.set_at(next);
        }
        cx.notify();
    }

    fn page(&mut self, down: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.shown.is_some() {
            self.read_on(down, cx);
        } else {
            self.step(if down { ROWS } else { -ROWS }, window, cx);
        }
    }

    // Opens the commit the keys are on, or loads more on the last row.
    fn open_row(&mut self, cx: &mut Context<Self>) {
        if self.shown.is_some() {
            return;
        }
        let (n, at) = self.list();
        let commit = match &self.found {
            Some(f) => f.commits.get(at).cloned(),
            None => self.rows.get(at).map(|r| r.0.clone()),
        };
        match commit {
            Some(c) => self.show(What::Commit(c), None, cx),
            None if at < n => self.load_more(cx),
            None => {}
        }
    }

    // Back to the list, on the row of the commit that was open.
    fn leave_shown(&mut self) {
        let Some(s) = self.shown.take() else { return };
        self.reads += 1;
        if let (What::Commit(c), None) = (&s.what, &self.found)
            && let Some(i) = self.row_of(&c.hash)
        {
            self.at = i;
        }
        let (_, at) = self.list();
        self.set_at(at);
    }

    fn step_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typing = self.is_typing(window, cx);
        self.focus.focus(window, cx);
        if self.comparing {
            self.comparing = false;
            self.note = None;
        } else if self.shown.is_some() {
            self.leave_shown();
        } else if self.found.is_some() {
            self.clear_search(window, cx);
        } else if !typing {
            cx.emit(CloseHistory);
        }
        cx.notify();
    }

    fn failed_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let (what, skip, why) = match (&self.found, &self.unpaged) {
            (Some(f), _) => {
                let (skip, why) = f.failed.as_ref()?;
                ("search the commits", *skip, why)
            }
            (None, Some((0, why))) => ("load the history", 0, why),
            (None, Some((skip, why))) => ("load more of the history", *skip, why),
            _ => return None,
        };
        let retry = kit::button("history-retry", "Retry", c).on_click(cx.listener(move |h, _, _, cx| {
            if h.found.is_some() {
                h.search(skip, cx);
            } else {
                h.load_page(skip, cx);
            }
        }));
        let line = kit::failed(format!("Could not {what}: {why}"), Some(retry), c);
        Some(line.w_auto().flex_none().m(tokens::SPACE_8))
    }
}

impl History {
    fn commit_row(&self, i: usize, keys: bool, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let (_, at) = self.list();
        let row = div()
            .id(("commit", i))
            .relative()
            .flex()
            .w_full()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(ROW_H)
            .px(tokens::SPACE_12)
            .whitespace_nowrap()
            .overflow_hidden()
            .cursor_pointer()
            .map(|d| {
                if i == at {
                    kit::picked(d, keys, c)
                } else {
                    d.hover(|d| d.bg(c.list_hover))
                }
            })
            .on_click(cx.listener(move |h, _, window, cx| {
                h.focus.focus(window, cx);
                h.set_at(i);
                h.open_row(cx);
            }));
        let (commit, lanes) = match &self.found {
            Some(f) => (f.commits.get(i), None),
            None => {
                let row = self.rows.get(i);
                (row.map(|r| &r.0), row.map(|r| lanes_el(r.1.clone(), c)))
            }
        };
        let Some(commit) = commit else {
            return row.text_color(c.fg_muted).child("Load more").into_any_element();
        };
        let narrow = self.room < NARROW;
        let chip = |name: String, tone: Hsla| {
            div()
                .min_w_0()
                .px(tokens::SPACE_4)
                .rounded(tokens::R_ROW)
                .border_1()
                .border_color(c.border_strong)
                .overflow_hidden()
                .text_ellipsis()
                .text_size(tokens::TEXT_META)
                .text_color(tone)
                .child(name)
        };
        let names = commit.refs.len();
        let most = if narrow { NARROW_REFS.min(names) } else { names };
        let refs = commit.refs[..most]
            .iter()
            .map(|r| chip(r.name.clone(), if r.kind == "head" { c.accent } else { c.fg_muted }));
        let rest = (names > most).then(|| chip(format!("+{}", names - most), c.fg_muted).flex_none());
        let hash: String = commit.hash.chars().take(7).collect();
        let (at_ms, now) = (commit.at as i64, now_ms());
        let title = div().flex_1().min_w_0().text_color(c.fg_strong);
        row.children(lanes)
            .when(!commit.refs.is_empty(), |d| {
                d.child(
                    div()
                        .flex()
                        .flex_none()
                        .max_w(relative(0.35))
                        .gap(tokens::SPACE_4)
                        .overflow_hidden()
                        .children(refs)
                        .children(rest),
                )
            })
            .child(if narrow {
                let subject = commit.subject.clone();
                title.overflow_hidden().text_ellipsis().child(subject)
            } else {
                title.child(kit::cut(commit.subject.clone()))
            })
            .child(
                kit::meta(commit.author.clone(), c.fg_muted)
                    .w(AUTHOR_W)
                    .when(narrow, |d| d.w_auto().max_w(AUTHOR_W)),
            )
            .when(!narrow, |d| {
                d.child(
                    div()
                        .flex_none()
                        .w(HASH_W)
                        .font_family(tokens::FONT_CODE)
                        .text_color(c.fg_muted)
                        .child(hash.clone()),
                )
            })
            .child(kit::meta(when(at_ms, now), c.fg_muted).w(WHEN_W).text_right())
            .when(narrow, |d| {
                let whole = format!("{} · {} · {hash}", commit.author, stamp(at_ms, now));
                let mut lines = vec![commit.subject.clone(), whole];
                if names > 0 {
                    let all: Vec<&str> = commit.refs.iter().map(|r| r.name.as_str()).collect();
                    lines.push(all.join(", "));
                }
                d.tip(lines.join("\n"))
            })
            .into_any_element()
    }

    fn list_el(&self, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let (n, _) = self.list();
        let (id, scroll, ready, failed) = match &self.found {
            Some(f) => ("found", &f.scroll, f.text.is_some(), f.failed.is_some()),
            None => ("graph", &self.scroll, self.loaded, self.unpaged.is_some()),
        };
        if n > 0 {
            let rows = cx.processor(move |h: &mut Self, range: Range<usize>, window, cx| {
                let keys = h.focus.is_focused(window);
                range.map(|i| h.commit_row(i, keys, &c, cx)).collect()
            });
            return uniform_list(id, n, rows)
                .track_scroll(scroll)
                .size_full()
                .into_any_element();
        }
        // The line above says why.
        if failed {
            return div().into_any_element();
        }
        let page = div().p(tokens::SPACE_16);
        if !ready {
            return page.child(kit::loading((id, 0usize), 8)).into_any_element();
        }
        let text = self.found.as_ref().and_then(|f| f.text.as_ref());
        let empty = match text {
            Some(text) => kit::empty_state(
                "search",
                "No commits found",
                format!("Nothing matches “{text}”. You can also search with author:name, file:name or sha:hash."),
                &c,
            ),
            None => kit::empty_state("history", "No commits yet", "The commits of this folder show here.", &c),
        };
        page.child(empty).into_any_element()
    }

    fn head_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let is_commit = self.shown.as_ref().is_some_and(|s| s.heading().is_none());
        let head = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_12)
            .h(tokens::H_HEADER)
            .border_b_1()
            .border_color(c.border);
        let head = match &self.shown {
            Some(s) => head
                .child(
                    quiet("history-back", "← History", c)
                        .tip("Back to the commits (Escape)")
                        .on_click(cx.listener(|h, _, window, cx| {
                            h.focus.focus(window, cx);
                            h.comparing = false;
                            h.leave_shown();
                            cx.notify();
                        })),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_color(c.fg_muted)
                        .children(s.heading().map(kit::cut)),
                )
                .child(self.mode_el(cx)),
            None => head
                .child(
                    div()
                        .flex_none()
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(c.fg_strong)
                        .child("History"),
                )
                .child(
                    div().flex_1().min_w_0().child(
                        kit::search(&self.query, c)
                            .h(tokens::H_NAV)
                            .max_w(px(360.))
                            .px(tokens::SPACE_8),
                    ),
                ),
        };
        head.when(!is_commit, |d| {
            let label = if self.comparing { "Cancel" } else { "Compare" };
            d.child(
                quiet("history-compare", label, c)
                    .tab_index(0)
                    .key_context(keys::CONTROL)
                    .focus_visible({
                        let focus = c.focus;
                        move |d| d.border_color(focus)
                    })
                    .on_click(cx.listener(|h, _, window, cx| h.toggle_compare(window, cx))),
            )
        })
        .when(self.shown.is_none(), |d| {
            d.child(
                parts::act("history-reload", "refresh", c)
                    .tip("Refresh")
                    .on_click(cx.listener(|h, _, _, cx| h.reload(cx))),
            )
        })
        .child(
            parts::act("history-close", "close", c)
                .tip("Close")
                .on_click(cx.listener(|_, _, _, cx| cx.emit(CloseHistory))),
        )
    }

    fn compare_el(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        div()
            .flex()
            .flex_none()
            .flex_wrap()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_12)
            .py(tokens::SPACE_8)
            .border_b_1()
            .border_color(c.border)
            .child(div().flex_1().min_w(px(160.)).child(Input::new(&self.a).small()))
            .child(div().flex_1().min_w(px(160.)).child(Input::new(&self.b).small()))
            .child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .key_context(keys::CONTROL)
                    .child(
                        Button::new("compare-three")
                            .label("Merge base")
                            .small()
                            .ghost()
                            .selected(self.three)
                            .when(self.three, |b| b.bg(c.list_selected).text_color(c.accent))
                            .tooltip("Compare from the refs' merge base (three dots)")
                            .on_click(cx.listener(|h, _, _, cx| {
                                h.three = !h.three;
                                cx.notify();
                            })),
                    )
                    .child(
                        Button::new("compare-run")
                            .label("Compare")
                            .small()
                            .tooltip("WORKTREE in To stands for the files on disk")
                            .on_click(cx.listener(|h, _, _, cx| h.compare(cx))),
                    ),
            )
            .children(self.note.map(|n| {
                div()
                    .w_full()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(n)
            }))
    }

    // What a chat reads of it: the open commit, else the commits.
    pub fn page_text(&self) -> PageText {
        let page = PageText::new("History");
        if let Some(open) = &self.shown {
            return open.page_text(page);
        }
        let commit = |c: &GraphCommit| format!("{} {} by {}", c.hash, c.subject, c.author);
        match &self.found {
            Some(f) => page.list("Found commits", f.commits.iter().map(commit)),
            None => page.list("Commits", self.rows.iter().map(|(c, _)| commit(c))),
        }
    }

    pub fn bridge_state(&self) -> serde_json::Value {
        serde_json::json!({
            "commits": self.rows.len(),
            "at": self.list().1,
            "found": self.found.as_ref().map(|f| f.commits.iter().map(|c| &c.subject).collect::<Vec<_>>()),
            "shown": self.shown.as_ref().map(Shown::bridge_state),
            "comparing": self.comparing,
            "unpaged": self.unpaged.as_ref().map(|(_, why)| why),
        })
    }
}

// The height of the header's controls.
fn quiet(id: &'static str, label: &'static str, c: &Colors) -> Stateful<Div> {
    kit::button(id, label, c).h(px(24.)).px(tokens::SPACE_8)
}

fn lanes_el(row: LaneRow, c: &Colors) -> impl IntoElement {
    let colors = [c.hue_blue, c.ok, c.hue_amber, c.hue_violet, c.hue_teal];
    let tone = move |n: usize| colors[n % colors.len()];
    let width = row.width;
    canvas(
        |_, _, _| {},
        move |b, _, window, _| {
            let x = |lane: usize| b.origin.x + LANE_W * (lane as f32 + 0.5);
            let (top, mid, bottom) = (b.origin.y, b.origin.y + ROW_H / 2., b.origin.y + ROW_H);
            for l in &row.lines {
                let (y0, y1) = if l.half == Half::Top { (top, mid) } else { (mid, bottom) };
                let mut p = PathBuilder::stroke(px(1.5));
                p.move_to(point(x(l.from), y0));
                p.line_to(point(x(l.to), y1));
                if let Ok(path) = p.build() {
                    window.paint_path(path, tone(l.tone));
                }
            }
            let r = px(4.);
            let dot = Bounds::new(point(x(row.lane) - r, mid - r), size(r * 2., r * 2.));
            window.paint_quad(fill(dot, tone(row.lane)).corner_radii(r));
        },
    )
    .flex_none()
    .w(LANE_W * width as f32)
    .h(ROW_H)
}

impl Render for History {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // The fields went away with the answer to a comparison.
        if !self.comparing
            && [&self.a, &self.b]
                .into_iter()
                .any(|i| i.focus_handle(cx).is_focused(window))
        {
            self.focus.focus(window, cx);
        }
        let c = Theme::of(cx).c;
        let failed = if self.shown.is_none() {
            self.failed_el(&c, cx)
        } else {
            None
        };
        let body = match &self.shown {
            Some(s) => self.shown_el(s, window, cx).into_any_element(),
            None => self.list_el(cx),
        };
        let me = cx.entity().downgrade();
        div()
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|h, _: &NextRow, window, cx| h.step(1, window, cx)))
            .on_action(cx.listener(|h, _: &PrevRow, window, cx| h.step(-1, window, cx)))
            .on_action(cx.listener(|h, _: &NextPage, window, cx| h.page(true, window, cx)))
            .on_action(cx.listener(|h, _: &PrevPage, window, cx| h.page(false, window, cx)))
            .on_action(cx.listener(|h, _: &OpenRow, _, cx| h.open_row(cx)))
            .on_action(cx.listener(Self::focus_search))
            .on_action(cx.listener(|h, _: &StepBack, window, cx| h.step_back(window, cx)))
            .on_action(cx.listener(|h, _: &Escape, window, cx| h.step_back(window, cx)))
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .on_prepaint(move |b, window, cx| {
                let room = b.size.width;
                let me = me.clone();
                window.defer(cx, move |_, cx| {
                    let _ = me.update(cx, |h, cx| {
                        if h.room != room {
                            h.room = room;
                            cx.notify();
                        }
                    });
                });
            })
            .child(self.head_el(&c, cx))
            .when(self.comparing, |d| d.child(self.compare_el(&c, cx)))
            .children(failed)
            .child(div().flex_1().min_h_0().child(body))
    }
}
