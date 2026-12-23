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
use pane::{Ask, TermPane};

pub const PANEL_H: Pixels = px(280.);

// The panel closed, so the keys it had go back.
pub struct Folded;

impl EventEmitter<Folded> for Terminal {}

// What Retry does again.
#[derive(Clone)]
enum Tried {
    Open,
    New,
    Close(String),
}

struct Tab {
    pane: Entity<TermPane>,
    _asks: Subscription,
}

pub struct Terminal {
    api: Api,
    chat: String,
    tabs: Vec<Tab>,
    active: String,
    pub open: bool,
    // The chat has a terminal, shown here or not, so the folded panel keeps its bar.
    exists: bool,
    error: Option<(Tried, String)>,
    // The shown pane takes the keys once it is drawn: a pane that is not in the window yet cannot hold them.
    grab: bool,
    // Holds the shown pane, so its focus says whether the terminal has the keys.
    pub body: FocusHandle,
    // What had the keys before the panel took them.
    pub back: Option<FocusHandle>,
    // The panel closed and the shell has not given the keys back yet.
    pub folded: bool,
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
            grab: false,
            body: cx.focus_handle(),
            back: None,
            folded: false,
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
        self.grab = false;
        if self.open {
            self.load(false, None, cx);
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
        if self.open {
            return self.fold(cx);
        }
        self.open = true;
        if self.tabs.is_empty() {
            self.load(true, None, cx);
        }
        self.take_keys(window, cx);
    }

    fn fold(&mut self, cx: &mut Context<Self>) {
        self.grab = false;
        if std::mem::replace(&mut self.open, false) {
            self.folded = true;
            cx.emit(Folded);
        }
        cx.notify();
    }

    // The panel has the keys from the start, so what is typed before a pane is there does not land in a file.
    pub fn take_keys(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.body.contains_focused(window, cx) {
            self.back = window.focused(cx);
            self.body.focus(window, cx);
        }
        self.folded = false;
        self.grab = true;
        cx.notify();
    }

    // Opens the panel and types `cmd` and Enter into the shown terminal.
    pub fn run(&mut self, cmd: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.open = true;
        let line = format!("{cmd}\r");
        if !self.type_line(&line, cx) {
            self.load(true, Some(line), cx);
        }
        self.take_keys(window, cx);
    }

    fn pane(&self, cx: &App) -> Option<Entity<TermPane>> {
        let tab = self.tabs.iter().find(|t| t.pane.read(cx).info.id == self.active);
        tab.or(self.tabs.last()).map(|t| t.pane.clone())
    }

    // Types into the shown terminal, or into the last one when that has ended; false without one that runs.
    fn type_line(&mut self, line: &str, cx: &mut Context<Self>) -> bool {
        let runs = |p: &Entity<TermPane>| !p.read(cx).ended;
        let last = self.tabs.iter().rev().map(|t| &t.pane).find(|p| runs(p)).cloned();
        let Some(p) = self.pane(cx).filter(runs).or(last) else {
            return false;
        };
        self.active = p.read(cx).info.id.clone();
        p.update(cx, |p, cx| p.input(line, cx));
        true
    }

    // Lists the chat's terminals and keeps the tabs in step; with `start` an empty list starts one. `then` is typed
    // into the shown terminal once it is there.
    fn load(&mut self, start: bool, then: Option<String>, cx: &mut Context<Self>) {
        if self.chat.is_empty() {
            self.error = Some((Tried::Open, "Open a chat to start a terminal".into()));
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
                        t.error.take_if(|(tried, _)| matches!(tried, Tried::Open));
                        t.sync(list, cx);
                        if let Some(line) = then {
                            t.type_line(&line, cx);
                        }
                    }
                    Err(e) => t.error = Some((Tried::Open, format!("Could not open the terminal: {e}"))),
                }
                cx.notify();
            });
        }));
    }

    fn sync(&mut self, list: Vec<TermInfo>, cx: &mut Context<Self>) {
        // An ended one stays until it is closed, unless the server has it after all: then it gets a fresh pane.
        self.tabs.retain(|t| {
            let p = t.pane.read(cx);
            p.ended != list.iter().any(|i| i.id == p.info.id)
        });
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
            self.fold(cx);
        }
    }

    fn tab(&self, info: TermInfo, cx: &mut Context<Self>) -> Tab {
        let id = info.id.clone();
        let pane = cx.new(|cx| TermPane::new(&self.api, info, cx));
        let asks = cx.subscribe(&pane, move |t, _, ask: &Ask, cx| match ask {
            Ask::Gone => t.load(false, None, cx),
            Ask::New => t.add(cx),
            Ask::Close => t.close(&id, cx),
            Ask::Step(by) => t.step(*by, cx),
        });
        Tab { pane, _asks: asks }
    }

    fn show(&mut self, id: String, cx: &mut Context<Self>) {
        self.active = id;
        self.grab = true;
        cx.notify();
    }

    // The next or the previous tab, round the ends.
    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let ids: Vec<String> = self.tabs.iter().map(|t| t.pane.read(cx).info.id.clone()).collect();
        if let Some(at) = ids.iter().position(|id| *id == self.active) {
            let to = (at as isize + by).rem_euclid(ids.len() as isize) as usize;
            self.show(ids[to].clone(), cx);
        }
    }

    fn add(&mut self, cx: &mut Context<Self>) {
        self.error = None;
        let (api, chat) = (self.api.clone(), self.chat.clone());
        let created = cx.background_spawn(async move { api.create_term(&chat) });
        cx.spawn(async move |t, cx| {
            let info = created.await;
            let _ = t.update(cx, |t, cx| {
                match info {
                    Ok(info) => {
                        t.exists = true;
                        let id = info.id.clone();
                        let tab = t.tab(info, cx);
                        t.tabs.push(tab);
                        t.show(id, cx);
                    }
                    Err(e) => t.error = Some((Tried::New, format!("Could not open the terminal: {e}"))),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn retry(&mut self, cx: &mut Context<Self>) {
        match self.error.as_ref().map(|(tried, _)| tried.clone()) {
            Some(Tried::New) => self.add(cx),
            Some(Tried::Close(id)) => self.close(&id, cx),
            _ => {
                self.load(true, None, cx);
                self.grab = true;
            }
        }
    }

    // Closes the shown terminal; the panel closes with the last one, and at once when there is none.
    fn close_shown(&mut self, cx: &mut Context<Self>) {
        match self.pane(cx) {
            Some(p) => {
                let id = p.read(cx).info.id.clone();
                self.close(&id, cx);
            }
            None => self.fold(cx),
        }
    }

    fn close(&mut self, id: &str, cx: &mut Context<Self>) {
        self.error = None;
        let ids: Vec<String> = self.tabs.iter().map(|t| t.pane.read(cx).info.id.clone()).collect();
        if self.active == id {
            self.active = rules::beside(&ids, id).unwrap_or_default().to_owned();
        }
        // Before the server ends it, so that it does not stay as an ended one.
        self.tabs.retain(|t| t.pane.read(cx).info.id != id);
        if self.tabs.is_empty() {
            self.exists = false;
            self.fold(cx);
        } else {
            self.grab = true;
        }
        cx.notify();
        let (api, chat, id) = (self.api.clone(), self.chat.clone(), id.to_owned());
        let closed = cx.background_spawn({
            let id = id.clone();
            async move { api.close_term(&chat, &id).map_err(|e| e.to_string()) }
        });
        cx.spawn(async move |t, cx| {
            let closed = closed.await;
            let _ = t.update(cx, |t, cx| {
                if let Err(e) = closed {
                    // It still runs, so its tab comes back with the reason above it.
                    t.error = Some((Tried::Close(id.clone()), format!("Could not close the terminal: {e}")));
                    t.active = id;
                    t.open = true;
                }
                t.load(false, None, cx);
            });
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
            "error": self.error.as_ref().map(|(_, e)| e),
        })
    }
}

impl Render for Terminal {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.grab
            && let Some(p) = self.pane(cx)
        {
            self.grab = false;
            let keys = p.read(cx).focus.clone();
            window.defer(cx, move |window, cx| keys.focus(window, cx));
        }
        if !self.open && !self.exists {
            return div();
        }
        let c = Theme::of(cx).c;
        let active = self.active.clone();
        let tabs = self.tabs.iter().map(|t| {
            let (info, ended) = (t.pane.read(cx).info.clone(), t.pane.read(cx).ended);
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
                .on_click(cx.listener(move |t, _, _, cx| {
                    cx.stop_propagation();
                    t.show(pick.clone(), cx);
                }))
                .child(if ended {
                    format!("{} · ended", info.name)
                } else {
                    info.name
                })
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
                            .tip("New terminal (⌘T)")
                            .on_click(cx.listener(|t, _, _, cx| {
                                cx.stop_propagation();
                                t.add(cx);
                            })),
                    )
                    .child(div().flex_1())
                    .child(
                        parts::act("term-close", "close", &c)
                            .tip("Close this terminal (⌘W)")
                            .on_click(cx.listener(|t, _, _, cx| {
                                cx.stop_propagation();
                                t.close_shown(cx);
                            })),
                    )
            });
        let failed = self.error.clone().filter(|_| self.open).map(|(_, e)| {
            let retry = (!self.chat.is_empty())
                .then(|| kit::button("term-retry", "Retry", &c).on_click(cx.listener(|t, _, _, cx| t.retry(cx))));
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
