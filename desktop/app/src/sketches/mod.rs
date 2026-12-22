// Sketches: the open chat's HTML mockups (`.agentview/sketches`). The list (search over six, fold at five, rename
// and delete), and a sketch's view with Desktop/Phone and Light/Dark. The sketch itself is HTML, so its preview is a
// sandboxed web view loaded with the framed document; it is hidden whenever the page or the sketch is not shown.
pub mod rules;

use crate::theme::kit::Tip as _;
use std::sync::{Arc, Mutex};

use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use gpui_webview::WebView;
use serde_json::{Value, json};

use crate::hub::wiki::index::ago;
use crate::net::Api;
use crate::net::SketchFile;
use crate::shell::history::{Spot, Top};
use crate::store::{Changed, Store};
use crate::theme::in_view::list_in_view;
use crate::theme::{Theme, kit, tokens};
use rules::{SEARCH_MIN, sketch_doc, sketch_matches, sketch_problem, sketch_rename, sketch_title};

actions!(sketches, [Back, NewSketch]);

const CONTEXT: &str = "Sketches";
const FOLD: usize = 5;
// The sizes a sketch is laid out at.
const DESKTOP: (f32, f32) = (1280., 800.);
const PHONE: (f32, f32) = (390., 844.);
const STAGE_PAD: Pixels = px(16.);
// Where a row's separator starts: its padding, the 28px tile and the gap.
const ROW_INSET: Pixels = px(54.);
// What the preview's document reports once loaded, for the test bridge: a native view is not in `shot`.
const PROBE: &str = "JSON.stringify({theme: document.documentElement.dataset.theme, w: innerWidth, h: innerHeight, text: (document.body && document.body.innerText || '').slice(0, 60)})";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub struct Sketches {
    api: Api,
    store: Entity<Store>,
    pub focus: FocusHandle,
    list: Option<Vec<SketchFile>>,
    error: Option<String>,
    pub query: Entity<InputState>,
    rename: Entity<InputState>,
    all: bool,
    open: Option<SketchFile>,
    device: &'static str,
    theme: &'static str,
    html: Option<String>,
    problem: Option<&'static str>,
    preview: Option<Entity<WebView>>,
    stage: Size<Pixels>,
    probe: Arc<Mutex<Option<String>>>,
    renaming: Option<String>,
    deleting: Option<String>,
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
            all: false,
            open: None,
            device: "desktop",
            theme: "light",
            html: None,
            problem: None,
            preview: None,
            stage: Size::default(),
            probe: Arc::default(),
            renaming: None,
            deleting: None,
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
                    Err(_) => s.problem = Some("failed"),
                }
                s.sync_preview(window, cx);
                cx.notify();
            });
        })
        .detach();
    }

    fn close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open = None;
        self.html = None;
        self.sync_preview(window, cx);
        cx.notify();
    }

    // Loads the shown sketch into the preview, making it on first use, or hides it.
    fn sync_preview(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let doc = self
            .html
            .as_deref()
            .filter(|_| self.shown && self.open.is_some() && self.problem.is_none())
            .map(|h| sketch_doc(h, self.theme));
        let theme = if self.theme == "dark" {
            wry::Theme::Dark
        } else {
            wry::Theme::Light
        };
        *self.probe.lock().unwrap() = None;
        match (doc, &self.preview) {
            (Some(doc), Some(v)) => v.update(cx, |w, _| {
                let _ = w.set_theme(theme);
                let _ = w.raw().load_html(&doc);
                w.show();
            }),
            (Some(doc), None) => match WebView::build(wry::WebViewBuilder::new().with_html(doc), window, cx) {
                Ok(web) => {
                    let _ = web.set_theme(theme);
                    self.preview = Some(cx.new(|_| web));
                }
                Err(e) => {
                    eprintln!("sketch preview: {e}");
                    self.problem = Some("failed");
                }
            },
            (None, Some(v)) => v.update(cx, |w, _| w.hide()),
            (None, None) => {}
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

    fn back(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if self.renaming.take().is_some() || self.deleting.take().is_some() {
            self.note = None;
            cx.notify();
        } else {
            self.close(window, cx);
        }
    }

    // The preview's document as the page reports it, from the previous call: the next call has this one's answer.
    fn page_probe(&self, cx: &App) -> Option<Value> {
        let web = self.preview.as_ref().filter(|w| w.read(cx).visible())?;
        let probe = self.probe.clone();
        let _ = web.read(cx).raw().evaluate_script_with_callback(PROBE, move |r| {
            *probe.lock().unwrap() = Some(r);
        });
        let got = self.probe.lock().unwrap().clone()?;
        // The answer is the script's value as JSON: a string holding the JSON the script made.
        serde_json::from_str::<String>(&got)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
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

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "sketches": self.list.as_ref().map(|l| l.iter().map(|f| &f.name).collect::<Vec<_>>()),
            "query": self.query.read(cx).value().to_string(),
            "open": self.open.as_ref().map(|f| &f.name),
            "device": self.device,
            "theme": self.theme,
            "loaded": self.html.is_some(),
            "problem": self.problem,
            "zoom": self.zoom(),
            "page": self.page_probe(cx),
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
            .h(px(52.))
            .px(tokens::SPACE_16)
            .border_b_1()
            .border_color(c.border)
            .child(
                kit::icon_button("sk-back", "arrow-left", &c)
                    .tip("Back")
                    .on_click(cx.listener(|s, _, window, cx| s.close(window, cx))),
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
            match (self.problem, &self.preview) {
                (Some(p), _) => {
                    let file = file.clone();
                    div().p(px(32.)).child(
                        kit::card(&c)
                            .items_center()
                            .gap(tokens::SPACE_8)
                            .py(px(28.))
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
                (None, Some(web)) if self.html.is_some() => {
                    let (w, h) = self.frame_size();
                    let zoom = f64::from(self.zoom());
                    if (web.read(cx).zoom() - zoom).abs() > 1e-3 {
                        let _ = web.read(cx).set_zoom(zoom);
                    }
                    let view = cx.entity();
                    div()
                        .relative()
                        .size_full()
                        .child(
                            canvas(
                                move |b, _, cx| {
                                    view.update(cx, |s, cx| {
                                        if s.stage != b.size {
                                            s.stage = b.size;
                                            cx.notify();
                                        }
                                    })
                                },
                                |_, _, _, _| {},
                            )
                            .absolute()
                            .size_full(),
                        )
                        .child(
                            div().flex().justify_center().size_full().child(
                                div()
                                    .w(w)
                                    .h(h)
                                    .rounded(px(6.))
                                    .border_1()
                                    .border_color(c.border)
                                    .overflow_hidden()
                                    .child(web.clone()),
                            ),
                        )
                }
                _ => div().p(px(32.)).child(kit::empty("Loading…", &c)),
            };
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(head)
            .child(div().flex_1().min_h_0().p(STAGE_PAD).child(body))
    }

    // The frame's size in the stage: the device's width (desktop fills the height), scaled down to fit.
    fn frame_size(&self) -> (Pixels, Pixels) {
        let (w, h) = self.device_size();
        let scale = self.zoom();
        if self.device == "phone" {
            (px(w * scale), px(h * scale))
        } else {
            (px(w * scale), self.stage.height.max(px(1.)))
        }
    }

    fn device_size(&self) -> (f32, f32) {
        if self.device == "phone" { PHONE } else { DESKTOP }
    }

    // How far the sketch is scaled so the device fits the stage, at most 1; the page itself zooms by this.
    fn zoom(&self) -> f32 {
        let (w, h) = self.device_size();
        let (sw, sh) = (f32::from(self.stage.width), f32::from(self.stage.height));
        if sw <= 0. {
            return 1.;
        }
        let fit = (sw / w).min(1.);
        if self.device == "phone" && sh > 0. {
            fit.min(sh / h)
        } else {
            fit
        }
    }

    fn row_el(&self, i: usize, f: &SketchFile, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let name = f.name.clone();
        if self.renaming.as_deref() == Some(name.as_str()) {
            return div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .min_h(kit::ROW_MIN)
                .px(kit::ROW_PAD)
                .py(tokens::SPACE_6)
                .child(kit::tile("edit", c.accent))
                .child(
                    kit::field(&c)
                        .flex_1()
                        .h(px(30.))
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
        if self.deleting.as_deref() == Some(name.as_str()) {
            return div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .min_h(kit::ROW_MIN)
                .px(kit::ROW_PAD)
                .bg(c.err.opacity(0.08))
                .child(kit::tile("trash", c.err))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_color(c.fg_strong)
                        .child(format!("Delete {}? This cannot be undone.", sketch_title(&name))),
                )
                .child(
                    div()
                        .id("sk-delete-ok")
                        .flex()
                        .items_center()
                        .h(px(28.))
                        .px(tokens::SPACE_12)
                        .rounded(tokens::R_CONTROL)
                        .bg(c.err)
                        .text_color(c.on_primary)
                        .text_size(tokens::TEXT_SMALL)
                        .font_weight(FontWeight::MEDIUM)
                        .cursor_pointer()
                        .hover(|d| d.opacity(0.9))
                        .child("Delete")
                        .on_click(cx.listener(|s, _, _, cx| s.do_delete(cx))),
                )
                .child(
                    kit::action("sk-delete-cancel", "Cancel", "close", &c).on_click(cx.listener(|s, _, _, cx| {
                        s.deleting = None;
                        cx.notify();
                    })),
                )
                .into_any_element();
        }
        let (r, d, file) = (name.clone(), name.clone(), f.clone());
        let meta = (f.mtime > 0.).then(|| ago(f.mtime as i64));
        kit::row(format!("sk-{i}"), &c)
            .child(kit::tile("paintcan", c.accent))
            .child(kit::lines(sketch_title(&name).to_string(), meta, &c))
            .child(
                kit::hover_button(format!("sk-rename-{i}"), "edit", &c).on_click(cx.listener(
                    move |s, _, window, cx| {
                        cx.stop_propagation();
                        s.start_rename(r.clone(), window, cx);
                    },
                )),
            )
            .child(
                kit::hover_button(format!("sk-delete-{i}"), "trash", &c).on_click(cx.listener(move |s, _, _, cx| {
                    cx.stop_propagation();
                    s.renaming = None;
                    s.note = None;
                    s.deleting = Some(d.clone());
                    cx.notify();
                })),
            )
            .child(kit::icon("chevron-right", px(14.), c.fg_muted))
            .on_click(cx.listener(move |s, _, window, cx| s.open_sketch(file.clone(), window, cx)))
            .into_any_element()
    }

    fn head_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let sub = self.list.as_ref().map(|l| match l.len() {
            1 => "1 sketch".to_string(),
            n => format!("{n} sketches"),
        });
        kit::title_bar("Sketches", sub, &c).child(kit::primary("sk-new", "New sketch", "add", &c).on_click(
            cx.listener(|s, _, window, cx| {
                s.focus.focus(window, cx);
                window.dispatch_action(Box::new(NewSketch), cx);
            }),
        ))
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
            return column.when(waits, |d| d.child(kit::empty("Loading…", &c)));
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
        let n = shown.len();
        let take = if self.all || !query.is_empty() { n } else { FOLD };
        let label = if query.is_empty() {
            "Newest first".to_string()
        } else {
            format!("{n} of {}", list.len())
        };
        let card = if take < n {
            let mut rows: Vec<AnyElement> = (0..take).map(|i| self.row_el(i, &shown[i], cx)).collect();
            rows.push(
                kit::more_row("sk-all", format!("Show all {n}"), &c)
                    .pl(ROW_INSET)
                    .on_click(cx.listener(|s, _, _, cx| {
                        s.all = true;
                        cx.notify();
                    }))
                    .into_any_element(),
            );
            kit::list(rows, ROW_INSET, &c)
        } else {
            let field = self
                .renaming
                .as_ref()
                .and_then(|r| shown.iter().position(|f| f.name == *r));
            let row = cx.processor(move |s, i: usize, _, cx| s.row_el(i, &shown[i], cx));
            list_in_view(n, kit::ROW_MIN, ROW_INSET, field, &c, row)
        };
        column
            .when(list.len() > SEARCH_MIN || !query.is_empty(), |d| {
                d.child(
                    kit::field(&c)
                        .child(kit::icon("search", px(14.), c.fg_muted))
                        .child(div().flex_1().child(Input::new(&self.query).appearance(false))),
                )
            })
            .child(if n == 0 {
                kit::group(
                    kit::section(label, &c),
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
                )
            } else {
                kit::group(kit::section(label, &c), card)
            })
    }
}

impl Render for Sketches {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let root = div()
            .id("sketches")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .size_full();
        if let Some(file) = self.open.clone() {
            return root.child(self.view_el(&file, cx));
        }
        let c = Theme::of(cx).c;
        let note = self.note.clone().map(|n| {
            let close = kit::icon_button("sk-note-close", "close", &c).on_click(cx.listener(|s, _, _, cx| {
                s.note = None;
                cx.notify();
            }));
            kit::note(n, c.fg_strong, vec![close], &c)
        });
        root.child(kit::held(
            self.head_el(cx),
            kit::page("sketches-body", self.list_el(cx)).track_scroll(&self.scroll),
        ))
        .children(note)
    }
}
