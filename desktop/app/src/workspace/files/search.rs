// ⇧⌘F: search across the chat folder's files with case, word and regex options and include/exclude globs, results
// grouped by file; a result opens its file at the line. Replace writes the shown matches of one file or of all.
use std::collections::HashSet;
use std::time::Duration;

use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{HITS, OpenFile, SearchInput, fetch, replace_lines, replaced, search_regex};
use crate::net::{Api, Saved, SearchHit, SearchQuery};
use crate::shell::FindInChat;
use crate::sidebar::parts;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, file_icon, icons, keys, kit, tokens};

// Files were written by a replace, so a shown file reads itself again.
pub struct FilesChanged;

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
    // A replace's outcome, shown with the search that follows it.
    outcome: Option<String>,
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
        let subs = [&q, &include, &exclude]
            .into_iter()
            .map(|i| {
                cx.subscribe(i, |s, _, ev: &InputEvent, cx| match ev {
                    InputEvent::Change => s.later(cx),
                    InputEvent::PressEnter { .. } => s.search(cx),
                    _ => {}
                })
            })
            .collect();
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
        self.search(cx);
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
        SearchQuery {
            q: self.q.read(cx).value().to_string(),
            case: self.case,
            word: self.word,
            regex: self.regex,
            include: self.include.read(cx).value().to_string(),
            exclude: self.exclude.read(cx).value().to_string(),
        }
    }

    fn later(&mut self, cx: &mut Context<Self>) {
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
            cx.notify();
            return;
        }
        let (api, chat, run) = (self.api.clone(), self.chat.clone(), self.run);
        fetch(
            cx,
            move || api.search(&chat, &query),
            move |s, r, cx| {
                if s.run != run {
                    return;
                }
                s.failed = None;
                match r {
                    Ok(r) => {
                        s.note = r.error.or(s.outcome.take());
                        s.searched = true;
                        s.hits = r.hits;
                        s.more = r.more;
                    }
                    // The replace's own failures say more than the search after it.
                    Err(e) => match s.outcome.take() {
                        Some(outcome) => s.note = Some(outcome),
                        None => {
                            s.note = None;
                            s.failed = Some(format!("Could not search the files: {e}"));
                        }
                    },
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
        self.search(cx);
    }

    // Replaces the shown matches in `only` or in every file with results; a file changed on disk since is skipped.
    fn replace(&mut self, only: Option<String>, cx: &mut Context<Self>) {
        let q = self.query(cx);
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
        fetch(
            cx,
            move || {
                let (mut done, mut failed) = (0, Vec::new());
                for (path, lines) in targets {
                    let wrote = api.read_file(&chat, &path).and_then(|f| {
                        let after = replace_lines(&f.content, &re, &by, regex, Some(&lines));
                        if after == f.content {
                            return Ok(false);
                        }
                        match api.write_file(&chat, &path, &after, f.mtime, false)? {
                            Saved::Done(_) => Ok(true),
                            Saved::Conflict => Err("changed on disk".into()),
                        }
                    });
                    match wrote {
                        Ok(true) => done += 1,
                        Ok(false) => {}
                        Err(e) => failed.push((path, e.to_string())),
                    }
                }
                replaced(done, &failed)
            },
            |s, outcome, cx| {
                s.outcome = Some(outcome);
                cx.emit(FilesChanged);
                s.search(cx);
            },
        );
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
                        d.child(
                            tool("replace-file", "replace-all", false).on_click(cx.listener(move |s, _, _, cx| {
                                cx.stop_propagation();
                                s.replace(Some(path.clone()), cx)
                            })),
                        )
                    })
                    .child(parts::count_pill(count, &c));
                // A folded file is a row the arrows stop at, an open one has its hits.
                groups.push(if open { head } else { kit::stop(head, &c, cx) }.into_any_element());
            }
            if self.folded.contains(&h.path) {
                continue;
            }
            let (path, line) = (h.path.clone(), Some(h.line));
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
                    .child(
                        StyledText::new(h.text.trim_start().to_owned()).with_highlights(hit_ranges_trimmed(
                            &h.text,
                            &h.ranges,
                            c.selection,
                        )),
                    )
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
        let form = div()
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
                        d.child(Input::new(&self.replace).small().suffix(if self.hits.is_empty() {
                            div()
                                .p(px(2.))
                                .opacity(0.4)
                                .child(icon("replace-all", c.fg))
                                .into_any_element()
                        } else {
                            tool("replace-all", "replace-all", false)
                                .on_click(cx.listener(|s, _, _, cx| s.replace(None, cx)))
                                .into_any_element()
                        }))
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

// The hit's ranges after its leading whitespace is cut off.
fn hit_ranges_trimmed(text: &str, ranges: &[[usize; 2]], bg: Hsla) -> Vec<(std::ops::Range<usize>, HighlightStyle)> {
    let cut = text.len() - text.trim_start().len();
    hit_ranges(text, ranges, bg)
        .into_iter()
        .filter(|(r, _)| r.start >= cut)
        .map(|(r, s)| (r.start - cut..r.end - cut, s))
        .collect()
}

// The server's match ranges count UTF-16 units, as JS does; text styles take byte ranges.
fn hit_ranges(text: &str, ranges: &[[usize; 2]], bg: Hsla) -> Vec<(std::ops::Range<usize>, HighlightStyle)> {
    let style = HighlightStyle {
        background_color: Some(bg),
        ..Default::default()
    };
    let byte_at = |u: usize| {
        let mut units = 0;
        for (b, ch) in text.char_indices() {
            if units >= u {
                return b;
            }
            units += ch.len_utf16();
        }
        text.len()
    };
    ranges
        .iter()
        .map(|&[a, b]| (byte_at(a), byte_at(b)))
        .filter(|(a, b)| a < b)
        .map(|(a, b)| (a..b, style))
        .collect()
}
