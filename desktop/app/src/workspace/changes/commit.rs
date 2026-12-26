// What the history opens: a commit with its whole message, author and date, or what changed between two refs. The changed
// files stand under it, and the one the arrows are on shows its diff.
use crate::page_text::PageText;
use crate::theme::kit::Tip as _;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::{ElementExt, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::history::History;
use super::rules::step_to;
use crate::diff::{DiffMode, diff_view};
use crate::net::{Api, GraphCommit, NetResult};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{now_ms, stamp};
use crate::workspace::editor::{code_lang, grammar};
use crate::workspace::files::fetch;
use crate::workspace::wide::wide_diff;

// Git's hash of an empty folder, which a first commit is compared with.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
// A side naming the work tree, as the server's compare route takes it.
const WORKTREE: &str = "WORKTREE";
const FILES_H: Pixels = px(200.);
// The most of the window's height a message takes before it scrolls.
const MESSAGE_SHARE: f32 = 0.25;
// The same once the whole of it is asked for.
const WHOLE_SHARE: f32 = 0.6;
// The column of added or deleted lines.
const COUNT_W: Pixels = px(44.);
// What stays on screen of the page before.
const KEPT: Pixels = px(32.);

#[derive(Clone)]
pub(super) enum What {
    Commit(GraphCommit),
    // `three` compares from the merge base of the two.
    Range { a: String, b: String, three: bool },
}

struct Changed {
    path: String,
    // What it was called on the old side.
    was: String,
    // A stash keeps the files git did not track in a commit of their own.
    untracked: bool,
    // The older side of a range does not have it.
    new: bool,
    additions: usize,
    deletions: usize,
}

// The answer to a commit or a range.
struct Read {
    message: String,
    // The merge base a three-dot compare started from.
    from: Option<String>,
    // The commit the newer side of a range names.
    to: Option<String>,
    files: Vec<Changed>,
}

struct Picked {
    path: String,
    old: String,
    new: String,
}

pub(super) struct Shown {
    pub(super) what: What,
    // The two commits its files are read from.
    old: String,
    new: String,
    message: String,
    files: Option<Vec<Changed>>,
    // The file the arrows are on.
    at: usize,
    picked: Option<Picked>,
    // The file to open first, else the first one.
    first: Option<String>,
    unread: Option<String>,
    // Why the diff of the file did not load.
    no_diff: Option<String>,
}

fn read(api: &Api, chat: &str, what: &What) -> NetResult<Read> {
    match what {
        What::Commit(c) => {
            let d = api.commit_details(chat, &c.hash)?;
            let files = d.files.into_iter().map(|f| Changed {
                was: f.from.unwrap_or_else(|| f.path.clone()),
                untracked: f.status == "?",
                new: false,
                path: f.path,
                additions: f.add,
                deletions: f.del,
            });
            Ok(Read {
                message: d.message,
                from: None,
                to: None,
                files: files.collect(),
            })
        }
        What::Range { a, b, three } => {
            let r = api.compare(chat, a, b, *three)?;
            let files = r.files.into_iter().map(|f| Changed {
                was: f.path.clone(),
                untracked: false,
                new: f.new,
                path: f.path,
                additions: f.additions,
                deletions: f.deletions,
            });
            Ok(Read {
                message: String::new(),
                from: r.from,
                to: r.to,
                files: files.collect(),
            })
        }
    }
}

// The file's text on one side; empty where it does not exist.
fn text_at(api: &Api, chat: &str, rev: &str, path: &str) -> NetResult<String> {
    if rev == WORKTREE {
        let f = api.read_file(chat, path)?;
        return Ok(if f.binary { "Binary file".into() } else { f.content });
    }
    let f = api.rev_file(chat, rev, path)?;
    Ok(if f.binary { "Binary file".into() } else { f.content })
}

// The message without its title, which git ends at the first empty line.
fn rest_of(message: &str) -> &str {
    message.split_once("\n\n").map_or("", |(_, rest)| rest.trim())
}

// A full hash as its first seven letters; a branch or tag as it is.
pub(super) fn shown_ref(r: &str) -> &str {
    if r == EMPTY_TREE {
        return "nothing";
    }
    let hash = r.len() == 40 && r.bytes().all(|b| b.is_ascii_hexdigit());
    if hash { &r[..7] } else { r }
}

impl Shown {
    // Its name in the header; a commit has its title in the page.
    pub(super) fn heading(&self) -> Option<String> {
        let What::Range { a, b, .. } = &self.what else {
            return None;
        };
        let (a, b) = (shown_ref(a), shown_ref(b));
        Some(match &self.files {
            Some(f) if f.len() == 1 => format!("1 file changed from {a} to {b}"),
            Some(f) => format!("{} files changed from {a} to {b}", f.len()),
            None => format!("From {a} to {b}"),
        })
    }

    // What a chat reads of it.
    pub(super) fn page_text(&self, page: PageText) -> PageText {
        let page = match &self.what {
            What::Commit(c) => page
                .on(&c.subject)
                .fact("Commit", &c.hash)
                .fact("Message", &self.message),
            What::Range { a, b, .. } => page.on(&format!("{} to {}", shown_ref(a), shown_ref(b))),
        };
        page.fact("Open file", self.picked.as_ref().map_or("", |p| &p.path))
            .list("Files", self.files.iter().flatten().map(|f| f.path.clone()))
    }

    pub(super) fn bridge_state(&self) -> serde_json::Value {
        let files = self.files.iter().flatten().map(|f| &f.path).collect::<Vec<_>>();
        serde_json::json!({
            "commit": match &self.what { What::Commit(c) => Some(&c.subject), What::Range { .. } => None },
            "message": self.message,
            "files": files,
            "picked": self.picked.as_ref().map(|p| &p.path),
            "failed": self.unread.as_ref().or(self.no_diff.as_ref()),
        })
    }
}

impl History {
    // Opens a commit or a range, with the diff of `first` or of its first file.
    pub(super) fn show(&mut self, what: What, first: Option<String>, cx: &mut Context<Self>) {
        let (old, new) = match &what {
            What::Commit(c) => (
                c.parents.first().map_or(EMPTY_TREE, String::as_str).to_owned(),
                c.hash.clone(),
            ),
            What::Range { a, b, .. } => (a.clone(), b.clone()),
        };
        self.shown = Some(Shown {
            what,
            old,
            new,
            message: String::new(),
            files: None,
            at: 0,
            picked: None,
            first,
            unread: None,
            no_diff: None,
        });
        self.message_scroll.set_offset(Point::default());
        self.long = false;
        self.whole = false;
        self.files_scroll.set_offset(Point::default());
        self.load_shown(cx);
    }

    fn load_shown(&mut self, cx: &mut Context<Self>) {
        let Some(s) = &mut self.shown else { return };
        s.unread = None;
        self.reads += 1;
        let (api, chat, what, asked) = (self.api.clone(), self.chat.clone(), s.what.clone(), self.reads);
        fetch(
            cx,
            move || read(&api, &chat, &what),
            move |h, r, cx| {
                let Some(s) = h.shown.as_mut().filter(|_| h.reads == asked) else {
                    return;
                };
                match r {
                    Ok(r) => {
                        let first = s.first.take();
                        let at = r.files.iter().position(|f| Some(&f.path) == first.as_ref());
                        s.message = r.message;
                        s.old = r.from.unwrap_or_else(|| s.old.clone());
                        s.new = r.to.unwrap_or_else(|| s.new.clone());
                        s.files = Some(r.files);
                        h.comparing = false;
                        h.pick(at.unwrap_or(0), cx);
                    }
                    Err(e) => s.unread = Some(e.to_string()),
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    // Shows a file's diff. The one before it stays until the new one is here.
    fn pick(&mut self, i: usize, cx: &mut Context<Self>) {
        let Some(s) = &mut self.shown else { return };
        let Some(f) = s.files.as_ref().and_then(|f| f.get(i)) else {
            return;
        };
        s.at = i;
        s.no_diff = None;
        self.reads += 1;
        self.files_scroll.scroll_to_item(i);
        let (api, chat, asked) = (self.api.clone(), self.chat.clone(), self.reads);
        let (path, was, old) = (f.path.clone(), f.was.clone(), s.old.clone());
        let new = if f.untracked {
            format!("{}^3", s.new)
        } else {
            s.new.clone()
        };
        fetch(
            cx,
            move || -> NetResult<Picked> {
                Ok(Picked {
                    old: text_at(&api, &chat, &old, &was)?,
                    new: text_at(&api, &chat, &new, &path)?,
                    path,
                })
            },
            move |h, r, cx| {
                let Some(s) = h.shown.as_mut().filter(|_| h.reads == asked) else {
                    return;
                };
                match r {
                    Ok(p) => {
                        s.picked = Some(p);
                        h.wide.set_offset(Point::default());
                    }
                    Err(e) => {
                        s.picked = None;
                        s.no_diff = Some(e.to_string());
                    }
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    pub(super) fn step_file(&mut self, by: isize, cx: &mut Context<Self>) {
        let Some(s) = &self.shown else { return };
        let n = s.files.as_ref().map_or(0, Vec::len);
        if let Some(next) = step_to(n, Some(s.at), by).filter(|i| *i != s.at) {
            self.pick(next, cx);
        }
    }

    // A page further: the message to its end, then the diff. The other way round going up.
    pub(super) fn read_on(&mut self, down: bool, cx: &mut Context<Self>) {
        let m = &self.message_scroll;
        let (at, end) = (-m.offset().y, m.max_offset().y);
        let page = (m.bounds().size.height - KEPT).max(KEPT);
        if down && at < end - px(1.) {
            m.set_offset(point(px(0.), -(at + page).min(end)));
        } else if !self.diff_pane.page(down) && !down {
            m.set_offset(point(px(0.), -(at - page).max(px(0.))));
        }
        cx.notify();
    }

    fn message_el(&self, commit: &GraphCommit, message: &str, tall: Pixels, c: &Colors, cx: &mut Context<Self>) -> Div {
        let rest = rest_of(message);
        let when = stamp(commit.at as i64, now_ms());
        div()
            .flex()
            .flex_none()
            .flex_col()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_16)
            .py(tokens::SPACE_12)
            .border_b_1()
            .border_color(c.border)
            .child(
                div()
                    .text_size(tokens::TEXT_TITLE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(commit.subject.clone()),
            )
            .child(
                div()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(format!("{} · {when} · {}", commit.author, shown_ref(&commit.hash))),
            )
            .when(!rest.is_empty(), |d| {
                let (me, scroll) = (cx.entity().downgrade(), self.message_scroll.clone());
                d.child(
                    div()
                        .id("commit-message")
                        .mt(tokens::SPACE_4)
                        .max_h(tall * if self.whole { WHOLE_SHARE } else { MESSAGE_SHARE })
                        .overflow_y_scroll()
                        .restrict_scroll_to_axis()
                        .track_scroll(&self.message_scroll)
                        .text_color(c.fg)
                        .child(rest.to_owned())
                        .on_prepaint(move |_, window, cx| {
                            if scroll.max_offset().y <= px(1.) {
                                return;
                            }
                            let me = me.clone();
                            window.defer(cx, move |_, cx| {
                                let _ = me.update(cx, |h, cx| {
                                    if !std::mem::replace(&mut h.long, true) {
                                        cx.notify();
                                    }
                                });
                            });
                        }),
                )
                .when(self.long, |d| {
                    let label = if self.whole {
                        "Show less"
                    } else {
                        "Show the whole message"
                    };
                    d.child(
                        div()
                            .id("message-whole")
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .cursor_pointer()
                            .hover(|d| d.text_color(c.fg_strong))
                            .child(label)
                            .on_click(cx.listener(|h, _, _, cx| {
                                h.whole = !h.whole;
                                cx.notify();
                            })),
                    )
                })
            })
    }

    fn files_el(&self, s: &Shown, files: &[Changed], keys: bool, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let count = |text: String, tone: Hsla| div().flex_none().w(COUNT_W).text_right().text_color(tone).child(text);
        let rows = files.iter().enumerate().map(|(i, f)| {
            let tip = if f.was == f.path {
                f.path.clone()
            } else {
                format!("{} → {}", f.was, f.path)
            };
            div()
                .id(("changed", i))
                .relative()
                .flex()
                .flex_none()
                .items_center()
                .h(tokens::H_TREE)
                .px(tokens::SPACE_16)
                .cursor_pointer()
                .map(|d| {
                    if i == s.at {
                        kit::picked(d, keys, c)
                    } else {
                        d.hover(|d| d.bg(c.list_hover))
                    }
                })
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .whitespace_nowrap()
                        .text_ellipsis_middle()
                        .child(f.path.clone()),
                )
                .when(f.new, |d| {
                    d.child(
                        div()
                            .flex_none()
                            .ml(tokens::SPACE_8)
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child("New"),
                    )
                })
                .child(count(format!("+{}", f.additions), c.ok))
                .child(count(format!("−{}", f.deletions), c.err))
                .tip(tip)
                .on_click(cx.listener(move |h, _, window, cx| {
                    h.focus.focus(window, cx);
                    h.pick(i, cx);
                }))
        });
        div()
            .id("changed-files")
            .flex()
            .flex_none()
            .flex_col()
            .max_h(FILES_H)
            .py(tokens::SPACE_4)
            .overflow_y_scroll()
            .restrict_scroll_to_axis()
            .track_scroll(&self.files_scroll)
            .border_b_1()
            .border_color(c.border)
            .children(rows)
    }

    fn diff_el(&self, s: &Shown, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        if let Some(why) = &s.no_diff {
            let path = s
                .files
                .as_ref()
                .and_then(|f| f.get(s.at))
                .map_or("the file", |f| &f.path);
            let retry = kit::button("diff-retry", "Retry", c).on_click(cx.listener(|h, _, _, cx| {
                let at = h.shown.as_ref().map_or(0, |s| s.at);
                h.pick(at, cx);
            }));
            return kit::failed(format!("Could not load {path}: {why}"), Some(retry), c)
                .w_auto()
                .m(tokens::SPACE_8)
                .into_any_element();
        }
        let Some(p) = &s.picked else {
            return div()
                .p(tokens::SPACE_8)
                .child(kit::loading(("diff-loading", self.reads as usize), 3))
                .into_any_element();
        };
        if p.old == p.new {
            return div()
                .px(tokens::SPACE_16)
                .py(tokens::SPACE_12)
                .text_color(c.fg_muted)
                .child("No changed text in this file")
                .into_any_element();
        }
        let lang = grammar(code_lang(&p.path));
        let diff = diff_view(
            "commit-diff",
            &p.old,
            &p.new,
            lang,
            self.mode,
            &self.diff_pane,
            None,
            cx,
        );
        wide_diff("commit-wide", diff, &p.old, &p.new, self.mode, &self.wide, cx)
    }

    // How the diffs show, in the header.
    pub(super) fn mode_el(&self, cx: &mut Context<Self>) -> Div {
        let (label, other) = match self.mode {
            DiffMode::Inline => ("Inline", DiffMode::Split),
            DiffMode::Split => ("Split", DiffMode::Inline),
        };
        // Enter on it is its own.
        div().flex_none().key_context(keys::CONTROL).child(
            Button::new("diff-mode")
                .label(label)
                .ghost()
                .xsmall()
                .on_click(cx.listener(move |h, _, _, cx| {
                    h.mode = other;
                    cx.notify();
                })),
        )
    }

    pub(super) fn shown_el(&self, s: &Shown, window: &Window, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let page = div().flex().flex_col().size_full().children(match &s.what {
            What::Commit(commit) => Some(self.message_el(commit, &s.message, window.viewport_size().height, &c, cx)),
            What::Range { .. } => None,
        });
        if let Some(why) = &s.unread {
            let what = match &s.what {
                What::Commit(_) => "load the commit".to_owned(),
                What::Range { a, b, .. } => format!("compare {} with {}", shown_ref(a), shown_ref(b)),
            };
            let retry = kit::button("shown-retry", "Retry", &c).on_click(cx.listener(|h, _, _, cx| h.load_shown(cx)));
            let line = kit::failed(format!("Could not {what}: {why}"), Some(retry), &c);
            return page.child(line.w_auto().flex_none().m(tokens::SPACE_8));
        }
        let Some(files) = &s.files else {
            let loading = kit::loading(("shown-loading", self.reads as usize), 3);
            return page.child(div().p(tokens::SPACE_8).child(loading));
        };
        if files.is_empty() {
            return page.child(
                div()
                    .px(tokens::SPACE_16)
                    .py(tokens::SPACE_12)
                    .text_color(c.fg_muted)
                    .child("No files changed in this folder"),
            );
        }
        let keys = self.focus.is_focused(window);
        page.child(self.files_el(s, files, keys, &c, cx))
            .child(div().flex_1().min_h_0().child(self.diff_el(s, &c, cx)))
    }
}

#[cfg(test)]
mod tests {
    use super::{EMPTY_TREE, rest_of, shown_ref};

    #[test]
    fn a_hash_is_shown_short_and_a_branch_whole() {
        assert_eq!(shown_ref("f1907d7a147f6648fd3470fa793cade200777e63"), "f1907d7");
        let branch = "a-branch-name-that-is-forty-letters-long";
        assert_eq!(shown_ref(branch), branch);
        assert_eq!(shown_ref(EMPTY_TREE), "nothing");
    }

    #[test]
    fn the_title_of_a_message_ends_at_the_first_empty_line() {
        assert_eq!(rest_of("Add a test"), "");
        assert_eq!(
            rest_of("A title over\ntwo lines\n\nWhy.\n\nAnd how."),
            "Why.\n\nAnd how."
        );
    }
}
