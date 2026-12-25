// ⇧⌘F: search across the chat folder's files with case, word and regex options and include/exclude globs, results
// grouped by file; a result opens its file at the line. Replace writes the shown matches of one file or of all, and Undo
// puts the files back.
use std::collections::HashSet;
use std::time::Duration;

use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{CHANGED, HITS, OpenFile, SearchInput, Written, fetch, hit_text, replace_lines, search_regex, written};
use crate::net::{Api, Saved, SearchHit, SearchQuery};
use crate::page_text::PageText;
use crate::shell::FindInChat;
use crate::sidebar::parts;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, file_icon, icons, keys, kit, tokens};

#[cfg(test)]
#[path = "search_tests.rs"]
mod tests;

// Files were written by a replace, so a shown file reads itself again.
pub struct FilesChanged;

// A line about files written, and those its Undo puts back; none left, no Undo.
struct Outcome {
    text: String,
    wrote: Vec<Written>,
}

pub struct Search {
    api: Api,
    chat: String,
    q: Entity<InputState>,
    replace: Entity<InputState>,
    include: Entity<InputState>,
    exclude: Entity<InputState>,
    case: bool,
    word: bool,
    regex: bool,
    // The Replace field behind the chevron, the include and exclude globs behind the ellipsis.
    show_replace: bool,
    show_details: bool,
    pub hits: Vec<SearchHit>,
    more: bool,
    note: Option<String>,
    // Why the last search did not answer; the hits before it stay.
    failed: Option<String>,
    // What the last replace or its Undo did.
    outcome: Option<Outcome>,
    // The words and choices that gave the hits on screen.
    shown: SearchQuery,
    searching: bool,
    // A replace or its Undo is running.
    writing: bool,
    // A search answered for the shown query, so no hits means no results.
    searched: bool,
    // The files whose hits are folded away.
    folded: HashSet<String>,
    // Bumped per search, so a slow reply to an older query is dropped.
    run: u64,
    pending: Option<Task<()>>,
    scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl Search {
    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> String {
        let hits = self
            .hits
            .iter()
            .map(|h| format!("{}:{} {}", h.path, h.line, h.text.trim()));
        PageText::new("Search")
            .fact("Search in files", self.q.read(cx).value())
            .list("Found", hits)
            .text
    }
}

impl EventEmitter<OpenFile> for Search {}
impl EventEmitter<FilesChanged> for Search {}

impl Search {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut input =
            |p: &'static str, cx: &mut Context<Self>| cx.new(|cx| InputState::new(window, cx).placeholder(p));
        let q = input("Search", cx);
        let replace = input("Replace", cx);
        let include = input("files to include", cx);
        let exclude = input("files to exclude", cx);
        let mut subs: Vec<_> = [&q, &include, &exclude]
            .into_iter()
            .map(|i| {
                cx.subscribe(i, |s, _, ev: &InputEvent, cx| match ev {
                    InputEvent::Change => s.later(cx),
                    InputEvent::PressEnter { .. } => s.search(cx),
                    _ => {}
                })
            })
            .collect();
        subs.push(cx.subscribe(&replace, |s, _, ev: &InputEvent, cx| {
            if let InputEvent::PressEnter { secondary: true, .. } = ev {
                s.replace(None, cx);
            }
        }));
        Self {
            api,
            chat: String::new(),
            q,
            replace,
            include,
            exclude,
            case: false,
            word: false,
            regex: false,
            show_replace: false,
            show_details: false,
            hits: vec![],
            more: false,
            note: None,
            failed: None,
            outcome: None,
            shown: SearchQuery::default(),
            searching: false,
            writing: false,
            searched: false,
            folded: HashSet::new(),
            run: 0,
            pending: None,
            scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.folded.clear();
        self.outcome = None;
        self.writing = false;
        self.search(cx);
    }

    pub fn open_replace(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.show_replace = true;
        self.focus(window, cx);
        cx.notify();
    }

    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.q.update(cx, |i, cx| {
            i.focus(window, cx);
            i.select_all(window, cx);
        });
    }

    pub fn field(&self, cx: &App) -> FocusHandle {
        self.q.focus_handle(cx)
    }

    // Escape on a result goes back to the field.
    fn key(&mut self, ev: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if ev.keystroke.key == "escape" && !self.field(cx).is_focused(window) {
            self.q.update(cx, |i, cx| i.focus(window, cx));
            cx.stop_propagation();
        }
    }

    fn query(&self, cx: &App) -> SearchQuery {
        let q = self.q.read(cx).value();
        SearchQuery {
            // As the server does.
            q: if self.regex { &q[..] } else { q.trim() }.to_owned(),
            case: self.case,
            word: self.word,
            regex: self.regex,
            include: self.include.read(cx).value().to_string(),
            exclude: self.exclude.read(cx).value().to_string(),
        }
    }

    // Other words are typed: a line with Undo stays, one without has been read.
    fn asked(&mut self, cx: &mut Context<Self>) {
        self.outcome.take_if(|o| o.wrote.is_empty() && !self.writing);
        cx.notify();
    }

    fn later(&mut self, cx: &mut Context<Self>) {
        self.asked(cx);
        self.pending = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(300)).await;
            let _ = this.update(cx, |s, cx| s.search(cx));
        }));
    }

    pub fn search(&mut self, cx: &mut Context<Self>) {
        self.pending = None;
        self.run += 1;
        let query = self.query(cx);
        if self.chat.is_empty() || query.q.trim().len() < 2 {
            self.hits.clear();
            self.more = false;
            self.note = None;
            self.failed = None;
            self.searched = false;
            self.searching = false;
            cx.notify();
            return;
        }
        self.searching = true;
        cx.notify();
        let asked = query.clone();
        let (api, chat, run) = (self.api.clone(), self.chat.clone(), self.run);
        fetch(
            cx,
            move || api.search(&chat, &query),
            move |s, r, cx| {
                if s.run != run {
                    return;
                }
                s.searching = false;
                s.failed = None;
                match r {
                    Ok(r) => {
                        s.note = r.error;
                        s.shown = asked;
                        s.searched = true;
                        s.hits = r.hits;
                        s.more = r.more;
                    }
                    Err(e) => {
                        s.note = None;
                        s.failed = Some(format!("Could not search the files: {e}"));
                    }
                }
                cx.notify();
            },
        );
    }

    fn toggle(&mut self, which: u8, cx: &mut Context<Self>) {
        let flag = match which {
            0 => &mut self.case,
            1 => &mut self.word,
            _ => &mut self.regex,
        };
        *flag = !*flag;
        self.asked(cx);
        self.search(cx);
    }

    // The hits on screen are those of the words in the field, and no file is being written.
    fn can_replace(&self) -> bool {
        let waits = self.pending.is_some() || self.searching || self.writing;
        !waits && self.failed.is_none() && !self.hits.is_empty()
    }

    // Replaces the shown matches in `only` or in every file with results; a file changed on disk since is skipped.
    fn replace(&mut self, only: Option<String>, cx: &mut Context<Self>) {
        if !self.can_replace() {
            return;
        }
        let q = self.shown.clone();
        let by = self.replace.read(cx).value().to_string();
        let input = SearchInput {
            q: &q.q,
            replace: &by,
            case: q.case,
            word: q.word,
            regex: q.regex,
        };
        let re = match search_regex(&input) {
            Ok(re) => re,
            Err(e) => {
                self.note = Some(e);
                cx.notify();
                return;
            }
        };
        let mut targets: Vec<(String, Vec<usize>)> = vec![];
        for h in self.hits.iter().filter(|h| only.as_ref().is_none_or(|p| *p == h.path)) {
            match targets.last_mut() {
                Some((p, lines)) if *p == h.path => lines.push(h.line),
                _ => targets.push((h.path.clone(), vec![h.line])),
            }
        }
        let (api, chat, regex) = (self.api.clone(), self.chat.clone(), q.regex);
        self.outcome = None;
        self.write(cx, move || {
            let (mut wrote, mut failed) = (vec![], vec![]);
            for (path, lines) in targets {
                let done = api.read_file(&chat, &path).and_then(|f| {
                    let after = replace_lines(&f.content, &re, &by, regex, Some(&lines));
                    if after == f.content {
                        return Ok(None);
                    }
                    match api.write_file(&chat, &path, &after, f.mtime, false)? {
                        Saved::Done(_) => Ok(Some((f.content, after))),
                        Saved::Conflict => Err(CHANGED.into()),
                    }
                });
                match done {
                    Ok(Some((before, after))) => wrote.push(Written { path, before, after }),
                    Ok(None) => {}
                    Err(e) => failed.push((path, e.to_string())),
                }
            }
            let text = written("Replaced", wrote.len(), &failed);
            Outcome { text, wrote }
        });
    }

    // Puts back each file the last replace wrote and nobody changed since.
    pub fn undo(&mut self, cx: &mut Context<Self>) {
        let Some(outcome) = self.outcome.as_mut().filter(|_| !self.writing) else {
            return;
        };
        let files = std::mem::take(&mut outcome.wrote);
        if files.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        self.write(cx, move || {
            let (mut done, mut failed, mut left) = (0, vec![], vec![]);
            for w in files {
                let put = api.read_file(&chat, &w.path).and_then(|f| {
                    if f.content == w.before {
                        return Ok(true);
                    }
                    if f.content != w.after {
                        return Ok(false);
                    }
                    let saved = api.write_file(&chat, &w.path, &w.before, f.mtime, false)?;
                    Ok(saved != Saved::Conflict)
                });
                match put {
                    Ok(true) => done += 1,
                    Ok(false) => failed.push((w.path, CHANGED.to_owned())),
                    // The server did not answer, so Undo can be tried again.
                    Err(e) => {
                        failed.push((w.path.clone(), e.to_string()));
                        left.push(w);
                    }
                }
            }
            let text = written("Undone", done, &failed);
            Outcome { text, wrote: left }
        });
    }

    // Runs `work` on the files, then says what it did and searches again.
    fn write(&mut self, cx: &mut Context<Self>, work: impl FnOnce() -> Outcome + Send + 'static) {
        self.writing = true;
        cx.notify();
        let chat = self.chat.clone();
        fetch(cx, work, move |s, outcome, cx| {
            if s.chat != chat {
                return;
            }
            s.writing = false;
            s.outcome = Some(outcome);
            cx.emit(FilesChanged);
            s.search(cx);
        });
    }
}

impl Render for Search {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let icon = |name: &str, color: Hsla| {
            svg()
                .path(icons::path(name))
                .size(px(16.))
                .flex_none()
                .text_color(color)
        };
        let tool = |id: &'static str, name: &'static str, on: bool| {
            div()
                .id(id)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(20.))
                .rounded(tokens::R_ROW)
                .cursor_pointer()
                .when(on, |d| d.bg(c.accent).text_color(c.on_primary))
                .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
                .child(icon(name, if on { c.on_primary } else { c.fg }))
        };
        let flag =
            |id: &'static str, name: &'static str, tip: &'static str, on: bool, which: u8, cx: &mut Context<Self>| {
                tool(id, name, on)
                    .tip(tip)
                    .on_click(cx.listener(move |s, _, _, cx| s.toggle(which, cx)))
            };
        let toggles = div()
            .flex()
            .gap(px(2.))
            .child(flag("case", "case-sensitive", "Match case", self.case, 0, cx))
            .child(flag("word", "whole-word", "Whole word", self.word, 1, cx))
            .child(flag("regex", "regex", "Regular expression", self.regex, 2, cx));
        let ready = self.can_replace();
        let removes = self.replace.read(cx).value().is_empty();
        let swap = |id: &'static str, all: bool| {
            let tip = match (removes, all) {
                (false, true) => "Replace in all files",
                (false, false) => "Replace in this file",
                (true, true) => "Remove from all files",
                (true, false) => "Remove from this file",
            };
            if ready {
                tool(id, "replace-all", false).tip(tip)
            } else {
                let still = div().id(id).flex_none().p(px(2.)).opacity(0.4);
                still.child(icon("replace-all", c.fg)).tip(tip)
            }
        };
        let mark = HighlightStyle {
            background_color: Some(c.selection),
            ..Default::default()
        };
        let mut groups: Vec<AnyElement> = vec![];
        let mut last: Option<&str> = None;
        for (i, h) in self.hits.iter().enumerate() {
            if last != Some(h.path.as_str()) {
                last = Some(&h.path);
                let path = h.path.clone();
                let (dir, name) = h.path.rsplit_once('/').unwrap_or(("", &h.path));
                let count = self.hits.iter().filter(|x| x.path == h.path).count();
                let (fold, open) = (h.path.clone(), !self.folded.contains(&h.path));
                let head = div()
                    .id(("hit-file", i))
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .h(tokens::H_TREE)
                    .px(tokens::SPACE_12)
                    .whitespace_nowrap()
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .on_click(cx.listener(move |s, _, _, cx| {
                        if !s.folded.remove(&fold) {
                            s.folded.insert(fold.clone());
                        }
                        cx.notify();
                    }))
                    .child(icon(if open { "chevron-down" } else { "chevron-right" }, c.fg))
                    .child(file_icon::icon(name, false, false))
                    .child(div().flex_none().text_color(c.fg).child(name.to_owned()))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .overflow_hidden()
                            .text_ellipsis()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(dir.to_owned()),
                    )
                    .when(self.show_replace, |d| {
                        d.child(swap("replace-file", false).on_click(cx.listener(move |s, _, _, cx| {
                            cx.stop_propagation();
                            s.replace(Some(path.clone()), cx)
                        })))
                    })
                    .child(parts::count_pill(count, &c));
                // A folded file is a row the arrows stop at, an open one has its hits.
                groups.push(if open { head } else { kit::stop(head, &c, cx) }.into_any_element());
            }
            if self.folded.contains(&h.path) {
                continue;
            }
            let (path, line) = (h.path.clone(), Some(h.line));
            let (text, found) = hit_text(&h.text, &h.ranges);
            groups.push(
                kit::stop(div().id(("hit", i)), &c, cx)
                    .flex()
                    .flex_none()
                    .gap(tokens::SPACE_8)
                    .pl(px(48.))
                    .pr(tokens::SPACE_12)
                    .h(tokens::H_TREE)
                    .items_center()
                    .whitespace_nowrap()
                    .overflow_hidden()
                    .cursor_pointer()
                    .hover(|d| d.bg(c.list_hover))
                    .child(StyledText::new(text).with_highlights(found.into_iter().map(|r| (r, mark))))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(OpenFile {
                            path: path.clone(),
                            line,
                        })
                    }))
                    .into_any_element(),
            );
        }
        let files = self
            .hits
            .iter()
            .map(|h| &h.path)
            .collect::<std::collections::HashSet<_>>()
            .len();
        let summary = match (self.hits.len(), self.more) {
            (0, _) => (self.searched && self.note.is_none() && self.failed.is_none()).then(|| "No results".to_owned()),
            (n, more) => Some(format!(
                "{n}{} {} in {files} {}",
                if more { "+" } else { "" },
                if n == 1 { "result" } else { "results" },
                if files == 1 { "file" } else { "files" },
            )),
        };
        let form =
            div()
                .flex()
                .gap(px(2.))
                .pl(tokens::SPACE_4)
                .pr(tokens::SPACE_12)
                .child(
                    tool(
                        "toggle-replace",
                        if self.show_replace {
                            "chevron-down"
                        } else {
                            "chevron-right"
                        },
                        false,
                    )
                    .h_auto()
                    .tip(if self.show_replace {
                        "Hide replace"
                    } else {
                        "Show replace"
                    })
                    .on_click(cx.listener(|s, _, _, cx| {
                        s.show_replace = !s.show_replace;
                        cx.notify();
                    })),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .flex_1()
                        .min_w_0()
                        .gap(tokens::SPACE_4)
                        .child(Input::new(&self.q).small().suffix(toggles))
                        .when(self.show_replace, |d| {
                            d.child(Input::new(&self.replace).small().suffix(
                                swap("replace-all", true).on_click(cx.listener(|s, _, _, cx| s.replace(None, cx))),
                            ))
                        }),
                );
        keys::over(div(), HITS, Some(&self.scroll))
            .on_key_down(cx.listener(Self::key))
            // ⌘F and / while the keys are in this pane.
            .on_action(cx.listener(|s, _: &FindInChat, window, cx| s.focus(window, cx)))
            .flex()
            .flex_col()
            .size_full()
            .gap(tokens::SPACE_4)
            .text_size(tokens::TEXT_BODY)
            .child(
                parts::title("Search", &c).child(div().flex_1()).child(
                    tool("details", "ellipsis", self.show_details)
                        .tip("Files to include and exclude")
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.show_details = !s.show_details;
                            cx.notify();
                        })),
                ),
            )
            .child(form)
            .when(self.show_details, |d| {
                d.child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_4)
                        .pl(px(26.))
                        .pr(tokens::SPACE_12)
                        .child(
                            div()
                                .text_size(tokens::TEXT_META)
                                .text_color(c.fg_muted)
                                .child("files to include"),
                        )
                        .child(Input::new(&self.include).small())
                        .child(
                            div()
                                .text_size(tokens::TEXT_META)
                                .text_color(c.fg_muted)
                                .child("files to exclude"),
                        )
                        .child(Input::new(&self.exclude).small()),
                )
            })
            .children(
                self.note
                    .clone()
                    .map(|n| div().px(tokens::SPACE_12).text_color(c.fg_muted).child(n)),
            )
            .children(self.outcome.as_ref().map(|o| {
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_12)
                    .text_color(c.fg_muted)
                    .child(div().flex_1().min_w_0().child(o.text.clone()))
                    .when(!o.wrote.is_empty(), |d| {
                        d.child(kit::button("search-undo", "Undo", &c).on_click(cx.listener(|s, _, _, cx| s.undo(cx))))
                    })
            }))
            .children(self.failed.clone().map(|e| {
                let retry = kit::button("search-retry", "Retry", &c).on_click(cx.listener(|s, _, _, cx| s.search(cx)));
                kit::failed(e, Some(retry), &c).flex_none().mx(tokens::SPACE_8)
            }))
            .children(summary.map(|s| {
                div()
                    .px(tokens::SPACE_12)
                    .text_size(tokens::TEXT_META)
                    .text_color(c.fg_muted)
                    .child(s)
            }))
            .child(
                div()
                    .id("search-hits")
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(&self.scroll)
                    .children(groups),
            )
    }
}
