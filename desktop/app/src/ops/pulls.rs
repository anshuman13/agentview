// The GitHub sidebar view: the open chat's repository's open PRs in three groups (waiting for my review, mine, all),
// and a PR's description, checks, reviews, files and commits.
use crate::theme::kit::Tip as _;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{CheckState, PullDetail, PullRequest};
use super::github::{self, groups};
use super::{OpenChat, TWO_LINE_ROW_H, chat_id, mono, row, short, tag};
use crate::finance::view::{group, note, section};
use crate::hub::wiki::index::small;
use crate::net::Api;
use crate::protocol::LiveChat;
use crate::sidebar::parts;
use crate::store::{Changed, Store};
use crate::theme::in_view::rows_in_view;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, keys, kit, tokens};

actions!(pulls, [Back]);

const CONTEXT: &str = "Pulls";
const PR_ROW_H: Pixels = px(48.);

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub struct Pulls {
    api: Api,
    store: Entity<Store>,
    pub focus: FocusHandle,
    scroll: ScrollHandle,
    // The chat whose folder the list was read in.
    chat: String,
    pub prs: Vec<PullRequest>,
    pub error: Option<String>,
    pub loading: bool,
    pub open: Option<u64>,
    detail: Option<(u64, Result<PullDetail, String>)>,
    folded: Vec<&'static str>,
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
            scroll: ScrollHandle::new(),
            chat: String::new(),
            prs: vec![],
            error: None,
            loading: false,
            open: None,
            detail: None,
            folded: vec![],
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

    pub fn has(&self, number: u64) -> bool {
        self.prs.iter().any(|p| p.number == number)
    }

    // Back and Forward to a pull request, or to the list for none.
    pub fn go_to(&mut self, number: Option<u64>, cx: &mut Context<Self>) {
        match number {
            _ if number == self.open => {}
            Some(n) => self.open_pr(n, cx),
            None => {
                self.open = None;
                cx.notify();
            }
        }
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
        let mut meta = vec![format!("#{}", pr.number), pr.author.clone(), pr.branch.clone()];
        meta.push(small_ago(&pr.updated_at));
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
        let clip = |d: Div| d.overflow_hidden().text_ellipsis().whitespace_nowrap();
        div()
            .id(SharedString::from(format!("gh-pr-{key}-{n}")))
            .flex()
            .items_start()
            .h(PR_ROW_H)
            .gap(tokens::SPACE_6)
            .py(tokens::SPACE_4)
            .px(parts::INSET)
            .cursor_pointer()
            .hover(|d| d.bg(c.list_hover))
            .child(
                div()
                    .h(px(22.))
                    .flex()
                    .items_center()
                    .child(parts::icon(check, px(14.), check_color)),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(clip(div()).text_color(c.fg).child(pr.title.clone()))
                    .child(
                        clip(div())
                            .text_size(tokens::TEXT_META)
                            .text_color(c.fg_muted)
                            .child(meta),
                    ),
            )
            .children(state.map(|(text, warn)| chip(text, if warn { c.warn } else { c.fg_muted }, c).mt(px(2.))))
            .children(chat.map(|(id, title)| {
                parts::act(SharedString::from(format!("gh-chat-{key}-{n}")), "comment", c)
                    .tip(format!("Open the chat that created this pull request: {title}"))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.stop_propagation();
                        cx.emit(OpenChat(id.clone()))
                    }))
            }))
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
            if let Some(s) = github::setup_for(e) {
                return body
                    .child(line(format!("{}. {}", s.title, s.text).into()))
                    .children(s.cmd.map(|cmd| mono(cmd, &c)));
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

    fn detail_el(&self, pr: &PullRequest, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (url, n) = (pr.url.clone(), pr.number);
        let summary = format!(
            "#{} · {} · {} · +{} −{} · {}",
            pr.number,
            pr.author,
            pr.branch,
            pr.additions,
            pr.deletions,
            github::check_text(pr.checks)
        );
        let head = div()
            .flex()
            .flex_col()
            .items_start()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_12)
            .child(
                div()
                    .w_full()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(summary),
            )
            .child(small("gh-open", "Open on GitHub").on_click(move |_, _, cx| cx.open_url(&url)));
        let d = match &self.detail {
            Some((n, Ok(d))) if *n == pr.number => d,
            Some((at, Err(e))) if *at == pr.number => {
                let retry =
                    kit::button("gh-pr-retry", "Retry", &c).on_click(cx.listener(move |p, _, _, cx| p.open_pr(n, cx)));
                return div()
                    .child(head)
                    .child(kit::failed(format!("Could not load it: {e}"), Some(retry), &c).mx(tokens::SPACE_8));
            }
            _ => return div().child(head).child(kit::loading("gh-pr-loading", 4)),
        };
        let body = if d.body.trim().is_empty() {
            note("No description", &c)
        } else {
            div()
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_12)
                .text_color(c.fg)
                .child(d.body.clone())
        };
        let shown = |title: &str, n: usize, h: Pixels, draw: Box<dyn Fn(usize) -> Stateful<Div>>| {
            group([section(title, None, &c)]).child(rows_in_view(n, h, move |i, _, _| draw(i).into_any_element()))
        };
        let (checks, reviews, files, commits) =
            (d.checks.clone(), d.reviews.clone(), d.files.clone(), d.commits.clone());
        div()
            .child(head)
            .child(body)
            .child(shown(
                "Checks",
                checks.len(),
                tokens::ROW_H,
                Box::new(move |i| {
                    let k = &checks[i];
                    let id = SharedString::from(format!("gh-check-{}", k.name));
                    let state = tag(github::check_text(k.state), c.fg_muted);
                    row(id, k.name.clone(), String::new(), vec![state], &c)
                }),
            ))
            .when(!reviews.is_empty(), |el| {
                el.child(shown(
                    "Reviews",
                    reviews.len(),
                    TWO_LINE_ROW_H,
                    Box::new(move |i| {
                        let r = &reviews[i];
                        let text = github::review_chip(&r.state).map_or(r.state.clone(), |s| s.0.to_string());
                        let first = r.body.lines().next().unwrap_or("").to_string();
                        let id = SharedString::from(format!("gh-review-{i}"));
                        row(id, r.author.clone(), first, vec![tag(text, c.fg_muted)], &c)
                    }),
                ))
            })
            .child(shown(
                "Files",
                files.len(),
                tokens::ROW_H,
                Box::new(move |i| {
                    let f = &files[i];
                    let id = SharedString::from(format!("gh-file-{}", f.path));
                    let size = tag(format!("+{} −{}", f.additions, f.deletions), c.fg_muted);
                    row(id, f.path.clone(), String::new(), vec![size], &c)
                }),
            ))
            .child(shown(
                "Commits",
                commits.len(),
                TWO_LINE_ROW_H,
                Box::new(move |i| {
                    let m = &commits[i];
                    let id = SharedString::from(format!("gh-commit-{}", m.oid));
                    let title = m.message.lines().next().unwrap_or("").to_string();
                    row(id, title, short(&m.oid).to_string(), vec![], &c)
                }),
            ))
    }
}

impl Render for Pulls {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let pr = self.open.and_then(|n| self.prs.iter().find(|p| p.number == n)).cloned();
        let refresh = parts::act("gh-refresh", if self.loading { "loading" } else { "refresh" }, &c)
            .tip("Refresh")
            .on_click(cx.listener(|p, _, _, cx| {
                cx.stop_propagation();
                p.load(true, cx)
            }));
        let head = match &pr {
            Some(p) => div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_4)
                .h(tokens::H_HEADER)
                .pl(tokens::SPACE_6)
                .pr(parts::INSET)
                .child(
                    parts::act("gh-back", "arrow-left", &c)
                        .tip("Back")
                        .on_click(cx.listener(|p, _, window, cx| p.back(&Back, window, cx))),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .font_weight(FontWeight::MEDIUM)
                        .child(p.title.clone()),
                ),
            None => parts::title("Pull requests", &c)
                .child(div().flex_1())
                .when(!self.prs.is_empty(), |d| d.child(parts::count_pill(self.prs.len(), &c)))
                .child(refresh),
        };
        let body = match &pr {
            Some(p) => self.detail_el(p, cx),
            None => div().child(self.list_el(cx)),
        };
        keys::over(div().id("pulls-page"), CONTEXT, Some(&self.scroll))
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
                    .child(body),
            )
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

fn small_ago(at: &str) -> String {
    crate::hub::time::parse(at)
        .map(crate::hub::wiki::index::ago)
        .unwrap_or_default()
}
