// The Pull requests page: `Nav` lists the open chat's repository's open ones in the sidebar, in groups (waiting for my
// review, mine, the others). The page beside it shows the chosen one (`pull_page.rs`), and before that the one that needs
// me most.
use std::collections::HashMap;
use std::rc::Rc;

use crate::page_text::PageText;
use crate::theme::kit::Tip as _;
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use super::data::{CheckState, PullRequest};
use super::github::{self, groups};
use super::pull_page::{self, Loaded, Opened, RowAt};
use super::{OpenChat, chat_id, mono};
use crate::net::Api;
use crate::protocol::LiveChat;
use crate::shell::history::{PageScroll, Spot};
use crate::sidebar::parts;
use crate::store::{Changed, Store};
use crate::theme::Colors;
use crate::theme::in_view::rows_in_view;
use crate::theme::{Theme, keys, kit, tokens};
use crate::time::{now_ms, parse};
use crate::workspace::editor::gutter::age;

actions!(pulls, [Back]);

const CONTEXT: &str = "Pulls";
const PR_ROW_H: Pixels = tokens::H_ROW_TWO;

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("escape", Back, Some(CONTEXT)),
        // The side bar's own Enter opens a chat; here it opens the row.
        KeyBinding::new("enter", NoAction {}, Some(CONTEXT)),
        KeyBinding::new("escape", Back, Some(pull_page::CONTEXT)),
    ]);
    pull_page::init(cx);
}

pub struct Pulls {
    pub(super) api: Api,
    store: Entity<Store>,
    // The list takes the keys; the page does while a pull request is read, and while the sidebar is closed.
    pub focus: FocusHandle,
    pub page_focus: FocusHandle,
    scroll: ScrollHandle,
    pub(super) page_scroll: PageScroll,
    // The chat whose folder the list was read in.
    pub(super) chat: String,
    pub prs: Vec<PullRequest>,
    pub error: Option<String>,
    pub loading: bool,
    pub open: Option<u64>,
    // The open one was chosen, not only shown beside the list.
    reading: bool,
    pub(super) detail: Option<(u64, Result<Rc<Loaded>, String>)>,
    folded: Vec<&'static str>,
    // The parts of the open pull request that show all their rows, and the rows whose text shows.
    pub(super) unfolded: Vec<&'static str>,
    pub(super) opened: HashMap<RowAt, Opened>,
    // The check a chat is asked for, and why the last one did not start.
    pub(super) fixing: Option<(usize, Task<()>)>,
    pub(super) fix_failed: Option<String>,
    // The chat that gets the branch is asked for.
    pub(super) opening: Option<Task<()>>,
    _sub: Subscription,
}

impl EventEmitter<OpenChat> for Pulls {}

// A new chat in a folder with this text in its box, not sent.
pub struct StartChat {
    pub cwd: String,
    pub text: String,
}

impl EventEmitter<StartChat> for Pulls {}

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
            reading: false,
            detail: None,
            folded: vec![],
            unfolded: vec![],
            opened: HashMap::new(),
            fixing: None,
            fix_failed: None,
            opening: None,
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
            self.show(None);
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
                        if p.open.is_none_or(|n| p.prs.iter().all(|p| p.number != n)) {
                            p.show_first(cx);
                        }
                    }
                    Err(e) => p.error = Some(e),
                }
                cx.notify();
            });
        })
        .detach();
    }

    // Another pull request, or none: what belonged to the last one goes, also a chat that is asked for.
    fn show(&mut self, number: Option<u64>) {
        self.open = number;
        self.reading = false;
        self.detail = None;
        self.unfolded.clear();
        self.opened.clear();
        self.fixing = None;
        self.fix_failed = None;
        self.opening = None;
    }

    // The one that matters most, beside the list, which keeps the keys.
    fn show_first(&mut self, cx: &mut Context<Self>) {
        match github::first(&self.prs).map(|p| p.number) {
            Some(n) => self.open_pr(n, cx),
            None => self.show(None),
        }
    }

    // What has the keys, with the list in the sidebar or without.
    pub fn takes_keys(&self, listed: bool) -> FocusHandle {
        if listed && !self.reading {
            self.focus.clone()
        } else {
            self.page_focus.clone()
        }
    }

    fn choose(&mut self, number: u64, window: &mut Window, cx: &mut Context<Self>) {
        keys::leave(CONTEXT, window, cx);
        self.read(number, window, cx);
    }

    fn read(&mut self, number: u64, window: &mut Window, cx: &mut Context<Self>) {
        if self.open != Some(number) {
            self.open_pr(number, cx);
        }
        self.reading = true;
        self.page_focus.focus(window, cx);
        cx.notify();
    }

    pub(super) fn open_pr(&mut self, number: u64, cx: &mut Context<Self>) {
        self.show(Some(number));
        cx.notify();
        let (api, chat) = (self.api.clone(), self.chat.clone());
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.gh_pr(&chat, number).map(Loaded::new) })
                .await;
            let _ = this.update(cx, |p, cx| {
                if p.open == Some(number) {
                    p.detail = Some((number, got.map(Rc::new)));
                    cx.notify();
                }
            });
        })
        .detach();
    }

    // To the list, on the row it was left at; the page keeps what it shows.
    pub(super) fn back(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        self.reading = false;
        self.focus.focus(window, cx);
        keys::again(CONTEXT, window, cx);
        cx.notify();
    }

    // What shows, for Back and Forward; none while the list that decides it is on its way.
    pub fn place(&self) -> Option<Spot> {
        match self.open.map(|n| n.to_string()) {
            Some(n) => Some(Spot::new(&[n.as_str()], self.page_scroll.at(&n))),
            None => (!self.loading).then(Spot::default),
        }
    }

    // Shows that again; false when it is no longer in the list. A list on its way, as after a switch to another chat of the
    // repository, says so when it is here.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(name) = spot.parts().first().map(|n| (*n).to_owned()) else {
            if self.open.is_none() {
                self.show_first(cx);
            }
            return true;
        };
        let Ok(number) = name.parse::<u64>() else { return false };
        let coming = self.prs.is_empty() && self.loading;
        if !coming && self.prs.iter().all(|p| p.number != number) {
            return false;
        }
        self.read(number, window, cx);
        self.page_scroll.put(&name, spot.top);
        true
    }

    // What a chat reads of it: the open pull request, else the list.
    pub fn page_text(&self) -> PageText {
        let line = |p: &PullRequest| {
            format!(
                "#{} {} by {}, branch {}, {}",
                p.number, p.title, p.author, p.branch, p.url
            )
        };
        let page = PageText::new("GitHub");
        let open = self.open.and_then(|n| self.prs.iter().find(|p| p.number == n));
        let Some(pr) = open else {
            return page.list("Pull requests", self.prs.iter().map(line));
        };
        let page = page.on(&format!("#{}", pr.number)).fact("Open pull request", line(pr));
        let Some((_, Ok(got))) = self.detail.as_ref().filter(|(n, _)| *n == pr.number) else {
            return page;
        };
        got.page_text(page)
    }

    pub fn bridge_state(&self) -> Value {
        json!({
            "prs": self.prs.iter().map(|p| p.number).collect::<Vec<_>>(),
            "open": self.open,
            "openRows": self.opened.keys().map(|(part, i)| format!("{part} {i}")).collect::<Vec<_>>(),
            "fixing": self.fixing.is_some(),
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
            .h(tokens::H_PILL)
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
                    .h(tokens::H_PILL)
                    .flex()
                    .items_center()
                    .child(parts::icon(check, tokens::ICON, check_color)),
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
            .on_click(cx.listener(move |p, _, window, cx| p.choose(n, window, cx)))
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut body = div().flex().flex_col();
        if self.prs.is_empty() {
            // The page beside it says why.
            return body;
        }
        if let Some(e) = &self.error {
            body = body.child(self.failed_el(e, cx).mx(tokens::SPACE_8));
        }
        for (title, list) in groups(&self.prs) {
            let open = !self.folded.contains(&title);
            let key = title.split_whitespace().next().unwrap_or("").to_lowercase();
            body = body.child(
                parts::section(SharedString::from(format!("gh-fold-{key}")), title, Some(open), &c).on_click(
                    cx.listener(move |p, _, _, cx| {
                        if let Some(i) = p.folded.iter().position(|t| *t == title) {
                            p.folded.remove(i);
                        } else {
                            p.folded.push(title);
                        }
                        cx.notify();
                    }),
                ),
            );
            if !open {
                continue;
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
        keys::over_own(div().id("pulls-list"), CONTEXT, &self.scroll, &self.focus)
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

    fn failed_el(&self, error: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let retry = kit::button("gh-retry", "Retry", &c).on_click(cx.listener(|p, _, _, cx| p.load(true, cx)));
        kit::failed(format!("Could not load pull requests: {error}"), Some(retry), &c)
    }

    // The page without a pull request: the list is on its way, could not be read or is empty.
    fn none_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let page = kit::column();
        if let Some(e) = &self.error {
            return match github::setup_for(e) {
                Some(s) => page
                    .child(kit::empty_state("github", s.title, s.text, &c))
                    .children(s.cmd.map(|cmd| mono(cmd, &c))),
                None => page.child(self.failed_el(e, cx)),
            };
        }
        if self.loading {
            return page.child(kit::loading("gh-loading", 4));
        }
        let text = "Those of the open chat's repository show here";
        page.child(kit::empty_state("github", "No open pull requests", text, &c))
    }
}

impl Render for Pulls {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let pr = self.open.and_then(|n| self.prs.iter().find(|p| p.number == n)).cloned();
        match &pr {
            Some(p) => self.page_el(p, cx),
            None => div()
                .id("pull-page")
                .key_context(CONTEXT)
                .track_focus(&self.page_focus)
                .on_action(cx.listener(Self::back))
                .size_full()
                .child(self.none_el(cx)),
        }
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
        .h(tokens::LINE_SMALL)
        .flex()
        .items_center()
        .rounded(tokens::RADIUS_PILL)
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
