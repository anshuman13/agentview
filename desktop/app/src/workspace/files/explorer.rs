// The chat folder as a tree: folders open on click and load on first open, files open in the viewer. The toolbar
// creates, renames (a new folder in the path moves it) and deletes (to the trash) the selected entry.
use std::collections::{HashMap, HashSet};

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{OpenFile, TreeRow, fetch, join, moved_path, parent_of, tree_rows};
use crate::net::{Api, TreeEntry};
use crate::theme::{Theme, tokens};

#[derive(Debug, Clone, PartialEq)]
enum Edit {
    Create { parent: String, dir: bool },
    Rename { from: String },
}

pub struct Explorer {
    api: Api,
    chat: String,
    dirs: HashMap<String, Vec<TreeEntry>>,
    expanded: HashSet<String>,
    loading: HashSet<String>,
    pub rows: Vec<TreeRow>,
    pub selected: Option<String>,
    edit: Option<Edit>,
    confirm_delete: bool,
    error: Option<String>,
    input: Entity<InputState>,
    _sub: Subscription,
}

impl EventEmitter<OpenFile> for Explorer {}

impl Explorer {
    pub fn new(api: Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx));
        let sub = cx.subscribe(&input, |e, _, ev: &InputEvent, cx| {
            if let InputEvent::PressEnter { .. } = ev {
                e.submit(cx);
            }
        });
        Self {
            api,
            chat: String::new(),
            dirs: HashMap::new(),
            expanded: HashSet::new(),
            loading: HashSet::new(),
            rows: vec![],
            selected: None,
            edit: None,
            confirm_delete: false,
            error: None,
            input,
            _sub: sub,
        }
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.dirs.clear();
        self.expanded.clear();
        self.selected = None;
        self.edit = None;
        self.relist(cx);
    }

    // Lists every loaded folder again.
    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        let mut paths: Vec<String> = self.dirs.keys().cloned().collect();
        if paths.is_empty() {
            paths.push(String::new());
        }
        for p in paths {
            self.load(p, cx);
        }
    }

    fn load(&mut self, path: String, cx: &mut Context<Self>) {
        if self.chat.is_empty() || !self.loading.insert(path.clone()) {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        fetch(
            cx,
            move || (api.dir(&chat, &path), path),
            |e, (r, path), cx| {
                e.loading.remove(&path);
                match r {
                    Ok(list) => {
                        e.dirs.insert(path, list);
                    }
                    // A folder gone since is dropped, so it is not asked for again.
                    Err(_) => {
                        e.expanded.remove(&path);
                        e.dirs.remove(&path);
                    }
                }
                e.relist(cx);
            },
        );
    }

    fn relist(&mut self, cx: &mut Context<Self>) {
        let (rows, missing) = tree_rows(&self.dirs, &self.expanded, false);
        self.rows = rows;
        for p in missing {
            self.load(p, cx);
        }
        cx.notify();
    }

    fn click(&mut self, row: &TreeRow, cx: &mut Context<Self>) {
        self.selected = Some(row.path.clone());
        self.confirm_delete = false;
        if row.dir {
            if !self.expanded.remove(&row.path) {
                self.expanded.insert(row.path.clone());
            }
            self.relist(cx);
        } else {
            cx.emit(OpenFile {
                path: row.path.clone(),
                line: None,
            });
            cx.notify();
        }
    }

    fn selected_row(&self) -> Option<&TreeRow> {
        self.selected
            .as_ref()
            .and_then(|s| self.rows.iter().find(|r| &r.path == s))
    }

    fn start(&mut self, edit: Edit, window: &mut Window, cx: &mut Context<Self>) {
        let text = match &edit {
            Edit::Rename { from } => from.clone(),
            Edit::Create { .. } => String::new(),
        };
        self.edit = Some(edit);
        self.error = None;
        self.input.update(cx, |i, cx| {
            i.set_value(text, window, cx);
            i.focus(window, cx);
        });
        cx.notify();
    }

    fn create(&mut self, dir: bool, window: &mut Window, cx: &mut Context<Self>) {
        let parent = match self.selected_row() {
            Some(r) if r.dir => r.path.clone(),
            Some(r) => parent_of(&r.path).to_owned(),
            None => String::new(),
        };
        if !parent.is_empty() {
            self.expanded.insert(parent.clone());
        }
        self.start(Edit::Create { parent, dir }, window, cx);
    }

    fn rename(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(from) = self.selected.clone() {
            self.start(Edit::Rename { from }, window, cx);
        }
    }

    fn submit(&mut self, cx: &mut Context<Self>) {
        let Some(edit) = self.edit.clone() else {
            return;
        };
        let text = self.input.read(cx).value().trim().trim_matches('/').to_owned();
        if text.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let (target, open) = match &edit {
            Edit::Create { parent, dir } => (join(parent, &text), !dir),
            Edit::Rename { .. } => (text.clone(), false),
        };
        let to = target.clone();
        fetch(
            cx,
            move || match edit {
                Edit::Create { dir, .. } => api.create(&chat, &to, dir),
                Edit::Rename { from } => api.rename(&chat, &from, &to).map(|_| ()),
            },
            move |e, r, cx| match r {
                Ok(()) => {
                    e.moved(target.clone());
                    e.edit = None;
                    e.selected = Some(target.clone());
                    if open {
                        cx.emit(OpenFile {
                            path: target,
                            line: None,
                        });
                    }
                    e.refresh(cx);
                }
                Err(err) => {
                    e.error = Some(err.to_string());
                    cx.notify();
                }
            },
        );
    }

    // Keeps a renamed folder open under its new path, and opens the folders a move went into.
    fn moved(&mut self, to: String) {
        if let Some(Edit::Rename { from }) = &self.edit {
            self.expanded = self
                .expanded
                .iter()
                .map(|p| moved_path(p, from, &to).unwrap_or_else(|| p.clone()))
                .collect();
            self.dirs.retain(|p, _| moved_path(p, from, &to).is_none());
        }
        let mut p = parent_of(&to);
        while !p.is_empty() {
            self.expanded.insert(p.to_owned());
            p = parent_of(p);
        }
    }

    fn delete(&mut self, cx: &mut Context<Self>) {
        let Some(path) = self.selected.clone() else {
            return;
        };
        if !self.confirm_delete {
            self.confirm_delete = true;
            cx.notify();
            return;
        }
        self.confirm_delete = false;
        let (api, chat, p) = (self.api.clone(), self.chat.clone(), path.clone());
        fetch(
            cx,
            move || api.delete(&chat, &p),
            move |e, r, cx| {
                match r {
                    Ok(()) => {
                        e.selected = None;
                        e.expanded.retain(|x| moved_path(x, &path, "").is_none());
                    }
                    Err(err) => e.error = Some(err.to_string()),
                }
                e.refresh(cx);
            },
        );
    }

    fn cancel(&mut self, cx: &mut Context<Self>) {
        self.edit = None;
        self.error = None;
        cx.notify();
    }
}

impl Render for Explorer {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let this = cx.entity();
        let has_sel = self.selected.is_some();
        let tool = |id: &'static str, label: &'static str| Button::new(id).label(label).ghost().xsmall();
        let toolbar = div()
            .flex()
            .flex_wrap()
            .gap(tokens::SPACE_4)
            .px(tokens::SPACE_8)
            .py(tokens::SPACE_4)
            .child(tool("new-file", "New File").on_click(cx.listener(|e, _, w, cx| e.create(false, w, cx))))
            .child(tool("new-folder", "New Folder").on_click(cx.listener(|e, _, w, cx| e.create(true, w, cx))))
            .child(
                tool("rename", "Rename")
                    .disabled(!has_sel)
                    .on_click(cx.listener(|e, _, w, cx| e.rename(w, cx))),
            )
            .child(
                tool(
                    "delete",
                    if self.confirm_delete {
                        "Confirm Delete"
                    } else {
                        "Delete"
                    },
                )
                .disabled(!has_sel)
                .when(self.confirm_delete, |b| b.danger())
                .on_click(cx.listener(|e, _, _, cx| e.delete(cx))),
            )
            .child(tool("refresh", "Refresh").on_click(cx.listener(|e, _, _, cx| e.refresh(cx))));
        let editing = self.edit.as_ref().map(|edit| {
            let label = match edit {
                Edit::Create { dir: true, parent } => format!("New folder in {}", shown_dir(parent)),
                Edit::Create { dir: false, parent } => format!("New file in {}", shown_dir(parent)),
                Edit::Rename { .. } => "Rename or move to".to_string(),
            };
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_4)
                .px(tokens::SPACE_8)
                .pb(tokens::SPACE_4)
                .capture_key_down(cx.listener(|e, ev: &KeyDownEvent, _, cx| {
                    if ev.keystroke.key == "escape" {
                        e.cancel(cx);
                        cx.stop_propagation();
                    }
                }))
                .child(div().text_size(tokens::TEXT_META).text_color(c.fg_muted).child(label))
                .child(Input::new(&self.input))
        });
        let rows = self.rows.clone();
        let selected = self.selected.clone();
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(toolbar)
            .children(editing)
            .children(
                self.error
                    .clone()
                    .map(|e| div().px(tokens::SPACE_8).text_color(c.err).child(e)),
            )
            .child(
                uniform_list("explorer-rows", rows.len(), move |range, _, _| {
                    range
                        .map(|i| {
                            let row = rows[i].clone();
                            let on = selected.as_deref() == Some(row.path.as_str());
                            let this = this.clone();
                            div()
                                .id(ElementId::Name(row.path.clone().into()))
                                .flex()
                                .items_center()
                                .gap(tokens::SPACE_4)
                                .h(tokens::H_TREE)
                                .pl(tokens::SPACE_8 + tokens::SPACE_12 * row.depth as f32)
                                .whitespace_nowrap()
                                .when(on, |d| d.bg(c.list_selected))
                                .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
                                .child(div().w(tokens::SPACE_12).text_color(c.fg_muted).child(if row.dir {
                                    "›"
                                } else {
                                    ""
                                }))
                                .child(row.name.clone())
                                .on_click(move |_, _, cx| this.update(cx, |e, cx| e.click(&row, cx)))
                        })
                        .collect()
                })
                .flex_1(),
            )
    }
}

fn shown_dir(p: &str) -> &str {
    if p.is_empty() { "the root" } else { p }
}
