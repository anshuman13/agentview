// The Settings page: Appearance and Editor saved on this Mac (`prefs.rs`), Models and the Mac name on the server,
// and Macs, which picks the server this window talks to and restarts the app on it. A search finds a setting by its name.
mod accounts;
pub mod data;
pub mod prefs;
pub mod rules;
#[cfg(test)]
mod tests;
mod view;

use std::path::PathBuf;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use serde_json::{Value, json};

use crate::held::{Field, Pick};
use crate::hub::home::Go;
use crate::hub::setup::{Setup, SignedIn};
use crate::net::Api;
use crate::page_text::{self, PageText};
use crate::shell::history::{PageScroll, Spot};
use crate::theme::Theme;
use data::{ClaudeAccounts, Connect, Mac, PublicSettings, RouterView};
use prefs::Prefs;

actions!(settings, [Back]);

const CONTEXT: &str = "Settings";

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
}

pub const GROUPS: [&str; 6] = ["Appearance", "Editor", "Models", "Macs", "Tools", "About"];

pub struct Settings {
    api: Api,
    // Its sign-in, for Codex and the Claude accounts.
    pub setup: Entity<Setup>,
    dir: PathBuf,
    pub focus: FocusHandle,
    // The width beside the sidebar, from the shell.
    pub room: Pixels,
    pub group: &'static str,
    // The search over the settings' names.
    pub find: Entity<InputState>,
    pub public: Option<PublicSettings>,
    pub connect: Option<Connect>,
    pub accounts: Option<ClaudeAccounts>,
    pub router: Option<RouterView>,
    pub router_open: bool,
    pub busy: bool,
    pub note: Option<String>,
    // The note says what was saved, not what went wrong.
    pub note_ok: bool,
    // Why the server's settings, or the list of Macs, could not be read.
    unread: Option<String>,
    unlisted: Option<String>,
    accounts_unread: Option<String>,
    pub mac_label: Field<InputState>,
    pub key: Entity<InputState>,
    pub model: Entity<InputState>,
    scroll: PageScroll,
    // Of the list of groups, in a low window.
    list_scroll: ScrollHandle,
    _subs: Vec<Subscription>,
}

impl EventEmitter<Go> for Settings {}

// Another Mac was picked and saved.
pub struct UseMac;
impl EventEmitter<UseMac> for Settings {}

fn not_saved(e: String) -> String {
    format!("Not saved: {e}")
}

impl Settings {
    pub fn new(api: Api, setup: Entity<Setup>, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mac_label = cx.new(|cx| InputState::new(window, cx).placeholder("Hostname"));
        let key = cx.new(|cx| InputState::new(window, cx).masked(true).placeholder("OpenRouter key"));
        let model = cx.new(|cx| InputState::new(window, cx).placeholder("Search or enter a model ID"));
        let find = cx.new(|cx| InputState::new(window, cx).placeholder("Search settings"));
        let subs = vec![
            cx.subscribe_in(&find, window, |s, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::Change => cx.notify(),
                InputEvent::PressEnter { .. } => {
                    let first = rules::found(&s.query(cx)).first().map(|(group, _)| *group);
                    if let Some(group) = first.filter(|_| !s.query(cx).is_empty()) {
                        s.open(group, window, cx);
                        s.focus.focus(window, cx);
                    }
                }
                _ => {}
            }),
            cx.observe(&setup, |_, _, cx| cx.notify()),
            cx.subscribe_in(&setup, window, |s, _, _: &SignedIn, window, cx| s.load(window, cx)),
            cx.subscribe_in(&mac_label, window, |s, _, ev: &InputEvent, window, cx| {
                if matches!(ev, InputEvent::Blur | InputEvent::PressEnter { .. }) {
                    s.save_label(window, cx);
                }
            }),
            cx.subscribe_in(&key, window, |s, _, ev: &InputEvent, window, cx| match ev {
                InputEvent::Change => cx.notify(),
                InputEvent::PressEnter { .. } => s.save_key(false, window, cx),
                _ => {}
            }),
            cx.subscribe(&model, |_, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    cx.notify();
                }
            }),
        ];
        Self {
            api,
            setup,
            dir,
            focus: cx.focus_handle(),
            room: px(0.),
            group: GROUPS[0],
            find,
            public: None,
            connect: None,
            accounts: None,
            router: None,
            router_open: false,
            busy: false,
            note: None,
            unread: None,
            unlisted: None,
            accounts_unread: None,
            note_ok: false,
            mac_label: Field::new(mac_label),
            key,
            model,
            scroll: PageScroll::default(),
            list_scroll: ScrollHandle::new(),
            _subs: subs,
        }
    }

    // Runs `call` off the main thread and hands its result to `done`; a failure becomes the note. Either ends busy.
    fn fetch<T: Send + 'static>(
        &mut self,
        call: impl FnOnce(Api) -> Result<T, String> + Send + 'static,
        done: impl FnOnce(&mut Self, T, &mut Window, &mut Context<Self>) + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let api = self.api.clone();
        let handle = window.window_handle();
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { call(api) }).await;
            let _ = handle.update(cx, |_, window, cx| {
                let _ = this.update(cx, |s, cx| {
                    s.busy = false;
                    match got {
                        Ok(v) => done(s, v, window, cx),
                        Err(e) => s.failed(e),
                    }
                    cx.notify();
                });
            });
        })
        .detach();
    }

    fn failed(&mut self, e: String) {
        self.note = Some(e);
        self.note_ok = false;
    }

    pub fn load(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.fetch(
            |api| Ok(api.settings()),
            |s, got, window, cx| match got {
                Ok(v) => {
                    s.unread = None;
                    s.got_public(v, window, cx);
                }
                Err(e) => s.unread = Some(e),
            },
            window,
            cx,
        );
        self.load_macs(window, cx);
        if self.group == "Models" {
            self.load_accounts(window, cx);
        }
    }

    pub fn load_macs(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.fetch(
            |api| Ok(api.connect()),
            |s, got, _, _| match got {
                Ok(v) => {
                    s.connect = Some(v);
                    s.unlisted = None;
                }
                Err(e) => s.unlisted = Some(e),
            },
            window,
            cx,
        );
    }

    // What could not be read of what the open group shows.
    pub fn unread(&self) -> Option<&String> {
        match self.group {
            "Models" | "About" => self.unread.as_ref(),
            "Macs" => self.unlisted.as_ref(),
            _ => None,
        }
    }

    fn got_public(&mut self, v: PublicSettings, window: &mut Window, cx: &mut Context<Self>) {
        let label = v.mac_label.clone().unwrap_or_default();
        if self.public.is_some() {
            self.mac_label.follow(&label, window, cx);
        } else {
            // Each Mac has its own name, and this window can be moved to another one.
            let key = format!("mac-name:{}", self.api.base());
            self.mac_label.fill(key, &label, window, cx);
        }
        self.public = Some(v);
    }

    pub fn query(&self, cx: &App) -> String {
        self.find.read(cx).value().trim().to_string()
    }

    fn clear_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.find.update(cx, |i, cx| i.set_value("", window, cx));
        cx.notify();
    }

    // Escape gives the search up.
    fn back(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if self.query(cx).is_empty() {
            cx.propagate();
            return;
        }
        self.clear_find(window, cx);
        self.focus.focus(window, cx);
    }

    // Shows a group, in place of what a search found.
    pub fn open(&mut self, group: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        self.group = group;
        self.note = None;
        if !self.query(cx).is_empty() {
            self.clear_find(window, cx);
        }
        if group == "Macs" {
            self.load_macs(window, cx);
        }
        if group == "Models" {
            self.load_accounts(window, cx);
        }
        cx.notify();
    }

    pub fn set_prefs(&mut self, edit: impl FnOnce(&mut Prefs), window: &mut Window, cx: &mut Context<Self>) {
        let mut p = Prefs::of(cx).clone();
        edit(&mut p);
        p.save(&self.dir);
        prefs::apply(p, cx);
        if Theme::follow(window.appearance(), cx) {
            Theme::sync_components(window, cx);
        }
        window.refresh();
        cx.notify();
    }

    // The name the server has, once it was read.
    pub fn saved_label(&self) -> Option<String> {
        self.public.as_ref().map(|p| p.mac_label.clone().unwrap_or_default())
    }

    pub fn settle_label(&mut self, pick: Pick, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(saved) = self.saved_label() {
            self.mac_label.settle(&saved, pick, window, cx);
            self.save_label(window, cx);
            cx.notify();
        }
    }

    // Keeps a typed name that the server does not have in the file.
    pub fn hold_label(&mut self, cx: &mut Context<Self>) {
        if let Some(saved) = self.saved_label() {
            self.mac_label.hold(&saved, cx);
        }
    }

    fn save_label(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(saved) = self.saved_label() else {
            return;
        };
        let label = self.mac_label.take(&saved, |t| t.trim().to_string(), cx);
        self.hold_label(cx);
        let Some(label) = label else {
            return;
        };
        let base = self.mac_label.base().to_string();
        self.fetch(
            move |api| {
                // The name shown can be old: one changed since is not written over.
                let now = api.settings().map_err(not_saved)?;
                let held = now.mac_label.clone().unwrap_or_default();
                if held != base && held != label {
                    return Ok((now, false));
                }
                let v = api.save_setting(json!({ "macLabel": label })).map_err(not_saved)?;
                Ok((v, true))
            },
            |s, (v, done), window, cx| {
                s.got_public(v, window, cx);
                s.hold_label(cx);
                if done {
                    s.note = Some("Mac name saved".into());
                    s.note_ok = true;
                }
            },
            window,
            cx,
        );
    }

    pub fn pick_provider(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        self.note = None;
        self.fetch(
            move |api| api.save_setting(json!({ "defaultProvider": id })).map_err(not_saved),
            Self::got_public,
            window,
            cx,
        );
    }

    pub fn toggle_router(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.router_open = !self.router_open;
        if self.router_open && self.router.is_none() {
            self.router_load(None, false, window, cx);
        }
        cx.notify();
    }

    // Saves `patch` when given, then reads the OpenRouter settings again (`refresh` asks OpenRouter for the catalog).
    pub fn router_load(&mut self, patch: Option<Value>, refresh: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.note = None;
        let first = self.router.is_none();
        let key = patch.as_ref().and_then(|p| p["key"].as_str().map(str::to_owned));
        self.fetch(
            move |api| {
                if let Some(p) = patch {
                    api.save_router(p).map_err(not_saved)?;
                }
                api.router(refresh)
                    .map_err(|e| format!("Could not load the OpenRouter settings: {e}"))
            },
            move |s, v, window, cx| {
                if first && let Some(sel) = &v.selection {
                    let id = sel.id.clone();
                    s.model.update(cx, |i, cx| i.set_value(id, window, cx));
                }
                // The typed key leaves its field once the server has it.
                if key.is_some_and(|k| s.key.read(cx).value().trim() == k) {
                    s.key.update(cx, |i, cx| i.set_value("", window, cx));
                }
                s.router = Some(v);
            },
            window,
            cx,
        );
    }

    pub fn model_id(&self, cx: &App) -> String {
        self.model.read(cx).value().trim().to_string()
    }

    pub fn save_key(&mut self, remove: bool, window: &mut Window, cx: &mut Context<Self>) {
        let key = self.key.read(cx).value().trim().to_string();
        // While another save runs this one would be dropped, and the typed key with it.
        if self.busy || (!remove && key.is_empty()) {
            return;
        }
        let patch = if remove {
            json!({ "key": null })
        } else {
            json!({ "key": key })
        };
        self.router_load(Some(patch), false, window, cx);
    }

    // The Macs for the status bar's menu, the one in use first.
    pub fn mac_lines(&self) -> Vec<rules::MacLine> {
        rules::mac_lines(self.api.base(), self.connect.as_ref())
    }

    pub fn mac_name(&self) -> String {
        self.mac_lines().swap_remove(0).mac.name
    }

    // Saves the Mac; `shell::root` then puts it in the window.
    pub fn use_mac(&mut self, mac: &Mac, window: &mut Window, cx: &mut Context<Self>) {
        let url = rules::saved_mac(mac);
        if url == Prefs::of(cx).mac {
            return;
        }
        self.set_prefs(|p| p.mac = url, window, cx);
        cx.emit(UseMac);
    }

    // What shows, for Back and Forward.
    pub fn place(&self) -> Spot {
        Spot::new(&[self.group], self.scroll.at(self.group))
    }

    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let parts = spot.parts();
        let Some(group) = GROUPS.into_iter().find(|g| parts == [*g]) else {
            return false;
        };
        if self.group != group {
            self.open(group, window, cx);
        }
        self.scroll.put(group, spot.top);
        cx.notify();
        true
    }

    // What a chat reads of it. The key field, the emails and what is typed stay out.
    pub fn page_text(&self, cx: &App) -> PageText {
        let page = PageText::new("Settings").on(self.group);
        let here = |s: &str| if s.is_empty() { "not set" } else { "set" }.to_owned();
        match self.group {
            "Appearance" | "Editor" => page.fact("Your choices", page_text::fields(Prefs::of(cx))),
            "Models" => {
                let s = self.public.clone().unwrap_or_default();
                let on = |p: &data::ProviderOption| format!("{}: {}", p.label, if p.enabled { "on" } else { "off" });
                let router = self.router.as_ref();
                let key = if router.is_some_and(|r| r.has_key) { "saved" } else { "" };
                page.list("Providers", s.providers.iter().map(on))
                    .fact("Starts with", s.default_provider.unwrap_or_default())
                    .fact("OpenRouter key", here(key))
                    .fact(
                        "OpenRouter model",
                        router
                            .and_then(|r| r.selection.as_ref())
                            .map_or(String::new(), |s| s.id.clone()),
                    )
            }
            "Macs" => {
                let macs = self
                    .connect
                    .iter()
                    .flat_map(|c| rules::mac_rows(self.api.base(), &c.macs));
                page.list("Macs", macs.map(|m| m.name))
            }
            _ => page,
        }
    }

    pub fn bridge_state(&self, cx: &App) -> Value {
        let p = Prefs::of(cx);
        json!({
            "group": self.group,
            "query": self.query(cx),
            "prefs": serde_json::to_value(p).unwrap_or_default(),
            "server": self.api.base(),
            "providers": self.public.as_ref().map(|s| s.providers.iter().map(|p| &p.id).collect::<Vec<_>>()),
            "defaultProvider": self.public.as_ref().and_then(|s| s.default_provider.clone()),
            "macLabel": self.public.as_ref().and_then(|s| s.mac_label.clone()),
            "macs": self.connect.as_ref().map(|c| rules::mac_rows(self.api.base(), &c.macs).into_iter().map(|m| m.name).collect::<Vec<_>>()),
            "router": self.router.as_ref().map(|r| json!({ "hasKey": r.has_key, "selection": r.selection.as_ref().map(|s| &s.id) })),
            // Without the emails: this state is printed.
            "accounts": self.accounts.as_ref().map(|v| json!({
                "mac": v.mac,
                "slots": v.accounts.iter().map(|a| json!([a.slot, a.state, a.same])).collect::<Vec<_>>(),
            })),
            "routerOpen": self.router_open,
            "note": self.note,
            "unread": self.unread(),
            "typed": { "macName": self.mac_label.text(cx), "key": !self.key.read(cx).value().is_empty() },
        })
    }
}
