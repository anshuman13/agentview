// Sketches: the open chat's HTML mockups (`.agentview/sketches`). The list (search over six, fold at five, rename
// and delete), and a sketch's view with Desktop/Phone and Light/Dark. The sketch itself is HTML, so its preview is a
// sandboxed web view loaded with the framed document; it is hidden whenever the page or the sketch is not shown.
pub mod rules;

use gpui_kit::component::button::ButtonVariants;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use gpui_webview::WebView;
use serde_json::{Value, json};

use crate::finance::view::{error_line, group, note, section};
use crate::hub::wiki::index::{ago, nav, small};
use crate::net::Api;
use crate::net::SketchFile;
use crate::ops::{frame, header};
use crate::store::Store;
use crate::theme::{Theme, tokens};
use rules::{SEARCH_MIN, sketch_doc, sketch_matches, sketch_rename, sketch_title};

actions!(sketches, [Back]);

const CONTEXT: &str = "Sketches";
const FOLD: usize = 5;
const PHONE_W: f32 = 390.;
const MAX_SKETCH: usize = 1_000_000;

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub struct Sketches {
    api: Api,
    store: Entity<Store>,
    pub focus: FocusHandle,
    list: Option<Vec<SketchFile>>,
    error: Option<String>,
    query: Entity<InputState>,
    rename: Entity<InputState>,
    all: bool,
    open: Option<String>,
    device: &'static str,
    theme: &'static str,
    html: Option<String>,
    problem: Option<&'static str>,
    preview: Option<Entity<WebView>>,
    renaming: Option<String>,
    deleting: Option<String>,
    note: Option<String>,
    shown: bool,
    chat: String,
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
            cx.observe_in(&store, window, |s, store, window, cx| {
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
            renaming: None,
            deleting: None,
            note: None,
            shown: false,
            chat: String::new(),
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

    fn open_sketch(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        let Some(file) = self.list.iter().flatten().find(|f| f.name == name).cloned() else {
            return;
        };
        self.open = Some(name);
        self.html = None;
        self.problem = None;
        self.sync_preview(window, cx);
        let (api, chat) = (self.api.clone(), self.chat.clone());
        cx.spawn_in(window, async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.read_file(&chat, &file.path) })
                .await;
            let _ = this.update_in(cx, |s, window, cx| {
                match got {
                    Ok(f) if f.binary => s.problem = Some("failed"),
                    Ok(f) if f.content.len() > MAX_SKETCH => s.problem = Some("large"),
                    Ok(f) => s.html = Some(f.content),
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
        match (doc, &self.preview) {
            (Some(doc), Some(v)) => v.update(cx, |w, _| {
                let _ = w.raw().load_html(&doc);
                w.show();
            }),
            (Some(doc), None) => {
                let builder = wry::WebViewBuilder::new().with_html(doc);
                match WebView::build(builder, window, cx) {
                    Ok(web) => self.preview = Some(cx.new(|_| web)),
                    Err(e) => {
                        eprintln!("sketch preview: {e}");
                        self.problem = Some("failed");
                    }
                }
            }
            (None, Some(v)) => v.update(cx, |w, _| w.hide()),
            (None, None) => {}
        }
        cx.notify();
    }

    fn start_rename(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        self.deleting = None;
        self.rename
            .update(cx, |i, cx| i.set_value(sketch_title(&name).to_string(), window, cx));
        self.rename.read(cx).focus_handle(cx).focus(window, cx);
        self.renaming = Some(name);
        cx.notify();
    }

    fn do_rename(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let Some(name) = self.renaming.take() else {
            return;
        };
        let to = self.rename.read(cx).value().to_string();
        let Some(file) = sketch_rename(&to) else {
            self.note = Some("Not a valid sketch name".to_string());
            cx.notify();
            return;
        };
        if file == name {
            cx.notify();
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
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
                s.note = got.err().map(|e| format!("{fail}: {e}"));
                s.load(cx);
            });
        })
        .detach();
    }

    fn back(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if self.renaming.take().is_some() || self.deleting.take().is_some() {
            cx.notify();
        } else {
            self.close(window, cx);
        }
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        json!({
            "sketches": self.list.as_ref().map(|l| l.iter().map(|f| &f.name).collect::<Vec<_>>()),
            "query": self.query.read(cx).value().to_string(),
            "open": self.open,
            "device": self.device,
            "theme": self.theme,
            "loaded": self.html.is_some(),
            "problem": self.problem,
            "renaming": self.renaming,
            "deleting": self.deleting,
            "error": self.error,
            "note": self.note,
        })
    }

    fn pick(
        &self,
        id: &str,
        options: [(&'static str, &'static str); 2],
        picked: &str,
        set: fn(&mut Self, &'static str),
        cx: &mut Context<Self>,
    ) -> AnyElement {
        div()
            .flex()
            .gap(tokens::SPACE_4)
            .children(options.into_iter().map(|(v, label)| {
                let b = small(format!("{id}-{v}"), label);
                if v == picked { b.primary() } else { b }.on_click(cx.listener(move |s, _, window, cx| {
                    set(s, v);
                    s.sync_preview(window, cx);
                }))
            }))
            .into_any_element()
    }

    fn view_el(&self, name: &str, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let back = small("sk-back", "Back")
            .on_click(cx.listener(|s, _, window, cx| s.close(window, cx)))
            .into_any_element();
        let actions = vec![
            self.pick(
                "sk-device",
                [("desktop", "Desktop"), ("phone", "Phone")],
                self.device,
                |s, v| s.device = v,
                cx,
            ),
            self.pick(
                "sk-theme",
                [("light", "Light"), ("dark", "Dark")],
                self.theme,
                |s, v| s.theme = v,
                cx,
            ),
        ];
        let body = match (self.problem, &self.preview) {
            (Some(p), _) => div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_8)
                .p(tokens::SPACE_8)
                .child(note(
                    if p == "large" {
                        "Could not load the sketch. Too large to show"
                    } else {
                        "Could not load the sketch. It may have moved"
                    },
                    &c,
                ))
                .when(p == "failed", |d| {
                    let name = name.to_string();
                    d.child(
                        div()
                            .child(small("sk-retry", "Retry").on_click(
                                cx.listener(move |s, _, window, cx| s.open_sketch(name.clone(), window, cx)),
                            )),
                    )
                }),
            (None, Some(web)) if self.html.is_some() => div().flex().justify_center().size_full().child(
                div()
                    .h_full()
                    .when(self.device == "phone", |d| d.w(px(PHONE_W)))
                    .when(self.device != "phone", |d| d.w_full())
                    .border_1()
                    .border_color(c.border)
                    .child(web.clone()),
            ),
            _ => note("Loading", &c),
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .pt(tokens::SPACE_16)
            .px(tokens::SPACE_8)
            .child(header(Some(back), sketch_title(name).to_string(), actions, &c))
            .child(div().flex_1().min_h_0().pb(tokens::SPACE_8).child(body))
    }

    fn list_el(&self, list: &[SketchFile], cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let query = self.query.read(cx).value().to_string();
        let shown: Vec<&SketchFile> = list.iter().filter(|s| sketch_matches(&s.name, &query)).collect();
        let n = shown.len();
        let count = if query.is_empty() {
            list.len().to_string()
        } else {
            format!("{n} of {}", list.len())
        };
        let take = if self.all || !query.is_empty() { n } else { FOLD };
        let rows = shown.into_iter().take(take).enumerate().map(|(i, f)| {
            let name = f.name.clone();
            if self.renaming.as_deref() == Some(name.as_str()) {
                return div()
                    .flex()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .child(div().flex_1().child(Input::new(&self.rename)))
                    .child(
                        small("sk-rename-ok", "Rename")
                            .primary()
                            .on_click(cx.listener(|s, _, window, cx| s.do_rename(window, cx))),
                    )
                    .child(small("sk-rename-cancel", "Cancel").on_click(cx.listener(|s, _, _, cx| {
                        s.renaming = None;
                        cx.notify();
                    })))
                    .into_any_element();
            }
            if self.deleting.as_deref() == Some(name.as_str()) {
                return div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .px(tokens::SPACE_8)
                    .min_h(tokens::ROW_H)
                    .child(
                        div()
                            .flex_1()
                            .child(format!("Delete {}? This cannot be undone.", sketch_title(&name))),
                    )
                    .child(
                        small("sk-delete-ok", "Delete")
                            .danger()
                            .on_click(cx.listener(|s, _, _, cx| s.do_delete(cx))),
                    )
                    .child(small("sk-delete-cancel", "Cancel").on_click(cx.listener(|s, _, _, cx| {
                        s.deleting = None;
                        cx.notify();
                    })))
                    .into_any_element();
            }
            let (r, d) = (name.clone(), name.clone());
            let meta = (f.mtime > 0.).then(|| ago(f.mtime as i64));
            nav(format!("sk-{i}"), sketch_title(&name).to_string(), meta, &c)
                .child(
                    small(format!("sk-rename-{i}"), "Rename").on_click(cx.listener(move |s, _, window, cx| {
                        cx.stop_propagation();
                        s.start_rename(r.clone(), window, cx);
                    })),
                )
                .child(
                    small(format!("sk-delete-{i}"), "Delete").on_click(cx.listener(move |s, _, _, cx| {
                        cx.stop_propagation();
                        s.renaming = None;
                        s.deleting = Some(d.clone());
                        cx.notify();
                    })),
                )
                .on_click(cx.listener(move |s, _, window, cx| s.open_sketch(name.clone(), window, cx)))
                .into_any_element()
        });
        div()
            .flex()
            .flex_col()
            .child(section(format!("Sketches {count}"), None, &c))
            .when(list.len() > SEARCH_MIN, |d| {
                d.child(
                    div()
                        .px(tokens::SPACE_8)
                        .pb(tokens::SPACE_8)
                        .child(Input::new(&self.query)),
                )
            })
            .when(n == 0, |d| d.child(note("No sketches match", &c)))
            .child(group(rows))
            .when(take < n, |d| {
                d.child(
                    nav("sk-all", format!("Show all {n}"), None, &c).on_click(cx.listener(|s, _, _, cx| {
                        s.all = true;
                        cx.notify();
                    })),
                )
            })
    }
}

impl Render for Sketches {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let root = div()
            .id("sketches")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::back))
            .size_full();
        if let Some(name) = self.open.clone() {
            return root.child(self.view_el(&name, cx));
        }
        let body = match (&self.list, &self.error) {
            (Some(list), _) if !list.is_empty() => self.list_el(&list.clone(), cx),
            (Some(_), _) => div().child(note("No sketches yet. Ask for one with /sketch <what>", &c)),
            (None, Some(e)) => div().child(error_line(format!("Could not load sketches: {e}"), &c)),
            _ => div().child(note("Loading", &c)),
        };
        root.child(frame(
            "sketches-body",
            header(None, "Sketches", vec![], &c),
            self.note.clone(),
            body,
            &c,
        ))
    }
}
