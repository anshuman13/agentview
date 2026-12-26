// Sketches: the open chat's HTML mockups (`.mekk/sketches`). The list by day (search over six, seven of a group
// until Show all, rename and delete), and a sketch's view with Desktop/Phone and Light/Dark. The sketch itself is HTML, so the
// guarded `design::preview` shows it; it is hidden whenever the page or the sketch is not shown.
pub mod rules;

use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use crate::design::preview::{Doc, Preview};
use crate::hub::wiki::index::ago;
use crate::net::Api;
use crate::net::SketchFile;
use crate::page_text::PageText;
use crate::shell::history::{Spot, Top};
use crate::store::{Changed, Store};
use crate::theme::dialog::Dialog;
use crate::theme::in_view::list_in_view;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, dialog, keys, kit, tokens};
use crate::time::now_ms;
use rules::{SEARCH_MIN, by_age, sketch_matches, sketch_problem, sketch_rename, sketch_title};

actions!(sketches, [Back, NewSketch]);

const CONTEXT: &str = "Sketches";
const STAGE_PAD: Pixels = tokens::SPACE_16;
// Two lines: the title and when it changed.
const ROW_H: Pixels = tokens::H_ROW_TWO;

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

// Asks the shell to go back to the place before the open sketch.
pub struct StepBack;

impl EventEmitter<StepBack> for Sketches {}

pub struct Sketches {
    api: Api,
    store: Entity<Store>,
    pub focus: FocusHandle,
    list: Option<Vec<SketchFile>>,
    error: Option<String>,
    pub query: Entity<InputState>,
    rename: Entity<InputState>,
    open: Option<SketchFile>,
    device: &'static str,
    theme: &'static str,
    html: Option<String>,
    problem: Option<&'static str>,
    // The reason of a "failed" one.
    why: String,
    preview: Entity<Preview>,
    renaming: Option<String>,
    // The sketch the question before a delete is about.
    deleting: Option<String>,
    // The groups that show all their rows.
    unfolded: Vec<&'static str>,
    note: Option<String>,
    shown: bool,
    chat: String,
    scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl Sketches {
    pub fn new(api: Api, store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let query = cx.new(|cx| InputState::new(window, cx).placeholder("Search sketches"));
        let rename = cx.new(|cx| InputState::new(window, cx).placeholder("Sketch name"));
        let subs = vec![
            cx.subscribe(&query, |_, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    cx.notify();
                }
            }),
            cx.subscribe_in(&rename, window, |s, _, ev: &InputEvent, window, cx| {
                if matches!(ev, InputEvent::PressEnter { .. }) {
                    s.do_rename(window, cx);
                }
            }),
            // Another chat has other sketches: the list reloads and an open sketch closes.
            cx.subscribe_in(&store, window, |s, store, _: &Changed, window, cx| {
                let chat = store.read(cx).chat_id().to_owned();
                if s.shown && chat != s.chat {
                    s.close(window, cx);
                    s.load(cx);
                }
            }),
        ];
        Self {
            api,
            store,
            focus: cx.focus_handle(),
            list: None,
            error: None,
            query,
            rename,
            open: None,
            device: "desktop",
            theme: "light",
            html: None,
            problem: None,
            why: String::new(),
            preview: cx.new(|_| Preview::default()),
            renaming: None,
            deleting: None,
            unfolded: vec![],
            note: None,
            shown: false,
            chat: String::new(),
            scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    // The page shows (`on`) or another page does; the preview follows.
    pub fn set_shown(&mut self, on: bool, window: &mut Window, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.shown, on) == on {
            return;
        }
        if on {
            if self.open.is_none() {
                self.theme = if Theme::of(cx).dark { "dark" } else { "light" };
            }
            self.load(cx);
        }
        self.sync_preview(window, cx);
    }

    pub fn load(&mut self, cx: &mut Context<Self>) {
        let chat = self.store.read(cx).chat_id().to_owned();
        self.chat.clone_from(&chat);
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.sketches(&chat) }).await;
            let _ = this.update(cx, |s, cx| {
                match got {
                    Ok(list) => {
                        s.list = Some(list);
                        s.error = None;
                    }
                    Err(e) => s.error = Some(e.to_string()),
                }
                cx.notify();
            });
        })
        .detach();
    }

    // Shows the sketch a chat opened, also one the list does not have.
    pub fn open_path(&mut self, path: &str, window: &mut Window, cx: &mut Context<Self>) {
        // The list, the chat to read from and the theme are the ones of now.
        if self.shown {
            self.load(cx);
        } else {
            self.set_shown(true, window, cx);
        }
        let name = path.rsplit('/').next().unwrap_or(path).to_owned();
        let file = SketchFile {
            name,
            path: path.to_owned(),
            mtime: 0.,
        };
        self.open_sketch(file, window, cx);
    }

    fn open_sketch(&mut self, file: SketchFile, window: &mut Window, cx: &mut Context<Self>) {
        self.open = Some(file.clone());
        self.html = None;
        self.problem = None;
        self.sync_preview(window, cx);
        let (api, chat, path) = (self.api.clone(), self.chat.clone(), file.path.clone());
        cx.spawn_in(window, async move |this, cx| {
            let got = cx.background_spawn(async move { api.read_file(&chat, &path) }).await;
            let _ = this.update_in(cx, |s, window, cx| {
                if s.open.as_ref().is_none_or(|o| o.path != file.path) {
                    return;
                }
                match got {
                    Ok(f) => {
                        s.problem = sketch_problem(f.content.encode_utf16().count(), f.mtime, f.binary);
                        s.html = s.problem.is_none().then_some(f.content);
                    }
                    Err(e) => {
                        s.problem = Some("failed");
                        s.why = e.to_string();
                    }
                }
                s.sync_preview(window, cx);
                cx.notify();
            });
        })
        .detach();
    }

    pub fn close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        self.html = None;
        self.sync_preview(window, cx);
        cx.notify();
    }

    // Loads the shown sketch into the preview, or hides it.
    fn sync_preview(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (device, theme) = (self.device, self.theme);
        let html = self
            .html
            .as_deref()
            .filter(|_| self.shown && self.open.is_some() && self.problem.is_none());
        let loaded = self.preview.update(cx, |p, cx| {
            p.device = device;
            let Some(html) = html else {
                p.hide(cx);
                return Ok(());
            };
            let doc = Doc {
                html,
                theme,
                state: None,
            };
            p.load(&doc, window, cx)
        });
        if let Err(e) = loaded {
            eprintln!("sketch preview: {e}");
            self.problem = Some("failed");
            self.why = e.to_string();
        }
        cx.notify();
    }

    fn start_rename(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        self.deleting = None;
        self.note = None;
        self.rename
            .update(cx, |i, cx| i.set_value(sketch_title(&name).to_string(), window, cx));
        self.rename.read(cx).focus_handle(cx).focus(window, cx);
        self.renaming = Some(name);
        cx.notify();
    }

    fn do_rename(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let Some(name) = self.renaming.clone() else {
            return;
        };
        let to = self.rename.read(cx).value().to_string();
        let Some(file) = sketch_rename(&to) else {
            self.note = Some("Not a valid sketch name".to_string());
            cx.notify();
            return;
        };
        self.note = None;
        if file == name {
            self.renaming = None;
            cx.notify();
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        // The field stays until the server took the name.
        self.run(move || api.rename_sketch(&chat, &name, &to), "Not renamed", cx);
    }

    fn do_delete(&mut self, cx: &mut Context<Self>) {
        let Some(name) = self.deleting.take() else {
            return;
        };
        let (api, chat) = (self.api.clone(), self.chat.clone());
        self.run(move || api.delete_sketch(&chat, &name), "Not deleted", cx);
    }

    fn run(
        &mut self,
        call: impl FnOnce() -> Result<(), String> + Send + 'static,
        fail: &'static str,
        cx: &mut Context<Self>,
    ) {
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { call() }).await;
            let _ = this.update(cx, |s, cx| {
                match got {
                    Ok(()) => {
                        s.renaming = None;
                        s.note = None;
                        s.load(cx);
                    }
                    Err(e) => s.note = Some(format!("{fail}: {e}")),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn back(&mut self, _: &Back, _: &mut Window, cx: &mut Context<Self>) {
        if self.renaming.take().is_some() {
            self.note = None;
            cx.notify();
        } else if self.open.is_some() {
            cx.emit(StepBack);
        }
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        match &self.open {
            Some(f) => Spot::new(&["sketch", &f.path], Top::default()),
            None => Spot::new(&[], Top::of(&self.scroll)),
        }
    }

    // Shows that again; false when it is gone.
    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        match spot.parts().as_slice() {
            [] => {
                if self.open.is_some() {
                    self.close(window, cx);
                }
                spot.top.put(&self.scroll);
            }
            ["sketch", path] => {
                if self.open.as_ref().is_some_and(|f| f.path == *path) {
                    return true;
                }
                let file = self.list.iter().flatten().find(|f| f.path == *path);
                let Some(file) = file.cloned() else {
                    return false;
                };
                self.open_sketch(file, window, cx);
            }
            _ => return false,
        }
        cx.notify();
        true
    }

    // What a chat reads of it.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = PageText::new("Sketches");
        match &self.open {
            Some(f) => page.on(&f.name).fact("Open sketch", &f.path),
            None => page
                .fact("Search", self.query.read(cx).value())
                .list("Sketches", self.list.iter().flatten().map(|f| f.path.clone())),
        }
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "sketches": self.list.as_ref().map(|l| l.iter().map(|f| &f.name).collect::<Vec<_>>()),
            "query": self.query.read(cx).value().to_string(),
            "open": self.open.as_ref().map(|f| &f.name),
            "device": self.device,
            "theme": self.theme,
            "loaded": self.html.is_some(),
            "problem": self.problem,
            "zoom": self.preview.read(cx).zoom(),
            "page": self.preview.read(cx).probe(cx),
            "renaming": self.renaming,
            "deleting": self.deleting,
            "error": self.error,
            "note": self.note,
        })
    }

    fn view_el(&self, file: &SketchFile, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let seg = |id: &'static str,
                   options: [(&'static str, &'static str); 2],
                   picked: &str,
                   set: fn(&mut Self, &'static str),
                   cx: &mut Context<Self>| {
            kit::segmented(
                options.into_iter().map(|(v, label)| {
                    kit::seg_item(format!("{id}-{v}"), label, v == picked, &c).on_click(cx.listener(
                        move |s, _, window, cx| {
                            set(s, v);
                            s.sync_preview(window, cx);
                        },
                    ))
                }),
                &c,
            )
        };
        let head = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .h(tokens::H_ROW_TWO)
            .px(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .child(
                kit::icon_button("sk-back", "Back", "arrow-left", &c)
                    .debug_selector(|| "sk-back".into())
                    .tip("Back")
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(StepBack))),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .text_size(tokens::TEXT_HEADLINE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(sketch_title(&file.name).to_string()),
            )
            .child(seg(
                "sk-device",
                [("desktop", "Desktop"), ("phone", "Phone")],
                self.device,
                |s, v| s.device = v,
                cx,
            ))
            .child(seg(
                "sk-theme",
                [("light", "Light"), ("dark", "Dark")],
                self.theme,
                |s, v| s.theme = v,
                cx,
            ));
        let body =
            match self.problem {
                Some("failed") => {
                    let file = file.clone();
                    let retry = kit::button("sk-retry", "Retry", &c)
                        .on_click(cx.listener(move |s, _, window, cx| s.open_sketch(file.clone(), window, cx)));
                    let line = format!("Could not load the sketch: {}", self.why);
                    div().p(tokens::SPACE_32).child(kit::failed(line, Some(retry), &c))
                }
                Some(p) => {
                    let file = file.clone();
                    div().p(tokens::SPACE_32).child(
                        kit::card(&c)
                            .items_center()
                            .gap(tokens::SPACE_8)
                            .py(tokens::SPACE_24)
                            .child(
                                div()
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(c.fg_strong)
                                    .child("Could not load the sketch"),
                            )
                            .child(
                                div()
                                    .text_size(tokens::TEXT_SMALL)
                                    .text_color(c.fg_muted)
                                    .child(if p == "large" {
                                        "Too large to show"
                                    } else {
                                        "It may have moved. Go back to the list"
                                    }),
                            )
                            .when(p != "large", |d| {
                                d.child(kit::action("sk-retry", "Retry", "refresh", &c).on_click(
                                    cx.listener(move |s, _, window, cx| s.open_sketch(file.clone(), window, cx)),
                                ))
                            }),
                    )
                }
                None if self.html.is_some() => div().size_full().child(self.preview.clone()),
                None => div().p(tokens::SPACE_32).child(kit::loading("sk-one-loading", 4)),
            };
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(head)
            .child(div().flex_1().min_h_0().p(STAGE_PAD).child(body))
    }

    fn row_el(&self, f: &SketchFile, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let name = f.name.clone();
        if self.renaming.as_deref() == Some(name.as_str()) {
            return div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .min_h(ROW_H)
                .px(kit::ROW_PAD)
                .py(tokens::SPACE_6)
                .child(
                    kit::field(&c)
                        .flex_1()
                        .h(tokens::H_LIST)
                        .child(div().flex_1().child(Input::new(&self.rename).appearance(false))),
                )
                .child(
                    kit::action("sk-rename-ok", "Rename", "check", &c)
                        .on_click(cx.listener(|s, _, window, cx| s.do_rename(window, cx))),
                )
                .child(
                    kit::action("sk-rename-cancel", "Cancel", "close", &c).on_click(cx.listener(|s, _, _, cx| {
                        s.renaming = None;
                        cx.notify();
                    })),
                )
                .into_any_element();
        }
        let (r, d, file) = (name.clone(), name.clone(), f.clone());
        let meta = (f.mtime > 0.).then(|| ago(f.mtime as i64));
        kit::stop(kit::row(format!("sk-{name}"), &c), &c, cx)
            .child(kit::lines(sketch_title(&name).to_string(), meta, &c))
            .child(
                kit::hover_button(format!("sk-rename-{name}"), "Edit", "edit", &c).on_click(cx.listener(
                    move |s, _, window, cx| {
                        cx.stop_propagation();
                        s.start_rename(r.clone(), window, cx);
                    },
                )),
            )
            .child(
                kit::hover_button(format!("sk-delete-{name}"), "Delete", "trash", &c).on_click(cx.listener(
                    move |s, _, _, cx| {
                        cx.stop_propagation();
                        s.renaming = None;
                        s.note = None;
                        s.deleting = Some(d.clone());
                        cx.notify();
                    },
                )),
            )
            .child(kit::icon("chevron-right", tokens::ICON, c.fg_muted))
            .on_click(cx.listener(move |s, _, window, cx| s.open_sketch(file.clone(), window, cx)))
            .into_any_element()
    }

    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let new = kit::primary("sk-new", "New sketch", "add", &c).on_click(cx.listener(|s, _, window, cx| {
            s.focus.focus(window, cx);
            window.dispatch_action(Box::new(NewSketch), cx);
        }));
        let many = self.list.as_ref().is_some_and(|l| l.len() > SEARCH_MIN);
        let searched = many || !self.query.read(cx).value().is_empty();
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(kit::title_bar("Sketches", None, &c).child(new))
            .when(searched, |d| d.child(kit::search(&self.query, &c)))
    }

    fn list_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let list = self.list.clone();
        let column = kit::body();
        let failed = self.error.clone().map(|e| {
            let retry = kit::button("sk-load", "Retry", &c).on_click(cx.listener(|s, _, _, cx| s.load(cx)));
            kit::failed(format!("Could not load sketches: {e}"), Some(retry), &c)
        });
        let waits = failed.is_none();
        let column = column.children(failed);
        let Some(list) = list else {
            return column.when(waits, |d| d.child(kit::loading("sk-loading", 6)));
        };
        if list.is_empty() {
            return column.child(kit::empty("No sketches yet. Ask for one with /sketch <what>", &c));
        }
        let query = self.query.read(cx).value().to_string();
        let shown: Vec<SketchFile> = list
            .iter()
            .filter(|s| sketch_matches(&s.name, &query))
            .cloned()
            .collect();
        if shown.is_empty() {
            return column.child(
                kit::card(&c)
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .py(tokens::SPACE_16)
                    .child(div().text_color(c.fg_muted).child("No sketches match"))
                    .child(
                        kit::action("sk-clear", "Clear search", "close", &c).on_click(cx.listener(
                            |s, _, window, cx| {
                                s.query.update(cx, |i, cx| i.set_value("", window, cx));
                            },
                        )),
                    ),
            );
        }
        let groups = by_age(shown, now_ms())
            .into_iter()
            .map(|(label, files)| self.group_el(label, files, !query.is_empty(), cx));
        column.children(groups.collect::<Vec<_>>())
    }

    // A group of the list; what was searched for shows in full.
    fn group_el(&self, label: &'static str, files: Vec<SketchFile>, found: bool, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let n = files.len();
        let all = found || self.unfolded.contains(&label);
        let shown = if all { n } else { n.min(kit::FOLD) };
        let renaming = self.renaming.as_ref();
        let field = renaming.and_then(|r| files.iter().position(|f| f.name == *r));
        let more = (shown < n).then(|| {
            let more = kit::show_all(SharedString::from(format!("sk-all-{label}")), n, &c)
                .pl(kit::ROW_PAD)
                .on_click(cx.listener(move |s, _, _, cx| {
                    s.unfolded.push(label);
                    cx.notify();
                }));
            div().border_t_1().border_color(c.border).child(more)
        });
        let row = cx.processor(move |s, i: usize, _, cx| s.row_el(&files[i], cx));
        let card = list_in_view(shown, ROW_H, kit::ROW_PAD, field, &c, row).children(more);
        kit::group(kit::section(label, &c), card)
    }

    // Asks before a sketch goes.
    fn question(&self, cx: &mut Context<Self>) -> Option<Dialog> {
        let name = self.deleting.as_ref()?;
        let ask = dialog::dialog(
            "sk-ask",
            format!("Delete {}?", sketch_title(name)),
            "This cannot be undone.",
            "Delete sketch",
            cx.listener(|s, _, _, cx| s.do_delete(cx)),
            cx.listener(|s, _, _, cx| {
                s.deleting = None;
                cx.notify();
            }),
        );
        Some(ask.deletes())
    }
}

impl Render for Sketches {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let root = keys::over(div().id("sketches"), CONTEXT, Some(&self.scroll))
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .size_full();
        if let Some(file) = self.open.clone() {
            return root.child(self.view_el(&file, cx));
        }
        let c = Theme::of(cx).c;
        let note = self.note.clone().map(|n| {
            let close = kit::icon_button("sk-note-close", "Close", "close", &c).on_click(cx.listener(|s, _, _, cx| {
                s.note = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        let page = kit::page("sketches-body", self.list_el(cx)).track_scroll(&self.scroll);
        root.child(kit::noted(kit::held(self.head_el(cx), page), note))
            .children(self.question(cx))
    }
}
