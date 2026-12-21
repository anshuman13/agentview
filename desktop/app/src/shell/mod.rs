// The one window: single instance, saved frame, theme from the macOS appearance, the quick entry key and the test
// bridge. Views go inside `Shell`.
pub mod bridge;
pub mod frame;
pub mod instance;
mod quick;

use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::*;
use gpui_webview::WebView;
use serde_json::json;

use crate::net::{Api, SERVER};
use crate::sidebar::{self, Page, Sidebar};
use crate::store::Store;
use crate::theme::{Theme, tokens};
use bridge::{Request, Route};
use frame::Rect;
use quick::QuickEntry;

actions!(shell, [FocusComposer]);

pub struct Shell {
    store: Entity<Store>,
    sidebar: Entity<Sidebar>,
    page: Page,
    web: Entity<WebView>,
    quick: QuickEntry,
    dir: PathBuf,
    save: Option<Task<()>>,
    _subs: Vec<Subscription>,
}

// Opens the window and wires the raise requests, the quick entry key and the bridge to it.
pub fn run(dir: PathBuf, raises: async_channel::Receiver<()>, cx: &mut App) {
    init(cx);
    sidebar::init(cx);
    Theme::follow(cx.window_appearance(), cx);
    let (quick, presses) = QuickEntry::register();
    let displays: Vec<Rect> = cx
        .primary_display()
        .into_iter()
        .chain(cx.displays())
        .map(|d| rect(d.bounds()))
        .collect();
    let saved = std::fs::read_to_string(dir.join(frame::FILE))
        .ok()
        .and_then(|t| frame::parse(&t));
    let options = WindowOptions {
        window_bounds: frame::place(saved, &displays).map(|f| WindowBounds::Windowed(bounds(f))),
        window_min_size: Some(size(px(frame::MIN_W as f32), px(frame::MIN_H as f32))),
        ..Default::default()
    };
    let opened = open_window(options, cx, move |window, cx| {
        let store = Store::connect(Api::new(SERVER), "", cx);
        let builder = wry::WebViewBuilder::new().with_url(SERVER);
        let web = WebView::build(builder, window, cx).expect("web view");
        let web = cx.new(|_| web);
        cx.new(|cx| Shell::new(store, web, quick, dir, window, cx))
    });
    cx.on_window_closed(|cx, _| cx.quit()).detach();
    cx.spawn(async move |cx| {
        while raises.recv().await.is_ok() {
            cx.update(|cx| raise(false, cx));
        }
    })
    .detach();
    cx.spawn(async move |cx| {
        while presses.recv().await.is_ok() {
            cx.update(|cx| raise(true, cx));
        }
    })
    .detach();
    cx.spawn(async move |cx| {
        let Ok((handle, shell)) = opened.await else {
            return;
        };
        cx.update(|cx| cx.activate(true));
        let requests = bridge::start();
        while let Ok(Request { route, reply }) = requests.recv().await {
            let out = handle.update(cx, |_, window, cx| answer(&shell, route, window, cx));
            let _ = reply.send(out.unwrap_or((500, "window closed".to_string())));
        }
    })
    .detach();
}

// Brings the window to the front; with `focus` the composer takes the keys (the quick entry key).
pub fn raise(focus: bool, cx: &mut App) {
    cx.activate(true);
    let Some(handle) = cx.windows().into_iter().next() else {
        return;
    };
    let _ = handle.update(cx, |_, window, cx| {
        window.activate_window();
        if focus {
            window.dispatch_action(Box::new(FocusComposer), cx);
        }
    });
}

impl Shell {
    fn new(
        store: Entity<Store>,
        web: Entity<WebView>,
        quick: QuickEntry,
        dir: PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let sidebar = cx.new(|cx| Sidebar::new(store.clone(), cx));
        let focus = sidebar.read(cx).focus.clone();
        focus.focus(window, cx);
        let subs = vec![
            cx.observe(&store, |_, _, cx| cx.notify()),
            cx.observe(&sidebar, |s, _, cx| s.follow_page(cx)),
            cx.observe_window_bounds(window, |s, window, cx| s.remember(window, cx)),
            cx.observe_window_appearance(window, |_, window, cx| {
                if Theme::follow(window.appearance(), cx) {
                    component::Theme::sync_system_appearance(Some(window), cx);
                    cx.notify();
                }
            }),
        ];
        component::Theme::sync_system_appearance(Some(window), cx);
        web.update(cx, |w, _| w.hide());
        Self {
            store,
            sidebar,
            page: Page::Chat,
            web,
            quick,
            dir,
            save: None,
            _subs: subs,
        }
    }

    // The web view is a native view over the window: it is hidden while another page shows.
    fn follow_page(&mut self, cx: &mut Context<Self>) {
        let page = self.sidebar.read(cx).page;
        if std::mem::replace(&mut self.page, page) == page {
            return;
        }
        self.web
            .update(cx, |w, _| if page == Page::Tasks { w.show() } else { w.hide() });
        cx.notify();
    }

    // Saves the frame half a second after the last move or resize.
    // The origin is the frame's top left and the size the content's, as a new window takes them.
    fn remember(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let WindowBounds::Windowed(b) = window.window_bounds() else {
            return;
        };
        let content = window.viewport_size();
        let path = self.dir.join(frame::FILE);
        let text = frame::render(&rect(Bounds {
            origin: b.origin,
            size: content,
        }));
        self.save = Some(cx.spawn(async move |_, cx| {
            cx.background_executor().timer(Duration::from_millis(500)).await;
            let tmp = path.with_extension("tmp");
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }));
    }

    fn state(&self, window: &Window, cx: &App) -> serde_json::Value {
        let store = self.store.read(cx);
        let b = rect(window.bounds());
        json!({
            "window": { "x": b.x, "y": b.y, "width": b.w, "height": b.h, "active": window.is_window_active() },
            "dark": Theme::of(cx).dark,
            "quickEntry": self.quick.failure.as_deref().map_or(json!(true), |e| json!(e)),
            "linked": store.linked,
            "chat": store.chat_id(),
            "events": store.chats.events.len(),
            "lastEventId": store.chats.events.last().and_then(|e| e.id()),
            "page": self.page.name(),
            "rows": store.chats.rows().map(|c| json!({ "id": c.id, "title": c.title, "state": sidebar::row_state(c).map(|s| format!("{s:?}").to_lowercase()) })).collect::<Vec<_>>(),
            "pages": ["chat", "tasks"],
            "webViews": ["tasks"],
            "openFiles": [],
        })
    }
}

// Keys go through the window, outside any update of the shell, so the views they reach can update.
fn answer(shell: &Entity<Shell>, route: Route, window: &mut Window, cx: &mut App) -> (u16, String) {
    match route {
        Route::State => (200, shell.read(cx).state(window, cx).to_string()),
        Route::Keys(keys) => {
            let n = keys.len();
            for k in keys {
                window.dispatch_keystroke(k, cx);
            }
            (200, format!("sent {n} keys"))
        }
        Route::Shot(path) => match window.render_to_image().and_then(|img| Ok(img.save(&path)?)) {
            Ok(()) => (200, "saved".to_string()),
            Err(e) => (500, e.to_string()),
        },
    }
}

impl Render for Shell {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let main = match self.page {
            Page::Tasks => self.web.clone().into_any_element(),
            Page::Chat => {
                // Until the transcript lands, the main area names the open chat.
                let chats = &self.store.read(cx).chats;
                let title = chats
                    .live
                    .iter()
                    .find(|l| l.id == chats.session.id)
                    .map_or("No chat", |l| l.title.as_str());
                div()
                    .p(tokens::SPACE_16)
                    .text_color(c.fg_muted)
                    .child(format!("{title}: {} events", chats.events.len()))
                    .into_any_element()
            }
        };
        div()
            .flex()
            .size_full()
            .bg(c.surf_bg)
            .text_color(c.fg)
            .text_size(tokens::TEXT_BODY)
            .child(self.sidebar.clone())
            .child(div().flex_1().min_w_0().child(main))
    }
}

fn rect(b: Bounds<Pixels>) -> Rect {
    Rect {
        x: f64::from(f32::from(b.origin.x)),
        y: f64::from(f32::from(b.origin.y)),
        w: f64::from(f32::from(b.size.width)),
        h: f64::from(f32::from(b.size.height)),
    }
}

fn bounds(f: Rect) -> Bounds<Pixels> {
    Bounds {
        origin: point(px(f.x as f32), px(f.y as f32)),
        size: size(px(f.w as f32), px(f.h as f32)),
    }
}
