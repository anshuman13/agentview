// The Pull requests page: the open chat's repository's open PRs in three groups (waiting for my review, mine, all),
// and a PR's description, checks, reviews, files and commits.
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{PullDetail, PullRequest};
use super::github::{self, groups};
use super::{OpenChat, chat_id, frame, header, mono, row, short, tag};
use crate::finance::view::{error_line, group, note, section};
use crate::hub::wiki::index::small;
use crate::net::Api;
use crate::protocol::LiveChat;
use crate::store::Store;
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

actions!(pulls, [Back]);

const CONTEXT: &str = "Pulls";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub struct Pulls {
    api: Api,
    store: Entity<Store>,
    pub focus: FocusHandle,
    // The chat whose folder the list was read in.
    chat: String,
    pub prs: Vec<PullRequest>,
    pub error: Option<String>,
    pub loading: bool,
    pub open: Option<u64>,
    detail: Option<(u64, Result<PullDetail, String>)>,
    folded: Vec<&'static str>,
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
        Self {
            api,
            store,
            focus: cx.focus_handle(),
            chat: String::new(),
            prs: vec![],
            error: None,
            loading: false,
            open: None,
            detail: None,
            folded: vec![],
        }
    }

    // Loads the list for the open chat; another chat clears the old one first.
    pub fn load(&mut self, fresh: bool, cx: &mut Context<Self>) {
        let chat = chat_id(&self.store, cx);
        if chat != self.chat {
            self.chat = chat.clone();
            self.prs.clear();
            self.open = None;
            self.detail = None;
        } else if self.loading {
            return;
        }
        self.loading = true;
        cx.notify();
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.gh_prs(&chat, fresh) }).await;
            let _ = this.update(cx, |p, cx| {
                p.loading = false;
                match got {
                    Ok(prs) => {
                        p.prs = prs;
                        p.error = None;
                    }
                    Err(e) => {
                        p.prs.clear();
                        p.error = Some(e);
                    }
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
        let meta = format!(
            "#{} · {} · {}{}",
            pr.number,
            pr.author,
            pr.branch,
            if pr.auto_merge.is_some() { " · Auto-merge" } else { "" }
        );
        let check_color = match pr.checks {
            super::data::CheckState::Success => c.ok,
            super::data::CheckState::Failure => c.err,
            super::data::CheckState::Pending => c.warn,
            super::data::CheckState::None => c.fg_muted,
        };
        let state = if pr.draft {
            Some(("Draft", false))
        } else {
            github::review_chip(&pr.review)
        };
        let mut trailing = vec![tag(github::check_mark(pr.checks), check_color)];
        if let Some((text, warn)) = state {
            trailing.push(tag(text, if warn { c.warn } else { c.fg_muted }));
        }
        if let Some((id, title)) = chat {
            trailing.push(
                small(SharedString::from(format!("gh-chat-{key}-{}", pr.number)), "Chat")
                    .tooltip(format!("Open the chat that created this pull request: {title}"))
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenChat(id.clone()))))
                    .into_any_element(),
            );
        }
        let n = pr.number;
        row(
            SharedString::from(format!("gh-pr-{key}-{n}")),
            pr.title.clone(),
            meta,
            trailing,
            c,
        )
        .cursor_pointer()
        .hover(|d| d.bg(c.list_hover))
        .on_click(cx.listener(move |p, _, _, cx| p.open_pr(n, cx)))
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if let Some(e) = &self.error {
            return match github::setup_for(e) {
                Some(s) => div()
                    .child(note(format!("{}. {}", s.title, s.text), &c))
                    .children(s.cmd.map(|cmd| mono(cmd, &c))),
                None => error_line(e.clone(), &c),
            };
        }
        if self.prs.is_empty() {
            return note(
                if self.loading {
                    "Loading pull requests…"
                } else {
                    "No pull requests"
                },
                &c,
            );
        }
        let mut body = div();
        for (title, empty, list) in groups(&self.prs) {
            let open = !self.folded.contains(&title);
            let fold = small(
                SharedString::from(format!("gh-fold-{title}")),
                if open { "Hide" } else { "Show" },
            )
            .on_click(cx.listener(move |p, _, _, cx| {
                if let Some(i) = p.folded.iter().position(|t| *t == title) {
                    p.folded.remove(i);
                } else {
                    p.folded.push(title);
                }
                cx.notify();
            }))
            .into_any_element();
            let key = title.split_whitespace().next().unwrap_or("").to_lowercase();
            let rows: Vec<_> = if open {
                list.iter()
                    .map(|pr| self.pr_row(pr, &key, &c, cx).into_any_element())
                    .collect()
            } else {
                vec![]
            };
            body = body.child(
                group([section(format!("{title} {}", list.len()), Some(fold), &c)])
                    .when(open && list.is_empty(), |g| g.child(note(empty, &c)))
                    .children(rows),
            );
        }
        body
    }

    fn detail_el(&self, pr: &PullRequest, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let url = pr.url.clone();
        let summary = format!(
            "#{} · {} · {} · +{} −{} · {} · Auto-merge: {}",
            pr.number,
            pr.author,
            pr.branch,
            pr.additions,
            pr.deletions,
            github::check_text(pr.checks),
            github::auto_merge_meta(pr.auto_merge.as_ref())
        );
        let head = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .px(tokens::SPACE_8)
            .pb(tokens::SPACE_12)
            .child(
                div()
                    .flex_1()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(summary),
            )
            .child(small("gh-open", "Open on GitHub").on_click(move |_, _, cx| cx.open_url(&url)));
        let d = match &self.detail {
            Some((n, Ok(d))) if *n == pr.number => d,
            Some((n, Err(e))) if *n == pr.number => return head.child(error_line(e.clone(), &c)),
            _ => return div().child(head).child(note("Loading…", &c)),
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
        let checks = d.checks.iter().map(|k| {
            row(
                SharedString::from(format!("gh-check-{}", k.name)),
                k.name.clone(),
                String::new(),
                vec![tag(github::check_text(k.state), c.fg_muted)],
                &c,
            )
        });
        let reviews = d.reviews.iter().enumerate().map(|(i, r)| {
            let text = github::review_chip(&r.state).map_or(r.state.clone(), |s| s.0.to_string());
            row(
                SharedString::from(format!("gh-review-{i}")),
                r.author.clone(),
                r.body.lines().next().unwrap_or("").to_string(),
                vec![tag(text, c.fg_muted)],
                &c,
            )
        });
        let files = d.files.iter().map(|f| {
            row(
                SharedString::from(format!("gh-file-{}", f.path)),
                f.path.clone(),
                String::new(),
                vec![tag(format!("+{} −{}", f.additions, f.deletions), c.fg_muted)],
                &c,
            )
        });
        let commits = d.commits.iter().map(|m| {
            row(
                SharedString::from(format!("gh-commit-{}", m.oid)),
                m.message.lines().next().unwrap_or("").to_string(),
                short(&m.oid).to_string(),
                vec![],
                &c,
            )
        });
        div()
            .child(head)
            .child(body)
            .child(group([section(format!("Checks {}", d.checks.len()), None, &c)]).children(checks))
            .when(!d.reviews.is_empty(), |el| {
                el.child(group([section(format!("Reviews {}", d.reviews.len()), None, &c)]).children(reviews))
            })
            .child(group([section(format!("Files {}", d.files.len()), None, &c)]).children(files))
            .child(group([section(format!("Commits {}", d.commits.len()), None, &c)]).children(commits))
    }
}

impl Render for Pulls {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let pr = self.open.and_then(|n| self.prs.iter().find(|p| p.number == n)).cloned();
        let back = pr.is_some().then(|| {
            small("gh-back", "←")
                .on_click(cx.listener(|p, _, window, cx| p.back(&Back, window, cx)))
                .into_any_element()
        });
        let refresh = small("gh-refresh", if self.loading { "Loading…" } else { "Refresh" })
            .on_click(cx.listener(|p, _, _, cx| p.load(true, cx)))
            .into_any_element();
        let title = pr
            .as_ref()
            .map_or_else(|| format!("Pull requests {}", self.prs.len()), |p| p.title.clone());
        let head = header(back, title, vec![refresh], &c);
        let body = match &pr {
            Some(p) => self.detail_el(p, cx),
            None => self.list_el(cx),
        };
        div()
            .id("pulls-page")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .size_full()
            .child(frame("pulls-scroll", head, None, body, &c))
    }
}
