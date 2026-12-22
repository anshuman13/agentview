// The terminal panel under the editor: the chat's terminals as tabs over `/api/terms`, one pane shown. ⌘J toggles it;
// run-in-terminal types a command into the last terminal, starting one when the chat has none.
mod grid;
mod pane;
pub mod rules;

use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;

use crate::net::{Api, NetResult, TermInfo};
use crate::sidebar::parts;
use crate::theme::kit::Tip as _;
use crate::theme::{Theme, kit, tokens};
use pane::{Gone, TermPane};

pub const PANEL_H: Pixels = px(280.);

struct Tab {
    pane: Entity<TermPane>,
    _gone: Subscription,
}

pub struct Terminal {
    api: Api,
    chat: String,
    tabs: Vec<Tab>,
    active: String,
    pub open: bool,
    // The chat has a terminal, shown here or not, so the folded panel keeps its bar.
    exists: bool,
    error: Option<String>,
    // Holds the shown pane, so its focus says whether the terminal has the keys.
    pub body: FocusHandle,
    _load: Option<Task<()>>,
}

impl Terminal {
    pub fn new(api: Api, cx: &mut Context<Self>) -> Self {
        Self {
            api,
            chat: String::new(),
            tabs: Vec::new(),
            active: String::new(),
            open: false,
            exists: false,
            error: None,
            body: cx.focus_handle(),
            _load: None,
        }
    }

    // Another chat's terminals: the panes of this one close their sockets; the server keeps the shells.
    pub fn set_chat(&mut self, chat: &str, cx: &mut Context<Self>) {
        self.chat = chat.to_owned();
        self.tabs.clear();
        self.active.clear();
        self.exists = false;
        self.error = None;
        if self.open {
            self.load(false, None, None, cx);
        } else {
            self.look(cx);
        }
        cx.notify();
    }

    // Asks whether the chat has terminals, without opening their sockets.
    fn look(&mut self, cx: &mut Context<Self>) {
        self._load = None;
        if self.chat.is_empty() {
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let listed = cx.background_spawn(async move { api.terms(&chat) });
        self._load = Some(cx.spawn(async move |t, cx| {
            // A server that does not answer shows no bar; ⌘J asks again and says why.
            let has = listed.await.is_ok_and(|list| !list.is_empty());
            let _ = t.update(cx, |t, cx| {
                t.exists = has;
                cx.notify();
            });
        }));
    }

    pub fn toggle(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open = !self.open;
        if self.open {
            if self.tabs.is_empty() {
                self.load(true, None, Some(window.window_handle()), cx);
            }
            self.focus_active(window, cx);
        }
        cx.notify();
    }

    // Opens the panel and types `cmd` and Enter into the shown terminal.
    pub fn run(&mut self, cmd: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.open = true;
        let line = format!("{cmd}\r");
        match self.pane(cx) {
            Some(p) => p.update(cx, |p, cx| p.input(&line, cx)),
            None => self.load(true, Some(line), Some(window.window_handle()), cx),
        }
        self.focus_active(window, cx);
        cx.notify();
    }

    fn pane(&self, cx: &App) -> Option<Entity<TermPane>> {
        let tab = self.tabs.iter().find(|t| t.pane.read(cx).info.id == self.active);
        tab.or(self.tabs.last()).map(|t| t.pane.clone())
    }

    fn focus_active(&self, window: &mut Window, cx: &mut App) {
        if let Some(p) = self.pane(cx) {
            p.read(cx).focus.clone().focus(window, cx);
        }
    }

    // Lists the chat's terminals and keeps the tabs in step; with `start` an empty list starts one. `then` is typed
    // into the shown terminal once it is there, and with `focus` that terminal takes the window's keys.
    fn load(&mut self, start: bool, then: Option<String>, focus: Option<AnyWindowHandle>, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            self.error = Some("Open a chat to start a terminal".into());
            return;
        }
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let fetched = cx.background_spawn(async move {
            let list = api.terms(&chat)?;
            if list.is_empty() && start {
                return Ok(vec![api.create_term(&chat)?]);
            }
            NetResult::Ok(list)
        });
        self._load = Some(cx.spawn(async move |t, cx| {
            let list = fetched.await;
            let _ = t.update(cx, |t, cx| {
                match list {
                    Ok(list) => {
                        t.error = None;
                        t.sync(list, cx);
                        if let (Some(line), Some(p)) = (then, t.pane(cx)) {
                            p.update(cx, |p, cx| p.input(&line, cx));
                        }
                    }
                    Err(e) => t.error = Some(format!("Could not open the terminal: {e}")),
                }
                cx.notify();
            });
            if let Some(window) = focus {
                let _ = window.update(cx, |_, window, cx| {
                    let _ = t.update(cx, |t, cx| t.focus_active(window, cx));
                });
            }
        }));
    }

    fn sync(&mut self, list: Vec<TermInfo>, cx: &mut Context<Self>) {
        self.tabs
            .retain(|t| list.iter().any(|i| i.id == t.pane.read(cx).info.id));
        for info in list {
            if !self.tabs.iter().any(|t| t.pane.read(cx).info.id == info.id) {
                self.tabs.push(self.tab(info, cx));
            }
        }
        if !self.tabs.iter().any(|t| t.pane.read(cx).info.id == self.active) {
            self.active = self
                .tabs
                .last()
                .map(|t| t.pane.read(cx).info.id.clone())
                .unwrap_or_default();
        }
        self.exists = !self.tabs.is_empty();
        if self.tabs.is_empty() {
            self.open = false;
        }
    }

    fn tab(&self, info: TermInfo, cx: &mut Context<Self>) -> Tab {
        let id = info.id.clone();
        let pane = cx.new(|cx| TermPane::new(&self.api, info, cx));
        let gone = cx.subscribe(&pane, move |t, _, _: &Gone, cx| t.gone(&id, cx));
        Tab { pane, _gone: gone }
    }

    // A dropped socket: a terminal the server still lists gets a fresh pane, a closed one leaves.
    fn gone(&mut self, id: &str, cx: &mut Context<Self>) {
        let Some(i) = self.tabs.iter().position(|t| t.pane.read(cx).info.id == id) else {
            return;
        };
        self.tabs.remove(i);
        self.load(false, None, None, cx);
        cx.notify();
    }

    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let created = cx.background_spawn(async move { api.create_term(&chat) });
        cx.spawn_in(window, async move |t, cx| {
            let info = created.await;
            let _ = t.update_in(cx, |t, window, cx| {
                match info {
                    Ok(info) => {
                        t.error = None;
                        t.active = info.id.clone();
                        t.exists = true;
                        let tab = t.tab(info, cx);
                        t.tabs.push(tab);
                        t.focus_active(window, cx);
                    }
                    Err(e) => t.error = Some(format!("Could not open the terminal: {e}")),
                }
                cx.notify();
            });
        })
        .detach();
    }

    // Closes the shown terminal; the panel closes with the last one, and at once when there is none.
    fn close_shown(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        match self.pane(cx) {
            Some(p) => {
                let id = p.read(cx).info.id.clone();
                self.close(id, window, cx);
            }
            None => self.toggle(window, cx),
        }
    }

    fn close(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        let window = window.window_handle();
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let closed = cx.background_spawn(async move { api.close_term(&chat, &id) });
        cx.spawn(async move |t, cx| {
            let _ = closed.await;
            let _ = t.update(cx, |t, cx| t.load(false, None, Some(window), cx));
        })
        .detach();
    }

    pub fn bridge_state(&self, cx: &App) -> serde_json::Value {
        let pane = self.pane(cx);
        json!({
            "open": self.open,
            "tabs": self.tabs.iter().map(|t| t.pane.read(cx).info.name.clone()).collect::<Vec<_>>(),
            "active": self.active,
            "size": pane.as_ref().map(|p| p.read(cx).size()),
            "screen": pane.map(|p| p.read(cx).screen(cx)),
            "error": self.error,
        })
    }
}

impl Render for Terminal {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if !self.open && !self.exists {
            return div();
        }
        let c = Theme::of(cx).c;
        let active = self.active.clone();
        let tabs = self.tabs.iter().map(|t| {
            let info = t.pane.read(cx).info.clone();
            let on = info.id == active;
            let pick = info.id.clone();
            div()
                .id(SharedString::from(format!("term-tab-{}", info.id)))
                .flex()
                .flex_none()
                .items_center()
                .px(tokens::SPACE_8)
                .h_full()
                .cursor_pointer()
                .border_b_1()
                .border_color(if on { c.accent } else { transparent_black() })
                .text_color(if on { c.fg } else { c.fg_muted })
                .hover(|d| d.text_color(c.fg))
                .on_click(cx.listener(move |t, _, window, cx| {
                    cx.stop_propagation();
                    t.active = pick.clone();
                    t.focus_active(window, cx);
                    cx.notify();
                }))
                .child(info.name)
        });
        let head = div()
            .id("term-head")
            .flex()
            .items_center()
            .gap(tokens::SPACE_4)
            .h(tokens::H_NAV)
            .px(tokens::SPACE_8)
            .flex_none()
            .bg(c.surf_panel)
            .border_t_1()
            .border_color(c.border)
            .text_size(tokens::TEXT_SMALL)
            .on_click(cx.listener(|t, _, window, cx| t.toggle(window, cx)))
            .map(|d| {
                if !self.open {
                    return d.child(div().text_color(c.fg_muted).child("Terminal"));
                }
                d.child(div().flex().min_w_0().h_full().overflow_hidden().children(tabs))
                    .child(
                        parts::act("term-new", "add", &c)
                            .tip("New terminal")
                            .on_click(cx.listener(|t, _, window, cx| {
                                cx.stop_propagation();
                                t.add(window, cx);
                            })),
                    )
                    .child(div().flex_1())
                    .child(
                        parts::act("term-close", "close", &c)
                            .tip("Close this terminal")
                            .on_click(cx.listener(|t, _, window, cx| {
                                cx.stop_propagation();
                                t.close_shown(window, cx);
                            })),
                    )
            });
        let failed = self.error.clone().filter(|_| self.open).map(|e| {
            let retry = (!self.chat.is_empty()).then(|| {
                kit::button("term-retry", "Retry", &c)
                    .on_click(cx.listener(|t, _, window, cx| t.load(true, None, Some(window.window_handle()), cx)))
            });
            kit::failed(e, retry, &c).flex_none().m(tokens::SPACE_8)
        });
        let body = self.open.then(|| {
            div()
                .track_focus(&self.body)
                .h(PANEL_H)
                .flex_none()
                .children(self.pane(cx))
        });
        div()
            .flex()
            .flex_col()
            .flex_none()
            .child(head)
            .children(failed)
            .children(body)
    }
}
