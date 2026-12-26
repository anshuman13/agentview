// The page of the chosen pull request: its description, checks, reviews, files and commits. A check and a commit open in
// the browser, a review and a file in place, and a failed check starts a chat that fixes it.
use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;

use crate::page_text::PageText;
use crate::theme::kit::Tip as _;
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::data::{CheckState, PrCheck, PullChat, PullDetail, PullRequest};
use super::pulls::{Pulls, StartChat};
use super::{CARD_ROW_H, github, short};
use crate::diff::{Patch, split_diff};
use crate::theme::Colors;
use crate::theme::in_view::card_part;
use crate::theme::{Theme, keys, kit, tokens};
use crate::workspace::editor::{code_lang, grammar};

actions!(pull_page, [Fix, PageUp, PageDown]);

pub const CONTEXT: &str = "PullPage";
const CHECKS: &str = "Checks";
const REVIEWS: &str = "Reviews";
const FILES: &str = "Files";
const COMMITS: &str = "Commits";
// The lines of a file that show here; the rest are on GitHub.
const DIFF_LINES: usize = 200;
// Room for "Changes requested".
const STATE_W: Pixels = px(136.);
// What stays on screen of the page before.
const KEPT: Pixels = px(48.);

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("f", Fix, Some(CONTEXT)),
        KeyBinding::new("pageup", PageUp, Some(CONTEXT)),
        KeyBinding::new("pagedown", PageDown, Some(CONTEXT)),
    ]);
}

pub struct Loaded {
    body: String,
    checks: Vec<PrCheck>,
    detail: PullDetail,
    // The patch of each file that has one, by path.
    patches: HashMap<String, String>,
}

impl Loaded {
    // What a chat reads of it.
    pub(super) fn page_text(&self, page: PageText) -> PageText {
        let d = &self.detail;
        page.fact("Description", &self.body)
            .list(
                "Checks",
                self.checks.iter().map(|c| format!("{}: {:?}", c.name, c.state)),
            )
            .list(
                "Reviews",
                d.reviews
                    .iter()
                    .map(|r| format!("{}, {}: {}", r.author, r.state, r.body)),
            )
            .list(
                "Files",
                d.files
                    .iter()
                    .map(|f| format!("{} +{} -{}", f.path, f.additions, f.deletions)),
            )
    }

    pub fn new(mut detail: PullDetail) -> Self {
        let patches = split_diff(&std::mem::take(&mut detail.diff));
        Self {
            body: std::mem::take(&mut detail.body),
            checks: github::checks_first(&detail.checks),
            patches: patches.into_iter().filter(|(_, p)| !p.is_empty()).collect(),
            detail,
        }
    }
}

// What shows under a row that is open.
pub enum Opened {
    Review,
    File(Patch),
}

// A part of the page and the place of a row in it.
pub type RowAt = (&'static str, usize);

fn row_id((part, i): RowAt) -> SharedString {
    format!("gh-{part}-{i}").into()
}

fn chevron(open: bool, c: &Colors) -> Svg {
    let name = if open { "chevron-down" } else { "chevron-right" };
    kit::icon(name, tokens::ICON, c.fg_muted)
}

impl Pulls {
    fn loaded(&self) -> Option<&Rc<Loaded>> {
        let (n, got) = self.detail.as_ref()?;
        got.as_ref().ok().filter(|_| self.open == Some(*n))
    }

    fn toggle(&mut self, at: RowAt, cx: &mut Context<Self>) {
        if self.opened.remove(&at).is_none() {
            let Some(d) = self.loaded() else { return };
            let what = if at.0 == FILES {
                let path = &d.detail.files[at.1].path;
                let Some(patch) = d.patches.get(path) else { return };
                Opened::File(Patch::new(patch, grammar(code_lang(path))))
            } else {
                Opened::Review
            };
            self.opened.insert(at, what);
        }
        cx.notify();
    }

    // Asks for the folder and the prompt of a chat that fixes the check. Leaving the pull request drops the answer.
    fn fix(&mut self, i: usize, cx: &mut Context<Self>) {
        let check = self.loaded().and_then(|d| d.checks.get(i)).cloned();
        let (Some(number), Some(check), None) = (self.open, check, &self.fixing) else {
            return;
        };
        self.fix_failed = None;
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let task = cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.gh_fix(&chat, number, &check) })
                .await;
            let _ = this.update(cx, |p, cx| {
                p.fixing = None;
                p.start(got, cx);
            });
        });
        self.fixing = Some((i, task));
        cx.notify();
    }

    // The branch in a new chat with a folder of its own, so no other chat's folder changes its branch.
    fn open_branch(&mut self, cx: &mut Context<Self>) {
        let (Some(number), None) = (self.open, &self.opening) else {
            return;
        };
        self.fix_failed = None;
        let (api, chat) = (self.api.clone(), self.chat.clone());
        self.opening = Some(cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.gh_open(&chat, number) }).await;
            let _ = this.update(cx, |p, cx| {
                p.opening = None;
                p.start(got, cx);
            });
        }));
        cx.notify();
    }

    fn start(&mut self, got: Result<PullChat, String>, cx: &mut Context<Self>) {
        match got {
            Ok(f) => cx.emit(StartChat {
                cwd: f.cwd,
                text: f.text,
            }),
            Err(e) => self.fix_failed = Some(format!("Could not start the chat: {e}")),
        }
        cx.notify();
    }

    // The key on a row that is no failed check: the first failed one.
    fn fix_first(&mut self, _: &Fix, _: &mut Window, cx: &mut Context<Self>) {
        let failed = |d: &Rc<Loaded>| d.checks.iter().position(|k| k.state == CheckState::Failure);
        if let Some(i) = self.loaded().and_then(failed) {
            self.fix(i, cx);
        }
    }

    fn scroll_by(&self, pages: f32, cx: &mut Context<Self>) {
        let name = self.open.map(|n| n.to_string()).unwrap_or_default();
        let scroll = self.page_scroll.show(&name, true);
        let (at, step) = (scroll.offset(), scroll.bounds().size.height - KEPT);
        let y = (at.y - step * pages).clamp(-scroll.max_offset().y, px(0.));
        scroll.set_offset(point(at.x, y));
        cx.notify();
    }

    // A part of the page: a card of `n` rows of the height `h`, folded when there are many, with the text of the open ones.
    fn part(
        &self,
        title: &'static str,
        n: usize,
        h: Pixels,
        cx: &mut Context<Self>,
        draw: impl Fn(usize, &Colors, &mut App) -> kit::Stop + 'static,
        text: impl Fn(usize, &Opened, &mut App) -> AnyElement,
    ) -> Option<Div> {
        if n == 0 {
            return None;
        }
        let c = Theme::of(cx).c;
        let all = self.unfolded.contains(&title);
        let shown = if all { n } else { n.min(kit::FOLD) };
        let more = (shown < n).then(|| {
            let more = kit::show_all(SharedString::from(format!("gh-all-{title}")), n, &c).pl(kit::ROW_PAD);
            let more = kit::stop(more, &c, cx).on_click(cx.listener(move |p, _, window, cx| {
                p.unfolded.push(title);
                let name = p.open.map(|n| n.to_string()).unwrap_or_default();
                keys::go(row_id((title, shown)), p.page_scroll.show(&name, true), window, cx);
                cx.notify();
            }));
            div().border_t_1().border_color(c.border).child(more)
        });
        let mut open: Vec<usize> = self.opened.keys().filter(|at| at.0 == title).map(|at| at.1).collect();
        open.sort_unstable();
        // The last row has the card's round corners, unless something stands under it.
        let ends = shown + usize::from(more.is_some() || open.last() == Some(&(shown - 1)));
        let draw = Rc::new(draw);
        let rows = |part: Range<usize>| {
            let draw = draw.clone();
            card_part(part, ends, h, kit::ROW_PAD, true, &c, move |i, _, cx| {
                draw(i, &c, cx).into_any_element()
            })
        };
        let mut card = kit::card(&c);
        let mut from = 0;
        for i in open {
            let Some(what) = self.opened.get(&(title, i)) else {
                continue;
            };
            let text = div().border_t_1().border_color(c.border).child(text(i, what, cx));
            card = card.child(rows(from..i + 1)).child(text);
            from = i + 1;
        }
        if from < shown {
            card = card.child(rows(from..shown));
        }
        Some(kit::group(kit::section(title, &c), card.children(more)))
    }

    fn checks_el(&self, pr: &PullRequest, d: &Rc<Loaded>, cx: &mut Context<Self>) -> Option<Div> {
        let (me, held, page) = (cx.entity(), d.clone(), pr.url.clone());
        let fixing = self.fixing.as_ref().map(|(i, _)| *i);
        let alone = d.checks.iter().filter(|k| k.state == CheckState::Failure).count() == 1;
        let draw = move |i: usize, c: &Colors, cx: &mut App| {
            let k = &held.checks[i];
            let (icon, color) = match k.state {
                CheckState::Success => ("pass", c.ok),
                CheckState::Failure => ("error", c.err),
                CheckState::Pending => ("circle-filled", c.warn),
                CheckState::None => ("circle-outline", c.fg_muted),
            };
            let url = github::web_url(&k.url, format!("{page}/checks"));
            let row = kit::stop(kit::row(row_id((CHECKS, i)), c), c, cx)
                .child(kit::icon(icon, tokens::ICON, color))
                .child(kit::lines(k.name.clone(), None, c))
                .on_click(move |_, _, cx| cx.open_url(&url));
            if k.state != CheckState::Failure {
                return row.child(kit::end(github::check_word(k.state), c.fg_muted));
            }
            let id = SharedString::from(format!("gh-fix-{i}"));
            let button = if fixing == Some(i) {
                kit::button(id, "Reading the log", c).opacity(tokens::OFF)
            } else if alone {
                kit::primary(id, "Fix in a chat", "comment", c)
            } else {
                kit::button(id, "Fix in a chat", c)
            };
            let (clicked, pressed) = (me.clone(), me.clone());
            row.on_action(move |_: &Fix, _, cx| pressed.update(cx, |p, cx| p.fix(i, cx)))
                .child(button.tip("Fix in a chat (F)").on_click(move |_, _, cx| {
                    cx.stop_propagation();
                    clicked.update(cx, |p, cx| p.fix(i, cx));
                }))
        };
        self.part(CHECKS, d.checks.len(), kit::ROW_MIN, cx, draw, |_, _, _| {
            div().into_any_element()
        })
    }

    fn reviews_el(&self, pr: &PullRequest, d: &Rc<Loaded>, cx: &mut Context<Self>) -> Option<Div> {
        let (me, held, number) = (cx.entity(), d.clone(), pr.number);
        let draw = move |i: usize, c: &Colors, cx: &mut App| {
            let r = &held.detail.reviews[i];
            let state = github::review_chip(&r.state).map_or(r.state.clone(), |s| s.0.to_string());
            let open = me.read(cx).opened.contains_key(&(REVIEWS, i));
            let first = r.body.lines().find(|l| !l.trim().is_empty()).filter(|_| !open);
            let written = !r.body.trim().is_empty();
            let id = row_id((REVIEWS, i));
            let row = if written {
                let me = me.clone();
                kit::stop(kit::row(id, c), c, cx)
                    .on_click(move |_, _, cx| me.update(cx, |p, cx| p.toggle((REVIEWS, i), cx)))
                    .child(chevron(open, c))
            } else {
                kit::still_row(id).child(div().flex_none().w(tokens::ICON)).into()
            };
            row.min_h(CARD_ROW_H)
                .child(kit::lines(r.author.clone(), first.map(str::to_owned), c))
                .child(kit::end(state, c.fg_muted).w(STATE_W))
        };
        let text = |i: usize, _: &Opened, _: &mut App| {
            let id = ElementId::Name(format!("gh-review-text-{number}-{i}").into());
            div()
                .p(kit::ROW_PAD)
                .child(TextView::markdown(id, d.detail.reviews[i].body.clone()).selectable(true))
                .into_any_element()
        };
        self.part(REVIEWS, d.detail.reviews.len(), CARD_ROW_H, cx, draw, text)
    }

    fn files_el(&self, pr: &PullRequest, d: &Rc<Loaded>, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let (me, held, page) = (cx.entity(), d.clone(), format!("{}/files", pr.url));
        let url = page.clone();
        let draw = move |i: usize, c: &Colors, cx: &mut App| {
            let f = &held.detail.files[i];
            let shows = held.patches.contains_key(&f.path);
            let open = me.read(cx).opened.contains_key(&(FILES, i));
            let row = kit::stop(kit::row(row_id((FILES, i)), c), c, cx);
            let row = if shows {
                let me = me.clone();
                row.on_click(move |_, _, cx| me.update(cx, |p, cx| p.toggle((FILES, i), cx)))
                    .child(chevron(open, c))
            } else {
                let page = page.clone();
                row.on_click(move |_, _, cx| cx.open_url(&page)).child(kit::icon(
                    "link-external",
                    tokens::ICON,
                    c.fg_muted,
                ))
            };
            row.child(kit::lines(f.path.clone(), None, c))
                .child(kit::end(format!("+{} −{}", f.additions, f.deletions), c.fg_muted))
        };
        let text = |i: usize, what: &Opened, cx: &mut App| {
            let Opened::File(patch) = what else {
                return div().into_any_element();
            };
            let more = patch.past(DIFF_LINES);
            let rest = (more > 0).then(|| {
                let id = SharedString::from(format!("gh-rest-{i}"));
                let url = url.clone();
                kit::stop(kit::row(id, &c), &c, cx)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(format!("{more} more lines on GitHub"))
                    .on_click(move |_, _, cx| cx.open_url(&url))
            });
            div()
                .child(div().py(tokens::SPACE_6).child(patch.draw(DIFF_LINES, cx)))
                .children(rest)
                .into_any_element()
        };
        self.part(FILES, d.detail.files.len(), kit::ROW_MIN, cx, draw, text)
    }

    fn commits_el(&self, pr: &PullRequest, d: &Rc<Loaded>, cx: &mut Context<Self>) -> Option<Div> {
        let (held, page) = (d.clone(), pr.url.clone());
        let draw = move |i: usize, c: &Colors, cx: &mut App| {
            let m = &held.detail.commits[i];
            let title = m.message.lines().next().unwrap_or("").to_string();
            let url = format!("{page}/commits/{}", m.oid);
            kit::stop(kit::row(row_id((COMMITS, i)), c), c, cx)
                .child(kit::lines(title, None, c))
                .child(kit::end(short(&m.oid).to_string(), c.fg_muted))
                .on_click(move |_, _, cx| cx.open_url(&url))
        };
        self.part(COMMITS, d.detail.commits.len(), kit::ROW_MIN, cx, draw, |_, _, _| {
            div().into_any_element()
        })
    }

    fn detail_el(&self, pr: &PullRequest, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let n = pr.number;
        let d = match &self.detail {
            Some((at, Ok(d))) if *at == n => d.clone(),
            Some((at, Err(e))) if *at == n => {
                let retry =
                    kit::button("gh-pr-retry", "Retry", &c).on_click(cx.listener(move |p, _, _, cx| p.open_pr(n, cx)));
                return kit::body().child(kit::failed(
                    format!("Could not load pull request {n}: {e}"),
                    Some(retry),
                    &c,
                ));
            }
            _ => return kit::body().child(kit::loading("gh-pr-loading", 4)),
        };
        let about = if d.body.trim().is_empty() {
            div().text_color(c.fg_muted).child("No description")
        } else {
            let id = ElementId::Name(format!("gh-body-{n}").into());
            div()
                .text_color(c.fg)
                .child(TextView::markdown(id, d.body.clone()).selectable(true))
        };
        kit::body()
            .child(about)
            .children(self.checks_el(pr, &d, cx))
            .children(self.reviews_el(pr, &d, cx))
            .children(self.files_el(pr, &d, cx))
            .children(self.commits_el(pr, &d, cx))
    }

    pub(super) fn page_el(&self, pr: &PullRequest, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let scroll = self.page_scroll.show(&pr.number.to_string(), self.detail.is_some());
        let url = pr.url.clone();
        let sub = [
            format!("#{}", pr.number),
            pr.author.clone(),
            pr.branch.clone(),
            format!("+{} −{}", pr.additions, pr.deletions),
            github::check_text(pr.checks).to_string(),
        ];
        let branch = if self.opening.is_some() {
            kit::button("gh-branch", "Making a folder", &c).opacity(tokens::OFF)
        } else {
            kit::button("gh-branch", "Open in a new chat", &c)
                .tip("Open the branch in a new chat, in a folder of its own")
                .on_click(cx.listener(|p, _, _, cx| p.open_branch(cx)))
        };
        let head = kit::title_bar(pr.title.clone(), Some(sub.join(" · ")), &c)
            .child(branch)
            .child(kit::button("gh-open", "Open on GitHub", &c).on_click(move |_, _, cx| cx.open_url(&url)));
        let body = kit::page("pull-scroll", self.detail_el(pr, cx)).track_scroll(scroll);
        let note = self.fix_failed.clone().map(|e| {
            let close = kit::icon_button("gh-fix-close", "Close", "close", &c).on_click(cx.listener(|p, _, _, cx| {
                p.fix_failed = None;
                cx.notify();
            }));
            kit::note(e, c.err, vec![close], &c)
        });
        keys::over_own(div().id("pull-page"), CONTEXT, scroll, &self.page_focus)
            .on_action(cx.listener(Self::back))
            .on_action(cx.listener(Self::fix_first))
            .on_action(cx.listener(|p, _: &PageUp, _, cx| p.scroll_by(-1., cx)))
            .on_action(cx.listener(|p, _: &PageDown, _, cx| p.scroll_by(1., cx)))
            .size_full()
            .child(kit::noted(kit::held(head, body), note))
    }
}
