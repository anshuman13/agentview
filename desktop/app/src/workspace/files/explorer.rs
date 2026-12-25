// The Explorer pane: the chat folder as a tree (folders open on click and load on first open,
// files open in the editor, git changes tinted), then the Outline and Timeline folds. The Files header creates,
// renames (a new folder in the path moves it) and deletes (to the trash) the selected entry.
use crate::page_text::PageText;
use crate::theme::kit::Tip as _;
use std::collections::{HashMap, HashSet};

use gpui_kit::component::Sizable;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::menu::{ContextMenuExt, PopupMenuItem};
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::{OpenFile, PreviewFile, TREE, TreeRow, fetch, join, moved_path, outline, parent_of, tree_rows};
use crate::net::{Api, GraphCommit, NO_ANSWER, NO_SERVER, NetResult, TreeEntry, has_language};
use crate::sidebar::parts;
use crate::theme::{Theme, file_icon, icons, kit, tokens};

// A repo with up to this many files and folders at its top opens with those folders unfolded.
const FEW: usize = 8;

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
    // The chat's repo is not listed yet since the chat opened.
    fresh: bool,
    pub rows: Vec<TreeRow>,
    pub selected: Option<String>,
    edit: Option<Edit>,
    confirm_delete: bool,
    error: Option<String>,
    // Why a folder could not be listed.
    unread: Option<String>,
    input: Entity<InputState>,
    // The file the editor shows.
    pub shown: Option<String>,
    root: String,
    cwd: String,
    pub focus: FocusHandle,
    branch: String,
    changed: HashMap<String, String>,
    // The Outline and Timeline folds.
    folds: [bool; 2],
    // The shown file's Outline symbols and Timeline commits, and the file each was loaded for.
    symbols: Vec<outline::Symbol>,
    commits: Vec<GraphCommit>,
    loaded: [String; 2],
    // Why the Outline or the Timeline did not load.
    unfolded: [Option<String>; 2],
    // The shown file's row is scrolled to once its folders are listed.
    reveal: bool,
    scroll: UniformListScrollHandle,
    _sub: Subscription,
}

impl Explorer {
    // What a chat reads of it: the folder and the file or folder you selected.
    pub fn page_text(&self) -> String {
        PageText::new("Explorer")
            .fact(
                "Explorer shows the folder",
                if self.root.is_empty() { &self.cwd } else { &self.root },
            )
            .fact("Selected in the Explorer", self.selected.as_deref().unwrap_or_default())
            .text
    }
}

impl EventEmitter<OpenFile> for Explorer {}
impl EventEmitter<PreviewFile> for Explorer {}

// A file or folder was moved to `to`, or deleted without one.
pub struct Moved {
    pub from: String,
    pub to: Option<String>,
}

impl EventEmitter<Moved> for Explorer {}

// Asks to show what a commit changed in a file.
pub struct ShowCommit {
    pub commit: GraphCommit,
    pub path: String,
}

impl EventEmitter<ShowCommit> for Explorer {}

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
            fresh: true,
            rows: vec![],
            selected: None,
            edit: None,
            confirm_delete: false,
            error: None,
            unread: None,
            input,
            shown: None,
            root: String::new(),
            cwd: String::new(),
            focus: cx.focus_handle(),
            branch: String::new(),
            changed: HashMap::new(),
            folds: [false, false],
            symbols: vec![],
            commits: vec![],
            loaded: [String::new(), String::new()],
            unfolded: [None, None],
            reveal: false,
            scroll: UniformListScrollHandle::new(),
            _sub: sub,
        }
    }

    // The files are in `dir`, the chat's worktree or its folder; the title is the project's name.
    pub fn set_root(&mut self, cwd: &str, dir: &str, cx: &mut Context<Self>) {
        self.cwd = dir.trim_end_matches('/').to_owned();
        let name = cwd.trim_end_matches('/').rsplit('/').next().unwrap_or(cwd).to_owned();
        if name != self.root {
            self.root = name;
            cx.notify();
        }
    }

    pub fn set_shown(&mut self, shown: Option<String>, cx: &mut Context<Self>) {
        if shown == self.shown {
            return;
        }
        self.shown = shown.clone();
        if let Some(path) = shown {
            let mut p = parent_of(&path);
            while !p.is_empty() {
                self.expanded.insert(p.to_owned());
                p = parent_of(p);
            }
            self.selected = Some(path);
            self.reveal = true;
            self.relist(cx);
        }
        self.load_folds(cx);
        cx.notify();
    }

    // Loads the open Outline and Timeline for the shown file when they were loaded for another one.
    fn load_folds(&mut self, cx: &mut Context<Self>) {
        let Some(path) = self.shown.clone() else {
            return;
        };
        if self.chat.is_empty() {
            return;
        }
        if self.folds[0] && self.loaded[0] != path {
            self.loaded[0] = path.clone();
            let (api, chat, p, at) = (self.api.clone(), self.chat.clone(), path.clone(), path.clone());
            fetch(
                cx,
                move || -> NetResult<Vec<outline::Symbol>> {
                    let file = api.read_file(&chat, &p)?;
                    if outline::has_markdown(&p) {
                        return Ok(outline::markdown(&file.content));
                    }
                    if has_language(&p)
                        && let Ok(r) = api.ts(&chat, &p, &file.content, "navtree", 0)
                    {
                        return Ok(r
                            .symbols
                            .unwrap_or_default()
                            .into_iter()
                            .map(|s| outline::Symbol {
                                icon: outline::kind_icon(&s.kind),
                                name: s.name,
                                line: s.line,
                                depth: s.depth,
                            })
                            .collect());
                    }
                    Ok(outline::scan(&file.content))
                },
                move |e, symbols, cx| {
                    if e.loaded[0] == at {
                        (e.symbols, e.unfolded[0]) = or_why(symbols);
                        cx.notify();
                    }
                },
            );
        }
        if self.folds[1] && self.loaded[1] != path {
            self.loaded[1] = path.clone();
            let (api, chat, p) = (self.api.clone(), self.chat.clone(), path.clone());
            fetch(
                cx,
                move || api.file_log(&chat, &p, 50).map(|g| g.commits),
                move |e, commits, cx| {
                    if e.loaded[1] == path {
                        (e.commits, e.unfolded[1]) = or_why(commits);
                        cx.notify();
                    }
                },
            );
        }
    }

    pub fn load_git(&mut self, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        fetch(
            cx,
            move || api.git_status(&chat),
            |e, r, cx| {
                if let Ok(st) = r {
                    e.branch = st.branch;
                    e.changed = st.files.into_iter().map(|f| (f.path, f.status)).collect();
                    cx.notify();
                }
            },
        );
    }

    fn copy_path(&self, path: &str, absolute: bool, cx: &mut Context<Self>) {
        let text = if absolute {
            join(&self.cwd, path)
        } else {
            path.to_owned()
        };
        cx.write_to_clipboard(ClipboardItem::new_string(text));
    }

    fn key(&mut self, ev: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if self.edit.is_some() {
            return;
        }
        let k = &ev.keystroke;
        let plain = !k.modifiers.modified();
        match k.key.as_str() {
            "up" if plain => self.step(false, cx),
            "down" if plain => self.step(true, cx),
            "left" if plain => self.fold(cx),
            "right" if plain => self.unfold(cx),
            "enter" if plain => {
                if let Some(row) = self.selected_row().cloned() {
                    self.click(&row, false, cx);
                }
            }
            "n" if plain => self.create(false, window, cx),
            "f2" => self.rename(window, cx),
            "backspace" if k.modifiers.platform => self.delete(cx),
            "delete" => self.delete(cx),
            _ => return,
        }
        cx.stop_propagation();
    }

    fn pick(&mut self, path: String, cx: &mut Context<Self>) {
        self.selected = Some(path);
        self.reveal = true;
        self.relist(cx);
    }

    fn step(&mut self, down: bool, cx: &mut Context<Self>) {
        let at = self
            .selected
            .as_ref()
            .and_then(|s| self.rows.iter().position(|r| &r.path == s));
        let to = match at {
            Some(i) if down => i + 1,
            Some(i) => i.saturating_sub(1),
            None => 0,
        };
        if let Some(path) = self.rows.get(to).map(|r| r.path.clone()) {
            self.pick(path, cx);
        }
    }

    // Folds the open folder, or goes up to the folder the row is in.
    fn fold(&mut self, cx: &mut Context<Self>) {
        let Some(row) = self.selected_row().cloned() else {
            return;
        };
        if row.dir && self.expanded.contains(&row.path) {
            self.click(&row, false, cx);
        } else if row.depth > 0 {
            self.pick(parent_of(&row.path).to_owned(), cx);
        }
    }

    fn unfold(&mut self, cx: &mut Context<Self>) {
        let Some(row) = self.selected_row().filter(|r| r.dir).cloned() else {
            return;
        };
        if self.expanded.contains(&row.path) {
            self.step(true, cx);
        } else {
            self.click(&row, false, cx);
        }
    }

    fn collapse_all(&mut self, cx: &mut Context<Self>) {
        self.expanded.clear();
        self.relist(cx);
    }

    // The git letter of a file, or of a folder holding changes ("" then, tint only).
    fn change(&self, row: &TreeRow) -> Option<&str> {
        if row.dir {
            let prefix = format!("{}/", row.path);
            return self.changed.keys().any(|p| p.starts_with(&prefix)).then_some("");
        }
        self.changed.get(&row.path).map(String::as_str)
    }

    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.dirs.clear();
        self.expanded.clear();
        self.loading.clear();
        self.fresh = true;
        self.selected = None;
        self.confirm_delete = false;
        self.edit = None;
        self.unread = None;
        self.changed.clear();
        self.relist(cx);
        self.load_git(cx);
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
        self.load_git(cx);
        self.loaded = Default::default();
        self.load_folds(cx);
    }

    fn load(&mut self, path: String, cx: &mut Context<Self>) {
        if self.chat.is_empty() || !self.loading.insert(path.clone()) {
            return;
        }
        let (api, chat, of) = (self.api.clone(), self.chat.clone(), self.chat.clone());
        fetch(
            cx,
            move || (api.dir(&chat, &path), path),
            move |e, (r, path), cx| {
                // Another chat opened since.
                if e.chat != of {
                    return;
                }
                e.loading.remove(&path);
                match r {
                    Ok(list) => {
                        e.unread = None;
                        if path.is_empty() && std::mem::take(&mut e.fresh) {
                            e.unfold_top(&list);
                        }
                        e.dirs.insert(path, list);
                    }
                    Err(err) => {
                        let text = err.to_string();
                        let (had, root) = (e.dirs.contains_key(&path), path.is_empty());
                        // What is listed stays while the server is away. A folder gone since is dropped, so it is
                        // not asked for again.
                        if !(had && (root || text == NO_SERVER || text == NO_ANSWER)) {
                            e.expanded.remove(&path);
                            e.dirs.remove(&path);
                        }
                        if !had || root || text == NO_SERVER || text == NO_ANSWER {
                            e.unread = Some(text);
                        }
                        // A list without the root asks for it again at once.
                        if !e.dirs.contains_key("") {
                            cx.notify();
                            return;
                        }
                    }
                }
                e.relist(cx);
            },
        );
    }

    fn unfold_top(&mut self, top: &[TreeEntry]) {
        let shown = || top.iter().filter(|t| !t.hidden);
        if shown().count() <= FEW {
            self.expanded.extend(shown().filter(|t| t.dir).map(|t| t.name.clone()));
        }
    }

    fn relist(&mut self, cx: &mut Context<Self>) {
        let (rows, missing) = tree_rows(&self.dirs, &self.expanded, false);
        self.rows = rows;
        if self.reveal
            && let Some(i) = self
                .selected
                .as_ref()
                .and_then(|s| self.rows.iter().position(|r| &r.path == s))
        {
            self.reveal = false;
            self.scroll.scroll_to_item(i, ScrollStrategy::Nearest);
        }
        for p in missing {
            self.load(p, cx);
        }
        cx.notify();
    }

    // A single click previews a file, a double click keeps it open.
    fn click(&mut self, row: &TreeRow, preview: bool, cx: &mut Context<Self>) {
        self.selected = Some(row.path.clone());
        self.confirm_delete = false;
        if row.dir {
            if !self.expanded.remove(&row.path) {
                self.expanded.insert(row.path.clone());
            }
            self.relist(cx);
        } else if preview {
            cx.emit(PreviewFile(row.path.clone()));
            cx.notify();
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
                    if let Some(Edit::Rename { from }) = &e.edit {
                        cx.emit(Moved {
                            from: from.clone(),
                            to: Some(target.clone()),
                        });
                    }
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
                    let what = match &e.edit {
                        Some(Edit::Rename { .. }) => "renamed",
                        _ => "created",
                    };
                    e.error = Some(format!("Not {what}: {err}"));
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

    // Asks first; the dialog's button is `delete_now`.
    fn delete(&mut self, cx: &mut Context<Self>) {
        self.confirm_delete = self.selected.is_some();
        cx.notify();
    }

    fn delete_now(&mut self, cx: &mut Context<Self>) {
        self.confirm_delete = false;
        cx.notify();
        let Some(path) = self.selected.clone() else {
            return;
        };
        self.error = None;
        let (api, chat, p) = (self.api.clone(), self.chat.clone(), path.clone());
        fetch(
            cx,
            move || api.delete(&chat, &p),
            move |e, r, cx| {
                match r {
                    Ok(()) => {
                        e.selected = None;
                        e.expanded.retain(|x| moved_path(x, &path, "").is_none());
                        cx.emit(Moved { from: path, to: None });
                    }
                    Err(err) => e.error = Some(format!("Not deleted: {err}")),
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
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let this = cx.entity();
        let has_sel = self.selected.is_some();
        let keys = self.focus.is_focused(window);
        let icon = |name: &str, color: Hsla| {
            svg()
                .path(icons::path(name))
                .size(px(16.))
                .flex_none()
                .text_color(color)
        };
        let act = |id: &'static str, name: &'static str, tip: &'static str| parts::act(id, name, &c).tip(tip);
        let header = |id: &'static str, label: &'static str, fold: Option<(usize, bool)>| {
            parts::section(id, label, fold.map(|(_, open)| open), &c)
                .group(id)
                .when_some(fold, |d, (i, _)| {
                    d.on_click(cx.listener(move |e, _, _, cx| {
                        e.folds[i] = !e.folds[i];
                        e.load_folds(cx);
                        cx.notify();
                    }))
                })
        };

        // Files: header, repo row, the inline field, the tree.
        let files_header = header("files-header", "Files", None).child(
            div()
                .flex()
                .invisible()
                .group_hover("files-header", |s| s.visible())
                .child(
                    act("new-file", "new-file", "New file").on_click(cx.listener(|e, _, w, cx| e.create(false, w, cx))),
                )
                .child(
                    act("new-folder", "new-folder", "New folder")
                        .on_click(cx.listener(|e, _, w, cx| e.create(true, w, cx))),
                )
                .when(has_sel, |d| {
                    d.child(act("rename", "edit", "Rename").on_click(cx.listener(|e, _, w, cx| e.rename(w, cx))))
                        .child(act("delete", "trash", "Delete").on_click(cx.listener(|e, _, _, cx| e.delete(cx))))
                })
                .child(act("refresh", "refresh", "Refresh").on_click(cx.listener(|e, _, _, cx| e.refresh(cx))))
                .child(
                    act("collapse", "collapse-all", "Collapse all")
                        .on_click(cx.listener(|e, _, _, cx| e.collapse_all(cx))),
                ),
        );
        let repo = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(tokens::SPACE_6)
            .h(px(26.))
            .px(tokens::SPACE_12)
            .child(icon("repo", c.fg_muted))
            .child(div().text_color(c.fg).child(self.root.clone()))
            .child(
                div()
                    .flex_1()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(self.branch.clone()),
            );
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
                .px(tokens::SPACE_12)
                .pb(tokens::SPACE_4)
                .capture_key_down(cx.listener(|e, ev: &KeyDownEvent, _, cx| {
                    if ev.keystroke.key == "escape" {
                        e.cancel(cx);
                        cx.stop_propagation();
                    }
                }))
                .child(div().text_size(tokens::TEXT_META).text_color(c.fg_muted).child(label))
                .child(Input::new(&self.input).small())
        });
        let rows: Vec<(TreeRow, Option<String>, bool)> = self
            .rows
            .iter()
            .map(|r| {
                (
                    r.clone(),
                    self.change(r).map(str::to_owned),
                    self.expanded.contains(&r.path),
                )
            })
            .collect();
        let selected = self.selected.clone();
        let tree = uniform_list("explorer-rows", rows.len(), move |range, _, _| {
            range
                .map(|i| {
                    let (row, change, open) = rows[i].clone();
                    let on = selected.as_deref() == Some(row.path.as_str());
                    let this = this.clone();
                    let tint = change.as_ref().map(|s| match s.as_str() {
                        "?" | "A" | "U" => c.ok,
                        "D" => c.err,
                        _ => c.modified,
                    });
                    let letter = change
                        .filter(|s| !s.is_empty())
                        .map(|s| if s == "?" { "U".to_owned() } else { s });
                    div()
                        .id(ElementId::Name(row.path.clone().into()))
                        .flex()
                        .w_full()
                        .items_center()
                        .h(tokens::H_TREE)
                        .pl(tokens::SPACE_12 + px(8.) * row.depth as f32)
                        .pr(tokens::SPACE_12)
                        .whitespace_nowrap()
                        .cursor_pointer()
                        .when(on, |d| kit::picked(d, keys, &c))
                        .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
                        .child(div().flex().flex_none().w(px(16.)).when(row.dir, |d| {
                            d.child(icon(if open { "chevron-down" } else { "chevron-right" }, c.fg))
                        }))
                        .child(file_icon::icon(&row.name, row.dir, open))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .pl(tokens::SPACE_6)
                                .overflow_hidden()
                                .text_ellipsis()
                                .text_color(tint.unwrap_or(c.fg))
                                .child(row.name.clone()),
                        )
                        .children(letter.map(|l| {
                            div()
                                .pl(tokens::SPACE_4)
                                .text_size(tokens::TEXT_META)
                                .text_color(tint.unwrap_or(c.fg))
                                .child(l)
                        }))
                        .on_click({
                            let (this, row) = (this.clone(), row.clone());
                            move |ev: &ClickEvent, window, cx| {
                                this.update(cx, |e, cx| {
                                    e.focus.focus(window, cx);
                                    e.click(&row, ev.click_count() < 2, cx)
                                })
                            }
                        })
                        .context_menu(move |m, _, _| {
                            type Act = fn(&mut Explorer, &mut Window, &mut Context<Explorer>);
                            let on = |entry: PopupMenuItem, act: Act| {
                                let (this, path) = (this.clone(), row.path.clone());
                                entry.on_click(move |_, window, cx| {
                                    this.update(cx, |e, cx| {
                                        e.selected = Some(path.clone());
                                        act(e, window, cx);
                                    })
                                })
                            };
                            let item = |label: &'static str, act: Act| on(PopupMenuItem::new(label), act);
                            m.item(item("New File...", |e, w, cx| e.create(false, w, cx)))
                                .item(item("New Folder...", |e, w, cx| e.create(true, w, cx)))
                                .separator()
                                .item(on(kit::menu_item("Rename...", "F2", false), |e, w, cx| e.rename(w, cx)))
                                .item(item("Copy Path", |e, _, cx| {
                                    let p = e.selected.clone().unwrap_or_default();
                                    e.copy_path(&p, true, cx)
                                }))
                                .item(item("Copy Relative Path", |e, _, cx| {
                                    let p = e.selected.clone().unwrap_or_default();
                                    e.copy_path(&p, false, cx)
                                }))
                                .separator()
                                .item(on(kit::menu_item("Delete...", "⌘⌫", true), |e, _, cx| e.delete(cx)))
                        })
                        .into_any_element()
                })
                .collect()
        })
        .track_scroll(&self.scroll)
        .flex_1();
        let fold = |id: &'static str, label: &'static str, i: usize| {
            div()
                .border_t_1()
                .border_color(c.border)
                .child(header(id, label, Some((i, self.folds[i]))))
        };
        let shown = self.shown.clone().unwrap_or_default();
        let fold_row = |id: ElementId, depth: usize, icon_name: &'static str, text: String, meta: Option<String>| {
            div()
                .id(id)
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_6)
                .h(tokens::H_TREE)
                .pl(px(28.) + px(8.) * depth as f32)
                .pr(tokens::SPACE_12)
                .whitespace_nowrap()
                .overflow_hidden()
                .cursor_pointer()
                .hover(|d| d.bg(c.list_hover))
                .child(icon(icon_name, c.fg_muted))
                .child(div().flex_1().min_w_0().overflow_hidden().text_ellipsis().child(text))
                .children(meta.map(|m| {
                    div()
                        .flex_none()
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(m)
                }))
        };
        let fold_list = |rows: Vec<AnyElement>, empty: &'static str| {
            div()
                .id(empty)
                .flex()
                .flex_col()
                .flex_none()
                .max_h(px(240.))
                .overflow_y_scroll()
                .restrict_scroll_to_axis()
                .when(rows.is_empty(), |d| {
                    d.child(div().h(tokens::H_TREE).pl(px(28.)).text_color(c.fg_muted).child(empty))
                })
                .children(rows)
        };
        let outline_rows: Vec<AnyElement> = self
            .symbols
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let (path, line) = (shown.clone(), s.line);
                fold_row(("sym", i).into(), s.depth, s.icon, s.name.clone(), None)
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(OpenFile {
                            path: path.clone(),
                            line: Some(line),
                        })
                    }))
                    .into_any_element()
            })
            .collect();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0., |d| d.as_millis() as f64);
        let timeline_rows: Vec<AnyElement> = self
            .commits
            .iter()
            .enumerate()
            .map(|(i, cm)| {
                let (path, commit) = (shown.clone(), cm.clone());
                let meta = format!("{}, {}", cm.author.split(' ').next().unwrap_or(""), ago(now - cm.at));
                fold_row(("commit", i).into(), 0, "git-commit", cm.subject.clone(), Some(meta))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(ShowCommit {
                            commit: commit.clone(),
                            path: path.clone(),
                        })
                    }))
                    .into_any_element()
            })
            .collect();
        let unfolded = |i: usize, id: &'static str, what: &str| {
            let why = self.unfolded[i].clone()?;
            let retry = kit::button(id, "Retry", &c).on_click(cx.listener(move |e, _, _, cx| {
                e.loaded[i].clear();
                e.load_folds(cx);
            }));
            Some(
                kit::failed(format!("Could not load the {what}: {why}"), Some(retry), &c)
                    .flex_none()
                    .mx(tokens::SPACE_8)
                    .mb(tokens::SPACE_4),
            )
        };
        div()
            .key_context(TREE)
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .flex()
            .flex_col()
            .size_full()
            .text_size(tokens::TEXT_BODY)
            .child(parts::title("Explorer", &c))
            .child(files_header)
            .child(repo)
            .children(editing)
            .children(self.confirm_delete.then(|| {
                let path = self.selected.as_deref().unwrap_or_default();
                let name = path.rsplit('/').next().unwrap_or(path);
                kit::dialog(
                    "ex-delete",
                    format!("Move {name} to the Trash?"),
                    "You can put it back from the Trash in Finder.",
                    "Move to Trash",
                    cx.listener(|e, _, _, cx| e.delete_now(cx)),
                    cx.listener(|e, _, _, cx| {
                        e.confirm_delete = false;
                        cx.notify();
                    }),
                )
                .deletes()
            }))
            .children(
                self.error
                    .clone()
                    .map(|e| div().px(tokens::SPACE_12).text_color(c.err).child(e)),
            )
            .children(self.unread.clone().map(|e| {
                let retry = kit::button("ex-retry", "Retry", &c).on_click(cx.listener(|e, _, _, cx| e.refresh(cx)));
                kit::failed(format!("Could not list the files: {e}"), Some(retry), &c)
                    .flex_none()
                    .mx(tokens::SPACE_8)
            }))
            .child(tree)
            .child(fold("outline", "Outline", 0))
            .when(self.folds[0], |d| match unfolded(0, "ex-outline-retry", "outline") {
                Some(failed) => d.child(failed),
                None => d.child(fold_list(outline_rows, "No symbols")),
            })
            .child(fold("timeline", "Timeline", 1))
            .when(self.folds[1], |d| match unfolded(1, "ex-timeline-retry", "timeline") {
                Some(failed) => d.child(failed),
                None => d.child(fold_list(timeline_rows, "No commits")),
            })
    }
}

// What loaded, or nothing and why.
fn or_why<T>(r: NetResult<Vec<T>>) -> (Vec<T>, Option<String>) {
    match r {
        Ok(rows) => (rows, None),
        Err(e) => (vec![], Some(e.to_string())),
    }
}

fn shown_dir(p: &str) -> &str {
    if p.is_empty() { "the root" } else { p }
}

// "now", "5m", "3h", "2d", "4w", "8mo" since a time in ms.
fn ago(ms: f64) -> String {
    let m = (ms / 60_000.).max(0.) as u64;
    match m {
        0 => "now".into(),
        1..=59 => format!("{m}m"),
        60..=1439 => format!("{}h", m / 60),
        1440..=20159 => format!("{}d", m / 1440),
        20160..=86399 => format!("{}w", m / 10080),
        _ => format!("{}mo", m / 43200),
    }
}
