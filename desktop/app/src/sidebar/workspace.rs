// The Workspace view, as web's Sessions: the title with search, open-folder and new-chat buttons, a Work/Personal
// switch with counts, then repos grouped by kind with their worktrees and saved chats.
use std::time::Duration;

use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::View;
use super::folders::{self, Folder};
use super::parts::{self, INSET, act, icon};
use super::projects::ago;
use crate::net::{Repo, SavedSession, Worktree};
use crate::shell::wake::{self, Every, Scope};
use crate::store::{Changed, Store};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, tokens};

// Chats shown under a folder before "Show all".
const PAGE: usize = 5;
const HUES_DARK: [u32; 8] = [
    0x7ba3e6, 0xc19aff, 0x43c9bd, 0xe0b94d, 0xd97cf0, 0x64d2ff, 0x22c55e, 0xff9d5c,
];
const HUES_LIGHT: [u32; 8] = [
    0x285092, 0x7633e4, 0x006a7b, 0x766100, 0xa1309c, 0x006796, 0x00703a, 0xb42f00,
];

pub enum WorkspaceEvent {
    Open(String),
    New(String),
}

#[derive(Default, PartialEq)]
struct Data {
    repos: Vec<Repo>,
    trees: Vec<Worktree>,
    chats: Vec<SavedSession>,
    root: String,
}

pub struct WorkspaceView {
    store: Entity<Store>,
    filter: Entity<InputState>,
    pub personal: bool,
    shut: Vec<&'static str>,
    toggled: Vec<String>,
    full: Vec<String>,
    data: Data,
    loaded: bool,
    _subs: [Subscription; 2],
    _poll: Entity<Every>,
}

impl EventEmitter<WorkspaceEvent> for WorkspaceView {}

fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_millis() as f64)
}

impl WorkspaceView {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let filter = cx.new(|cx| InputState::new(window, cx).placeholder("Search"));
        let poll = wake::every(Duration::from_secs(60), Scope::Panel(View::Workspace), cx, |s, cx| {
            s.load(cx)
        });
        Self {
            _subs: [
                cx.subscribe(&store, |_, _, changed: &Changed, cx| {
                    if changed.chat() || changed.live {
                        cx.notify();
                    }
                }),
                cx.subscribe(&filter, |_, _, e: &InputEvent, cx| {
                    if matches!(e, InputEvent::Change) {
                        cx.notify();
                    }
                }),
            ],
            _poll: poll,
            store,
            filter,
            personal: false,
            shut: vec![],
            toggled: vec![],
            full: vec![],
            data: Data::default(),
            loaded: false,
        }
    }

    fn load(&self, cx: &mut Context<Self>) {
        let api = self.store.read(cx).api();
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move {
                    Data {
                        repos: api.repos().unwrap_or_default(),
                        trees: api.worktrees(),
                        chats: api.saved_sessions().unwrap_or_default(),
                        root: api.personal_root(),
                    }
                })
                .await;
            let _ = this.update(cx, |s, cx| {
                if s.data != got || !s.loaded {
                    s.loaded = true;
                    s.data = got;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    pub fn pick(&mut self, personal: bool, cx: &mut Context<Self>) {
        self.personal = personal;
        cx.notify();
    }

    fn flip(list: &mut Vec<String>, key: &str) {
        match list.iter().position(|k| k == key) {
            Some(i) => {
                list.remove(i);
            }
            None => list.push(key.to_owned()),
        }
    }

    fn head(&self, cwd: String, c: &Colors, cx: &mut Context<Self>) -> Div {
        parts::title("Workspace", c)
            .gap(tokens::SPACE_6)
            .child(div().flex_1().min_w_0().child(Input::new(&self.filter).small()))
            .child(
                act("ws-open", "folder-opened", c)
                    .tooltip(|w, cx| Tooltip::new("Start a chat in a folder").build(w, cx))
                    .on_click(cx.listener(|_, _, _, cx| {
                        let pick = cx.prompt_for_paths(PathPromptOptions {
                            files: false,
                            directories: true,
                            multiple: false,
                            prompt: Some("Start a chat".into()),
                        });
                        cx.spawn(async move |this, cx| {
                            if let Ok(Ok(Some(paths))) = pick.await
                                && let Some(p) = paths.first()
                            {
                                let cwd = p.to_string_lossy().into_owned();
                                let _ = this.update(cx, |_, cx| cx.emit(WorkspaceEvent::New(cwd)));
                            }
                        })
                        .detach();
                    })),
            )
            .child(
                act("ws-new", "add", c)
                    .tooltip(|w, cx| Tooltip::new("New chat here").build(w, cx))
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(WorkspaceEvent::New(cwd.clone())))),
            )
    }

    fn switch(&self, work: usize, personal: usize, c: &Colors, cx: &mut Context<Self>) -> Div {
        let seg = |id: &'static str, label: &'static str, n: usize, on: bool, cx: &mut Context<Self>| {
            div()
                .id(id)
                .flex()
                .flex_1()
                .items_center()
                .justify_center()
                .gap(tokens::SPACE_6)
                .h_full()
                .rounded(tokens::R_CONTROL)
                .cursor_pointer()
                .text_color(if on { c.fg } else { c.fg_muted })
                .when(on, |d| d.bg(c.list_selected))
                .child(label)
                .child(n.to_string())
                .on_click(cx.listener(move |w, _, _, cx| w.pick(id == "ws-personal", cx)))
        };
        div()
            .flex()
            .flex_none()
            .h(tokens::H_CONTROL)
            .mx(INSET)
            .mb(tokens::SPACE_8)
            .p(px(2.))
            .rounded(tokens::R_CONTROL)
            .bg(c.field)
            .child(seg("ws-work", "Work", work, !self.personal, cx))
            .child(seg("ws-personal", "Personal", personal, self.personal, cx))
    }

    #[allow(clippy::too_many_arguments)]
    fn repo_row(
        &self,
        d: &Folder,
        active: bool,
        kind_icon: &'static str,
        here: bool,
        open: bool,
        c: &Colors,
        dark: bool,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let kids = !d.chats.is_empty() || !d.trees.is_empty();
        let branch = d
            .repo
            .as_ref()
            .map(|r| r.branch.clone())
            .filter(|b| !folders::is_default(b));
        let hues = if dark { HUES_DARK } else { HUES_LIGHT };
        let hue: Hsla = rgb(hues[folders::hue_index(&d.name, 8)]).into();
        let key = d.cwd.clone();
        let start = d.cwd.clone();
        let group: SharedString = format!("ws-row-{}", d.cwd).into();
        div()
            .id(SharedString::from(format!("ws-repo-{}", d.cwd)))
            .group(group.clone())
            .flex()
            .items_start()
            .gap(tokens::SPACE_4)
            .min_h(tokens::H_NAV)
            .py(tokens::SPACE_4)
            .pl(px(3.))
            .pr(INSET)
            .cursor_pointer()
            .hover(|s| s.bg(c.list_hover))
            .child(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .w(px(16.))
                    .h(px(20.))
                    .when(kids, |s| {
                        s.child(icon(if open { "chevron-down" } else { "chevron-right" }, px(16.), c.fg))
                    }),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .h(px(20.))
                    .child(icon(kind_icon, px(16.), hue)),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .pl(tokens::SPACE_2)
                    .child(
                        div()
                            .h(px(20.))
                            .flex()
                            .items_center()
                            .text_color(if here {
                                c.accent
                            } else if active {
                                c.fg
                            } else {
                                c.fg_muted
                            })
                            .child(d.name.clone()),
                    )
                    .children(branch.map(|b| {
                        div()
                            .flex_none()
                            .self_start()
                            .max_w_full()
                            .overflow_hidden()
                            .text_ellipsis()
                            .whitespace_nowrap()
                            .px(tokens::SPACE_6)
                            .rounded(tokens::R_CONTROL)
                            .bg(c.list_selected)
                            .text_size(tokens::TEXT_META)
                            .text_color(c.fg_muted)
                            .child(b)
                    })),
            )
            .child(
                div().invisible().group_hover(group, |s| s.visible()).child(
                    act(SharedString::from(format!("ws-new-{}", d.cwd)), "add", c)
                        .tooltip(|w, cx| Tooltip::new("New chat in this folder").build(w, cx))
                        .on_click(cx.listener(move |_, _, _, cx| {
                            cx.stop_propagation();
                            cx.emit(WorkspaceEvent::New(start.clone()));
                        })),
                ),
            )
            .on_click(cx.listener(move |w, _, _, cx| {
                if kids {
                    Self::flip(&mut w.toggled, &key);
                    cx.notify();
                }
            }))
    }

    fn sub_row(
        id: SharedString,
        lead: Option<&str>,
        text: String,
        when: String,
        on: bool,
        c: &Colors,
    ) -> Stateful<Div> {
        div()
            .id(id)
            .flex()
            .items_start()
            .gap(tokens::SPACE_6)
            .min_h(tokens::H_NAV)
            .py(tokens::SPACE_4)
            .pl(px(36.))
            .pr(INSET)
            .cursor_pointer()
            .when(on, |d| d.bg(c.list_selected))
            .when(!on, |d| d.hover(|s| s.bg(c.list_hover)))
            .children(lead.map(|l| {
                div()
                    .h(px(20.))
                    .flex()
                    .items_center()
                    .child(icon(l, px(16.), c.fg_muted))
            }))
            .child(div().flex_1().min_w_0().line_height(px(20.)).child(text))
            .child(
                div()
                    .flex_none()
                    .h(px(20.))
                    .flex()
                    .items_center()
                    .text_size(tokens::TEXT_META)
                    .text_color(c.fg_muted)
                    .child(when),
            )
    }
}

impl Render for WorkspaceView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = Theme::of(cx);
        let (c, dark) = (theme.c, theme.dark);
        let now = now();
        let store = self.store.read(cx);
        let cwd = store.chats.session.cwd.clone().unwrap_or_default();
        let current = store.chats.session.session_id.clone();
        let live: Vec<String> = store.chats.live.iter().map(|l| l.cwd.clone()).collect();
        let live: Vec<&str> = live.iter().map(String::as_str).collect();
        let q = self.filter.read(cx).value().to_string();
        let all = folders::build(&self.data.repos, &self.data.trees, &self.data.chats);
        let shown = folders::filter(all, &q);
        let here = shown
            .iter()
            .filter(|f| folders::inside(&cwd, &f.cwd))
            .max_by_key(|f| f.cwd.len())
            .map(|f| f.cwd.clone());
        let personal_n = shown
            .iter()
            .filter(|f| folders::is_personal(&f.cwd, &self.data.root))
            .count();
        let work_n = shown.len() - personal_n;
        let mine: Vec<Folder> = shown
            .into_iter()
            .filter(|f| folders::is_personal(&f.cwd, &self.data.root) == self.personal)
            .collect();
        let groups = folders::by_kind(&mine, &live, now);
        let mut tree = div().flex().flex_col();
        for g in &groups {
            let kind = g.kind;
            let open = !q.is_empty() || !self.shut.contains(&kind);
            tree = tree.child(
                parts::section(SharedString::from(format!("ws-kind-{kind}")), g.label, Some(open), &c)
                    .mt(tokens::SPACE_4)
                    .child(parts::count_pill(g.items.len(), &c))
                    .on_click(cx.listener(move |w, _, _, cx| {
                        match w.shut.iter().position(|k| *k == kind) {
                            Some(i) => {
                                w.shut.remove(i);
                            }
                            None => w.shut.push(kind),
                        }
                        cx.notify();
                    })),
            );
            if !open {
                continue;
            }
            for &(d, active) in &g.items {
                let is_here = here.as_deref() == Some(d.cwd.as_str());
                let lit = is_here || live.iter().any(|l| folders::inside(l, &d.cwd));
                let open = d.hit || (lit != self.toggled.contains(&d.cwd));
                tree = tree.child(self.repo_row(d, active, g.icon, is_here, open, &c, dark, cx));
                if !open {
                    continue;
                }
                for w in &d.trees {
                    let start = w.cwd.clone();
                    tree = tree.child(
                        Self::sub_row(
                            format!("ws-tree-{}", w.id).into(),
                            Some("git-branch"),
                            w.name.rsplit('/').next().unwrap_or(&w.name).to_owned(),
                            ago(now - w.last_active),
                            false,
                            &c,
                        )
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(WorkspaceEvent::New(start.clone())))),
                    );
                }
                let full = !q.is_empty() || self.full.contains(&d.cwd);
                let n = if full { d.chats.len() } else { d.chats.len().min(PAGE) };
                for s in &d.chats[..n] {
                    let id = s.session_id.clone();
                    let title = if s.title.is_empty() {
                        "New chat".into()
                    } else {
                        s.title.clone()
                    };
                    tree = tree.child(
                        Self::sub_row(
                            format!("ws-chat-{id}").into(),
                            None,
                            title,
                            ago(now - s.last_modified),
                            current.as_deref() == Some(id.as_str()),
                            &c,
                        )
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(WorkspaceEvent::Open(id.clone())))),
                    );
                }
                if q.is_empty() && d.chats.len() > PAGE {
                    let key = d.cwd.clone();
                    tree = tree.child(
                        Self::sub_row(
                            format!("ws-more-{}", d.cwd).into(),
                            None,
                            if full {
                                "Show less".into()
                            } else {
                                format!("Show all {}", d.chats.len())
                            },
                            String::new(),
                            false,
                            &c,
                        )
                        .text_color(c.fg_muted)
                        .on_click(cx.listener(move |w, _, _, cx| {
                            Self::flip(&mut w.full, &key);
                            cx.notify();
                        })),
                    );
                }
            }
        }
        if self.loaded && groups.is_empty() {
            tree = tree.child(
                div()
                    .px(INSET)
                    .py(tokens::SPACE_6)
                    .text_color(c.fg_muted)
                    .child(if q.is_empty() {
                        "No repos here"
                    } else {
                        "No repo or chat matches"
                    }),
            );
        }
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(self.head(cwd, &c, cx))
            .child(self.switch(work_n, personal_n, &c, cx))
            .child(
                div()
                    .id("ws-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .pb(tokens::SPACE_8)
                    .child(tree),
            )
    }
}
