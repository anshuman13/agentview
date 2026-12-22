// The Workspace view: the title with open-folder and new-chat buttons, the search, a Work/Personal switch where both have
// repos, then repos grouped by kind with their worktrees and saved chats.
use crate::theme::kit::Tip as _;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::folders::{self, Folder};
use super::parts::{self, INSET, act, icon};
use super::projects::ago;
use super::rules::{self, Mark};
use super::{View, live_of, live_rows, needs};
use crate::net::{Repo, SavedSession, Worktree};
use crate::shell::wake::{self, Every, Scope};
use crate::store::{Changed, Store};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};

// Where the icon of a repo, a worktree or a chat's state starts.
const LEAD: Pixels = px(23.);
// Chats shown under a folder before "Show all".
const PAGE: usize = kit::FOLD;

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
    // Why the last read failed; the rows before it stay.
    failed: Option<String>,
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
        let filter = cx.new(|cx| InputState::new(window, cx).placeholder("Search repos and chats"));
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
            failed: None,
        }
    }

    fn load(&self, cx: &mut Context<Self>) {
        let api = self.store.read(cx).api();
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move {
                    Ok::<_, String>(Data {
                        repos: api.repos()?,
                        chats: api.saved_sessions()?,
                        trees: api.worktrees(),
                        root: api.personal_root(),
                    })
                })
                .await;
            let _ = this.update(cx, |s, cx| {
                let (got, failed) = match got {
                    Ok(data) => (Some(data), None),
                    Err(e) => (None, Some(e)),
                };
                if s.failed != failed {
                    s.failed = failed;
                    cx.notify();
                }
                if let Some(got) = got.filter(|got| s.data != *got || !s.loaded) {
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
            .child(div().flex_1())
            .child(
                act("ws-open", "folder-opened", c)
                    .tip("Start a chat in a folder")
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
                    .tip("New chat here")
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(WorkspaceEvent::New(cwd.clone())))),
            )
    }

    fn switch(&self, c: &Colors, cx: &mut Context<Self>) -> Div {
        let seg = |id: &'static str, label: &'static str, on: bool, cx: &mut Context<Self>| {
            kit::seg_item(id, label, on, c)
                .flex_1()
                .justify_center()
                .on_click(cx.listener(move |w, _, _, cx| w.pick(id == "ws-personal", cx)))
        };
        let items = [
            seg("ws-work", "Work", !self.personal, cx),
            seg("ws-personal", "Personal", self.personal, cx),
        ];
        kit::segmented(items, c).mx(INSET).mb(tokens::SPACE_8)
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
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let kids = !d.chats.is_empty() || !d.trees.is_empty();
        let branch = d
            .repo
            .as_ref()
            .map(|r| r.branch.clone())
            .filter(|b| !folders::is_default(b));
        let hues = [
            c.hue_blue,
            c.hue_violet,
            c.hue_teal,
            c.hue_amber,
            c.hue_magenta,
            c.hue_sky,
            c.hue_green,
            c.hue_orange,
        ];
        let hue = hues[folders::hue_index(&d.name, 8)];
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
                                c.fg_strong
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
                            .rounded(tokens::R_ROW)
                            .bg(c.list_selected)
                            .text_size(tokens::TEXT_META)
                            .text_color(c.fg_muted)
                            .child(b)
                    })),
            )
            .child(
                div().invisible().group_hover(group, |s| s.visible()).child(
                    act(SharedString::from(format!("ws-new-{}", d.cwd)), "add", c)
                        .tip("New chat in this folder")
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

    // A worktree, a chat or "Show all" under a repo: `lead` stands under the repo's icon.
    fn sub_row(
        id: SharedString,
        lead: Div,
        text: &str,
        doing: Option<String>,
        when: String,
        c: &Colors,
    ) -> Stateful<Div> {
        parts::chat_row(id, LEAD, tokens::SPACE_6)
            .cursor_pointer()
            .hover(|s| s.bg(c.list_hover))
            .child(lead)
            .child(parts::chat_lines(parts::chat_title(text), doing, c))
            .child(parts::chat_time(when, c))
    }
}

impl Render for WorkspaceView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = Theme::of(cx);
        let c = theme.c;
        let now = now();
        let store = self.store.read(cx);
        let cwd = store.chats.session.cwd.clone().unwrap_or_default();
        let current = store.chats.session.session_id.clone();
        let chats = store.chats.live.clone();
        let live: Vec<&str> = chats.iter().map(|l| l.cwd.as_str()).collect();
        let states = live_rows(&self.data.chats, &chats);
        let q = self.filter.read(cx).value().to_string();
        let all = folders::build(&self.data.repos, &self.data.trees, &self.data.chats);
        let is_mine = |f: &Folder| folders::is_personal(&f.cwd, &self.data.root);
        // With repos on one side only there is nothing to switch, so that side shows.
        let (theirs, work) = (all.iter().any(is_mine), all.iter().any(|f| !is_mine(f)));
        let both = theirs && work;
        let personal = if both { self.personal } else { theirs };
        let shown = folders::filter(all, &q);
        let here = shown
            .iter()
            .filter(|f| folders::inside(&cwd, &f.cwd))
            .max_by_key(|f| f.cwd.len())
            .map(|f| f.cwd.clone());
        let mine: Vec<Folder> = shown.into_iter().filter(|f| is_mine(f) == personal).collect();
        let groups = folders::by_kind(&mine, &live, now);
        let mut tree = div().flex().flex_col();
        for g in &groups {
            let kind = g.kind;
            let open = !q.is_empty() || !self.shut.contains(&kind);
            tree = tree.child(
                parts::section(SharedString::from(format!("ws-kind-{kind}")), g.label, Some(open), &c)
                    .mt(tokens::SPACE_4)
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
                tree = tree.child(self.repo_row(d, active, g.icon, is_here, open, &c, cx));
                if !open {
                    continue;
                }
                for w in &d.trees {
                    let start = w.cwd.clone();
                    tree = tree.child(
                        Self::sub_row(
                            format!("ws-tree-{}", w.id).into(),
                            parts::chat_state(None, &c).child(icon("git-branch", px(16.), c.fg_muted)),
                            w.name.rsplit('/').next().unwrap_or(&w.name),
                            None,
                            ago(now - w.last_active),
                            &c,
                        )
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(WorkspaceEvent::New(start.clone())))),
                    );
                }
                let full = !q.is_empty() || self.full.contains(&d.cwd);
                let n = if full { d.chats.len() } else { d.chats.len().min(PAGE) };
                let mut chats: Vec<&SavedSession> = d.chats.iter().collect();
                chats.sort_by_key(|s| !needs(&states, &s.session_id));
                for &s in &chats[..n] {
                    let id = s.session_id.clone();
                    let on = current.as_deref() == Some(id.as_str());
                    let open = live_of(&states, &id);
                    let mark = Mark::of(Some(s), open);
                    let last = open.map_or(0.0, |l| l.last_active as f64).max(s.last_modified);
                    tree = tree.child(
                        Self::sub_row(
                            format!("ws-chat-{id}").into(),
                            parts::chat_state(mark.state, &c),
                            &s.title,
                            open.and_then(|l| rules::doing(l, mark.state)),
                            ago(now - last),
                            &c,
                        )
                        .when(on, |d| d.bg(c.list_selected))
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(WorkspaceEvent::Open(id.clone())))),
                    );
                }
                if q.is_empty() && d.chats.len() > PAGE {
                    let key = d.cwd.clone();
                    let label = if full {
                        "Show less".to_owned()
                    } else {
                        format!("Show all {}", d.chats.len())
                    };
                    tree = tree.child(
                        Self::sub_row(
                            format!("ws-more-{}", d.cwd).into(),
                            parts::chat_state(None, &c),
                            &label,
                            None,
                            String::new(),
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
            tree = tree.child(div().px(INSET).py(tokens::SPACE_6).text_color(c.fg_muted).child(
                match (q.is_empty(), both, personal) {
                    (true, _, _) => "No repos here",
                    (_, false, _) => "No repo or chat matches",
                    (_, _, false) => "No repo or chat in Work matches",
                    _ => "No repo or chat in Personal matches",
                },
            ));
        }
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(self.head(cwd, &c, cx))
            .child(parts::search(&self.filter, &c).mb(tokens::SPACE_8))
            .children(both.then(|| self.switch(&c, cx)))
            .children(self.failed.clone().map(|e| {
                let retry = kit::button("ws-retry", "Retry", &c).on_click(cx.listener(|w, _, _, cx| w.load(cx)));
                kit::failed(format!("Could not load the repos: {e}"), Some(retry), &c)
                    .flex_none()
                    .mx(tokens::SPACE_8)
            }))
            .child(
                div()
                    .id("ws-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .restrict_scroll_to_axis()
                    .pb(tokens::SPACE_8)
                    .child(tree),
            )
    }
}
