// The history graph over all refs, paged, and compare between two refs: the files changed from one to the other
// (or from their merge base), each opening as a diff. Clicking a commit compares it with its first parent.
use crate::theme::kit::Tip as _;
use std::rc::Rc;

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{Selectable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::lanes::{Half, Laid, LaneRow, layout};
use crate::diff::{DiffMode, DiffPane, diff_view};
use crate::net::{Api, Compared, GraphCommit, NetResult};
use crate::sidebar::parts;
use crate::theme::{Colors, Theme, kit, tokens};
use crate::workspace::editor::{code_lang, grammar};
use crate::workspace::files::fetch;
use crate::workspace::wide::wide_diff;

const PAGE: usize = 200;
const ROW_H: Pixels = px(24.);
const LANE_W: Pixels = px(12.);
// Git's hash of an empty folder, which a first commit is compared with.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
// `b` naming the work tree, as the server's compare route takes it.
const WORKTREE: &str = "WORKTREE";

// Asks to show the changes list again.
pub struct CloseHistory;

struct Comparison {
    a: String,
    b: String,
    from: String,
    files: Compared,
}

struct Picked {
    path: String,
    old: String,
    new: String,
}

// A comparison or file that did not load, for its line and Retry.
enum Load {
    Compare {
        a: String,
        b: String,
        three: bool,
        file: Option<String>,
    },
    File(String),
}

pub struct History {
    api: Api,
    chat: String,
    commits: Vec<GraphCommit>,
    rows: Rc<Vec<(GraphCommit, LaneRow)>>,
    lanes: Vec<Option<String>>,
    more: bool,
    a: Entity<InputState>,
    b: Entity<InputState>,
    three: bool,
    compared: Option<Comparison>,
    picked: Option<Picked>,
    mode: DiffMode,
    note: Option<String>,
    failed: Option<(Load, String)>,
    // The commit the graph did not load from, and why.
    unpaged: Option<(usize, String)>,
    // An answer about the graph to an earlier request is dropped.
    asked: u64,
    scroll: UniformListScrollHandle,
    diff_pane: DiffPane,
    // Where the diff is scrolled to with word wrap off.
    wide: ScrollHandle,
    files_scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl EventEmitter<CloseHistory> for History {}

impl History {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let a = cx.new(|cx| InputState::new(window, cx).placeholder("From"));
        let b = cx.new(|cx| InputState::new(window, cx).placeholder("To"));
        let subs = [&a, &b]
            .into_iter()
            .map(|i| {
                cx.subscribe(i, |h, _, ev: &InputEvent, cx| {
                    if let InputEvent::PressEnter { .. } = ev {
                        h.compare(cx);
                    }
                })
            })
            .collect();
        Self {
            api,
            chat: String::new(),
            commits: Vec::new(),
            rows: Rc::default(),
            lanes: Vec::new(),
            more: false,
            a,
            b,
            three: false,
            compared: None,
            picked: None,
            mode: DiffMode::Inline,
            note: None,
            failed: None,
            unpaged: None,
            asked: 0,
            scroll: UniformListScrollHandle::new(),
            diff_pane: DiffPane::default(),
            wide: ScrollHandle::new(),
            files_scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.compared = None;
        self.picked = None;
        self.failed = None;
        self.unpaged = None;
        self.commits.clear();
        self.lanes.clear();
        self.rows = Rc::default();
        self.more = false;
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
                        if skip == 0 {
                            h.commits.clear();
                            h.lanes.clear();
                            h.rows = Rc::default();
                        }
                        h.append(page.commits);
                    }
                    Err(e) => h.unpaged = Some((skip, e.to_string())),
                }
                cx.notify();
            },
        );
    }

    fn append(&mut self, page: Vec<GraphCommit>) {
        self.more = page.len() == PAGE;
        let laid: Vec<Laid> = page
            .iter()
            .map(|c| Laid {
                hash: &c.hash,
                parents: &c.parents,
                stash: c.refs.iter().any(|r| r.kind == "stash"),
            })
            .collect();
        let (rows, lanes) = layout(&self.lanes, &laid);
        self.lanes = lanes;
        let mut all = (*self.rows).clone();
        all.extend(page.iter().cloned().zip(rows));
        self.rows = Rc::new(all);
        self.commits.extend(page);
    }

    fn compare(&mut self, cx: &mut Context<Self>) {
        let a = self.a.read(cx).value().trim().to_owned();
        let b = match self.b.read(cx).value().trim() {
            "" => "HEAD".to_owned(),
            b => b.to_owned(),
        };
        if a.is_empty() {
            self.note = Some("Type a branch, tag or hash to compare from".into());
            cx.notify();
            return;
        }
        self.run_compare(a, b, self.three, None, cx);
    }

    // Compares the two refs, then opens `file` when it changed between them.
    fn run_compare(&mut self, a: String, b: String, three: bool, file: Option<String>, cx: &mut Context<Self>) {
        let (api, chat) = (self.api.clone(), self.chat.clone());
        self.picked = None;
        let (from, to) = (a.clone(), b.clone());
        fetch(
            cx,
            move || api.compare(&chat, &from, &to, three),
            move |h, r, cx| {
                match r {
                    Ok(files) => {
                        h.note = None;
                        h.failed = None;
                        let from = files.from.clone().unwrap_or_else(|| a.clone());
                        let at = files.files.iter().position(|f| Some(&f.path) == file.as_ref());
                        h.compared = Some(Comparison { a, b, from, files });
                        if let (Some(at), Some(path)) = (at, file) {
                            h.files_scroll.scroll_to_item(at);
                            h.pick_file(path, cx);
                        }
                    }
                    Err(e) => h.failed = Some((Load::Compare { a, b, three, file }, e.to_string())),
                }
                cx.notify();
            },
        );
    }

    fn retry(&mut self, cx: &mut Context<Self>) {
        match self.failed.take() {
            Some((Load::Compare { a, b, three, file }, _)) => self.run_compare(a, b, three, file, cx),
            Some((Load::File(path), _)) => self.pick_file(path, cx),
            None => self.load_page(self.unpaged.as_ref().map_or(0, |u| u.0), cx),
        }
    }

    fn failed_el(&self, c: &Colors, cx: &mut Context<Self>) -> Option<Div> {
        let (what, why) = match (&self.failed, &self.unpaged) {
            (Some((Load::Compare { a, b, .. }, why)), _) => {
                (format!("compare {} with {}", shown_ref(a), shown_ref(b)), why)
            }
            (Some((Load::File(path), why)), _) => (format!("load {path}"), why),
            (None, Some((0, why))) if self.compared.is_none() => ("load the history".to_owned(), why),
            (None, Some((_, why))) if self.compared.is_none() => ("load more of the history".to_owned(), why),
            _ => return None,
        };
        let retry = kit::button("history-retry", "Retry", c).on_click(cx.listener(|h, _, _, cx| h.retry(cx)));
        let line = kit::failed(format!("Could not {what}: {why}"), Some(retry), c);
        Some(line.flex_none().m(tokens::SPACE_8))
    }

    fn pick_commit(&mut self, i: usize, window: &mut Window, cx: &mut Context<Self>) {
        if let Some((c, _)) = self.rows.get(i).cloned() {
            self.show_commit(&c, None, window, cx);
        }
    }

    // What the commit changed against its first parent, with `file` open.
    pub fn show_commit(&mut self, c: &GraphCommit, file: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let parent = c.parents.first().map_or(EMPTY_TREE, String::as_str).to_owned();
        self.show_range(parent, c.hash.clone(), file, window, cx);
    }

    pub fn show_range(
        &mut self,
        from: String,
        to: String,
        file: Option<String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.a.update(cx, |s, cx| s.set_value(from.clone(), window, cx));
        self.b.update(cx, |s, cx| s.set_value(to.clone(), window, cx));
        self.run_compare(from, to, false, file, cx);
    }

    fn pick_file(&mut self, path: String, cx: &mut Context<Self>) {
        let Some(cmp) = &self.compared else {
            return;
        };
        let (api, chat, from, b) = (self.api.clone(), self.chat.clone(), cmp.from.clone(), cmp.b.clone());
        let asked = path.clone();
        fetch(
            cx,
            move || -> NetResult<Picked> {
                let text = |rev: &str| -> NetResult<String> {
                    if rev == WORKTREE {
                        return Ok(api.read_file(&chat, &path)?.content);
                    }
                    let f = api.rev_file(&chat, rev, &path)?;
                    Ok(if f.binary { "Binary file".into() } else { f.content })
                };
                Ok(Picked {
                    old: text(&from)?,
                    new: text(&b)?,
                    path,
                })
            },
            move |h, r, cx| {
                match r {
                    Ok(p) => {
                        h.failed = None;
                        h.picked = Some(p);
                        h.wide.set_offset(Point::default());
                    }
                    Err(e) => h.failed = Some((Load::File(asked), e.to_string())),
                }
                cx.notify();
            },
        );
    }

    fn graph_row(&self, i: usize, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let Some((commit, row)) = self.rows.get(i).cloned() else {
            return Button::new("graph-more")
                .label("Load more")
                .ghost()
                .xsmall()
                .on_click(cx.listener(|h, _, _, cx| h.load_page(h.commits.len(), cx)))
                .into_any_element();
        };
        let colors = [c.accent, c.ok, c.warn, c.agent, c.err];
        let tone = move |n: usize| colors[n % colors.len()];
        let lanes = canvas(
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
        .w(LANE_W * row.width as f32)
        .h(ROW_H);
        let refs = commit.refs.iter().map(|r| {
            div()
                .flex_none()
                .px(tokens::SPACE_4)
                .rounded(tokens::R_ROW)
                .border_1()
                .border_color(c.border_strong)
                .text_size(tokens::TEXT_META)
                .text_color(if r.kind == "head" { c.accent } else { c.fg_muted })
                .child(r.name.clone())
        });
        div()
            .id(("commit", i))
            .flex()
            .w_full()
            .items_center()
            .gap(tokens::SPACE_6)
            .h(ROW_H)
            .px(tokens::SPACE_8)
            .whitespace_nowrap()
            .overflow_hidden()
            .hover(|d| d.bg(c.list_hover))
            .child(lanes)
            .children(refs)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .text_ellipsis()
                    .text_color(c.fg_strong)
                    .child(commit.subject.clone()),
            )
            .child(div().flex_none().text_color(c.fg_muted).child(commit.author.clone()))
            .child(
                div()
                    .flex_none()
                    .w(px(64.))
                    .font_family(tokens::FONT_CODE)
                    .text_color(c.fg_muted)
                    .child(commit.hash.chars().take(7).collect::<String>()),
            )
            .on_click(cx.listener(move |h, _, window, cx| h.pick_commit(i, window, cx)))
            .into_any_element()
    }

    fn compare_body(&self, cmp: &Comparison, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let files = cmp.files.files.iter().enumerate().map(|(i, f)| {
            let path = f.path.clone();
            let on = self.picked.as_ref().is_some_and(|p| p.path == f.path);
            div()
                .id(("compared", i))
                .flex()
                .gap(tokens::SPACE_8)
                .h(tokens::H_TREE)
                .px(tokens::SPACE_8)
                .items_center()
                .when(on, |d| d.bg(c.list_selected))
                .hover(|d| d.bg(c.list_hover))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .child(f.path.clone()),
                )
                .child(div().text_color(c.ok).child(format!("+{}", f.additions)))
                .child(div().text_color(c.err).child(format!("−{}", f.deletions)))
                .on_click(cx.listener(move |h, _, _, cx| h.pick_file(path.clone(), cx)))
        });
        let n = cmp.files.files.len();
        let title = format!(
            "{n} {} changed from {} to {}",
            if n == 1 { "file" } else { "files" },
            shown_ref(&cmp.a),
            shown_ref(&cmp.b)
        );
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_8)
                    .h(tokens::H_NAV)
                    .text_color(c.fg_muted)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .overflow_hidden()
                            .whitespace_nowrap()
                            .text_ellipsis()
                            .child(title),
                    )
                    .child(
                        Button::new("compare-mode")
                            .label(if self.mode == DiffMode::Inline {
                                "Inline"
                            } else {
                                "Split"
                            })
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|h, _, _, cx| {
                                h.mode = if h.mode == DiffMode::Inline {
                                    DiffMode::Split
                                } else {
                                    DiffMode::Inline
                                };
                                cx.notify();
                            })),
                    )
                    .child(
                        Button::new("compare-back")
                            .label("Graph")
                            .ghost()
                            .xsmall()
                            .on_click(cx.listener(|h, _, _, cx| {
                                h.compared = None;
                                h.picked = None;
                                h.failed = None;
                                cx.notify();
                            })),
                    ),
            )
            .child(
                div()
                    .id("compared-files")
                    .flex_none()
                    .max_h(px(200.))
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(&self.files_scroll)
                    .border_b_1()
                    .border_color(c.border)
                    .children(files),
            )
            .child(div().flex_1().min_h_0().children(self.picked.as_ref().map(|p| {
                let diff = diff_view(
                    "compare-diff",
                    &p.old,
                    &p.new,
                    grammar(code_lang(&p.path)),
                    self.mode,
                    &self.diff_pane,
                    None,
                    cx,
                );
                wide_diff("compare-wide", diff, &p.old, &p.new, self.mode, &self.wide, cx)
            })))
            .into_any_element()
    }

    pub fn bridge_state(&self) -> serde_json::Value {
        serde_json::json!({
            "commits": self.commits.len(),
            "compared": self.compared.as_ref().map(|c| c.files.files.iter().map(|f| &f.path).collect::<Vec<_>>()),
            "picked": self.picked.as_ref().map(|p| &p.path),
            "failed": self.failed.as_ref().map(|(_, why)| why),
            "unpaged": self.unpaged.as_ref().map(|(_, why)| why),
        })
    }
}

// A full hash as its first seven letters; a branch or tag as it is.
fn shown_ref(r: &str) -> &str {
    if r == EMPTY_TREE {
        return "nothing";
    }
    let hash = r.len() == 40 && r.bytes().all(|b| b.is_ascii_hexdigit());
    if hash { &r[..7] } else { r }
}

impl Render for History {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let body = match &self.compared {
            Some(cmp) => self.compare_body(cmp, &c, cx),
            None => {
                let n = self.rows.len() + self.more as usize;
                uniform_list(
                    "graph",
                    n,
                    cx.processor(move |h: &mut Self, range: std::ops::Range<usize>, _, cx| {
                        range.map(|i| h.graph_row(i, &c, cx)).collect()
                    }),
                )
                .track_scroll(&self.scroll)
                .size_full()
                .into_any_element()
            }
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(c.surf_bg)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .h(tokens::H_HEADER)
                    .border_b_1()
                    .border_color(c.border)
                    .child(
                        div()
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(c.fg_strong)
                            .child("History"),
                    )
                    .child(div().flex_1().child(Input::new(&self.a)))
                    .child(div().flex_1().child(Input::new(&self.b)))
                    .child(
                        Button::new("compare-three")
                            .label("Merge base")
                            .xsmall()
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
                            .xsmall()
                            .tooltip("From a branch, tag or hash to another; an empty To is HEAD, WORKTREE the files on disk")
                            .on_click(cx.listener(|h, _, _, cx| h.compare(cx))),
                    )
                    .child(
                        parts::act("history-reload", "refresh", &c)
                            .tip("Refresh")
                            .on_click(cx.listener(|h, _, _, cx| h.reload(cx))),
                    )
                    .child(
                        parts::act("history-close", "close", &c)
                            .tip("Close")
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(CloseHistory))),
                    ),
            )
            .children(self.note.clone().map(|n| {
                div()
                    .px(tokens::SPACE_8)
                    .py(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(n)
            }))
            .children(self.failed_el(&c, cx))
            .child(div().flex_1().min_h_0().child(body))
    }
}

#[cfg(test)]
mod tests {
    use super::{EMPTY_TREE, shown_ref};

    #[test]
    fn a_hash_is_shown_short_and_a_branch_whole() {
        assert_eq!(shown_ref("f1907d7a147f6648fd3470fa793cade200777e63"), "f1907d7");
        let branch = "a-branch-name-that-is-forty-letters-long";
        assert_eq!(shown_ref(branch), branch);
        assert_eq!(shown_ref(EMPTY_TREE), "nothing");
    }
}
