// The Pull requests page: `Nav` lists the open chat's repository's open ones in the sidebar, in three groups (waiting for
// my review, mine, all), and the page beside it shows the chosen one's description, checks, reviews, files and commits.
use crate::theme::kit::Tip as _;
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{CheckState, PullDetail, PullRequest};
use super::github::{self, groups};
use super::{CARD_ROW_H, OpenChat, card_row, chat_id, mono, short, tag};
use crate::hub::now_ms;
use crate::hub::time::parse;
use crate::net::Api;
use crate::protocol::LiveChat;
use crate::shell::history::{PageScroll, Spot};
use crate::sidebar::parts;
use crate::store::{Changed, Store};
use crate::theme::in_view::{card_rows, rows_in_view};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};
use crate::workspace::editor::gutter::age;

actions!(pulls, [Back]);

const CONTEXT: &str = "Pulls";
const PR_ROW_H: Pixels = px(48.);

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub struct Pulls {
    api: Api,
    store: Entity<Store>,
    // The list takes the keys; the page does while the sidebar is closed.
    pub focus: FocusHandle,
    pub page_focus: FocusHandle,
    scroll: ScrollHandle,
    page_scroll: PageScroll,
    // The chat whose folder the list was read in.
    chat: String,
    pub prs: Vec<PullRequest>,
    pub error: Option<String>,
    pub loading: bool,
    pub open: Option<u64>,
    detail: Option<(u64, Result<PullDetail, String>)>,
    folded: Vec<&'static str>,
    // The parts of the open pull request that show all their rows.
    unfolded: Vec<&'static str>,
    _sub: Subscription,
}

impl EventEmitter<OpenChat> for Pulls {}

fn chat_pr(c: &LiveChat) -> (Option<u64>, Option<String>) {
    (
        c.rest.get("pr").and_then(Value::as_u64),
        c.rest.get("prRepo").and_then(Value::as_str).map(str::to_owned),
    )
}

impl Pulls {
    pub fn new(api: Api, store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        // A row names the chat that works on its pull request.
        let sub = cx.subscribe(&store, |_, _, changed: &Changed, cx| {
            if changed.live {
                cx.notify();
            }
        });
        Self {
            api,
            store,
            focus: cx.focus_handle(),
            page_focus: cx.focus_handle(),
            scroll: ScrollHandle::new(),
            page_scroll: PageScroll::default(),
            chat: String::new(),
            prs: vec![],
            error: None,
            loading: false,
            open: None,
            detail: None,
            folded: vec![],
            unfolded: vec![],
            _sub: sub,
        }
    }

    // Loads the list for the open chat; another chat clears the old one first.
    pub fn load(&mut self, fresh: bool, cx: &mut Context<Self>) {
        let chat = chat_id(&self.store, cx);
        if chat != self.chat {
            self.chat = chat.clone();
            self.prs.clear();
            self.error = None;
            self.open = None;
            self.detail = None;
        } else if self.loading {
            return;
        }
        self.loading = true;
        cx.notify();
        let (api, asked) = (self.api.clone(), chat.clone());
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.gh_prs(&chat, fresh) }).await;
            let _ = this.update(cx, |p, cx| {
                if p.chat != asked {
                    return;
                }
                p.loading = false;
                match got {
                    Ok(prs) => {
                        p.prs = prs;
                        p.error = None;
                    }
                    Err(e) => p.error = Some(e),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn open_pr(&mut self, number: u64, cx: &mut Context<Self>) {
        self.open = Some(number);
        self.detail = None;
        self.unfolded.clear();
        cx.notify();
        let (api, chat) = (self.api.clone(), self.chat.clone());
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.gh_pr(&chat, number) }).await;
            let _ = this.update(cx, |p, cx| {
                if p.open == Some(number) {
                    p.detail = Some((number, got));
                    cx.notify();
                }
            });
        })
        .detach();
    }

    fn back(&mut self, _: &Back, _: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        cx.notify();
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        match self.open.map(|n| n.to_string()) {
            Some(n) => Spot::new(&[n.as_str()], self.page_scroll.at(&n)),
            None => Spot::default(),
        }
    }

    // Shows that again; false when it is no longer in the list.
    pub fn go_to(&mut self, spot: &Spot, _: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(name) = spot.parts().first().map(|n| (*n).to_owned()) else {
            self.open = None;
            cx.notify();
            return true;
        };
        let Some(pr) = self.prs.iter().find(|p| p.number.to_string() == name) else {
            return false;
        };
        let number = pr.number;
        if self.open != Some(number) {
            self.open_pr(number, cx);
        }
        self.page_scroll.put(&name, spot.top);
        cx.notify();
        true
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "prs": self.prs.iter().map(|p| p.number).collect::<Vec<_>>(),
            "open": self.open,
            "loading": self.loading,
            "error": self.error,
        })
    }

    fn pr_row(&self, pr: &PullRequest, key: &str, c: &Colors, cx: &mut Context<Self>) -> Stateful<Div> {
        let live = &self.store.read(cx).chats.live;
        let chat = github::pr_chat(live, pr, chat_pr).map(|c| (c.id.clone(), c.title.clone()));
        let mut meta = vec![format!("#{}", pr.number), pr.author.clone(), small_age(&pr.updated_at)];
        meta.retain(|m| !m.is_empty());
        let meta = meta.join(" · ");
        let (check, check_color) = match pr.checks {
            CheckState::Success => ("pass", c.ok),
            CheckState::Failure => ("error", c.err),
            CheckState::Pending => ("circle-filled", c.warn),
            CheckState::None => ("circle-outline", c.fg_muted),
        };
        let state = if pr.draft {
            Some(("Draft", false))
        } else {
            github::review_chip(&pr.review)
        };
        let n = pr.number;
        let on = self.open == Some(n);
        let title = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_6)
            .h(px(22.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .text_color(if on { c.fg_strong } else { c.fg })
                    .child(kit::cut(pr.title.clone())),
            )
            .children(state.map(|(text, warn)| chip(text, if warn { c.warn } else { c.fg_muted }, c)))
            .children(chat.map(|(id, title)| {
                parts::act(SharedString::from(format!("gh-chat-{key}-{n}")), "comment", c)
                    .tip(format!("Open the chat that created this pull request: {title}"))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.stop_propagation();
                        cx.emit(OpenChat(id.clone()))
                    }))
            }));
        div()
            .id(SharedString::from(format!("gh-pr-{key}-{n}")))
            .flex()
            .items_start()
            .h(PR_ROW_H)
            .gap(tokens::SPACE_6)
            .py(tokens::SPACE_4)
            .px(parts::INSET)
            .cursor_pointer()
            .when(on, |d| d.bg(c.list_selected))
            .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
            .child(
                div()
                    .h(px(22.))
                    .flex()
                    .items_center()
                    .child(parts::icon(check, px(14.), check_color)),
            )
            .child(
                div().flex().flex_col().flex_1().min_w_0().child(title).child(
                    div()
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .text_size(tokens::TEXT_META)
                        .text_color(c.fg_muted)
                        .child(meta),
                ),
            )
            .on_click(cx.listener(move |p, _, _, cx| p.open_pr(n, cx)))
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let line = |t: SharedString| {
            div()
                .px(parts::INSET)
                .py(tokens::SPACE_6)
                .text_color(c.fg_muted)
                .child(t)
        };
        let mut body = div().flex().flex_col();
        if let Some(e) = &self.error {
            // The page beside it says what to do about it.
            if let Some(s) = github::setup_for(e) {
                return body.child(line(s.title.into()));
            }
            let retry = kit::button("gh-retry", "Retry", &c).on_click(cx.listener(|p, _, _, cx| p.load(true, cx)));
            body = body
                .child(kit::failed(format!("Could not load pull requests: {e}"), Some(retry), &c).mx(tokens::SPACE_8));
            if self.prs.is_empty() {
                return body;
            }
        }
        if self.prs.is_empty() {
            return if self.loading {
                div()
            } else {
                line("No pull requests".into())
            };
        }
        for (title, empty, list) in groups(&self.prs) {
            let open = !self.folded.contains(&title);
            let key = title.split_whitespace().next().unwrap_or("").to_lowercase();
            body = body.child(
                parts::section(SharedString::from(format!("gh-fold-{key}")), title, Some(open), &c)
                    .child(parts::count_pill(list.len(), &c))
                    .on_click(cx.listener(move |p, _, _, cx| {
                        if let Some(i) = p.folded.iter().position(|t| *t == title) {
                            p.folded.remove(i);
                        } else {
                            p.folded.push(title);
                        }
                        cx.notify();
                    })),
            );
            if !open {
                continue;
            }
            if list.is_empty() {
                body = body.child(line(empty.into()));
            }
            let list: Vec<PullRequest> = list.into_iter().cloned().collect();
            body = body.child(rows_in_view(
                list.len(),
                PR_ROW_H,
                cx.processor(move |p, i: usize, _, cx| {
                    let row = p.pr_row(&list[i], &key, &c, cx);
                    kit::stop(row, &c, cx).into_any_element()
                }),
            ));
        }
        body
    }

    // The sidebar's list, drawn by `Nav`.
    fn list_page(&self, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let refresh = parts::act("gh-refresh", if self.loading { "loading" } else { "refresh" }, &c)
            .tip("Refresh")
            .on_click(cx.listener(|p, _, _, cx| p.load(true, cx)));
        let head = parts::title("Pull requests", &c).child(div().flex_1()).child(refresh);
        keys::over(div().id("pulls-list"), CONTEXT, Some(&self.scroll))
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .flex()
            .flex_col()
            .size_full()
            .child(head)
            .child(
                div()
                    .id("pulls-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.scroll)
                    .restrict_scroll_to_axis()
                    .pb(tokens::SPACE_16)
                    .child(self.list_el(cx)),
            )
    }

    // A part of the open pull request: a card of `n` rows of the height `h`, folded when there are many.
    fn part(
        &self,
        title: &'static str,
        n: usize,
        h: Pixels,
        cx: &mut Context<Self>,
        draw: impl Fn(usize, &Colors) -> Stateful<Div> + 'static,
    ) -> Option<Div> {
        let c = Theme::of(cx).c;
        let all = self.unfolded.contains(&title);
        let shown = if all { n } else { n.min(kit::FOLD) };
        let more = (shown < n).then(|| {
            let more = kit::show_all(SharedString::from(format!("gh-all-{title}")), n, &c)
                .pl(kit::ROW_PAD)
                .on_click(cx.listener(move |p, _, _, cx| {
                    p.unfolded.push(title);
                    cx.notify();
                }));
            div().border_t_1().border_color(c.border).child(more)
        });
        let rows = card_rows(shown, h, kit::ROW_PAD, true, &c, move |i, _, _| {
            draw(i, &c).into_any_element()
        });
        (n > 0).then(|| kit::group(kit::section(title, &c), kit::card(&c).child(rows).children(more)))
    }

    fn detail_el(&self, pr: &PullRequest, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let n = pr.number;
        let d = match &self.detail {
            Some((at, Ok(d))) if *at == n => d,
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
        let (checks, reviews) = (github::checks_first(&d.checks), d.reviews.clone());
        let (files, commits) = (d.files.clone(), d.commits.clone());
        kit::body()
            .child(about)
            .children(self.part("Checks", checks.len(), kit::ROW_MIN, cx, move |i, c| {
                let k = &checks[i];
                let color = match k.state {
                    CheckState::Failure => c.err,
                    CheckState::Pending => c.warn,
                    _ => c.fg_muted,
                };
                let state = tag(github::check_word(k.state), color);
                let id = SharedString::from(format!("gh-check-{i}"));
                card_row(id, k.name.clone(), String::new(), vec![state], c)
            }))
            .children(self.part("Reviews", reviews.len(), CARD_ROW_H, cx, move |i, c| {
                let r = &reviews[i];
                let text = github::review_chip(&r.state).map_or(r.state.clone(), |s| s.0.to_string());
                let first = r.body.lines().next().unwrap_or("").to_string();
                let id = SharedString::from(format!("gh-review-{i}"));
                card_row(id, r.author.clone(), first, vec![tag(text, c.fg_muted)], c)
            }))
            .children(self.part("Files", files.len(), kit::ROW_MIN, cx, move |i, c| {
                let f = &files[i];
                let id = SharedString::from(format!("gh-file-{i}"));
                let size = tag(format!("+{} −{}", f.additions, f.deletions), c.fg_muted);
                card_row(id, f.path.clone(), String::new(), vec![size], c)
            }))
            .children(self.part("Commits", commits.len(), CARD_ROW_H, cx, move |i, c| {
                let m = &commits[i];
                let id = SharedString::from(format!("gh-commit-{i}"));
                let title = m.message.lines().next().unwrap_or("").to_string();
                card_row(id, title, short(&m.oid).to_string(), vec![], c)
            }))
    }

    // The page while no pull request is chosen: what to do first, when the list cannot be read.
    fn none_el(&self, cx: &App) -> Div {
        let c = Theme::of(cx).c;
        let page = kit::column();
        if let Some(s) = self.error.as_deref().and_then(github::setup_for) {
            return page
                .child(kit::empty_state("github", s.title, s.text, &c))
                .children(s.cmd.map(|cmd| mono(cmd, &c)));
        }
        if self.prs.is_empty() {
            // The list says why there is none.
            return page;
        }
        let text = "Its description, checks, reviews and files show here";
        page.child(kit::empty_state("github", "Choose a pull request", text, &c))
    }
}

impl Render for Pulls {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let pr = self.open.and_then(|n| self.prs.iter().find(|p| p.number == n)).cloned();
        let name = pr.as_ref().map(|p| p.number.to_string()).unwrap_or_default();
        let scroll = self.page_scroll.show(&name, self.detail.is_some());
        let page = match &pr {
            Some(p) => {
                let url = p.url.clone();
                let sub = [
                    format!("#{}", p.number),
                    p.author.clone(),
                    p.branch.clone(),
                    format!("+{} −{}", p.additions, p.deletions),
                    github::check_text(p.checks).to_string(),
                ];
                let head = kit::title_bar(p.title.clone(), Some(sub.join(" · ")), &c)
                    .child(kit::button("gh-open", "Open on GitHub", &c).on_click(move |_, _, cx| cx.open_url(&url)));
                let body = kit::page("pull-scroll", self.detail_el(p, cx)).track_scroll(scroll);
                kit::held(head, body)
            }
            None => div().size_full().child(self.none_el(cx)),
        };
        div()
            .id("pull-page")
            .key_context(CONTEXT)
            .track_focus(&self.page_focus)
            .on_action(cx.listener(Self::back))
            .size_full()
            .child(page)
    }
}

// The list in the sidebar, beside the page.
pub struct Nav {
    pulls: Entity<Pulls>,
    _sub: Subscription,
}

impl Nav {
    pub fn new(pulls: Entity<Pulls>, cx: &mut Context<Self>) -> Self {
        Self {
            _sub: cx.observe(&pulls, |_, _, cx| cx.notify()),
            pulls,
        }
    }
}

impl Render for Nav {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.pulls.update(cx, |p, cx| p.list_page(cx))
    }
}

fn chip(text: &'static str, color: Hsla, c: &Colors) -> Div {
    div()
        .flex_none()
        .px(tokens::SPACE_6)
        .h(px(18.))
        .flex()
        .items_center()
        .rounded(px(9.))
        .border_1()
        .border_color(c.border)
        .text_size(tokens::TEXT_META)
        .text_color(color)
        .child(text)
}

// "1h", as the times in the sidebar are written.
fn small_age(at: &str) -> String {
    parse(at).map(|t| age(t as f64, now_ms() as f64)).unwrap_or_default()
}
