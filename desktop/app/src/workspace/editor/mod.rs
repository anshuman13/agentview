// The code editor: one or two groups of tabs over gpui-component's code editor, one buffer per file shared by both
// groups, saves through `/api/file` with the read's mtime, and the unsaved text kept across restarts (hot exit).
mod assist;
mod blocks;
mod brackets;
mod csv;
mod drafts;
pub(crate) mod gutter;
mod language;
mod marks;
mod meanwhile;
#[cfg(test)]
mod meanwhile_tests;
mod nav;
mod peek;
mod rules;
mod spec;
mod syntax;
#[cfg(test)]
mod tests;
mod view;

pub use blocks::GitChanged;
pub use nav::Placed;
pub use rules::*;
pub use syntax::highlight_theme;

use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::page_text::PageText;
use crate::settings::prefs::Prefs;
use gpui_kit::component::input::{
    EditorState, GoToDefinition, GutterDecorationCollection, InputEditsEvent, InputEvent, InputState, Position,
    Replace, RopeExt, TabSize, TextDecoration, TextDecorationCollection,
};
use gpui_kit::component::text::TextViewState;
use gpui_kit::*;

use super::files::{fetch, moved_path};
use crate::diff::{DiffMode, DiffPane, block_starts, inline_changed, inline_rows, split_changed, split_rows};
use crate::net::{Api, GitBlame, has_language};
use crate::shell::FindInFiles;
use crate::theme::Theme;
use drafts::{ChatEditor, Draft, HotExit};
use meanwhile::{Meanwhile, Pick};

actions!(
    editor,
    [
        Save,
        CloseTab,
        SplitEditor,
        GoToLine,
        FormatDocument,
        ToggleDiff,
        NextChange,
        PreviousChange,
        NextEdit,
        PreviousEdit,
        GoBack,
        GoForward,
        TakeNew,
        KeepMine,
        BackToText,
        SaveAndClose,
        DropAndClose,
        KeepOpen
    ]
);

const CONTEXT: &str = "CodeEditor";
// The question on closing a file with unsaved text, which has the keys while it asks.
const CLOSING: &str = "SaveQuestion";
// While the page What differs shows.
const DIFFERS: &str = "WhatDiffers";

// SF Mono ships with macOS under the hidden family .SF NS Mono, which only resolves once its files are added.
fn load_code_font(cx: &mut App) {
    let fonts: Vec<_> = ["SFNSMono.ttf", "SFNSMonoItalic.ttf"]
        .iter()
        .filter_map(|f| std::fs::read(format!("/System/Library/Fonts/{f}")).ok())
        .map(std::borrow::Cow::Owned)
        .collect();
    if let Err(e) = cx.text_system().add_fonts(fonts) {
        eprintln!("code font: {e}");
    }
}

pub fn init(cx: &mut App) {
    load_code_font(cx);
    syntax::tune_grammars();
    cx.bind_keys([
        KeyBinding::new("cmd-s", Save, Some(CONTEXT)),
        KeyBinding::new("cmd-w", CloseTab, Some(CONTEXT)),
        KeyBinding::new("cmd-\\", SplitEditor, Some(CONTEXT)),
        KeyBinding::new("ctrl-g", GoToLine, Some(CONTEXT)),
        KeyBinding::new("shift-alt-f", FormatDocument, Some(CONTEXT)),
        KeyBinding::new("cmd-alt-d", ToggleDiff, Some(CONTEXT)),
        KeyBinding::new("f7", NextChange, Some(CONTEXT)),
        KeyBinding::new("shift-f7", PreviousChange, Some(CONTEXT)),
        KeyBinding::new("f12", GoToDefinition, Some(CONTEXT)),
        KeyBinding::new("alt-f5", NextEdit, Some(CONTEXT)),
        KeyBinding::new("shift-alt-f5", PreviousEdit, Some(CONTEXT)),
        KeyBinding::new("ctrl--", GoBack, Some(CONTEXT)),
        // Shift makes the key "_" on the layouts that have it there.
        KeyBinding::new("ctrl-shift--", GoForward, Some(CONTEXT)),
        KeyBinding::new("ctrl-_", GoForward, Some(CONTEXT)),
        KeyBinding::new("cmd-alt-r", TakeNew, Some(DIFFERS)),
        KeyBinding::new("cmd-alt-s", KeepMine, Some(DIFFERS)),
        KeyBinding::new("escape", BackToText, Some(DIFFERS)),
        KeyBinding::new("enter", SaveAndClose, Some(CLOSING)),
        KeyBinding::new("cmd-d", DropAndClose, Some(CLOSING)),
        KeyBinding::new("escape", KeepOpen, Some(CLOSING)),
        // The editor's own find takes ⌘F; replace moves to ⌥⌘F as on web, so ⇧⌘F stays search across files.
        KeyBinding::new("cmd-alt-f", Replace, Some("Input")),
        KeyBinding::new("cmd-shift-f", FindInFiles, Some("Input")),
    ]);
}

// One open file: its text on disk as last read or saved, and a view per group that shows it.
#[derive(Default)]
struct Doc {
    disk: String,
    mtime: Option<f64>,
    loaded: bool,
    error: Option<String>,
    // A save or a later read that failed; the text stays.
    problem: Option<Problem>,
    binary: bool,
    // An image file, shown once `image` holds its bytes.
    picture: bool,
    image: Option<Arc<Image>>,
    // Set when the file changed on disk under unsaved text, until one of the two is picked.
    meanwhile: Option<Meanwhile>,
    // The last pick, for its Undo.
    pick: Option<Pick>,
    // How many saves still run, and how many started or ended: a read from around one may have the text from before it.
    saving: usize,
    saves: usize,
    dirty: bool,
    // Unsaved text from hot exit, used until a view holds the text.
    draft: Option<Draft>,
    views: [Option<Entity<EditorState>>; 2],
    // The 1-based line and column to put the caret on once the text shows.
    go_to: Option<(usize, usize)>,
    // The pending diagnostics request, half a second after the last edit.
    check: Option<Task<()>>,
    // The text at HEAD the change markers compare against; empty for a file git does not track.
    head: String,
    blame: Option<GitBlame>,
    // For each line of the text, its line on disk (None for an unsaved one), to find its blame.
    to_disk: Vec<Option<usize>>,
    marks: [Option<GutterDecorationCollection>; 2],
    brackets: [Option<TextDecorationCollection>; 2],
    // The changes against HEAD the bars mark.
    ranges: Vec<gutter::ChangeRange>,
    // Each view's caret line, so a move to another line shows that line's blame.
    lines: [usize; 2],
    mark: Option<Task<()>>,
    // The rendered Markdown view's parsed text, kept while the file is open.
    md: Option<(String, Entity<TextViewState>)>,
    _subs: Vec<Subscription>,
}

#[derive(Debug, Clone, PartialEq)]
enum Problem {
    Save(String),
    Read(String),
}

impl Doc {
    // Text only this app has: typed, or brought back by hot exit and not shown yet because the read did not work.
    fn unsaved(&self) -> bool {
        self.dirty || (self.draft.is_some() && (!self.loaded || self.error.is_some()))
    }

    fn view(&self) -> Option<&Entity<EditorState>> {
        self.views.iter().flatten().next()
    }

    fn text(&self, cx: &App) -> String {
        match (self.view(), &self.draft) {
            (Some(v), _) => v.read(cx).text().to_string(),
            (None, Some(d)) => d.text.clone(),
            (None, None) => self.disk.clone(),
        }
    }
}

pub struct Editor {
    api: Api,
    dir: PathBuf,
    chat: String,
    docs: HashMap<String, Doc>,
    groups: Vec<Tabs>,
    focused: usize,
    hot: HotExit,
    // The dirty files whose close asks Save, Don't Save or Cancel, one after the other.
    closing: Vec<String>,
    // The question has the keys: it takes them when it comes and gives them back to the shown file.
    asks: bool,
    ask: FocusHandle,
    go_to: Entity<InputState>,
    go_to_open: bool,
    // An open hands the keys to the shown file once its view exists.
    take_focus: bool,
    persist: Option<Task<()>>,
    // Holds the keys while a group shows a diff, which has no input of its own.
    focus: FocusHandle,
    diff_panes: [DiffPane; 2],
    // The change block row each group's diff last moved to with F7.
    diff_at: [Option<usize>; 2],
    // The last block stage, unstage or format outcome, shown beside the view toggles.
    git_note: Option<String>,
    nav: nav::Nav,
    peek: Option<peek::Peek>,
    assist: assist::Assist,
    // Each group's tab strip scrolls to the shown tab when another one shows.
    strip: [ScrollHandle; 2],
    strip_shown: [Option<String>; 2],
    // Where each group's table, or its diff with word wrap off, is scrolled to.
    wide: [ScrollHandle; 2],
    // Word wrap as the code views have it.
    wrap: bool,
    _subs: [Subscription; 2],
}

impl Editor {
    pub fn new(api: Api, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let go_to = cx.new(|cx| InputState::new(window, cx).placeholder("Go to line (line or line:col)"));
        let sub = cx.subscribe_in(&go_to, window, |e, _, ev: &InputEvent, window, cx| {
            if let InputEvent::PressEnter { .. } = ev {
                e.go_to_line(window, cx);
            }
        });
        Self {
            api,
            hot: HotExit::load(&dir),
            dir,
            chat: String::new(),
            docs: HashMap::new(),
            groups: vec![Tabs::default()],
            focused: 0,
            closing: vec![],
            asks: false,
            ask: cx.focus_handle(),
            strip: Default::default(),
            strip_shown: [None, None],
            wide: Default::default(),
            wrap: true,
            go_to,
            go_to_open: false,
            take_focus: false,
            persist: None,
            focus: cx.focus_handle(),
            diff_panes: Default::default(),
            diff_at: [None; 2],
            git_note: None,
            nav: Default::default(),
            peek: None,
            assist: Default::default(),
            _subs: [sub, cx.observe_global::<Theme>(Self::recolour)],
        }
    }

    // Keeps the old chat's tabs and unsaved text, then brings back the new chat's.
    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        if !self.chat.is_empty() {
            self.keep(cx);
        }
        self.chat = chat.to_owned();
        self.peek = None;
        self.assist = Default::default();
        self.nav = Default::default();
        self.docs.clear();
        self.closing.clear();
        self.focused = 0;
        let saved = self.hot.chats.get(chat).cloned().unwrap_or_default();
        self.groups = saved
            .groups
            .into_iter()
            .map(|(files, active)| Tabs {
                files,
                active,
                ..Default::default()
            })
            .filter(|t| !t.files.is_empty())
            .collect();
        if self.groups.is_empty() {
            self.groups.push(Tabs::default());
        }
        for (path, draft) in saved.drafts {
            self.load(&path, Some(draft), cx);
        }
        cx.notify();
    }

    // Shows the file in the focused group, at the 1-based line when given.
    pub fn open(&mut self, path: &str, line: Option<usize>, window: &mut Window, cx: &mut Context<Self>) {
        // A line can only be shown in the text, not in the rendered page or the table.
        if line.is_some() {
            let g = self.focused;
            self.groups[g].show_source(path);
        }
        self.open_at(path, line.map(|l| (l, 1)), window, cx);
    }

    // Opens the file for the chat's agent: the keys stay where the user types.
    pub fn show(&mut self, path: &str, line: Option<usize>, window: &mut Window, cx: &mut Context<Self>) {
        self.groups[self.focused].open(path);
        self.groups[self.focused].pin(path);
        self.show_file(path, line.map(|l| (l, 1)), false, window, cx);
    }

    // Shows the file as the focused group's preview tab, which the next preview replaces until it is pinned.
    pub fn preview(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        let g = self.focused;
        if let Some(old) = self.groups[g].open_preview(path)
            && !self.groups.iter().any(|t| t.files.contains(&old))
        {
            self.docs.remove(&old);
        }
        // The keys stay in the explorer, where F2 and Delete act on the row.
        self.show_file(path, None, false, window, cx);
    }

    fn open_at(&mut self, path: &str, at: Option<(usize, usize)>, window: &mut Window, cx: &mut Context<Self>) {
        self.groups[self.focused].open(path);
        self.groups[self.focused].pin(path);
        self.show_file(path, at, true, window, cx);
    }

    fn show_file(
        &mut self,
        path: &str,
        at: Option<(usize, usize)>,
        keys: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.groups[self.focused].diff = None;
        self.git_note = None;
        self.load(path, None, cx);
        self.take_focus = keys;
        if at.is_some() {
            self.docs.get_mut(path).unwrap().go_to = at;
        }
        self.show_views(window, cx);
        self.schedule_keep(cx);
        cx.notify();
    }

    fn load(&mut self, path: &str, draft: Option<Draft>, cx: &mut Context<Self>) {
        if self.docs.contains_key(path) {
            return;
        }
        self.docs.insert(
            path.to_owned(),
            Doc {
                draft,
                ..Default::default()
            },
        );
        let (api, chat, p) = (self.api.clone(), self.chat.clone(), path.to_owned());
        let key = path.to_owned();
        fetch(
            cx,
            move || api.read_file(&chat, &p),
            move |e, r, cx| {
                let Some(doc) = e.docs.get_mut(&key) else {
                    return;
                };
                doc.loaded = true;
                match r {
                    Ok(f) if f.image => {
                        doc.picture = true;
                        e.load_image(&key, cx);
                    }
                    Ok(f) if f.binary => doc.binary = true,
                    Ok(f) => {
                        // Nothing to show rendered or as a table, so a new file can be typed in at once.
                        if f.content.is_empty() && doc.draft.is_none() {
                            e.groups.iter_mut().for_each(|t| t.show_source(&key));
                        }
                        doc.dirty = doc.draft.as_ref().is_some_and(|d| d.text != f.content);
                        let from = doc.draft.as_ref().and_then(|d| d.mtime).filter(|_| doc.dirty);
                        doc.mtime = from.or(f.mtime);
                        doc.disk = f.content.clone();
                        doc.head = f.original.clone();
                        e.load_blame(&key, cx);
                        // Changed on disk while the app was closed or showed another chat.
                        if from.is_some() && from != f.mtime && !f.gone() {
                            e.met(&key, f, cx);
                        }
                    }
                    Err(err) => doc.error = Some(err.to_string()),
                }
                cx.notify();
            },
        );
    }

    // Reads a file again whose first read failed, with the unsaved text hot exit kept for it.
    fn load_again(&mut self, path: &str, cx: &mut Context<Self>) {
        let draft = self.docs.remove(path).and_then(|d| d.draft);
        self.load(path, draft, cx);
        cx.notify();
    }

    fn load_image(&mut self, path: &str, cx: &mut Context<Self>) {
        let (api, chat, p, key) = (self.api.clone(), self.chat.clone(), path.to_owned(), path.to_owned());
        fetch(
            cx,
            move || api.image_bytes(&chat, &p),
            move |e, r, cx| {
                let Some(doc) = e.docs.get_mut(&key) else {
                    return;
                };
                match r.map(|(bytes, mime)| (ImageFormat::from_mime_type(&mime), bytes)) {
                    Ok((Some(format), bytes)) => doc.image = Some(Arc::new(Image::from_bytes(format, bytes))),
                    Ok((None, _)) => doc.binary = true,
                    Err(err) => doc.error = Some(err.to_string()),
                }
                cx.notify();
            },
        );
    }

    // Whether the chat's file has text only this app has, also while another chat is shown.
    pub fn has_unsaved(&self, chat: &str, path: &str) -> bool {
        if chat == self.chat {
            return self.docs.get(path).is_some_and(Doc::unsaved);
        }
        self.hot.chats.get(chat).is_some_and(|c| c.drafts.contains_key(path))
    }

    // Reads the files without unsaved text again, after a replace across files wrote them.
    pub fn reload_clean(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let clean: Vec<String> = self
            .docs
            .iter()
            .filter(|(_, d)| !d.dirty)
            .map(|(p, _)| p.clone())
            .collect();
        for p in clean {
            self.reload(&p, window, cx);
        }
    }

    // The keys go to the shown file at the next draw.
    pub fn focus_shown(&mut self, cx: &mut Context<Self>) {
        self.take_focus = self.shown().is_some();
        cx.notify();
    }

    // Reads the open files again and shows those another program changed; one with unsaved text gets a line instead.
    pub fn reload_changed(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let open: Vec<String> = self
            .docs
            .iter()
            .filter(|(_, d)| d.loaded && !d.binary && !d.picture)
            .map(|(p, _)| p.clone())
            .collect();
        for p in open {
            self.reload(&p, window, cx);
        }
    }

    // Shows the file as it is on disk. Unsaved text stays, and the one on disk waits beside it for a pick.
    fn reload(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        if self.docs.get(path).is_some_and(|d| d.error.is_some()) {
            return self.load_again(path, cx);
        }
        let (api, chat, p) = (self.api.clone(), self.chat.clone(), path.to_owned());
        let key = path.to_owned();
        let saves = self.docs.get(path).map_or(0, |d| d.saves);
        let task = cx.background_spawn(async move { api.read_file(&chat, &p) });
        cx.spawn_in(window, async move |this, cx| {
            let r = task.await;
            let _ = this.update_in(cx, |e, window, cx| {
                // A save that ends reads the file again.
                let Some(doc) = e.docs.get_mut(&key).filter(|d| d.saving == 0 && d.saves == saves) else {
                    return;
                };
                if r.is_ok() && matches!(doc.problem, Some(Problem::Read(_))) {
                    doc.problem = None;
                    cx.notify();
                }
                match r {
                    Ok(f) if f.content == doc.disk => {
                        doc.same_as_before(&f);
                        // A commit or checkout moved HEAD under the same text.
                        if f.original == doc.head {
                            return;
                        }
                        doc.head = f.original;
                    }
                    // The file is gone, or no text any more: a save says so.
                    Ok(f) if doc.dirty && (f.gone() || f.binary || f.image) => return,
                    Ok(f) if doc.dirty && f.content != doc.text(cx) => return e.met(&key, f, cx),
                    Ok(f) => {
                        doc.adopt(f);
                        e.closing.retain(|p| *p != key);
                        for v in doc.views.iter().flatten() {
                            v.update(cx, |s, cx| replace_text(s, &doc.disk, window, cx));
                        }
                    }
                    Err(err) => {
                        if !matches!(doc.problem, Some(Problem::Save(_))) {
                            doc.problem = Some(Problem::Read(err.to_string()));
                        }
                        cx.notify();
                        return;
                    }
                }
                e.load_blame(&key, cx);
                // A replaced text stretches the old marks and colours over it, and sends no change event.
                e.mark(&key, cx);
                e.color_brackets(&key, cx);
                if has_language(&key) {
                    e.check(&key, cx);
                }
                e.schedule_keep(cx);
                cx.notify();
            });
        })
        .detach();
    }

    // Makes the editor views of the shown files and puts the caret where an open asked.
    // Each shown rendered Markdown file keeps one parsed view, given the text again when it changes.
    fn show_markdown(&mut self, cx: &mut Context<Self>) {
        for g in 0..self.groups.len() {
            let Some(path) = self.groups[g].shown().map(str::to_owned) else {
                continue;
            };
            if self.groups[g].shows_source(&path) || csv::is_table(&path) {
                continue;
            }
            let Some(doc) = self.docs.get(&path).filter(|d| d.loaded && !d.binary && !d.picture) else {
                continue;
            };
            let text = doc.text(cx);
            match &doc.md {
                Some((held, _)) if *held == text => {}
                Some((_, state)) => {
                    let state = state.clone();
                    state.update(cx, |s, cx| s.set_text(&text, cx));
                    self.docs.get_mut(&path).unwrap().md = Some((text, state));
                }
                None => {
                    let state = cx.new(|cx| TextViewState::markdown(&text, cx));
                    self.docs.get_mut(&path).unwrap().md = Some((text, state));
                }
            }
        }
    }

    // Files that are open follow the word wrap setting too.
    fn follow_wrap(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(wrap) = cx.try_global::<Prefs>().map(|p| p.word_wrap) else {
            return;
        };
        if std::mem::replace(&mut self.wrap, wrap) == wrap {
            return;
        }
        for view in self.docs.values().flat_map(|d| d.views.iter().flatten()) {
            view.update(cx, |s, cx| s.set_soft_wrap(wrap, window, cx));
        }
    }

    fn show_views(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for g in 0..self.groups.len() {
            let Some(path) = self.groups[g].shown().map(str::to_owned) else {
                continue;
            };
            // A tab brought back by hot exit loads once it shows.
            let Some(doc) = self.docs.get(&path) else {
                self.load(&path, None, cx);
                continue;
            };
            if !doc.loaded || doc.error.is_some() || doc.binary || doc.picture {
                if doc.loaded && g == self.focused && std::mem::take(&mut self.take_focus) {
                    window.focus(&self.focus, cx);
                }
                continue;
            }
            if doc.views[g].is_none() {
                let view = self.make_view(&path, g, window, cx);
                self.docs.get_mut(&path).unwrap().views[g] = Some(view);
            }
            let doc = self.docs.get_mut(&path).unwrap();
            if g != self.focused {
                continue;
            }
            let Some(view) = doc.views[g].clone() else {
                continue;
            };
            if let Some((line, col)) = doc.go_to.take() {
                let keys = std::mem::take(&mut self.take_focus);
                // The code view is not drawn behind a rendered page, so it would lose the keys.
                let typing = if keys && !self.groups[g].shows_source(&path) {
                    Some(self.focus.clone())
                } else {
                    window.focused(cx).filter(|_| !keys)
                };
                view.update(cx, |s, cx| reveal(s, line, col, 3, window, cx));
                // Moving the caret takes the keys.
                if let Some(typing) = typing {
                    typing.focus(window, cx);
                }
            } else if std::mem::take(&mut self.take_focus) {
                // The code view is not drawn behind a diff, so it would lose the keys.
                if !doc.differs() && self.groups[g].diff.is_none() && self.groups[g].shows_source(&path) {
                    view.update(cx, |s, cx| s.focus(window, cx));
                } else {
                    window.focus(&self.focus, cx);
                }
            }
        }
    }

    fn make_view(
        &mut self,
        path: &str,
        group: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<EditorState> {
        let text = self.docs[path].text(cx);
        let p = Prefs::of(cx).clone();
        let tab = TabSize {
            tab_size: p.tab_size,
            hard_tabs: !p.insert_spaces,
        };
        let view = cx.new(|cx| {
            EditorState::new(window, cx)
                .language(grammar(code_lang(path)))
                .line_number(true)
                .soft_wrap(p.word_wrap)
                .tab_size(tab)
                .default_value(text)
        });
        if has_language(path) {
            let lang = language::Lang {
                api: self.api.clone(),
                chat: self.chat.clone(),
                path: path.to_owned(),
            };
            let editor = cx.entity().downgrade();
            let open: language::OpenAt = Rc::new(move |p, line, col, window, cx| {
                let _ = editor.update(cx, |e, cx| e.open_at(p, Some((line, col)), window, cx));
            });
            view.update(cx, |s, _| language::attach(s, lang, open));
            self.check(path, cx);
        }
        let marks = view.update(cx, |s, cx| s.create_gutter_decorations_collection(vec![], cx));
        let brackets = view.update(cx, |s, cx| s.create_decorations_collection(vec![], cx));
        let key = path.to_owned();
        let k2 = key.clone();
        let k3 = key.clone();
        let subs = vec![
            cx.subscribe_in(&view, window, move |e, v, ev: &InputEditsEvent, window, cx| {
                e.typed(&key, v, ev, window, cx);
                e.mirror(&key, v, ev, window, cx)
            }),
            cx.subscribe(&view, move |e, v, ev: &InputEvent, cx| match ev {
                InputEvent::Change => e.changed(&k2, cx),
                InputEvent::Focus if e.focused != group => {
                    e.focused = group;
                    cx.notify();
                }
                InputEvent::Blur => e.close_assist(&v, cx),
                _ => {}
            }),
            cx.observe(&view, move |e, v, cx| e.caret_moved(&k3, group, &v, cx)),
        ];
        let doc = self.docs.get_mut(path).unwrap();
        doc.marks[group] = Some(marks);
        doc.brackets[group] = Some(brackets);
        doc.draft = None;
        doc._subs.extend(subs);
        self.mark(path, cx);
        self.color_brackets(path, cx);
        view
    }

    // Typing in one group shows in the other at once; each view keeps its own undo history.
    fn mirror(
        &mut self,
        path: &str,
        from: &Entity<EditorState>,
        ev: &InputEditsEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(doc) = self.docs.get(path) else {
            return;
        };
        let Some(other) = doc.views.iter().flatten().find(|v| *v != from).cloned() else {
            return;
        };
        // The other view's own echo of an edit mirrored into it arrives with the texts already equal.
        if other.read(cx).text() == from.read(cx).text() {
            return;
        }
        other.update(cx, |o, cx| {
            for (edit, after) in ev.edits() {
                let range = o.text().offset_to_offset_utf16(edit.start_byte)
                    ..o.text().offset_to_offset_utf16(edit.old_end_byte);
                let new = after.slice(edit.start_byte..edit.new_end_byte).to_string();
                EntityInputHandler::replace_text_in_range(o, Some(range), &new, window, cx);
            }
        });
    }

    fn changed(&mut self, path: &str, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get_mut(path) else {
            return;
        };
        let dirty = doc.view().is_some_and(|v| *v.read(cx).text() != doc.disk);
        if dirty {
            self.groups.iter_mut().for_each(|t| t.pin(path));
        }
        let doc = self.docs.get_mut(path).unwrap();
        if dirty != doc.dirty {
            doc.dirty = dirty;
            cx.notify();
        }
        self.schedule_keep(cx);
        self.close_peek(cx);
        self.mark(path, cx);
        self.color_brackets(path, cx);
        if has_language(path) {
            self.check(path, cx);
        }
    }

    // The brackets and change bars keep the colour they were given, so a new theme gives them its own.
    fn recolour(&mut self, cx: &mut Context<Self>) {
        for path in self.docs.keys().cloned().collect::<Vec<_>>() {
            self.color_brackets(&path, cx);
            self.color_marks(&path, cx);
        }
    }

    // Colours each bracket by its nesting depth in every view of the file.
    fn color_brackets(&mut self, path: &str, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get(path) else {
            return;
        };
        let Some(lang) = code_lang(path) else {
            return;
        };
        let c = Theme::of(cx).c;
        let colors = [c.syn_keyword, c.syn_definition, c.syn_type];
        let decorations: Vec<TextDecoration> = brackets::bracket_depths(&doc.text(cx), lang)
            .into_iter()
            .map(|(at, depth)| {
                let style = HighlightStyle {
                    color: Some(colors[depth]),
                    ..Default::default()
                };
                TextDecoration::new(at..at + 1, style)
            })
            .collect();
        for set in doc.brackets.iter().flatten() {
            set.set(decorations.clone(), cx);
        }
    }

    // Asks the server for the file's diagnostics half a second after the last edit and shows them in its views.
    fn check(&mut self, path: &str, cx: &mut Context<Self>) {
        let Some(doc) = self.docs.get_mut(path) else {
            return;
        };
        let (api, chat, p, key) = (self.api.clone(), self.chat.clone(), path.to_owned(), path.to_owned());
        doc.check = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(500)).await;
            let Ok(text) = this.update(cx, |e, cx| e.docs.get(&key).map(|d| d.text(cx))) else {
                return;
            };
            let Some(text) = text else {
                return;
            };
            let sent = text.clone();
            let reply = cx
                .background_spawn(async move { api.ts(&chat, &p, &sent, "diagnostics", 0) })
                .await;
            let Ok(reply) = reply else {
                return;
            };
            let diags = reply.diagnostics.unwrap_or_default();
            let _ = this.update(cx, |e, cx| {
                let Some(doc) = e.docs.get(&key) else {
                    return;
                };
                if doc.text(cx) != text {
                    return;
                }
                for v in doc.views.iter().flatten() {
                    v.update(cx, |s, cx| language::show_diagnostics(s, &diags, cx));
                }
            });
        }));
    }

    // ⇧⌥F runs the project's formatter through the server and replaces the text in one undoable edit.
    fn on_format(&mut self, _: &FormatDocument, window: &mut Window, cx: &mut Context<Self>) {
        let (Some(path), Some(view)) = (self.shown().map(str::to_owned), self.focused_view()) else {
            return;
        };
        let text = view.read(cx).text().to_string();
        let (api, chat, sent) = (self.api.clone(), self.chat.clone(), text.clone());
        let task = cx.background_spawn(async move { api.format(&chat, &path, &sent) });
        cx.spawn_in(window, async move |this, cx| {
            let formatted = match task.await {
                Ok(text) => text,
                Err(err) => {
                    let _ = this.update(cx, |e, cx| {
                        e.git_note = Some(match err.to_string().as_str() {
                            "none" => "No formatter for this file".to_owned(),
                            text => format!("Format failed: {text}"),
                        });
                        cx.notify();
                    });
                    return;
                }
            };
            let _ = view.update_in(cx, |s, window, cx| {
                if *s.text() != text || formatted == text {
                    return;
                }
                let end = s.text().offset_to_offset_utf16(s.text().len());
                EntityInputHandler::replace_text_in_range(s, Some(0..end), &formatted, window, cx);
            });
        })
        .detach();
    }

    pub fn shown(&self) -> Option<&str> {
        self.groups[self.focused].shown()
    }

    // The files of both groups in tab order, each once, with whether it has unsaved text.
    pub fn open_files(&self) -> Vec<(String, bool)> {
        let mut out: Vec<(String, bool)> = vec![];
        for f in self.groups.iter().flat_map(|g| &g.files) {
            if !out.iter().any(|(p, _)| p == f) {
                out.push((f.clone(), self.docs.get(f).is_some_and(|d| d.dirty)));
            }
        }
        out
    }

    // Follows a file or folder the explorer moved: its tabs, and unsaved text, go on under the new path.
    pub fn moved(&mut self, from: &str, to: &str, cx: &mut Context<Self>) {
        self.close_peek(cx);
        self.nav.moved(from, to);
        let paths: Vec<(String, String)> = self
            .docs
            .keys()
            .filter_map(|p| Some((p.clone(), moved_path(p, from, to)?)))
            .collect();
        for (old, new) in paths {
            let Some(mut doc) = self.docs.remove(&old).filter(|d| d.loaded) else {
                continue;
            };
            // The answer to a save comes for the old path.
            doc.saving = 0;
            // The views answer to the old path, so new ones are made from the text.
            if doc.dirty {
                let text = doc.text(cx);
                doc.draft = Some(Draft { text, mtime: doc.mtime });
            }
            doc.views = [None, None];
            doc.marks = [None, None];
            doc.brackets = [None, None];
            doc._subs.clear();
            self.docs.insert(new, doc);
        }
        self.groups.iter_mut().for_each(|t| t.moved(from, to));
        self.closing.clear();
        self.schedule_keep(cx);
        cx.notify();
    }

    // Closes the tabs of a deleted file or folder; one with unsaved text stays, and a save writes it again.
    pub fn deleted(&mut self, path: &str, cx: &mut Context<Self>) {
        let gone = |p: &String| moved_path(p, path, "").is_some();
        let files: Vec<String> = self
            .open_files()
            .into_iter()
            .filter(|(_, d)| !d)
            .map(|(p, _)| p)
            .collect();
        for p in files.iter().filter(|p| gone(p)) {
            while self.groups.iter().any(|t| t.files.contains(p)) {
                self.drop_tab(p, cx);
            }
        }
        self.take_focus = false;
    }

    fn on_save(&mut self, _: &Save, _: &mut Window, cx: &mut Context<Self>) {
        if let Some(p) = self.shown().map(str::to_owned) {
            self.save(&p, false, cx);
        }
    }

    // Closing a dirty file asks first, unless the other group still shows it.
    fn on_close(&mut self, _: &CloseTab, _: &mut Window, cx: &mut Context<Self>) {
        let Some(path) = self.shown().map(str::to_owned) else {
            return;
        };
        self.close(&path, cx);
    }

    fn save_and_close(&mut self, cx: &mut Context<Self>) {
        if let Some(path) = self.closing.first().cloned() {
            self.save(&path, true, cx);
        }
    }

    fn drop_and_close(&mut self, cx: &mut Context<Self>) {
        if let Some(path) = self.closing.first().cloned() {
            self.drop_tab(&path, cx);
        }
    }

    fn keep_open(&mut self, cx: &mut Context<Self>) {
        self.closing.clear();
        cx.notify();
    }

    // The question takes the keys, or Enter would land in the text behind it.
    fn follow_closing(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let asks = !self.closing.is_empty();
        if std::mem::replace(&mut self.asks, asks) == asks {
            return;
        }
        if asks {
            window.focus(&self.ask, cx);
        } else if self.ask.is_focused(window) {
            self.take_focus = self.shown().is_some();
        }
    }

    pub fn close(&mut self, path: &str, cx: &mut Context<Self>) {
        let elsewhere = self
            .groups
            .iter()
            .enumerate()
            .any(|(i, t)| i != self.focused && t.files.iter().any(|f| f == path));
        if !elsewhere && self.docs.get(path).is_some_and(Doc::unsaved) {
            if !self.closing.iter().any(|p| p == path) {
                self.closing.push(path.to_owned());
            }
            cx.notify();
            return;
        }
        self.drop_tab(path, cx);
    }

    // Closes the file in the focused group, or in the other one when only that shows it.
    fn drop_tab(&mut self, path: &str, cx: &mut Context<Self>) {
        self.close_peek(cx);
        self.closing.retain(|p| p != path);
        let shows = |t: &Tabs| t.files.iter().any(|f| f == path);
        let g = match self.groups.iter().position(shows) {
            Some(_) if shows(&self.groups[self.focused]) => self.focused,
            Some(g) => g,
            None => return,
        };
        self.groups[g].close(path);
        if let Some(doc) = self.docs.get_mut(path) {
            doc.views[g] = None;
        }
        if !self.groups.iter().any(|t| t.files.iter().any(|f| f == path)) {
            self.docs.remove(path);
        }
        if self.groups.len() > 1 && self.groups[g].files.is_empty() {
            self.groups.remove(g);
            self.focused = 0;
            for doc in self.docs.values_mut() {
                doc.views = [doc.views[1 - g].take(), None];
            }
        }
        self.take_focus = self.shown().is_some();
        self.schedule_keep(cx);
        cx.notify();
    }

    // ⌘\ opens the shown file again in a second group beside the first, which takes focus.
    fn on_split(&mut self, _: &SplitEditor, window: &mut Window, cx: &mut Context<Self>) {
        let Some(path) = self.shown().map(str::to_owned) else {
            return;
        };
        if self.groups.len() == 1 {
            self.groups.push(Tabs::default());
        }
        self.focused = 1 - self.focused;
        self.groups[self.focused].open(&path);
        self.show_views(window, cx);
        if let Some(v) = self.docs.get(&path).and_then(|d| d.views[self.focused].clone()) {
            v.update(cx, |s, cx| s.focus(window, cx));
        }
        self.schedule_keep(cx);
        cx.notify();
    }

    fn focused_view(&self) -> Option<Entity<EditorState>> {
        self.docs.get(self.shown()?)?.views[self.focused].clone()
    }

    fn on_go_to(&mut self, _: &GoToLine, window: &mut Window, cx: &mut Context<Self>) {
        if self.focused_view().is_none() {
            return;
        }
        self.go_to_open = true;
        self.go_to.update(cx, |i, cx| {
            i.set_value("", window, cx);
            i.focus(window, cx);
        });
        cx.notify();
    }

    fn go_to_line(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.go_to.read(cx).value();
        self.go_to_open = false;
        let Some(view) = self.focused_view() else {
            return;
        };
        let lines = view.read(cx).text().lines_len();
        match parse_go_to(&text, lines) {
            Some((line, col)) => view.update(cx, |s, cx| reveal(s, line, col, 3, window, cx)),
            None => view.update(cx, |s, cx| s.focus(window, cx)),
        }
        cx.notify();
    }

    fn close_go_to(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.go_to_open = false;
        if let Some(v) = self.focused_view() {
            v.update(cx, |s, cx| s.focus(window, cx));
        }
        cx.notify();
    }

    fn state_of(&self, cx: &App) -> ChatEditor {
        ChatEditor {
            groups: self.groups.iter().map(|t| (t.files.clone(), t.active)).collect(),
            drafts: self
                .docs
                .iter()
                .filter(|(_, d)| d.unsaved())
                .map(|(p, d)| {
                    let draft = Draft {
                        text: d.text(cx),
                        mtime: d.draft.as_ref().map_or(d.mtime, |x| x.mtime.or(d.mtime)),
                    };
                    (p.clone(), draft)
                })
                .collect(),
            touched: 0,
        }
    }

    fn keep(&mut self, cx: &App) {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let state = self.state_of(cx);
        self.hot.put(&self.chat, state, now);
        self.hot.save(&self.dir);
    }

    // Writes hot exit a second after the last change, open or close.
    fn schedule_keep(&mut self, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            return;
        }
        self.persist = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_secs(1)).await;
            let _ = this.update(cx, |e, cx| e.keep(cx));
        }));
    }

    // ⌥⌘D steps the focused group through the editor, the inline diff and the split diff against HEAD.
    fn on_toggle_diff(&mut self, _: &ToggleDiff, window: &mut Window, cx: &mut Context<Self>) {
        let next = match self.groups[self.focused].diff {
            None => Some(DiffMode::Inline),
            Some(DiffMode::Inline) => Some(DiffMode::Split),
            Some(DiffMode::Split) => None,
        };
        self.set_diff(next, window, cx);
    }

    fn set_diff(&mut self, mode: Option<DiffMode>, window: &mut Window, cx: &mut Context<Self>) {
        let g = self.focused;
        let Some(path) = self.groups[g].shown() else {
            return;
        };
        if self.docs.get(path).is_some_and(|d| d.binary || d.picture) {
            return;
        }
        self.groups[g].diff = mode;
        self.diff_at[g] = None;
        self.git_note = None;
        match (mode, self.focused_view()) {
            (None, Some(v)) => v.update(cx, |s, cx| s.focus(window, cx)),
            _ => window.focus(&self.focus, cx),
        }
        cx.notify();
    }

    // The rows of the focused group's diff that start a change block.
    fn diff_blocks(&self, cx: &App) -> Vec<usize> {
        let tabs = &self.groups[self.focused];
        let (Some(mode), Some(doc)) = (tabs.diff, tabs.shown().and_then(|p| self.docs.get(p))) else {
            return Vec::new();
        };
        let text = doc.text(cx);
        match mode {
            DiffMode::Inline => block_starts(&inline_rows(&doc.head, &text), inline_changed),
            DiffMode::Split => block_starts(&split_rows(&doc.head, &text), split_changed),
        }
    }

    // F7 and ⇧F7 scroll the diff to the next or previous change block, wrapping around. A diff opens at its first one.
    pub fn step_change(&mut self, forward: bool, cx: &mut Context<Self>) {
        let blocks = self.diff_blocks(cx);
        let (Some(&first), Some(&last)) = (blocks.first(), blocks.last()) else {
            return;
        };
        let g = self.focused;
        let at = self.diff_at[g].unwrap_or(first);
        let row = if forward {
            blocks.iter().copied().find(|&b| b > at).unwrap_or(first)
        } else {
            blocks.iter().rev().copied().find(|&b| b < at).unwrap_or(last)
        };
        self.diff_at[g] = Some(row);
        self.diff_panes[g].show(row);
        cx.notify();
    }

    fn on_next_change(&mut self, _: &NextChange, _: &mut Window, cx: &mut Context<Self>) {
        self.step_change(true, cx);
    }

    fn on_previous_change(&mut self, _: &PreviousChange, _: &mut Window, cx: &mut Context<Self>) {
        self.step_change(false, cx);
    }

    // What a chat reads of it: the open file, the line and the text you selected, not the rest of the file, which it can
    // read itself.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = PageText::new("Editor");
        let Some(file) = self.shown() else { return page };
        let name = file.rsplit('/').next().unwrap_or(file);
        let dirty = self.docs.get(file).is_some_and(|d| d.dirty);
        let page = page.on(name).fact("Open file", file).line(if dirty {
            "It has changes that are not saved."
        } else {
            ""
        });
        let page = match self.focused_view() {
            Some(view) => {
                let view = view.read(cx);
                page.fact("Line", (view.cursor_position().line + 1).to_string())
                    .fact("Selected text", view.selected_value())
            }
            None => page,
        };
        let others = self.open_files().into_iter().map(|f| f.0).filter(|f| f != file);
        page.list("Other open files", others)
    }

    // For the test bridge: each group's tabs, the shown files, the dirty ones and the caret's 1-based line.
    pub fn bridge_state(&self, cx: &App) -> serde_json::Value {
        let dirty: Vec<&String> = self.docs.iter().filter(|(_, d)| d.dirty).map(|(p, _)| p).collect();
        let conflicts: Vec<&String> = self
            .docs
            .iter()
            .filter(|(_, d)| d.meanwhile.is_some())
            .map(|(p, _)| p)
            .collect();
        serde_json::json!({
            "tabs": self.groups.iter().map(|t| &t.files).collect::<Vec<_>>(),
            "openFiles": self.groups.iter().filter_map(|t| t.shown()).collect::<Vec<_>>(),
            "focusedGroup": self.focused,
            "openLine": self.focused_view().map(|v| v.read(cx).cursor_position().line + 1),
            "dirty": dirty,
            "conflicts": conflicts,
            "differs": self.shown().and_then(|p| self.docs.get(p)).map(Doc::meanwhile_state),
            "problem": self.shown().and_then(|p| self.docs.get(p)).and_then(|d| match (&d.error, &d.problem) {
                (Some(e), _) | (None, Some(Problem::Save(e) | Problem::Read(e))) => Some(e),
                _ => None,
            }),
            "goTo": self.go_to_open,
            "blame": self.blame_label(self.focused, cx),
            "changeMarks": self.shown().and_then(|p| self.docs.get(p)).map(|d| d.ranges.len()),
            "diff": self.groups.iter().map(|t| t.diff.map(DiffMode::label)).collect::<Vec<_>>(),
            "changeRow": self.diff_at,
            "gitNote": self.git_note,
            "peek": self.peek_state(),
            "assist": self.assist_state(),
            "back": self.nav.back.len(),
            "forward": self.nav.forward.len(),
            "closing": self.closing,
            "diagnostics": self.focused_view().and_then(|v| v.read(cx).diagnostics().map(|d| d.len())),
        })
    }
}

// Shows a text read again from disk, with the caret and the scroll at the lines they were on. Takes no focus.
fn replace_text(s: &mut EditorState, text: &str, window: &mut Window, cx: &mut Context<EditorState>) {
    keeping_place(s, text, window, cx, |s, window, cx| {
        s.set_value(text.to_owned(), window, cx)
    });
}

// The same as one edit, which ⌘Z takes back.
fn replace_text_undoable(s: &mut EditorState, text: &str, window: &mut Window, cx: &mut Context<EditorState>) {
    keeping_place(s, text, window, cx, |s, window, cx| {
        let old = s.text().to_string();
        let (range, new) = changed_span(&old, text);
        let range = s.text().offset_to_offset_utf16(range.start)..s.text().offset_to_offset_utf16(range.end);
        EntityInputHandler::replace_text_in_range(s, Some(range), new, window, cx);
    });
}

fn keeping_place(
    s: &mut EditorState,
    text: &str,
    window: &mut Window,
    cx: &mut Context<EditorState>,
    replace: impl FnOnce(&mut EditorState, &mut Window, &mut Context<EditorState>),
) {
    let (at, y) = (s.cursor_position(), s.scroll_y_f64());
    let from = at.line as usize;
    let (line, col) = moved_caret(&s.text().to_string(), text, (from, at.character as usize));
    replace(s, window, cx);
    let caret = s.text().position_to_offset(&Position::new(line as u32, col as u32));
    s.set_selected_range(caret..caret, cx);
    let lh = s.line_height().map_or(0., |h| f64::from(f32::from(h)));
    s.set_scroll_y_f64((y - (line as f64 - from as f64) * lh).min(0.), cx);
}

// A file just opened has no rows yet, and its first frame only scrolls until the caret's row shows, at the bottom. The
// row goes a third of the way down once it is drawn, within `frames`.
fn place_once_drawn(row: usize, frames: usize, window: &mut Window, cx: &mut Context<EditorState>) {
    if frames == 0 {
        return;
    }
    cx.on_next_frame(window, move |s, window, cx| {
        let Some(at) = s.row_bounds(row) else {
            return place_once_drawn(row, frames - 1, window, cx);
        };
        let page = s.input_bounds();
        let down = at.top() - (page.top() + page.size.height / 3.);
        if down > px(0.) {
            s.set_scroll_y_f64(s.scroll_y_f64() - f64::from(f32::from(down)), cx);
        }
    });
}

// Puts the caret on a line and, when that line is off screen or has fewer than `below` rows under it, scrolls it a third
// of the way down.
fn reveal(
    s: &mut EditorState,
    line: usize,
    col: usize,
    below: usize,
    window: &mut Window,
    cx: &mut Context<EditorState>,
) {
    s.set_cursor_position(Position::new(line as u32 - 1, col as u32 - 1), window, cx);
    let row = line - 1;
    let (Some(rows), Some(lh)) = (s.visible_row_range(), s.line_height()) else {
        return place_once_drawn(row, 5, window, cx);
    };
    if row >= rows.start + 3 && row + below < rows.end {
        return;
    }
    let top = row.saturating_sub(rows.len() / 3);
    s.set_scroll_y_f64(-(top as f64) * f64::from(f32::from(lh)), cx);
}
